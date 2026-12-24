/**
 * A Muse's own uploaded avatar, baked into the format the share-image renderer draws (src/og.ts): a 200x200 grid of
 * palette indices, quantized to the 48 colours the card's palette reserves, already drawn as a circle over the page
 * background. The renderer never decodes an arbitrary upload at request time: the bake happens once, when the picture
 * is stored (src/profile.ts), and is kept beside the image in muse_avatars (migration 0017).
 *
 * Decoding is the one place RAISE needs an image decoder, and the Worker has no image library. PNG goes through
 * src/png.ts (inflate + unfilter, no dependency); JPEG and WebP use two small pure-JavaScript decoders (jpeg-js and
 * @stacksjs/ts-webp), both MIT and without a dependency of their own. Anything that fails to decode - an interlaced
 * PNG, a damaged file, a picture too large for the Worker's memory - returns null and the card keeps the monogram.
 */
import * as jpeg from 'jpeg-js';
import { decode as decodeWebp, getWebpInfo, parseRiff } from '@stacksjs/ts-webp';
import { decodePng } from './png';

/** The image types an uploaded avatar can be (src/profile.ts, sniffImage). */
export type AvatarMime = 'image/png' | 'image/jpeg' | 'image/webp';

/** The avatar's size in the card. Must match `avatarD` in public/og/assets.bin (scripts/gen_og_assets.py). */
export const OG_AVATAR_SIZE = 200;
/** Colours the card's palette reserves for one avatar (scripts/gen_og_assets.py, AVATAR_COLORS). */
export const OG_AVATAR_COLORS = 128;
/**
 * The largest picture the bake will decode. A 256 KB file can describe an enormous canvas, and a decoded picture costs
 * four bytes a pixel: past this the bake gives up and the card keeps the monogram, rather than run the isolate out of
 * memory on somebody's upload.
 */
const MAX_PIXELS = 8_000_000;
/** The page background the circle is drawn over (#fcfcfc, --bg in public/style.css). */
const BG: [number, number, number] = [252, 252, 252];

/** A baked avatar, ready for the renderer: a 48-entry RGB palette and zlib-compressed palette indices. */
export interface BakedAvatar {
  /** OG_AVATAR_COLORS * 3 bytes: the avatar's own colours, in the order the indices use. */
  pal: Uint8Array;
  /** deflate of OG_AVATAR_SIZE * OG_AVATAR_SIZE palette indices. */
  idx: Uint8Array;
}

interface Bitmap { width: number; height: number; rgba: Uint8Array }

/**
 * The EXIF orientation of a picture (1-8), from the TIFF blob a JPEG's APP1 or a WebP's EXIF chunk carries, or 1 when
 * there is none. A phone photo is often stored sideways with a "rotate me" tag, and every browser and the site's own
 * <img> obey it: a card that ignored it would show the Muse lying down while the profile shows it upright.
 */
export function exifOrientation(tiff: Uint8Array | undefined | null): number {
  if (!tiff || tiff.length < 8) return 1;
  // The blob a decoder hands over may still carry the "Exif" marker or a length byte in front: find the TIFF header.
  let at = -1;
  for (let i = 0; i + 4 <= Math.min(tiff.length, 16); i++) {
    const ii = tiff[i] === 0x49 && tiff[i + 1] === 0x49 && tiff[i + 2] === 0x2a && tiff[i + 3] === 0;
    const mm = tiff[i] === 0x4d && tiff[i + 1] === 0x4d && tiff[i + 2] === 0 && tiff[i + 3] === 0x2a;
    if (ii || mm) { at = i; break; }
  }
  if (at < 0) return 1;
  const le = tiff[at] === 0x49;
  const u16 = (p: number) => (le ? tiff[p]! | (tiff[p + 1]! << 8) : (tiff[p]! << 8) | tiff[p + 1]!);
  const u32 = (p: number) => (le
    ? tiff[p]! | (tiff[p + 1]! << 8) | (tiff[p + 2]! << 16) | (tiff[p + 3]! << 24)
    : (tiff[p]! << 24) | (tiff[p + 1]! << 16) | (tiff[p + 2]! << 8) | tiff[p + 3]!) >>> 0;
  const ifd = at + u32(at + 4);
  if (ifd + 2 > tiff.length) return 1;
  const count = u16(ifd);
  for (let i = 0; i < count; i++) {
    const entry = ifd + 2 + i * 12;
    if (entry + 12 > tiff.length) break;
    if (u16(entry) === 0x0112) {
      const v = u16(entry + 8);
      return v >= 1 && v <= 8 ? v : 1;
    }
  }
  return 1;
}

/** The picture turned the way its orientation tag says, so what is baked is what the page shows. */
function orient(bm: Bitmap, o: number): Bitmap {
  if (o < 2 || o > 8) return bm;
  const { width: w, height: h, rgba } = bm;
  const swap = o >= 5;
  const outW = swap ? h : w, outH = swap ? w : h;
  const out = new Uint8Array(outW * outH * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let dx: number, dy: number;
      if (o === 2) { dx = w - 1 - x; dy = y; }
      else if (o === 3) { dx = w - 1 - x; dy = h - 1 - y; }
      else if (o === 4) { dx = x; dy = h - 1 - y; }
      else if (o === 5) { dx = y; dy = x; }
      else if (o === 6) { dx = h - 1 - y; dy = x; }
      else if (o === 7) { dx = h - 1 - y; dy = w - 1 - x; }
      else { dx = y; dy = w - 1 - x; }
      const at = (y * w + x) * 4, to = (dy * outW + dx) * 4;
      out[to] = rgba[at]!; out[to + 1] = rgba[at + 1]!; out[to + 2] = rgba[at + 2]!; out[to + 3] = rgba[at + 3]!;
    }
  }
  return { width: outW, height: outH, rgba: out };
}

/** The decoded picture, or null when this build cannot read it. */
export async function decodeAvatarImage(bytes: Uint8Array, mime: AvatarMime): Promise<Bitmap | null> {
  try {
    if (mime === 'image/png') {
      const p = await decodePng(bytes);
      return p ? { width: p.width, height: p.height, rgba: p.rgba } : null;
    }
    if (mime === 'image/jpeg') {
      // A 256 KB JPEG can still be enormous: cap the work rather than run the isolate out of memory.
      const d = jpeg.decode(bytes, { useTArray: true, maxResolutionInMP: MAX_PIXELS / 1e6, maxMemoryUsageInMB: 64 });
      return d && d.width && d.height ? orient({ width: d.width, height: d.height, rgba: d.data }, exifOrientation(d.exifBuffer)) : null;
    }
    if (mime === 'image/webp') {
      // The decoder allocates the whole picture: read the header first and refuse anything oversized.
      const info = getWebpInfo(parseRiff(bytes));
      if (!info || !info.width || !info.height || info.width * info.height > MAX_PIXELS) return null;
      const d = decodeWebp(bytes);
      if (!d || !d.width || !d.height) return null;
      const exif = parseRiff(bytes).find((c) => c.fourCC === 'EXIF');
      return orient({ width: d.width, height: d.height, rgba: d.data }, exifOrientation(exif?.data));
    }
  } catch {
    return null;
  }
  return null;
}

/**
 * Box-average downscale by a whole factor until neither side is longer than `maxSide`, premultiplied by alpha.
 *
 * The square resample below costs work per output pixel in proportion to how many source pixels that pixel covers, so
 * a 1x8 000 000 upload - eight megapixels, and allowed - would scan forty thousand rows for each of two hundred output
 * rows. One cheap pass first brings both sides down to a few hundred, and every later pass is bounded by the picture's
 * pixel count, not by its shape.
 */
function shrink(bm: Bitmap, maxSide: number): Bitmap {
  const f = Math.max(1, Math.ceil(Math.max(bm.width, bm.height) / maxSide));
  if (f === 1) return bm;
  const w = Math.max(1, Math.floor(bm.width / f)), h = Math.max(1, Math.floor(bm.height / f));
  const out = new Uint8Array(w * h * 4);
  for (let y = 0; y < h; y++) {
    const y0 = y * f, y1 = Math.min(bm.height, y0 + f);
    for (let x = 0; x < w; x++) {
      const x0 = x * f, x1 = Math.min(bm.width, x0 + f);
      let r = 0, g = 0, b = 0, a = 0, n = 0;
      for (let sy = y0; sy < y1; sy++) {
        for (let sx = x0; sx < x1; sx++) {
          const at = (sy * bm.width + sx) * 4;
          const al = bm.rgba[at + 3]! / 255;
          r += bm.rgba[at]! * al; g += bm.rgba[at + 1]! * al; b += bm.rgba[at + 2]! * al; a += al; n++;
        }
      }
      const o = (y * w + x) * 4;
      if (!n) continue;
      // r, g and b were accumulated premultiplied; the square resample below expects straight colour and premultiplies
      // again, so undo the alpha here or a translucent portrait comes out darkened with dark fringes.
      out[o] = a > 0 ? Math.round(r / a) : 0;
      out[o + 1] = a > 0 ? Math.round(g / a) : 0;
      out[o + 2] = a > 0 ? Math.round(b / a) : 0;
      out[o + 3] = Math.round((a / n) * 255);
    }
  }
  return { width: w, height: h, rgba: out };
}

/**
 * The picture as the profile shows it: a centred square crop of the shorter side, the way `object-fit: cover` draws it
 * in the site's circle. Without it a 400x200 upload would be squeezed into a square on its card while the page shows it
 * cropped, and the same Muse would look different in the two places.
 */
function cropSquare(bm: Bitmap): Bitmap {
  const side = Math.min(bm.width, bm.height);
  if (side === bm.width && side === bm.height) return bm;
  const x0 = Math.floor((bm.width - side) / 2), y0 = Math.floor((bm.height - side) / 2);
  const out = new Uint8Array(side * side * 4);
  for (let y = 0; y < side; y++) {
    const at = ((y + y0) * bm.width + x0) * 4;
    out.set(bm.rgba.subarray(at, at + side * 4), y * side * 4);
  }
  return { width: side, height: side, rgba: out };
}

/**
 * Box-average resample to a square, compositing over the page background: every source pixel is weighted by the area
 * it covers in the target pixel, and its alpha is carried through (premultiplied), so a cut-out PNG keeps clean edges.
 */
function square(bm: Bitmap, size: number): Uint8Array {
  const out = new Uint8Array(size * size * 3);
  const { width: sw, height: sh, rgba } = bm;
  const stepX = sw / size, stepY = sh / size;
  for (let y = 0; y < size; y++) {
    const sy0 = y * stepY, sy1 = sy0 + stepY;
    let iy0 = Math.floor(sy0), iy1 = Math.ceil(sy1);
    if (iy1 <= iy0) iy1 = iy0 + 1;
    iy0 = Math.max(0, iy0); iy1 = Math.min(sh, iy1);
    for (let x = 0; x < size; x++) {
      const sx0 = x * stepX, sx1 = sx0 + stepX;
      let ix0 = Math.floor(sx0), ix1 = Math.ceil(sx1);
      if (ix1 <= ix0) ix1 = ix0 + 1;
      ix0 = Math.max(0, ix0); ix1 = Math.min(sw, ix1);
      let r = 0, g = 0, b = 0, a = 0, wsum = 0;
      for (let sy = iy0; sy < iy1; sy++) {
        const wy = Math.min(sy1, sy + 1) - Math.max(sy0, sy);
        if (wy <= 0) continue;
        for (let sx = ix0; sx < ix1; sx++) {
          const wx = Math.min(sx1, sx + 1) - Math.max(sx0, sx);
          if (wx <= 0) continue;
          const w = wx * wy;
          const at = (sy * sw + sx) * 4;
          const al = rgba[at + 3]! / 255;
          r += rgba[at]! * al * w; g += rgba[at + 1]! * al * w; b += rgba[at + 2]! * al * w; a += al * w; wsum += w;
        }
      }
      const o = (y * size + x) * 3;
      if (!wsum) { out[o] = BG[0]; out[o + 1] = BG[1]; out[o + 2] = BG[2]; continue; }
      const alpha = a / wsum;
      out[o] = Math.round(r / wsum + (1 - alpha) * BG[0]);
      out[o + 1] = Math.round(g / wsum + (1 - alpha) * BG[1]);
      out[o + 2] = Math.round(b / wsum + (1 - alpha) * BG[2]);
    }
  }
  return out;
}

/** Draws the square as a circle: outside the radius the pixel becomes the page background, with a one-pixel soft edge. */
function circle(rgb: Uint8Array, size: number): Uint8Array {
  const out = rgb.slice();
  const c = size / 2, r = size / 2;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const d = Math.hypot(x + 0.5 - c, y + 0.5 - c) - r;
      const cov = d <= -0.5 ? 1 : d >= 0.5 ? 0 : 0.5 - d;
      if (cov >= 1) continue;
      const o = (y * size + x) * 3;
      for (let k = 0; k < 3; k++) out[o + k] = Math.round(rgb[o + k]! * cov + BG[k]! * (1 - cov));
    }
  }
  return out;
}

/**
 * Palette quantization: k-means over a 5-bit-per-channel histogram, seeded by farthest-point sampling.
 *
 * Median cut - what Pillow does for the portraits baked into the bundle - splits by pixel count, so a small, distinct
 * region (a pair of eyes on a plush face, a dark strap) is swallowed by the surrounding colour. Farthest-point seeding
 * keeps those colours: the seed set spreads over the whole colour space first, and the iterations then settle each
 * colour on its own cluster. Slot 0 is always the exact page background, so the circle's edge meets the card without a
 * seam, and a picture with a white background does not leak a pale square into it.
 */
function quantize(rgb: Uint8Array, colors: number): { pal: Uint8Array; idx: Uint8Array } {
  const isBg = (r: number, g: number, b: number) => r === BG[0] && g === BG[1] && b === BG[2];
  const bins = new Map<number, { n: number; r: number; g: number; b: number }>();
  for (let i = 0; i < rgb.length; i += 3) {
    const r = rgb[i]!, g = rgb[i + 1]!, b = rgb[i + 2]!;
    if (isBg(r, g, b)) continue;
    const key = ((r >> 3) << 10) | ((g >> 3) << 5) | (b >> 3);
    const v = bins.get(key);
    if (v) { v.n++; v.r += r; v.g += g; v.b += b; } else bins.set(key, { n: 1, r, g, b });
  }
  const keys = [...bins.keys()];
  const cnt = keys.map((k) => bins.get(k)!.n);
  const col = keys.map((k) => { const v = bins.get(k)!; return [v.r / v.n, v.g / v.n, v.b / v.n] as [number, number, number]; });
  const d2 = (a: number[] | [number, number, number], b: number[]) => (a[0]! - b[0]!) ** 2 + (a[1]! - b[1]!) ** 2 + (a[2]! - b[2]!) ** 2;

  const centers: [number, number, number][] = [];
  if (keys.length) {
    // Seed 1: the colour that covers the most pixels. Then the colour furthest from everything already seeded, weighted
    // by how many pixels it has, so a rare but unmistakable colour still wins a slot over a slightly different beige.
    let first = 0;
    for (let i = 1; i < cnt.length; i++) if (cnt[i]! > cnt[first]!) first = i;
    centers.push(col[first]!);
    const dist = col.map((c) => d2(c, centers[0]!));
    while (centers.length < colors) {
      let pick = -1, best = 0;
      for (let i = 0; i < col.length; i++) {
        const score = dist[i]! * Math.sqrt(cnt[i]!);
        if (score > best) { best = score; pick = i; }
      }
      if (pick < 0 || best <= 0) break;
      const c = col[pick]!;
      centers.push(c);
      for (let i = 0; i < col.length; i++) dist[i] = Math.min(dist[i]!, d2(col[i]!, c));
    }
    // A handful of Lloyd iterations: assign every colour to its nearest centre, then move each centre to the mean.
    const assign = new Int32Array(col.length).fill(-1);
    for (let iter = 0; iter < 6; iter++) {
      let moved = false;
      for (let i = 0; i < col.length; i++) {
        let best = 0, bestD = Infinity;
        for (let j = 0; j < centers.length; j++) { const d = d2(col[i]!, centers[j]!); if (d < bestD) { bestD = d; best = j; } }
        if (assign[i] !== best) { assign[i] = best; moved = true; }
      }
      const sums = centers.map(() => ({ n: 0, r: 0, g: 0, b: 0 }));
      for (let i = 0; i < col.length; i++) {
        const s = sums[assign[i]!]!;
        s.n += cnt[i]!; s.r += col[i]![0] * cnt[i]!; s.g += col[i]![1] * cnt[i]!; s.b += col[i]![2] * cnt[i]!;
      }
      sums.forEach((s, j) => { if (s.n) centers[j] = [s.r / s.n, s.g / s.n, s.b / s.n]; });
      if (!moved) break;
    }
  }

  const pal = new Uint8Array(OG_AVATAR_COLORS * 3);
  pal[0] = BG[0]; pal[1] = BG[1]; pal[2] = BG[2];
  centers.forEach((c, i) => {
    const slot = Math.min(i + 1, OG_AVATAR_COLORS - 1);
    pal[slot * 3] = Math.round(c[0]); pal[slot * 3 + 1] = Math.round(c[1]); pal[slot * 3 + 2] = Math.round(c[2]);
  });
  const lookup = new Map<number, number>();
  keys.forEach((k, i) => {
    let best = 0, bestD = Infinity;
    for (let j = 0; j < centers.length; j++) { const d = d2(col[i]!, centers[j]!); if (d < bestD) { bestD = d; best = j; } }
    lookup.set(k, Math.min(best + 1, OG_AVATAR_COLORS - 1));
  });
  const idx = new Uint8Array((rgb.length / 3) | 0);
  for (let i = 0, p = 0; i < rgb.length; i += 3, p++) {
    const r = rgb[i]!, g = rgb[i + 1]!, b = rgb[i + 2]!;
    if (isBg(r, g, b)) { idx[p] = 0; continue; }
    const key = ((r >> 3) << 10) | ((g >> 3) << 5) | (b >> 3);
    idx[p] = lookup.get(key) ?? 0;
  }
  return { pal, idx };
}

/** Bakes one uploaded picture into the card's avatar format, or null when it cannot be read. */
export async function bakeAvatar(bytes: Uint8Array, mime: AvatarMime): Promise<BakedAvatar | null> {
  const bm = await decodeAvatarImage(bytes, mime);
  if (!bm) return null;
  const { pal, idx } = quantize(circle(square(cropSquare(shrink(bm, OG_AVATAR_SIZE * 4)), OG_AVATAR_SIZE), OG_AVATAR_SIZE), OG_AVATAR_COLORS - 1);
  const z = new Uint8Array(await new Response(new Blob([idx]).stream().pipeThrough(new CompressionStream('deflate'))).arrayBuffer());
  return { pal, idx: z };
}

/** The renderer's view of a baked avatar: the palette as the asset bundle holds it, and the indices inflated. */
export async function openBakedAvatar(pal: Uint8Array, idx: Uint8Array): Promise<{ idx: Uint8Array; pal: number[] }> {
  const out = new Response(new Blob([idx]).stream().pipeThrough(new DecompressionStream('deflate')));
  return { idx: new Uint8Array(await out.arrayBuffer()), pal: Array.from(pal) };
}
