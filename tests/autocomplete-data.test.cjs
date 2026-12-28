'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const api = require('../server/tme-api');

test('TME completion API includes hitbox and checkhit with full parameter metadata', () => {
  for (const lang of ['en', 'th']) {
    const items = api.getApiCompletionItems('', lang);
    const hitbox = items.find(item => item.label === 'hitbox');
    const checkhit = items.find(item => item.label === 'checkhit');
    assert.ok(hitbox, `hitbox missing from ${lang} completion`);
    assert.ok(checkhit, `checkhit missing from ${lang} completion`);
    assert.equal(hitbox.kind, 'function');
    assert.equal(checkhit.kind, 'function');
    assert.equal(hitbox.signature, 'hitbox(x, y, boxX, boxY, boxWidth, boxHeight)');
    assert.equal(checkhit.signature, 'checkhit(ax, ay, aw, ah, bx, by, bw, bh)');
    assert.deepEqual(hitbox.parameters.map(p => p.name), ['x', 'y', 'boxX', 'boxY', 'boxWidth', 'boxHeight']);
    assert.deepEqual(checkhit.parameters.map(p => p.name), ['ax', 'ay', 'aw', 'ah', 'bx', 'by', 'bw', 'bh']);
    assert.ok(hitbox.parameters.every(p => p.type === 'number' && p.required && p.description));
    assert.ok(checkhit.parameters.every(p => p.type === 'number' && p.required && p.description));
    assert.ok(api.getApiSignature('', 'hitbox', lang).description.length > 0);
    assert.ok(api.getApiSignature('', 'checkhit', lang).description.length > 0);
    if (lang === 'en') {
      assert.match(api.getApiSignature('', 'hitbox', lang).description, /inside a box/i);
      assert.match(api.getApiSignature('', 'checkhit', lang).description, /collision/i);
    }
  }
});
