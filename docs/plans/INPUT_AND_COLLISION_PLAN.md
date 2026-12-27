# แผนและสรุประบบ Hit-Test (เมาส์/นิ้ว) และระบบเช็คการชน (Collision)

สถานะ: **implement แล้วใน TME runtime + TSL strict compiler** (อัปเดตล่าสุด: เพิ่ม `hitbox` / `checkhit`, ตรวจชนิดข้อมูลและขนาดกล่องตอน compile, และตรวจสอบการคืนทรัพยากร/หน่วยความจำ)

## 1. API ที่ใช้งานได้จริง

ทั้งสองฟังก์ชันเป็น engine API ของ TME ใช้ได้ใน TSL และใน JavaScript ของเกม (ผ่าน `window.hitbox`, `window.checkhit`) ทั้ง WebGL และ WebGPU และคืนค่าเป็น **boolean `true` / `false`** เท่านั้น

### 1.1 `hitbox(x, y, boxX, boxY, boxWidth, boxHeight)` — เช็คตำแหน่งนิ้ว/เมาส์ในกล่อง

ใช้ตรวจว่า ตำแหน่งตัวชี้ (`x`, `y`) อยู่ในกล่อง (`boxX`, `boxY`, `boxWidth`, `boxHeight`) หรือไม่

- คืน `true` เมื่อ `boxX <= x < boxX + boxWidth` และ `boxY <= y < boxY + boxHeight`
- ใช้ขอบแบบ **half-open** `[x, x+w)` / `[y, y+h)` เพื่อไม่ให้จุดขอบขวา/ล่างถูกนับซ้ำสองกล่อง
- คืน `false` ถ้าค่าใดไม่ใช่ number / `NaN` / `Infinity`
- คืน `false` ถ้า `boxWidth <= 0` หรือ `boxHeight <= 0`
- ใช้กับเมาส์: `hitbox(mouse.x, mouse.y, bx, by, bw, bh)`
- ใช้กับนิ้ว: `hitbox(touch.x(id), touch.y(id), bx, by, bw, bh)`

```tsl
if hitbox(mouse.x, mouse.y, 100, 100, 120, 50):
  print("mouse in button")

if touch.down(0) and hitbox(touch.x(0), touch.y(0), 100, 100, 120, 50):
  startGame()
```

### 1.2 `checkhit(ax, ay, aw, ah, bx, by, bw, bh)` — เช็คการชนของสองกล่อง

กำหนดตำแหน่ง (`x`, `y`) และขนาด (`width`, `height`) ของกล่อง A และ B แล้วคืนว่า **ชนกันหรือไม่**

- คืน `true` เมื่อกล่องทับกันแบบ AABB: `ax < bx + bw && ax + aw > bx && ay < by + bh && ay + ah > by`
- ขอบที่แตะกันพอดี (`ax + aw === bx` หรือ `ay + ah === by`) ถือว่า **ไม่ชน** (`false`)
- คืน `false` ถ้าค่าใดไม่ finite หรือขนาด `<= 0`
- ไม่มีการสร้าง object ต่อการเรียก (pure arithmetic, ไม่มี memory leak)

```tsl
set hit = checkhit(playerX, playerY, 50, 50, enemyX, enemyY, 40, 40)
if hit:
  print("collision!")
```

## 2. Runtime ที่รองรับ

| ไฟล์ | สิ่งที่เพิ่ม |
|---|---|
| `TME/tme/src/temf/runtime-webgl.js` | `hitbox()`, `checkhit()` และ export เป็น `window.hitbox`, `window.checkhit` |
| `TME/tme/src/temf/runtime-webgpu.js` | เหมือนกันทุกฟังก์ชันสำหรับ backend WebGPU |
| `TME/tme/src/build/compact-runtime.js` | build ของเกมคัดลอก/บีบอัด runtime ทั้งสองไฟล์ จึงมี API ติดไปกับ `dist/temf-*.js` อัตโนมัติ |
| `TME/api.json`, `api.json` | เพิ่มรายการ API พร้อมพารามิเตอร์/returnDesc สำหรับ API Docs, autocomplete, signature help และ hover |
| `public/docs/tme.json`, `TSL/SPEC.md` | เอกสาร TME และสเปก TSL ระบุ API ใหม่ |

## 3. Compiler ที่เข้มงวด (TSL strict)

`TSL/src/strict.js` ตรวจสิ่งต่อไปนี้ตั้งแต่ compile/ diagnóstico (ทั้ง CLI, `tme build`, `/api/tsl/diagnose` และ editor diagnostics ใช้ strict validator):

- ลงทะเบียน `hitbox` (6 อาร์กิวเมนต์) และ `checkhit` (8 อาร์กิวเมนต์) ใน `ENGINE_SIGNATURES`
- เรียกจำนวนอาร์กิวเมนต์ผิด → error `TSL220`
- ส่งค่าที่ไม่ใช่ number เช่น string / boolean / array / object ให้อาร์กิวเมนต์ของ `hitbox` / `checkhit` → error `TSL243`
- กำหนดความกว้าง/ความสูงกล่องเป็นค่าคงที่ `<= 0` → error `TSL244`
- พิมพ์ชื่อฟังก์ชันผิด (เช่น `hitTset`) → error `Undefined function` (`TSL221`)
- เรียก engine API ภายใน `createThread` handler → error `TSL238`
- ตั้งชื่อตัวแปร/ฟังก์ชันซ้ำกับ `hitbox` / `checkhit` → error ชื่อสงวน (`TSL210`)
- ชนิดข้อมูลของ expression ถูกอนุมานเพิ่มขึ้น (comparison/logical เป็น boolean, arithmetic ของ number เป็น number) เพื่อให้ strict ตรวจต่อได้แม่นขึ้น โดยไม่เปลี่ยน JavaScript ที่ generate สำหรับโค้ดที่ถูกต้อง

## 4. การคืนหน่วยความจำ / ทรัพยากรหลังเลิกใช้

ตรวจและเพิ่มการคืนทรัพยากรในจุดที่เกี่ยวข้องทั้งหมด:

- **TME runtime audio cache (`runtime-webgl.js` / `runtime-webgpu.js`)**
  - SFX แต่ละครั้งจอง cache reference และคืนเมื่อ source จบ (`onended`) หรือถูก `audio.stop()` / เปลี่ยน scene
  - BGM หยุด/เปลี่ยนเพลง/`unload()` จะคืน reference เดิมและ disconnect source
  - `_releaseAudioIfUnused()` ลบทั้ง `_audioCache` และ `_audioUsage` เมื่อไม่มีใครใช้แล้ว (เดิมไม่ถูกเรียกทำให้ buffer ค้างในหน่วยความจำ)
  - `preload()` ไม่สร้าง texture/โหลด audio ซ้ำถ้ามีอยู่แล้ว
  - `unload()` ลบ texture/image/bind group/pending draw และคืน audio cache reference ครบ
- **TSL thread runtime (`TSL/src/generator.js`)**
  - `stopThread()` เคลียร์ `onmessage`, `pending` callbacks, `terminate()` worker และ `URL.revokeObjectURL()`
  - เพิ่ม `pagehide` cleanup เพื่อ terminate worker และคืน object URL ทั้งหมดเมื่อออกจากหน้า
- **Sound Tool (`tool/sound/app.js`)**
  - ลบคลิป → `clipSamples` map ถูกลบด้วย (ไม่ค้าง raw audio ใน memory)
  - โหลด session ใหม่ล้าง `clipSamples` ก่อนโหลดชุดใหม่
  - `stopClipPreview()` / `stopNoteClipPreview()` / `panicAll()` / `beforeunload` หยุด source และ disconnect audio nodes
  - custom scrollbar ลบ pointer listeners และ pointer capture เมื่อ drag จบ/blur
- **TME runtime** ฟังก์ชัน `hitbox` / `checkhit` ไม่ allocate object ต่อการเรียก

## 5. สิ่งที่ทดสอบแล้ว

- `TME/tests/browser-smoke.cjs`: รันทั้ง WebGL และ WebGPU ตรวจผล `hitbox` (ในกล่อง, ขอบขวา/ล่าง false, ขนาด 0 false, ค่าผิด false) และ `checkhit` (ทับ=true, แตะขอบ=false, ขนาด 0=false, ค่าผิด=false)
- `TSL/tests/strict/strict.test.js`: valid/invalid calls, wrong arg count, wrong types, zero box size, typo detection, handler restriction
- `tests/sound-browser.cjs`: custom scrollbar drag, clip memory cleanup, preview node cleanup
- `tests/docs-browser.cjs`: เปิด docs Sound Tool ในแท็บ docs (Input plan ไม่ได้อยู่ใน View menu; เอกสาร API อยู่ใน TME Docs และ API Docs)

## 6. งานต่อยอด (ยังไม่ทำ)

- `hitSlop` / `minTouchSize` 44px สำหรับ touch ใน runtime (ปัจจุบันผู้เรียกขยายกล่องเองได้)
- ตรวจ rotation/scale ของกล่อง (AABB ปัจจุบันเป็น axis-aligned)
- ใช้ helper กลางร่วมกันระหว่าง `tool/shared` และ runtime ผ่าน build script
- ตรวจ type ของ engine API อื่น ๆ ให้ครบทุกตัว (ทำแล้วเฉพาะ `hitbox`/`checkhit` และ equality)
