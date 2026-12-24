# TMG-Linux — Time Mini Game Studio

IDE สร้างเกมบนเว็บสำหรับภาษา TSL และเอนจิน TME

## ภาพรวม

TMG-Linux รวมเซิร์ฟเวอร์โปรเจกต์ Node.js กับหน้าเว็บ editor และหน้าต่างเดสก์ท็อปไว้ด้วยกัน มีระบบแก้โค้ด preview/hot reload จัดการโปรเจกต์ เครื่องมือ pixel/map/tileset profiler และการควบคุม Spotify หน้าต่างเปิดผ่าน shared TMA ที่ดึงจาก release ของ TMA-Linux

## ฟีเจอร์

- แก้โค้ด TSL พร้อม syntax highlighting, autocomplete และ diagnostics
- รันเกม TME พร้อม preview แบบเรียลไทม์และ hot reload
- สร้าง/เปิด/ตั้งค่าโปรเจกต์ มี file explorer และเทมเพลต TME/TSL ในตัว
- เครื่องมือ Pixel editor, Tile map และ Tileset
- Profiler วัด FPS, CPU, RAM, GPU และเวลาแยกตามฟังก์ชัน
- ควบคุม Spotify และตัวเล่นแบบฝัง
- ใช้ shared TMA และ Widevine sidecar เมื่อมี
- ทำงานที่ localhost พอร์ต `8652` (`TMG_PORT`)

## ความต้องการ

- Linux ที่มี Wayland session
- Node.js 18.17 ขึ้นไป
- GitHub Actions runner สำหรับ build หรือ release asset ของ TMA-Linux สำหรับ `./build.sh` ในเครื่อง

## วิธีรัน

```bash
./install.sh          # ติดตั้งไปที่ ~/TMWorks/tmg และแทนที่ของเดิมถ้ามีอยู่แล้ว
~/TMWorks/tmg/run-tmg.sh
```

ตัว launcher จะเริ่มเซิร์ฟเวอร์ Node รอ `/api/health` แล้วเปิดหน้าต่าง TMA ด้วย `--app-id TMG --open-url`

## build บน GitHub

workflow ของ GitHub Actions จะติดตั้ง Node.js ดึง release asset ล่าสุดของ TMA-Linux โดยอัตโนมัติ แพ็ก TMG รอบ runtime นั้น แล้ว สร้าง release ไม่มีการ build Chromium ใน repo นี้

- repository: `https://github.com/TM-Gamine/TMG-Linux`
- workflow: `.github/workflows/build-release.yml`
- trigger: `workflow_dispatch` หรือ push tag `v*`
- asset ที่ได้: `tmg-linux-<version>.tar.gz` พร้อม `.sha256`

ในเครื่องสามารถใช้ `./build.sh` ซึ่งจะดึง TMA จาก release ของ TMA-Linux เมื่อไม่มี staged TMA binary

## asset ของ release

`tmg-linux-<version>.tar.gz` มี bundle `tmg-<version>/` ที่รันได้ ประกอบด้วย TMA runtime, `tma-windows/` สำหรับ Export Windows, `server/`, `public/`, `tool/`, `TME/`, `TSL/`, launcher, ข้อมูล desktop และ `install.sh` สำหรับติดตั้งไปที่ `~/TMWorks/tmg`

ในแอปสามารถใช้เมนู **Export → Export Windows / Export Linux** เพื่อ build เกมแล้วแพ็กเป็นโฟลเดอร์และไฟล์ archive ไว้ใน `exports/` ของโปรเจกต์ โดยใช้ TMA runtime ที่ฝังมาในตัว TMG

## การตั้งค่า

| ตัวแปร | ค่าเริ่มต้น | คำอธิบาย |
|---|---|---|
| `TMG_PORT` | `8652` | พอร์ต HTTP ของเซิร์ฟเวอร์ TMG |
| `TMG_HOME` | `~/.tmg-studio` | ตำแหน่งเก็บข้อมูล TMG |
| `TMA_BIN` | release ที่ดึงมา | ระบุตำแหน่ง shared TMA binary เอง |
| `TMA_RELEASE_TAG` | `latest` | tag ของ TMA-Linux ที่จะดึง |

## repo ที่เกี่ยวข้อง

- [TMA-Linux](https://github.com/TM-Gamine/TMA-Linux)
- [TMA-Windows](https://github.com/TM-Gamine/TMA-Windows)
- [TMB-Linux](https://github.com/TM-Gamine/TMB-Linux)
- [TML-Linux](https://github.com/TM-Gamine/TML-Linux)
- [TMS-Linux](https://github.com/TM-Gamine/TMS-Linux)
- [TMSystem](https://github.com/TM-Gamine/TMSystem)

## สัญญาอนุญาต

GPL-3.0-or-later ดูรายละเอียดได้ที่ [LICENSE](LICENSE)
