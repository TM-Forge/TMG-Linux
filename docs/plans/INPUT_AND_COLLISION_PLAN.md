# แผนเพิ่มระบบ Hit-Test (เมาส์/นิ้ว) และระบบเช็คการชน (Collision)

สถานะ: **แผนงาน (ยังไม่ implement)** — เอกสารนี้กำหนด API, coordinate space, กติกา และลำดับงานก่อนลงโค้ดจริง

## เป้าหมาย

1. **Hit-test pointer (mouse/finger)**: ตรวจว่าตำแหน่ง pointer อยู่ในพื้นที่ (region/ปุ่ม/โน้ต/ช่องตาราง) หรือไม่ และคืนว่า "อยู่ภายในระยะ" หรือไม่
2. **Collision check**: กำหนดตำแหน่ง (`x`, `y`) และขนาด (`width`, `height`) ของสองวัตถุ แล้วคืนค่าเป็น **boolean `true` / `false`** ว่าชนกันหรือไม่

ทั้งสองระบบต้องใช้ได้กับ:
- เมาส์ (pointerType = `mouse`, ปุ่มซ้าย)
- นิ้วสัมผัส (pointerType = `touch`) และปากกา (`pen`)
- พิกัดใน DOM (ปุ่ม Inspector / chip / keyboard) และพิกัด logical ใน Piano Roll (canvas TME)
- ใช้ร่วมกับ drag/drop ของ clip chips และการคลิก/ลากโน้ตในอนาคต

## หลักการออกแบบ

- แยก **pure geometry** (คำนวณตัวเลขล้วน ไม่แตะ DOM) ออกจาก **input binding** (ตัวรับ pointer events)
- ฟังก์ชัน geometry ต้องคืนค่าเป็น boolean ชัดเจน (`true`/`false`) ไม่คืน object หรือ `undefined`
- ทุกฟังก์ชันต้อง normalize ขนาด/ตำแหน่งที่เป็นค่าลบหรือไม่ finite ให้ปลอดภัย
- ระยะแตะขั้นต่ำ (touch target) แนะนำ **44×44 CSS px** โดยใช้ `hitSlop` ขยายเฉพาะการตรวจ ไม่ขยายภาพ
- พิกัดทุกจุดต้องระบุ coordinate space ชัดเจน: `client` (viewport), `local` (relative to element), `canvas-logical` (roll logical units), `device` (TME backing pixels)

---

## 1. ระบบ Hit-Test: pointer อยู่ในระยะหรือไม่

### 1.1 Pure geometry API (planned module: `tool/shared/hit-test.js`)

```js
// คืน true เมื่อจุด (x, y) อยู่ในกรอบ [x0, x1) × [y0, y1)
// รองรับ hitSlop (ขยายกรอบ) และขนาด negative (normalize ก่อน)
function pointInRect(px, py, x, y, width, height, options = {}) -> boolean

function normalizeRect(rect) -> { x, y, width, height } // width/height >= 0

function expandRect(rect, slop) -> { x, y, width, height }

function pointInCircle(px, py, cx, cy, radius) -> boolean

function isPointerInside(pointer, region, options = {}) -> boolean
// pointer: { x, y, pointerType }
// region:  { x, y, width, height } | { cx, cy, radius }
// options: { slop: 0, minTouchSize: 44, pointerTypes: ['mouse','touch','pen'] }
```

กติกา:
- ค่าขอบ: ใช้ **half-open** `[x, x+w)` และ `[y, y+h)` เหมือน `hitNote()` ปัจจุบัน เพื่อให้โน้ตที่อยู่ติดกันตัดสินได้ชัดเจน (ไม่นับซ้ำสองฝั่ง)
- `minTouchSize` ใช้เฉพาะ `pointerType === 'touch'` (ขยายกรอบให้อย่างน้อย 44 CSS px โดยคง center เดิม)
- ถ้า `width <= 0` หรือ `height <= 0` ให้คืน `false` ทันที
- ค่า `NaN`/`Infinity` ให้คืน `false`
- `hitSlop` เป็นค่าบวก; ไม่แก้ object ต้นฉบับ (คืน object ใหม่)

### 1.2 Input binding API (planned module: `tool/shared/pointer-input.js` หรือใน `tool/shared/app-input.js`)

```js
// แปลง PointerEvent → local coordinates ของ element
function pointerLocalPoint(event, element, options = {}) -> { x, y, pointerType }

// ตรวจว่าปัจจุบัน pointer อยู่ภายใน element/region หรือไม่
function isPointerInElement(event, element, options = {}) -> boolean
function isPointerInCanvasLogical(event, canvas, logicalSize, options = {}) -> { inside, x, y }

// ผูกเหตุการณ์ pointerdown/move/up + capture
function bindPointerRegion(element, handlers, options = {}) -> { destroy() }
```

รายละเอียด:
- ใช้ **Pointer Events** (`pointerdown`, `pointermove`, `pointerup`, `pointercancel`) รองรับทั้ง mouse/touch/pen ในชุดเดียว
- `setPointerCapture` ระหว่างลาก เพื่อให้ปล่อยนิ้วหลุดนอก element แล้วยังได้ `pointerup`
- `touch-action: none` เฉพาะพื้นที่ที่ต้องลาก (เช่น clip chip, canvas) ไม่ใส่ทั้งหน้าเพื่อรักษาการ scroll
- รองรับ `pointercancel` และ `lostpointercapture` เพื่อ cleanup drag state
- ไม่ใช้ `mouseover`/`touchstart` แยกกัน

### 1.3 การใช้งานจริงใน Sound Tool (planned)

- `noteAtPoint(track, x, y)` ใช้ `pointInRect` ตรวจแท่งโน้ต + `hitNote()` เดิม (half-open)
- Clip drag/drop: ใช้ `isPointerInCanvasLogical` ตรวจว่าปลายทางอยู่ใน roll หรือไม่ แล้วค่อย map ไปเป็นโน้ต/แถว pitched
- ปุ่ม Inspector และแป้นเปียโน: ใช้ `isPointerInElement` ตรวจก่อนเริ่ม drag/เล่นเสียง
- ทดสอบ: mouse, simulated touch (`TouchEvent`/CDP `Input.dispatchTouchEvent`), pointer อยู่นอกกรอบ, จุดขอบร่วมของโน้ตที่ติดกัน

---

## 2. ระบบเช็คการชน (Collision)

### 2.1 API หลัก (planned module: `tool/shared/collision.js`)

```js
// ตรวจการชนแบบ AABB (axis-aligned bounding box)
// คืน true เมื่อทับกัน, false เมื่อไม่ทับกัน
function checkCollision(a, b) -> boolean
// ตัวอย่าง:
// checkCollision({ x: 0, y: 0, width: 50, height: 20 },
//                { x: 49, y: 10, width: 50, height: 20 }) === true
// checkCollision({ x: 0, y: 0, width: 50, height: 20 },
//                { x: 50, y: 0, width: 50, height: 20 }) === false

// รูปแบบพารามิเตอร์แยก (ตามที่ต้องการ: กำหนดขนาด/ตำแหน่งแล้วส่งกลับ boolean)
function rectsOverlap(ax, ay, aw, ah, bx, by, bw, bh) -> boolean
// alias: collideRect(ax, ay, aw, ah, bx, by, bw, bh)

// จุดชนวัตถุ
function pointInCollider(px, py, box) -> boolean

// วงกลมชนกรอบ (อนาคตสำหรับ hit radius/visualization)
function circleRectOverlap(cx, cy, radius, box) -> boolean

// ตรวจหลายวัตถุ: คืน index แรกที่ชน หรือ -1
function firstCollision(box, others) -> number
```

กติกา:
- **AABB overlap**: ชนเมื่อ `a.x < b.x + b.width && a.x + a.width > b.x && a.y < b.y + b.height && a.y + a.height > b.y`
  - ขอบที่แตะกันพอดี (`a.x + a.width === b.x`) ถือว่า **ไม่ชน** (half-open) — ป้องกันการชนซ้ำของโน้ตที่อยู่ติดกัน
  - สามารถเปิด `inclusive: true` ใน options ได้ถ้าต้องการนับขอบแตะเป็นชน
- Normalize `width`/`height` ที่ติดลบก่อนตรวจ (แปลงเป็นกรอบบวก)
- ถ้าค่าใดไม่ finite หรือขนาด <= 0 → คืน `false`
- ไม่มี side effect; ใช้ซ้ำได้ทั้งใน browser และ Node (UMD/CommonJS + ESM เหมือน `synth-engines.js`)

### 2.2 การประยุกต์ใน Sound Tool/TME (planned)

| จุดใช้งาน | ตรวจอะไร | ผลลัพธ์ |
|---|---|---|
| Piano Roll โน้ตชนกัน | กรอบโน้ต A กับ B (พิกัด beat/pitch → logical px) | ใช้เลือกโน้ต/จัดเลนโน้ตที่ทับกันในอนาคต |
| Clip chip drop | กรอบ pointer/ghost กับกรอบโน้ตหรือช่องว่าง | true → แนบโน้ต, false → ยกเลิก/สร้างโน้ตใหม่ |
| TME future UI | ปุ่ม/hotspot บน canvas game | true → ยิง event, false → ส่งต่อ |
| Layout overlap debug | bounding boxes ของ panel | ตรวจ layout ชนกันในเทส |

### 2.3 ตัวอย่างเทสที่ต้องมี

- `checkCollision` truth table:
  - ทับกันบางส่วน → `true`
  - อยู่ข้างกันพอดี → `false`
  - อยู่ห่างกัน → `false`
  - กรอบเดียวกัน → `true`
  - width/height เป็น 0 หรือค่าลบ → `false`
  - ค่า NaN/Infinity → `false`
- `pointInRect`: จุดในกรอบ, จุดมุมขวา/ล่าง (ไม่นับ), `hitSlop`, `minTouchSize=44`
- `rectsOverlap`: เหมือน `checkCollision` แต่ส่งตัวเลขแยก 8 ค่า
- Browser test: pointer ตรวจใน/นอกโน้ต, drag clip วางนอก roll แล้วไม่แนบ, touch pointerType ใช้ hit target 44px

---

## 3. ลำดับงาน (Phases)

1. **Phase 1 — geometry modules + unit tests**
   - สร้าง `tool/shared/collision.js` (`checkCollision`, `rectsOverlap`, `pointInRect`, normalize)
   - สร้าง `tool/shared/hit-test.js` (`isPointerInside`, `expandRect`, `minTouchSize`)
   - เขียนเทสต์ Node แยก ไม่ผูก DOM
2. **Phase 2 — Sound Tool integration**
   - เปลี่ยน `hitNote`, clip drop, keyboard/button hit ใช้ helper กลาง
   - เพิ่ม pointer capture/cleanup ให้ drag ทุกชนิด
   - เพิ่ม browser test mouse + touch
3. **Phase 3 — TME canvas input**
   - เพิ่ม helper แปลง device/logical coordinates
   - เปิดใช้กับ hotspot ใน TME เกม/เครื่องมืออื่น
4. **Phase 4 — performance/cleanup**
   - หลีกเลี่ยงการสร้าง object ต่อ frame ใน hot path
   - ตรวจ memory leak ของ event listener (destroy/cleanup)

## 4. ข้อตกลงร่วมกับโค้ดปัจจุบัน

- ฟังก์ชัน collision/hit-test ต้อง **คืน boolean** (`true`/`false`) เท่านั้น
- ห้ามแก้ API เดิมของ `TmgSoundApp` ที่มีอยู่ (เพิ่มได้แต่ไม่ทำลาย)
- เอกสาร Sound Tool: [../SOUND_TOOL.md](../SOUND_TOOL.md)
- หน่วยระยะ: พิกัด DOM ใช้ CSS px; พิกัด Piano Roll ใช้ logical px (`LABEL_W`, `ROW_H`, `state.zoom`); TME backing ใช้ device px (`canvas.width / logicalSize.width`)
