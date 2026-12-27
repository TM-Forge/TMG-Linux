# Sound Tool

Sound Tool คือเครื่องมือทำเพลงใน TMG (เปิดผ่าน **Tool → Sound Tool**) ใช้แต่งโน้ตผ่าน Piano Roll อัดเสียงหรือนำเข้า WAV แนบเสียงที่อัดเข้ากับโน้ต ปรับ trim/fade แล้ว export เป็น WAV สำหรับใช้ในเกม TSL/TME

หน้าจอวาด Piano Roll ด้วยเอนจิน **TME** (WebGPU ใน TMA และ fallback เป็น WebGL) ไม่ใช้ Canvas 2D ส่วน waveform ใน Inspector เป็น SVG

---

## โครงหน้าจอ (Layout)

| ส่วน | หน้าที่ |
|---|---|
| **Top bar** | เมนู File/Edit, ชื่อเพลง, สถานะเสียงและสถานะโปรเจกต์ |
| **Transport** | ปุ่ม Play/Stop, Tempo (BPM), Loop + ช่วง Loop, Metronome, Snap และเวลา playhead |
| **Inspector ซ้าย** | แบ่ง 3 แท็บ: **Instruments**, **Clips**, **Note Clip** |
| **Track bar** | แท็บเลือกแทร็ก (คลิกเพื่อสลับ), `+ Track`, `− Track` |
| **Piano Roll** | คลิกช่องว่างเพื่อเพิ่มโน้ต, ลากโน้ตเพื่อย้าย, ลากขอบขวาเพื่อปรับความยาว, คลิกขวาเพื่อลบ; มี custom scrollbar overlay สำหรับเลื่อนแนวตั้ง/แนวนอน (ลาก thumb หรือคลิก track ได้) |
| **Mixer** | ชื่อแทร็ก, Volume, Pan, Reverb, Delay, Mute, Solo (ย่อ/ขยายได้) |
| **Piano keyboard ล่าง** | แป้นเปียโนเต็มความกว้างหน้า แสดงคีย์ต่อเนื่องหลายอ็อกเทฟ ปุ่มกว้างคงที่ เลื่อนอ็อกเทฟด้วย wheel บนแป้น |
| **Status bar** | ข้อความสถานะและสรุปจำนวน tracks / notes / clips |

### แท็บ Instruments

- เลือก preset จากรายการ **Western instruments (เครื่องดนตรีสากล)** หรือ **Chinese instruments (เครื่องดนตรีจีน)**
- ชื่อเครื่องดนตรีแสดงทั้งไทยและอังกฤษในรูปแบบ `English (ไทย)` เหมือนกันทั้งสองกลุ่ม
- **Live Audition**: ปุ่ม Audition C4, Stop Notes, meter และ hint คีย์ลัดคีย์บอร์ด
- **Sound Parameters**: ปรับพารามิเตอร์ของเอนจินเสียงที่เลือก (brightness, formant, attack, release, gain ฯลฯ)
- บันทึก preset ที่ปรับเองได้ด้วย **Save Preset** เก็บไว้ใน `.tmsong` (`customPresets`)

### แท็บ Clips

- **Record & Import**: Import WAV, Record/Stop, Count-in, เลือกไมโครโฟน, meter, denoise (เสียงพูดเท่านั้น ปิดเป็นค่าเริ่มต้น; raw audio ถูกเก็บไว้เสมอ)
- **Clip Library**: เลือกคลิป, รายการ clip chips ที่ลากไปวางบนโน้ตได้, waveform SVG ของคลิป
- **Clip Settings**: start beat, offset/duration, fade in/out, gain, pan, denoise ของคลิป, Trim/Normalize/Reverse, Preview, Export Clip WAV, Delete clip

### แท็บ Note Clip

แสดงเมื่อเลือกโน้ตที่มีคลิปเสียงแนบอยู่ (หรือเพิ่งลากคลิปมาวางบนโน้ต ระบบจะเปิดแท็บนี้ให้อัตโนมัติ)

- waveform SVG ของช่วงเสียงที่เหลือหลัง trim พร้อมเส้นประ fade in/out
- **Trim start / Trim end** ตัดเสียงด้านหน้า/ด้านหลังของคลิป (ไม่แก้ไฟล์ raw)
- **Fade in / Fade out** ทำให้เสียงค่อย ๆ ขึ้น/ลงที่ต้นและท้าย
- **Audible length** ความยาวเสียงที่ได้ยินจริงหลัง trim
- **Preview** ฟังเฉพาะโน้ตนั้นผ่านเอนจินเดียวกับ playback/export
- **Detach clip** ถอดคลิปออกจากโน้ต โน้ตจะกลับไปเล่นเสียง synth ปกติ

---

## การทำงานกับโน้ต

- คลิกช่องว่างใน roll เพื่อเพิ่มโน้ต (snap ตามค่าที่เลือก)
- ลากโน้ตเพื่อย้ายตำแหน่ง/ระดับเสียง; ลากขอบขวาเพื่อเปลี่ยนความยาว
- คลิกเลือกโน้ตแล้วกด `Delete`/`Backspace` หรือคลิกขวาบนโน้ตเพื่อลบ
- โน้ตที่อยู่ติดกัน (เช่น ชิดขอบ 1 ช่อง) ลบแยกได้: คลิกเลือกโน้ตที่ต้องการก่อน แล้วคลิกขวาบริเวณขอบร่วม ระบบจะลบโน้ตที่เลือก
- โน้ตที่แนบคลิปเสียงจะวาด **waveform** ภายในแท่งโน้ต (bar สีดำโปร่งแสง) แทนไอคอน เพื่อให้เห็นรูปคลื่นและ fade ได้ง่าย
- ชื่อโน้ตแสดงมุมซ้ายและจัดกึ่งกลางแนวตั้งในแท่งโน้ต

---

## เสียงที่อัด/นำเข้า และการแนบกับโน้ต

1. ไปแท็บ **Clips** แล้วอัดเสียงหรือ **Import WAV**
2. ลาก **clip chip** จาก Clip Library ไปวางบนโน้ตใน Piano Roll (หรือวางบนช่องว่างเพื่อสร้างโน้ตใหม่ที่มีเสียงนั้น)
3. ระบบจะเปิดแท็บ **Note Clip** ให้ปรับ:
   - `Trim start` / `Trim end` — ตัดหน้า/ตัดหลัง (วินาที)
   - `Fade in` / `Fade out` — fade ต้น/ท้าย (วินาที) ค่าเริ่มต้นเมื่อแนบคือ 0.05 วินาที (หรือ 1/4 ของความยาวคลิปถ้าคลิปสั้นกว่า)
4. กด **Preview** เพื่อฟังเฉพาะโน้ต หรือกด **Play** เพื่อฟังทั้งเพลง

### รายละเอียดการเล่นเสียง

- คลิปที่แนบกับโน้ตจะเล่นเป็น one-shot layer บนแทร็กของโน้ตนั้น เริ่มที่ตำแหน่งโน้ต และคูณด้วย velocity ของโน้ต
- คลิปที่แนบกับโน้ตจะ **ไม่** ถูก mix ซ้ำเป็น timeline clip อีก
- ค่าที่เก็บใน `.tmsong` ต่อโน้ต:
  - `clipId` — คลิปที่แนบ
  - `clipTrimStart`, `clipTrimEnd` — วินาทีที่ตัดจากต้น/ท้ายของช่วงคลิป (หลัง offset/duration ของคลิป)
  - `clipFadeIn`, `clipFadeOut` — fade ระดับโน้ต (วินาที)
- ทั้ง playback และ export WAV ใช้ `audio-core.js` ตัวเดียวกัน จึงได้ผลเหมือนกัน
- ลบคลิปออกจากรายการ: โน้ตที่แนบคลิปนั้นจะถูกถอด `clipId` และค่า trim/fade ออก แล้วกลับไปเล่นเสียง synth
- ไฟล์ raw ใน `sound/clips/` และ `.tmsong` ใน `sound/` ไม่ถูกคัดลอกเข้า `dist/` หรือ game pack

---

## เครื่องดนตรี

- **Western instruments**: คัดเฉพาะ 34 เครื่องหลักจาก General MIDI ครอบคลุมเปียโน, ออร์แกน, กีตาร์, เบส, สตริง, คอรัส, เครื่องทองเหลือง, เครื่องลม, ลีด, แพด, เอฟเฟกต์ และกลอง
  - ชื่อแสดงไทย + อังกฤษ เช่น `1. Acoustic Grand Piano (เปียโนอะคูสติกแกรนด์)`, `119. Synth Drum (ซินธ์กลอง)`
  - ไฟล์ `.tmsong` เก่าที่อ้าง `gm-1`…`gm-120` ยังโหลดและเล่นได้ผ่าน `presetForProgram()` (รายการที่ไม่อยู่ใน 34 ตัวจะแสดงชื่ออังกฤษเดิม)
- **Chinese instruments**: 11 ชนิด เช่น `Erhu (เอ้อหู)`, `Guzheng (กู่เจิง)`, `Dizi (ตี๋จื่อ)`, `Suona (สั่วน่า)`, `Gong (ฆ้อง)`
- ทุกเสียงสังเคราะห์จากโค้ดด้วยเอนจิน Karplus-Strong, bowed waveguide, wind waveguide, modal, FM, additive, subtractive และ drum ไม่ใช้ SoundFont
- รายละเอียดการจูนและแหล่งอ้างอิงอยู่ใน [TUNING.md](../tool/sound/TUNING.md)

---

## Keyboard ล่าง

- แสดงแป้นเปียโนเต็มความกว้าง ไม่มีข้อความ C3–C7 หรือปุ่มมุมซ้าย
- ความกว้างแต่ละคีย์คงที่ (~43–44px) จำนวนอ็อกเทฟปรับตามความกว้างหน้าต่าง
- ใช้ wheel เหนือแป้นเพื่อเลื่อนอ็อกเทฟขึ้น/ลง
- คีย์ลัดคีย์บอร์ด: `A W S E D F T G Y H U J K O L P` (เล่นเสียงผ่าน AudioWorklet), `Space` เล่น/หยุด, `Delete` ลบโน้ตที่เลือก

---

## เมนูไฟล์และคีย์ลัด

| การทำงาน | วิธี |
|---|---|
| New Song | File → New Song |
| Open/Save `.tmsong` | File → Open `.tmsong…` / Save `.tmsong` (`Ctrl+S`) |
| Import WAV | File → Import WAV… |
| Export Song WAV | File → Export Song WAV… (`Ctrl+E`) |
| Export Clip WAV | File → Export Clip WAV… |
| Undo/Redo | `Ctrl+Z` / `Ctrl+Y` หรือ `Ctrl+Shift+Z` |
| Play/Stop | `Space` / ปุ่ม Stop |
| ลบโน้ต | `Delete` / `Backspace` / คลิกขวา |

ไฟล์ที่ได้:

- งานร่างอัตโนมัติ: `.sound-session.json` ในโปรเจกต์
- เพลง: `sound/*.tmsong`
- คลิป raw: `sound/clips/*.wav`
- WAV ที่ export: 16-bit 48 kHz (ค่าเริ่มต้นเขียนลง `assets/`)

---

## สถาปัตยกรรมและテスト

- `tool/sound/index.html`, `style.css`, `app.js` — UI, Piano Roll (TME), clip drag/drop, Note Clip editor, waveform
- `tool/sound/audio-core.js` — normalize/serialize `.tmsong`, clip edits, `renderSong()` (synth + clips + note clips + trim/fade)
- `tool/sound/synth-engines.js` — เอนจินสังเคราะห์, ชื่อไทย/อังกฤษ, `GM_INSTRUMENTS`, `CHINESE_INSTRUMENTS`, `presetForProgram()`
- `TME/tme/src/temf/runtime-webgpu.js`, `runtime-webgl.js` — mipmap font atlas ให้ตัวอักษรใน roll คมชัด
- `server/router.js` — route `/tme/*` และ API อัดเสียงจาก PipeWire/PulseAudio ผ่าน `pactl`/`parec`

รันทดสอบในเครื่อง:

```bash
node tests/sound-core.test.mjs
node --test tests/sound-voice-denoiser.test.mjs tests/sound-audio.test.cjs
TMG_CHROMIUM=/usr/bin/brave-origin-stable node --test tests/sound-browser.cjs
```

## เอกสารใน View menu

เอกสาร Sound Tool และแผน Hit-Test/Collision ถูกเพิ่มใน **View → Sound Tool Docs** และ **View → Input & Collision Plan** แล้ว (โหลดจาก `docs/SOUND_TOOL.md` และ `docs/plans/INPUT_AND_COLLISION_PLAN.md` ผ่าน route `/docs/sound.json` และ `/docs/input-plan.json`)

ดู API `hitTest(x, y, boxX, boxY, boxWidth, boxHeight)` และ `checkCollision(ax, ay, aw, ah, bx, by, bw, bh)` ใน [plans/INPUT_AND_COLLISION_PLAN.md](plans/INPUT_AND_COLLISION_PLAN.md) — ใช้งานได้ใน TME runtime ทั้ง WebGL/WebGPU และตรวจด้วย TSL strict compiler แล้ว
