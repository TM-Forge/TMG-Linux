#!/usr/bin/env python3
"""Bake Kanit Medium (ASCII + Thai) into the pre-shaped runtime atlas."""
from __future__ import annotations
import argparse
import json
import shutil
import struct
import sys
import zlib
from pathlib import Path

import freetype
import uharfbuzz as hb

ROOT = Path(__file__).resolve().parent.parent
DEFAULT_FONT = ROOT / "public/fonts/kanit/Kanit-Medium.ttf"
DEFAULT_OUT = ROOT / "TME/tme/templates/web/_font"
DEFAULT_OFL = ROOT / "public/fonts/kanit/OFL.txt"
FONT_SIZE = 64
PADDING = 1


def charset():
    chars = [chr(c) for c in range(0x20, 0x7F)]
    chars += [chr(c) for c in range(0x0E01, 0x0E3B)]
    chars += [chr(c) for c in range(0x0E3F, 0x0E5C)]
    # unique in order
    seen = set(); out = []
    for ch in chars:
        if ch not in seen:
            seen.add(ch); out.append(ch)
    return out


def make_groups():
    chars = charset()
    groups = list(chars)
    bases = [chr(c) for c in range(0x0E01, 0x0E2F)]
    vowels = [chr(c) for c in range(0x0E30, 0x0E3B)]
    tones = [chr(c) for c in range(0x0E47, 0x0E4F)]
    for b in bases:
        groups.append(b)
        for v in vowels:
            groups.append(b + v)
        for t in tones:
            groups.append(b + t)
        for v in vowels:
            for t in tones:
                groups.append(b + v + t)
                groups.append(b + t + v)
    # de-dup
    return list(dict.fromkeys(groups))


def shape(font, text):
    buf = hb.Buffer()
    buf.add_str(text)
    buf.guess_segment_properties()
    buf.direction = "ltr"
    if any(0x0E00 <= ord(ch) <= 0x0E7F for ch in text):
        buf.script = "th"
        buf.language = "th"
    hb.shape(font, buf)
    return list(zip(buf.glyph_infos, buf.glyph_positions))


def pack_glyphs(glyphs, atlas_w=512, atlas_h=512):
    # glyphs: dict gid -> (mask bytes, w, h, left, top)
    order = sorted(glyphs.keys(), key=lambda g: (glyphs[g][2], g))
    x = PADDING; y = PADDING; row_h = 0
    places = {}
    for gid in order:
        _, w, h, _, _ = glyphs[gid]
        if w == 0 or h == 0:
            places[gid] = (0, 0)
            continue
        if x + w + PADDING * 2 > atlas_w:
            x = PADDING; y += row_h + PADDING * 2; row_h = 0
        if y + h + PADDING * 2 > atlas_h:
            return None
        places[gid] = (x + PADDING, y + PADDING)
        x += w + PADDING * 2
        row_h = max(row_h, h)
    return places


def make_png(width, height, pixels):
    raw = bytearray()
    for y in range(height):
        raw.append(0)
        raw.extend(pixels[y * width * 4:(y + 1) * width * 4])
    def chunk(tag, data):
        return struct.pack(">I", len(data)) + tag + data + struct.pack(">I", zlib.crc32(tag + data) & 0xffffffff)
    return (b"\x89PNG\r\n\x1a\n" +
            chunk(b"IHDR", struct.pack(">IIBBBBB", width, height, 8, 6, 0, 0, 0)) +
            chunk(b"IDAT", zlib.compress(bytes(raw), 9)) +
            chunk(b"IEND", b""))


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--font", default=str(DEFAULT_FONT))
    parser.add_argument("--out", default=str(DEFAULT_OUT))
    parser.add_argument("--ofl", default=str(DEFAULT_OFL))
    args = parser.parse_args()
    font_path = Path(args.font)
    out_dir = Path(args.out)
    if not font_path.exists():
        raise SystemExit(f"font not found: {font_path}")

    face_hb = hb.Face(hb.Blob.from_file_path(str(font_path)))
    font = hb.Font(face_hb)
    upem = face_hb.upem
    scale = FONT_SIZE / upem

    ft = freetype.Face(str(font_path))
    ft.set_pixel_sizes(0, FONT_SIZE)
    line_height = round((ft.size.ascender - ft.size.descender) / 64)
    baseline = round(ft.size.ascender / 64)

    groups = make_groups()
    shaped = {}
    used_gids = set()
    for text in groups:
        entries = []
        for info, pos in shape(font, text):
            gid = info.codepoint
            used_gids.add(gid)
            entries.append([
                int(gid),
                round(pos.x_advance * scale, 2),
                round(pos.x_offset * scale, 2),
                round(pos.y_offset * scale, 2),
            ])
        shaped[text] = entries

    # ASCII kerning pairs: only those where the first glyph advances differently
    # from the unkerned single character.
    single_adv = {}
    for c in charset():
        if ord(c) < 0x80:
            e = shaped.get(c)
            if e:
                single_adv[c] = e[0][1]
    ascii_chars = [c for c in charset() if ord(c) < 0x80]
    kerning_groups = 0
    for a in ascii_chars:
        for b in ascii_chars:
            pair = a + b
            if pair in shaped:
                continue
            entries = []
            for info, pos in shape(font, pair):
                gid = info.codepoint
                used_gids.add(gid)
                entries.append([int(gid), round(pos.x_advance * scale, 2),
                                round(pos.x_offset * scale, 2), round(pos.y_offset * scale, 2)])
            if entries and a in single_adv and entries[0][1] != single_adv[a]:
                shaped[pair] = entries
                kerning_groups += 1

    glyph_data = {}
    for gid in sorted(used_gids):
        ft.load_glyph(gid, freetype.FT_LOAD_RENDER | freetype.FT_LOAD_TARGET_NORMAL)
        slot = ft.glyph
        bitmap = slot.bitmap
        w, h = bitmap.width, bitmap.rows
        mask = bytes(bitmap.buffer) if w and h else b""
        glyph_data[gid] = (mask, w, h, slot.bitmap_left, slot.bitmap_top)

    atlas_w = atlas_h = 512
    places = pack_glyphs(glyph_data, atlas_w, atlas_h)
    if places is None:
        atlas_w = atlas_h = 1024
        places = pack_glyphs(glyph_data, atlas_w, atlas_h)
        if places is None:
            raise SystemExit("font atlas does not fit in 1024x1024")

    # Keep RGB white everywhere so linear/mipmap filtering never blends glyph
    # edges toward black through transparent texels.
    pixels = bytearray(b"\xff\xff\xff\x00") * (atlas_w * atlas_h)
    glyph_table = {}
    for gid, (mask, w, h, left, top) in glyph_data.items():
        ax, ay = places[gid]
        for row in range(h):
            for col in range(w):
                alpha = mask[row * w + col]
                if alpha:
                    idx = ((ay + row) * atlas_w + ax + col) * 4
                    pixels[idx + 3] = alpha
        glyph_table[str(gid)] = [ax, ay, w, h, left, top]

    out_dir.mkdir(parents=True, exist_ok=True)
    (out_dir / "kanit.png").write_bytes(make_png(atlas_w, atlas_h, pixels))
    js = {
        "size": FONT_SIZE,
        "lineHeight": line_height,
        "baseline": baseline,
        "atlasWidth": atlas_w,
        "atlasHeight": atlas_h,
        "glyphs": glyph_table,
        "groups": shaped,
    }
    (out_dir / "kanit.js").write_text(
        "export const TEMF_FONT = " + json.dumps(js, ensure_ascii=False, separators=(",", ":")) + ";\n",
        encoding="utf-8",
    )
    ofl = Path(args.ofl)
    if ofl.exists():
        shutil.copyfile(ofl, out_dir / "OFL.txt")
    else:
        raise SystemExit(f"OFL license not found: {ofl}")
    print(f"baked {len(shaped)} groups ({kerning_groups} ASCII kerning pairs), "
          f"{len(glyph_table)} glyphs, atlas {atlas_w}x{atlas_h}, line {line_height}, baseline {baseline}")


if __name__ == "__main__":
    main()
