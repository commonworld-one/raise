/**
 * A minimal PNG reader, used by the share-image avatar baking (src/avatarog.ts) and by the tests that read a rendered
 * card back. The Worker has no image library: a PNG is inflate + unfilter + a colour-type switch, all of which the
 * runtime already gives us (DecompressionStream), so the only cost is this file.
 *
 * Supported: non-interlaced PNG, every colour type (grey, RGB, palette, grey+alpha, RGBA) at bit depths 1, 2, 4, 8
 * and 16, tRNS transparency and palette alpha. Interlaced (Adam7) images return null: the caller falls back to the
 * monogram circle rather than showing a broken picture.
 */

export interface PngImage {
  width: number;
  height: number;
  /** Straight (not premultiplied) RGBA, 8 bits per channel, row-major. */
  rgba: Uint8Array;
}

const SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const CHANNELS: Record<number, number> = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 };

const u32 = (b: Uint8Array, at: number) => ((b[at]! << 24) | (b[at + 1]! << 16) | (b[at + 2]! << 8) | b[at + 3]!) >>> 0;

/**
 * The decompressed image data of every IDAT chunk, concatenated, read up to `limit` bytes.
 *
 * The limit is the size the header promises - (stride + 1) bytes a scanline. A PNG whose IDAT inflates past it is not
 * the picture its header describes, and a small file can inflate to gigabytes: the stream is read in pieces and the
 * read stops at the limit, so an upload can never make the Worker hold more than the picture it claims to be.
 */
async function idat(bytes: Uint8Array, at: number, end: number, limit: number): Promise<Uint8Array | null> {
  const parts: Uint8Array[] = [];
  let p = at;
  while (p + 8 <= end) {
    const len = u32(bytes, p);
    const type = String.fromCharCode(bytes[p + 4]!, bytes[p + 5]!, bytes[p + 6]!, bytes[p + 7]!);
    if (type === 'IDAT') parts.push(bytes.subarray(p + 8, p + 8 + len));
    p += 12 + len;
  }
  const total = parts.reduce((n, s) => n + s.length, 0);
  const z = new Uint8Array(total);
  let o = 0;
  for (const s of parts) { z.set(s, o); o += s.length; }
  const reader = new Blob([z]).stream().pipeThrough(new DecompressionStream('deflate')).getReader();
  const out = new Uint8Array(limit);
  let n = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if (n + value.length > limit) { await reader.cancel(); return null; }
    out.set(value, n);
    n += value.length;
  }
  return n === limit ? out : null;
}

/** One scanline of the unfiltered stream, expanded to 8-bit RGBA. */
function expand(row: Uint8Array, w: number, depth: number, colorType: number, plte: Uint8Array, trns: Uint8Array, out: Uint8Array, at: number): void {
  // The i-th sample of the row at the file's own bit depth: what tRNS is compared against.
  const sample = (i: number): number => {
    if (depth === 8) return row[i]!;
    if (depth === 16) return (row[i * 2]! << 8) | row[i * 2 + 1]!;
    const perByte = 8 / depth;
    const b = row[Math.floor(i / perByte)]!;
    const shift = 8 - depth * ((i % perByte) + 1);
    return (b >> shift) & ((1 << depth) - 1);
  };
  // The same sample as an 8-bit channel value.
  const scale = (v: number) => (depth === 16 ? v >> 8 : depth === 8 ? v : Math.round((v * 255) / ((1 << depth) - 1)));
  // A tRNS key is always written 16 bits wide; an 8-bit image uses its low byte (PNG spec, 11.3.2.1).
  const key = (i: number) => (depth === 16 ? ((trns[i]! << 8) | trns[i + 1]!) : trns[i + 1] ?? 0);
  for (let x = 0; x < w; x++) {
    let r = 0, g = 0, b = 0, a = 255;
    if (colorType === 0) {
      r = g = b = scale(sample(x));
      if (trns.length >= 2 && sample(x) === key(0)) a = 0;
    } else if (colorType === 2) {
      r = scale(sample(x * 3)); g = scale(sample(x * 3 + 1)); b = scale(sample(x * 3 + 2));
      if (trns.length >= 6 && sample(x * 3) === key(0) && sample(x * 3 + 1) === key(2) && sample(x * 3 + 2) === key(4)) a = 0;
    } else if (colorType === 3) {
      const i = sample(x);
      r = plte[i * 3] ?? 0; g = plte[i * 3 + 1] ?? 0; b = plte[i * 3 + 2] ?? 0;
      if (i < trns.length) a = trns[i]!;
    } else if (colorType === 4) {
      r = g = b = scale(sample(x * 2)); a = scale(sample(x * 2 + 1));
    } else {
      r = scale(sample(x * 4)); g = scale(sample(x * 4 + 1)); b = scale(sample(x * 4 + 2)); a = scale(sample(x * 4 + 3));
    }
    out[at + x * 4] = r; out[at + x * 4 + 1] = g; out[at + x * 4 + 2] = b; out[at + x * 4 + 3] = a;
  }
}

/** Reads a PNG into straight RGBA, or null when it is not one this reader handles (interlaced, damaged, huge). */
export async function decodePng(bytes: Uint8Array): Promise<PngImage | null> {
  if (bytes.length < 8 || SIGNATURE.some((v, i) => bytes[i] !== v)) return null;
  let p = 8;
  let width = 0, height = 0, depth = 0, colorType = 0, interlace = 0;
  let plte: Uint8Array = new Uint8Array(0), trns: Uint8Array = new Uint8Array(0);
  while (p + 12 <= bytes.length) {
    const len = u32(bytes, p);
    const type = String.fromCharCode(bytes[p + 4]!, bytes[p + 5]!, bytes[p + 6]!, bytes[p + 7]!);
    const body = bytes.subarray(p + 8, p + 8 + len);
    if (type === 'IHDR') {
      width = u32(body, 0); height = u32(body, 4); depth = body[8]!; colorType = body[9]!; interlace = body[12]!;
    } else if (type === 'PLTE') plte = body;
    else if (type === 'tRNS') trns = body;
    else if (type === 'IDAT') break;
    p += 12 + len;
  }
  const channels = CHANNELS[colorType];
  if (!width || !height || !channels || interlace !== 0 || !depth) return null;
  if (![1, 2, 4, 8, 16].includes(depth)) return null;
  const bitsPerPixel = channels * depth;
  const stride = Math.ceil((width * bitsPerPixel) / 8);
  const bpp = Math.max(1, Math.ceil(bitsPerPixel / 8));
  // Working memory, not just pixels: the filtered rows, the unfiltered rows and the RGBA output are all held at once,
  // so a 16-bit picture costs twice what an 8-bit one does. A 4000x4000 16-bit RGBA PNG would want about 168 MiB in an
  // isolate that has 128: refuse it here and let the card keep the monogram.
  if ((stride + 1) * height + stride * height + width * height * 4 > 64 * 1024 * 1024) return null;
  const raw = await idat(bytes, 8, bytes.length, (stride + 1) * height);
  if (!raw) return null;
  const lines = new Uint8Array(stride * height);
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (stride + 1)]!;
    const src = raw.subarray(y * (stride + 1) + 1, y * (stride + 1) + 1 + stride);
    const cur = lines.subarray(y * stride, (y + 1) * stride);
    const prev = y ? lines.subarray((y - 1) * stride, y * stride) : null;
    for (let i = 0; i < stride; i++) {
      const a = i >= bpp ? cur[i - bpp]! : 0;
      const b = prev ? prev[i]! : 0;
      const c = prev && i >= bpp ? prev[i - bpp]! : 0;
      const x = src[i]!;
      cur[i] = filter === 0 ? x
        : filter === 1 ? (x + a) & 0xff
          : filter === 2 ? (x + b) & 0xff
            : filter === 3 ? (x + ((a + b) >> 1)) & 0xff
              : filter === 4 ? (x + paeth(a, b, c)) & 0xff
                : x;
    }
  }
  const rgba = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++) expand(lines.subarray(y * stride, (y + 1) * stride), width, depth, colorType, plte, trns, rgba, y * width * 4);
  return { width, height, rgba };
}

function paeth(a: number, b: number, c: number): number {
  const p = a + b - c;
  const pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c);
  return pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
}
