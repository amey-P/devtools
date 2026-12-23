#!/usr/bin/env -S uv run --script
# /// script
# dependencies = ["fonttools", "uharfbuzz"]
# ///
"""Writes ../widths.js from the Geist that Herdr ships inside its own binary.

    uv run --script herdr-beads/test/widths.py [path to Herdr's binary]

A mod can't measure text, so the widths and every kerning pair are written down.
Run it again when a Herdr update changes the font.
"""
import io, json, mmap, pathlib, struct, sys
import uharfbuzz as hb
from fontTools.ttLib import TTFont

APP = sys.argv[1] if len(sys.argv) > 1 else "/Applications/Herdr.app/Contents/MacOS/Herdr"
CHARS = [chr(c) for c in range(32, 127)] + list("…·—–‘’“”→×")


def fonts(path):
    """Every TrueType font embedded in a file."""
    with open(path, "rb") as f, mmap.mmap(f.fileno(), 0, access=mmap.ACCESS_READ) as m:
        at = -1
        while (at := m.find(b"\x00\x01\x00\x00", at + 1)) >= 0:
            n = struct.unpack(">H", m[at + 4:at + 6])[0]
            if not 8 <= n <= 30:
                continue
            rows = [struct.unpack(">4sIII", m[at + 12 + 16 * k:at + 28 + 16 * k]) for k in range(n)]
            if all(32 <= c < 127 for r in rows for c in r[0]) and any(r[0] == b"name" for r in rows):
                yield m[at:at + max(o + l for _, _, o, l in rows)]


def geist():
    for data in fonts(APP):
        name = TTFont(io.BytesIO(data))["name"]
        if name.getBestFamilyName() == "Geist" and name.getBestSubFamilyName() == "Regular":
            return data
    sys.exit("No Geist Regular in " + APP)


face = hb.Face(geist())
font = hb.Font(face)


def advance(text):
    buf = hb.Buffer()
    buf.add_str(text)
    buf.guess_segment_properties()
    hb.shape(font, buf)
    return sum(p.x_advance for p in buf.glyph_positions)


wide = {c: advance(c) for c in CHARS}
kern = {}
pairs = 0
for a in CHARS:
    rows = {}
    for b in CHARS:
        d = advance(a + b) - wide[a] - wide[b]
        if d:
            rows[d] = rows.get(d, "") + b
            pairs += 1
    if rows:
        kern[a] = [x for d, bs in sorted(rows.items()) for x in (d, bs)]

line = lambda v: json.dumps(v, ensure_ascii=False, separators=(",", ":"))
out = f"""// Written by test/widths.py from Herdr's own Geist Regular: don't edit.
// {len(wide)} glyphs and {pairs} kerning pairs, in units of 1/{face.upem} of the font size.
export const UPEM = {face.upem};
/** @type {{Record<string, number>}} */
export const ADVANCE = {line(wide)};
/** First letter, then the change and the letters after it that get it. @type {{Record<string, (number | string)[]>}} */
export const KERNING = {{
""" + "".join(f"  {line(a)}: {line(r)},\n" for a, r in kern.items()) + "};\n"
target = pathlib.Path(__file__).parent.parent / "widths.js"
target.write_text(out)
print(f"{target.name}: {len(out.encode())} bytes, {len(wide)} glyphs, {pairs} pairs")
