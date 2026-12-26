// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { PassThrough } = require('node:stream');
const { createAudioCapture, decodeSources, pcmLevel, SAMPLE_RATE } = require('../server/audio-capture');

function fixture() {
  const spawned = [];
  const execFn = async (_command, args) => {
    if (args.includes('json')) {
      return {
        stdout: JSON.stringify([
          { name: 'speaker.monitor', description: 'Monitor', properties: { 'device.class': 'monitor' } },
          { name: 'fake-mic', description: 'Fake Microphone', properties: { 'device.class': 'sound' } },
          { name: 'usb-mic', description: 'USB Mic', properties: { 'device.class': 'sound' } },
        ]),
      };
    }
    if (args[0] === 'get-default-source') return { stdout: 'fake-mic\n' };
    throw new Error('unexpected command ' + args.join(' '));
  };
  const spawnFn = (command, args) => {
    const child = new EventEmitter();
    child.pid = 4242;
    child.stdout = new PassThrough();
    child.stderr = new PassThrough();
    child.kill = () => { child.emit('exit', null, 'SIGTERM'); return true; };
    spawned.push({ command, args, child });
    return child;
  };
  const audio = createAudioCapture({ spawnFn, execFn });
  return { audio, spawned };
}

test('lists PipeWire microphone sources and excludes output monitors', async () => {
  const { audio } = fixture();
  const data = await audio.listMicrophones();
  assert.deepEqual(data.sources, [
    { name: 'fake-mic', description: 'Fake Microphone' },
    { name: 'usb-mic', description: 'USB Mic' },
  ]);
  assert.equal(data.defaultSource, 'fake-mic');
});

test('decodeSources marks monitors and validates JSON', () => {
  const sources = decodeSources(JSON.stringify([
    { name: 'a.monitor', properties: {} },
    { name: 'b', monitor_of_sink: 0, properties: {} },
    { name: 'c', monitor_of_sink: 4294967295, properties: {} },
  ]));
  assert.deepEqual(sources.map(s => [s.name, s.monitor]), [['a.monitor', true], ['b', true], ['c', false]]);
  assert.throws(() => decodeSources('not json'), /invalid source JSON/);
});

test('starts parec at 48 kHz mono s16le and streams raw PCM with level', async () => {
  const { audio, spawned } = fixture();
  const started = await audio.start('');
  assert.equal(started.source, 'fake-mic');
  assert.equal(started.sampleRate, SAMPLE_RATE);
  assert.equal(started.channels, 1);
  assert.equal(spawned.length, 1);
  assert.equal(spawned[0].command, 'parec');
  assert.ok(spawned[0].args.includes('--format=s16le'));
  assert.ok(spawned[0].args.includes('--rate=48000'));
  assert.ok(spawned[0].args.includes('--channels=1'));
  assert.ok(spawned[0].args.includes('--device=fake-mic'));
  const pcm = Buffer.alloc(1920);
  for (let i = 0; i < 960; i += 1) pcm.writeInt16LE(Math.round(0.5 * 32767), i * 2);
  spawned[0].child.stdout.write(pcm);
  const first = audio.poll();
  assert.equal(first.active, true);
  assert.equal(first.bytes, 1920);
  assert.ok(first.level > 0.49 && first.level < 0.51);
  assert.equal(Buffer.from(first.pcm, 'base64').length, 1920);
  const second = audio.poll();
  assert.equal(second.bytes, 0);
  assert.equal(second.pcm, '');
  assert.equal(second.active, true);
  const stopped = await audio.stop();
  assert.equal(stopped.bytes, 0);
  assert.equal(stopped.durationSec, 0);
  assert.equal(audio.status().active, false);
});

test('stop drains remaining PCM and reports duration', async () => {
  const { audio, spawned } = fixture();
  await audio.start('usb-mic');
  assert.ok(spawned[0].args.includes('--device=usb-mic'));
  spawned[0].child.stdout.write(Buffer.alloc(960 * 2 * 2, 1));
  const stopped = await audio.stop();
  assert.equal(stopped.bytes, 3840);
  assert.ok(Math.abs(stopped.durationSec - 0.04) < 0.0001);
  assert.equal(Buffer.from(stopped.pcm, 'base64').length, 3840);
  assert.equal(audio.status().active, false);
});

test('rejects unavailable selected source and missing sources', async () => {
  const { audio } = fixture();
  await assert.rejects(() => audio.start('missing-mic'), /Selected microphone source is unavailable/);
  const empty = createAudioCapture({
    execFn: async (_cmd, args) => ({ stdout: args.includes('json') ? '[]' : '' }),
    spawnFn: () => { throw new Error('should not spawn'); },
  });
  await assert.rejects(() => empty.start(''), /No microphone input source found/);
});

test('reports parec spawn failure', async () => {
  const audio = createAudioCapture({
    execFn: async (_cmd, args) => ({ stdout: args.includes('json') ? JSON.stringify([{ name: 'mic' }]) : 'mic\n' }),
    spawnFn: () => {
      const child = new EventEmitter();
      child.stdout = new PassThrough();
      child.stderr = new PassThrough();
      child.kill = () => true;
      setImmediate(() => child.emit('error', new Error('ENOENT')));
      return child;
    },
  });
  await assert.rejects(() => audio.start(''), /Could not start microphone capture|Microphone capture failed/);
});

test('pcmLevel computes RMS of s16le samples', () => {
  assert.equal(pcmLevel(Buffer.alloc(0)), 0);
  const silence = Buffer.alloc(64);
  assert.equal(pcmLevel(silence), 0);
  const pcm = Buffer.alloc(4);
  pcm.writeInt16LE(16384, 0);
  pcm.writeInt16LE(-16384, 2);
  assert.ok(Math.abs(pcmLevel(pcm) - 0.5) < 0.001);
});
