#!/usr/bin/env python3
"""Builds public/og/assets.bin: the data the Worker needs to draw per-object share images (src/og.ts).

Same idea as Commonworld's platform/scripts/gen_og_assets.py: the Worker has no font engine and no image library, and
adding one (satori/resvg WASM) would cost megabytes and CPU. So everything that needs a font or a rasterizer happens
here, once, with Pillow:

  * the static background of a 1200x630 card (page colour, the Muse RAISE brand line, the host name, the footer
    slogan, the avatar ring), quantized to a small palette and stored as zlib-compressed palette indices, one variant
    per host (raise.commonworld.one and raise-demo.commonworld.one);
  * anti-aliased glyph masks (16 levels) of Manrope and DM Sans for the text the Worker draws: the kind badge, the
    category chip, the title, the counters, the byline and the footer URL;
  * the Muse avatars in public/avatars/*.png, quantized to 48 colours each and already drawn as a circle.

The Worker (src/og.ts) copies glyph masks into a palette-index buffer, pastes the avatar, fills the palette and encodes
a palette PNG with the runtime's CompressionStream: a few ms of CPU, no dependency, no binding.

Fonts: Manrope and DM Sans variable TTFs from google/fonts (SIL OFL 1.1), the two families the site itself uses.
Pass their folder as FONT_DIR (or set it to the folder holding Manrope.ttf and DMSans.ttf).

Run from the repo root after changing a layout constant, the palette or the character set:
    FONT_DIR=/tmp/fonts python3 scripts/gen_og_assets.py
"""
import json
import os
import struct
import sys
import zlib

from PIL import Image, ImageDraw, ImageFont

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(ROOT, 'public', 'og', 'assets.bin')
FONT_DIR = os.environ.get('FONT_DIR', os.path.join(ROOT, '.fonts'))

W, H = 1200, 630
# RAISE light tokens, verbatim from public/style.css (:root).
BG, INK, MUTE, LINE, SURFACE, CARD = '#fcfcfc', '#24292c', '#72787d', '#e6e8eb', '#f5f6f8', '#ffffff'
T_RAISE_BG, T_RAISE = '#e3ebfb', '#476a9f'
T_REP_BG, T_REP = '#e8e1f9', '#786294'
T_Q_BG, T_Q = '#ebe7e4', '#5b6470'
ACC, OK = '#0866df', '#427255'

# Palette layout: static colours first, then one ramp per (background, colour) pair the text sits on, then the slots the
# avatar's own colours are copied into at render time (each avatar is quantized to that many colours), then the solids.
# A photo-like avatar needs far more colours than a flat portrait: 48 turned the plush ones into speckle, so the ramps
# carry 8 antialiasing levels each instead of 16 and the avatar gets 128 slots - 112 more colours, at a text edge that
# is one level coarser on a 64px headline.
BG_COLORS = 32
RAMP_LEVELS = 8
RAMP_BASE = {
    'ink': 32, 'mute': 40, 'acc': 48, 'ok': 56,
    'raise': 64, 'rep': 72, 'q': 80, 'inkChip': 88, 'inkCard': 96, 'edge': 104,
}
AVATAR_BASE, AVATAR_COLORS = 112, 128
PALETTE_SIZE = 256
# Solid colours the Worker paints with (chip fills, rules): the last 16 palette slots, same index on every host.
SOLIDS = ['#e3ebfb', '#e8e1f9', '#ebe7e4', '#e6e8eb', '#f5f6f8', '#ffffff', '#fcfcfc', '#24292c',
          '#427255', '#0866df', '#476a9f', '#786294', '#5b6470', '#72787d', '#dceee4', '#ffffff']
SOLID_BASE = 240
S = {name: SOLID_BASE + i for i, name in enumerate(
    ['raiseBg', 'repBg', 'qBg', 'line', 'surface', 'card', 'pageBg', 'ink', 'ok', 'acc', 'raiseInk', 'repInk', 'qInk', 'mute', 'liveBg', 'white'])}

# (ramp name, background colour the text sits on, text colour)
RAMPS = [
    ('ink', BG, INK), ('mute', BG, MUTE), ('acc', BG, ACC), ('ok', BG, OK),
    ('raise', T_RAISE_BG, T_RAISE), ('rep', T_REP_BG, T_REP), ('q', T_Q_BG, T_Q),
    ('inkChip', T_RAISE_BG, INK), ('inkCard', CARD, INK),
    # One shared ramp for the antialiased edge of the chips and the monogram circle: the three chip colours are all
    # within a few RGB units of each other against the page, so a single blend is indistinguishable at the edge.
    ('edge', BG, T_REP_BG),
]

# ---------------------------------------------------------------- layout constants (shared with src/og.ts)
L = {
    'w': W, 'h': H,
    'pad': 72,                      # left/right margin of the content column
    'brandX': 72, 'brandBaseline': 96,
    'badgeX': 72, 'badgeTop': 180, 'badgeH': 46, 'badgePadX': 18, 'badgeGap': 12,
    'titleX': 72, 'titleTop': 296, 'titleLine': 70, 'titleMaxW': 720, 'titleMaxLines': 3,
    'metaGap': 62, 'bylineGap': 44, 'footBaseline': 590,
    'avatarX': 858, 'avatarY': 180, 'avatarD': 200,
    'chipRadius': 23,
}

# ---------------------------------------------------------------- character set
def cps(*ranges):
    out = []
    for a, b in ranges:
        out += list(range(a, b + 1))
    return out


# Latin (ASCII, Latin-1, Latin Extended-A), Cyrillic, and the punctuation titles actually use. Anything else (emoji,
# CJK, ...) is left out of the image by the Worker; the page title itself is unchanged.
CHARSET = cps((0x20, 0x7E), (0xA0, 0x17F), (0x400, 0x45F)) + [
    0x2013, 0x2014, 0x2018, 0x2019, 0x201A, 0x201C, 0x201D, 0x2020, 0x2021, 0x2026, 0x2039, 0x203A,
    0x20AC, 0x2116, 0x2122, 0x2192, 0x00AB, 0x00BB,
]

# name -> (font file, size, weight axes, letter spacing)
FONTS = {
    'title': ('Manrope.ttf', 64, [700], 0),
    'badge': ('Manrope.ttf', 24, [700], 0),
    'chip': ('DMSans.ttf', 22, [14, 600], 0),
    'meta': ('DMSans.ttf', 26, [14, 600], 0),
    'byline': ('DMSans.ttf', 28, [14, 500], 0),
    'url': ('DMSans.ttf', 22, [14, 500], 0),
}


def find(name):
    p = os.path.join(FONT_DIR, name)
    if not os.path.exists(p):
        sys.exit(f'gen_og_assets: {name} not found in {FONT_DIR} (set FONT_DIR to the folder with Manrope.ttf and DMSans.ttf)')
    return p


def rgb(hexs):
    return tuple(int(hexs[i:i + 2], 16) for i in (1, 3, 5))


def font(spec, size=None):
    name, sz, axes, _ = spec
    f = ImageFont.truetype(find(name), size or sz)
    try:
        f.set_variation_by_axes(axes)
    except Exception:
        pass
    return f


def palette():
    # Slots 0..31 hold the host's background palette (filled at render time), 192..239 the avatar's colours.
    pal = [(0, 0, 0)] * PALETTE_SIZE
    for i, c in enumerate(SOLIDS):
        pal[SOLID_BASE + i] = rgb(c)
    for name, bg, fg in RAMPS:
        a, b = rgb(bg), rgb(fg)
        base = RAMP_BASE[name]
        for lv in range(RAMP_LEVELS):
            t = lv / (RAMP_LEVELS - 1)
            pal[base + lv] = tuple(round(a[i] + (b[i] - a[i]) * t) for i in range(3))
    return pal


# ---------------------------------------------------------------- background
def draw_text(dr, xy, text, f, fill, anchor='ls', spacing=0):
    if not spacing:
        dr.text(xy, text, font=f, fill=fill, anchor=anchor)
        return
    x, y = xy
    for ch in text:
        dr.text((x, y), ch, font=f, fill=fill, anchor=anchor)
        x += f.getlength(ch) + spacing


def background(host):
    im = Image.new('RGB', (W, H), rgb(BG))
    dr = ImageDraw.Draw(im)
    brand = font(FONTS['title'], 40)
    dr.text((L['brandX'], L['brandBaseline']), 'Muse', font=brand, fill=rgb(INK), anchor='ls')
    bx = L['brandX'] + brand.getlength('Muse') + 16
    dr.line((bx, 64, bx, 100), fill=rgb(LINE), width=2)
    draw_text(dr, (bx + 20, L['brandBaseline'] - 6), 'RAISE', font(FONTS['chip'], 20), rgb(INK), spacing=5)
    dr.text((W - L['pad'], L['brandBaseline'] - 8), host, font=font(FONTS['url'], 24), fill=rgb(MUTE), anchor='rs')
    dr.text((L['pad'], L['footBaseline']), 'Missing a feature? RAISE it!', font=font(FONTS['byline'], 26), fill=rgb(MUTE), anchor='ls')
    # The avatar sits at a fixed place (L.avatarX/Y, L.avatarD); its own circle is the only edge, so nothing is drawn here.
    # Quantize: the background is flat colour plus a little text, so a small palette is exact.
    q = im.quantize(colors=32, method=Image.MEDIANCUT, dither=Image.Dither.NONE)
    idx = q.tobytes()
    pal = q.getpalette()[:96]
    return idx, pal


# ---------------------------------------------------------------- glyphs
def glyphs(f, charset, spacing=0):
    ascent, descent = f.getmetrics()
    out, data = [], bytearray()
    pad = 3
    for cp in charset:
        ch = chr(cp)
        try:
            adv = f.getlength(ch) + spacing
        except Exception:
            continue
        cw = max(1, int(round(adv)) + 2 * pad)
        chh = ascent + abs(descent) + 2 * pad
        img = Image.new('L', (cw, chh), 0)
        ImageDraw.Draw(img).text((pad, pad + ascent), ch, font=f, fill=255, anchor='ls')
        bbox = img.getbbox()
        if not bbox:
            out.append([cp, round(adv * 64), 0, 0, 0, 0, 0])
            continue
        x0, y0, x1, y1 = bbox
        w, h = x1 - x0, y1 - y0
        crop = img.crop((x0, y0, x1, y1))
        levels = bytearray(w * h)
        for i, a in enumerate(crop.tobytes()):
            if a:
                levels[i] = 1 + (a * 14) // 255  # 1..15, 0 stays transparent
        out.append([cp, round(adv * 64), int(x0 - pad), int(y0 - pad - ascent), int(w), int(h), len(data)])
        data += levels
    return out, bytes(data), ascent, descent


# ---------------------------------------------------------------- avatars
def avatars():
    out = {}
    folder = os.path.join(ROOT, 'public', 'avatars')
    d = L['avatarD']
    for fn in sorted(os.listdir(folder)):
        if not fn.endswith('.png'):
            continue
        slug = fn[:-4]
        src = Image.open(os.path.join(folder, fn)).convert('RGBA').resize((d, d), Image.LANCZOS)
        base = Image.new('RGBA', (d, d), rgb(BG) + (255,))
        base.alpha_composite(src)
        mask = Image.new('L', (d * 4, d * 4), 0)
        ImageDraw.Draw(mask).ellipse((0, 0, d * 4 - 1, d * 4 - 1), fill=255)
        base.putalpha(mask.resize((d, d), Image.LANCZOS))
        flat = Image.new('RGB', (d, d), rgb(BG))
        flat.paste(base, (0, 0), base)
        q = flat.quantize(colors=AVATAR_COLORS, method=Image.MEDIANCUT, dither=Image.Dither.NONE)
        pal = q.getpalette()[:AVATAR_COLORS * 3]
        out[slug] = {'pal': pal, 'idx': q.tobytes()}
    return out


# ---------------------------------------------------------------- main
def main():
    palette()  # validates the palette layout (raises on a bad hex)
    blob = bytearray()

    def put(data, raw_len):
        off = len(blob)
        z = zlib.compress(data, 9)
        blob.extend(z)
        return {'off': off, 'len': len(z), 'raw': raw_len}

    head = {'layout': L, 'palette': ['#%02x%02x%02x' % c for c in palette()], 'rampBase': RAMP_BASE,
            'avatarBase': AVATAR_BASE, 'avatarColors': AVATAR_COLORS, 'solidBase': SOLID_BASE,
            'solidNames': ['raiseBg', 'repBg', 'qBg', 'line', 'surface', 'card', 'pageBg', 'ink', 'ok', 'acc',
                           'raiseInk', 'repInk', 'qInk', 'mute', 'liveBg', 'white']}

    head['bgs'] = {}
    for host, label in (('raise.commonworld.one', 'prod'), ('raise-demo.commonworld.one', 'demo')):
        idx, pal = background(host)
        head['bgs'][label] = {**put(idx, len(idx)), 'pal': pal}

    head['fonts'] = {}
    for name, spec in FONTS.items():
        f = font(spec)
        g, data, ascent, descent = glyphs(f, CHARSET, spec[3])
        head['fonts'][name] = {'size': spec[1], 'ascent': ascent, 'descent': descent, 'glyphs': g, **put(data, len(data))}

    head['avatars'] = {}
    for slug, a in avatars().items():
        head['avatars'][slug] = {**put(a['idx'], len(a['idx'])), 'pal': a['pal'],
                                 'x': L['avatarX'], 'y': L['avatarY'], 'd': L['avatarD']}

    header = json.dumps(head, separators=(',', ':')).encode()
    os.makedirs(os.path.dirname(OUT), exist_ok=True)
    with open(OUT, 'wb') as fh:
        fh.write(b'RAISEOG\x01' + struct.pack('<I', len(header)) + header + bytes(blob))
    print(f'wrote {OUT}: {os.path.getsize(OUT)} bytes (header {len(header)}, blob {len(blob)})')
    print('fonts:', ', '.join(f'{k}={len(v["glyphs"])} glyphs' for k, v in head['fonts'].items()))
    print('avatars:', ', '.join(head['avatars']))


if __name__ == '__main__':
    main()
