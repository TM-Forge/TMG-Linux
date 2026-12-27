# TMG-Linux — Time Mini Game Studio

IDE สร้างเกมบนเว็บสำหรับภาษา TSL และเอนจิน TME

## ภาพรวม

TMG-Linux รวมเซิร์ฟเวอร์โปรเจกต์ Node.js กับหน้าเว็บ editor และหน้าต่างเดสก์ท็อปไว้ด้วยกัน มีระบบแก้โค้ด preview/hot reload จัดการโปรเจกต์ เครื่องมือ pixel/map/tileset profiler หน้าต่างเปิดผ่าน shared TMA ที่ดึงจาก release ของ TMA-Linux

## ฟีเจอร์

- แก้โค้ด TSL พร้อม syntax highlighting, autocomplete และ diagnostics
- รันเกม TME พร้อม preview แบบเรียลไทม์และ hot reload
- สร้าง/เปิด/ตั้งค่าโปรเจกต์ มี file explorer และเทมเพลต TME/TSL ในตัว
- เครื่องมือ Pixel editor, Tile map และ Tileset
- Profiler วัด FPS, CPU, RAM, GPU และเวลาแยกตามฟังก์ชัน
- ใช้ shared TMA
- ทำงานที่ localhost พอร์ต `8652` (`TMG_PORT`)

## ความต้องการ

- Linux ที่มี Wayland session และ shared libs ของ Chromium (GTK3 ฯลฯ)
- ไม่ต้องติดตั้ง Node.js บนเครื่อง — TMG ฝัง Node.js runtime, TMA-Linux, TMA-Windows, TMR native templates, TME/TSL, ฟอนต์, เอกสาร และเครื่องมือทั้งหมดไว้ในตัว bundle แล้ว จึงทำงานได้แบบ offline (ยกเว้นฟีเจอร์ที่ต้องใช้อินเทอร์เน็ต เช่น Push to GitHub)
- สำหรับ build จาก source ต้องมี network เพื่อดาวน์โหลด TMA-Linux / TMA-Windows / Node.js release (หรือใช้ cache ในเครื่อง)
- ตั้งเวอร์ชันทั้งหมดได้ที่ `build-settings.conf` หน้า root ของ repo ก่อน `./build.sh` / `./pack.sh` / `./update.sh`:
  - `APP_VERSION` — เวอร์ชันของ TMG (bundle/tarball/release)
  - `RUNTIME_VERSION` — `latest` (ค่าเริ่มต้น) จะดึง release ล่าสุดของ TMG-Runtime ตอน build ไปที่ `.tmforge-cache/tmr/<version>` แล้วฝังเข้า bundle `runtimes/<version>/`; หรือ Pin เช่น `1.0.0` ได้ (ไม่เก็บ `runtimes/` ไว้ใน repo root)
  - `NODE_VERSION` — Node.js runtime ที่ฝังใน bundle (`22.22.0`; override ชั่วคราวด้วย `TMG_NODE_VERSION=...`)
  - `TMA_VERSION` — release ของ TMA-Linux/TMA-Windows (`latest` หรือ `vX.Y.Z`)
  - `ANDROID_RSA_BITS` — ขนาด RSA key สำหรับสร้าง Android signing key ใหม่ (`2048`, `3072` หรือ `4096`; ค่าเริ่มต้น `2048`)
  pack จะเขียนค่าจริงลง `APP_VERSION`, `RUNTIME_VERSION`, `NODE_VERSION` และคัดลอก `build-settings.conf` เข้า bundle โดยตรง และตรวจว่า Node ตรงกับ `node --version`

## วิธีรัน

```bash
./setup               # ตัวติดตั้ง TME/TSL บน TMR (หน้าตาแบบ TMG/TMA)
TMFORGE_CLI_INSTALL=1 ./install.sh   # โหมด CLI/headless
~/TM-Forge/TMG/run-tmg.sh
```

`install.sh` ติดตั้ง desktop entry ไว้ที่ `~/.local/share/applications/tmg.desktop` (พร้อมไอคอนใน `~/.local/share/icons/hicolor/scalable/apps/tmg.svg`) โดยชี้ `Exec` มาที่ตำแหน่งที่ติดตั้งจริง ทำให้ค้นหาเจอในเมนูแอป (Super)

ตัว launcher จะเริ่มเซิร์ฟเวอร์ Node รอ `/api/health` แล้วเปิดหน้าต่าง TMA ด้วย `--app-id TMG --size 1280x720 --open-url`

## build บน GitHub

workflow ของ GitHub Actions จะติดตั้ง Node.js ดึง release asset ล่าสุดของ TMA-Linux โดยอัตโนมัติ แพ็ก TMG รอบ runtime นั้น แล้ว สร้าง release ไม่มีการ build Chromium ใน repo นี้

- repository: `https://github.com/TM-Forge/TMG-Linux`
- workflow: `.github/workflows/build-release.yml`
- trigger: `workflow_dispatch` (สั่ง build เองผ่าน GitHub Actions)
- asset ที่ได้: `tmg-linux-<version>.tar.gz` พร้อม `.sha256`

ในเครื่องสามารถใช้ `./build.sh` ซึ่งจะดึง TMA จาก release ของ TMA-Linux เมื่อไม่มี staged TMA binary

## asset ของ release

`tmg-linux-<version>.tar.gz` มี bundle `tmg-<version>/` ที่รันได้แบบ offline ประกอบด้วย Node.js (`node`), TMA runtime, `tma-windows/` สำหรับ Export Windows, `runtimes/<version>/` (TMR native templates สำหรับ Export Windows/Linux/Android), `server/`, `public/`, `tool/` (รวม Sound Tool), `docs/`, `TME/`, `TSL/` (พร้อมฟอนต์ Kanit ที่ bake แล้ว), launcher, ข้อมูล desktop, `setup` (ตัวติดตั้ง TME/TSL บน TMR หน้าตาแบบ TMG/TMA) และ `install.sh` สำหรับติดตั้งไปที่ `~/TM-Forge/TMG`

ในแอปสามารถใช้เมนู **Export → Export Windows / Export Linux / Native (.exe, Wayland, .apk)** เพื่อ build เกมแล้วแพ็กเป็นโฟลเดอร์และไฟล์ archive ไว้ใน `exports/` ของโปรเจกต์ โดยใช้ runtime/template ที่ฝังมาในตัว TMG ทั้งหมด (ไม่ต้องต่ออินเทอร์เน็ต) — Export Linux ฝัง Node.js ไว้ในเกมที่ export ด้วยเพื่อให้รันได้โดยไม่ต้องมี Node.js ในเครื่อง

## การตั้งค่า

| ตัวแปร | ค่าเริ่มต้น | คำอธิบาย |
|---|---|---|
| `TMG_PORT` | `8652` | พอร์ต HTTP ของเซิร์ฟเวอร์ TMG |
| `TMG_HOME` | `~/.tmg-studio` | ตำแหน่งเก็บข้อมูล TMG |

## ภาษา (Language)

- ค่าเริ่มต้นของหน้าแอปเป็นภาษาอังกฤษจาก `public/lang/tmg.en`
- เปลี่ยนภาษาได้ที่ **File → TMG Settings… → Display language**
- ไฟล์ภาษาใช้ชื่อ `public/lang/tmg.<code>` (เช่น `tmg.en`, `tmg.th`, `tmg.ja`) ระบบตรวจไฟล์ในโฟลเดอร์ `public/lang` อัตโนมัติและเพิ่มเข้าเมนูให้ทันทีโดยไม่ต้องแก้โค้ดหรือรีสตาร์ต

## เอกสารเพิ่มเติม

- [Sound Tool](docs/SOUND_TOOL.md) — คู่มือการใช้งาน โครงหน้าจอ การแนบเสียงกับโน้ต trim/fade และสถาปัตยกรรม
- [แผนระบบ hitbox / checkhit](docs/plans/INPUT_AND_COLLISION_PLAN.md) — API ตรวจตำแหน่งเมาส์/นิ้วและเช็คการชนแบบคืนค่า true/false (ดูใน TME Docs และ API Docs)
- [Native Export](docs/NATIVE_EXPORT.md)
- [Test Checklist](docs/TEST_CHECKLIST.md) — checklist ผลทดสอบทุกระบบ (`./scripts/test-all.sh`)

## repo ที่เกี่ยวข้อง

- [TMA-Linux](https://github.com/TM-Forge/TMA-Linux)
- [TMA-Windows](https://github.com/TM-Forge/TMA-Windows)
- [TMB-Linux](https://github.com/TM-Forge/TMB-Linux)
- [TML-Linux](https://github.com/TM-Forge/TML-Linux)
- [TMS-Linux](https://github.com/TM-Forge/TMS-Linux)
- [TMSystem](https://github.com/TM-Forge/TMSystem)

## สัญญาอนุญาต

GPL-3.0-or-later ดูรายละเอียดได้ที่ [LICENSE](LICENSE)
