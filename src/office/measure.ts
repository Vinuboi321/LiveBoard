/* A picture's real kind and size, read from its first bytes. A tiny file can claim to be a picture tens of thousands of
   pixels across, which would fill the device's memory the moment it's opened, so size is checked before that. */
const MOST = 60_000_000; // pixels: past any phone's camera

/** Null when it isn't a kind every browser shows (old Windows drawings, TIFF), or is too big to open safely. */
export function measure(b: Uint8Array): { type: string; w: number; h: number } | null {
  const m = sniff(b);
  return m && m.w > 1 && m.h > 1 && m.w * m.h <= MOST ? m : null;
}
function sniff(b: Uint8Array): { type: string; w: number; h: number } | null {
  if (b.length < 30) return null;
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
  if (v.getUint32(0) === 0x89504e47) return { type: "image/png", w: v.getUint32(16), h: v.getUint32(20) };
  if (v.getUint32(0) === 0x47494638) return { type: "image/gif", w: v.getUint16(6, true), h: v.getUint16(8, true) };
  if (v.getUint16(0) === 0x424d) return { type: "image/bmp", w: Math.abs(v.getInt32(18, true)), h: Math.abs(v.getInt32(22, true)) };
  if (v.getUint32(0) === 0x52494646 && v.getUint32(8) === 0x57454250) {
    const kind = v.getUint32(12), n24 = (at: number) => b[at] | (b[at + 1] << 8) | (b[at + 2] << 16);
    if (kind === 0x56503858) return { type: "image/webp", w: n24(24) + 1, h: n24(27) + 1 };
    if (kind === 0x56503820) return { type: "image/webp", w: v.getUint16(26, true) & 0x3fff, h: v.getUint16(28, true) & 0x3fff };
    if (kind === 0x5650384c) { const x = v.getUint32(21, true); return { type: "image/webp", w: (x & 0x3fff) + 1, h: ((x >> 14) & 0x3fff) + 1 }; }
    return null;
  }
  if (v.getUint16(0) === 0xffd8) {
    for (let p = 2; p + 9 < b.length;) {
      if (b[p] !== 0xff) { p++; continue; }
      const k = b[p + 1];
      if (k === 0xff || k === 0x01 || (k >= 0xd0 && k <= 0xd8)) { p += k === 0xff ? 1 : 2; continue; }
      if (k >= 0xc0 && k <= 0xcf && k !== 0xc4 && k !== 0xc8 && k !== 0xcc) return { type: "image/jpeg", w: v.getUint16(p + 7), h: v.getUint16(p + 5) };
      p += 2 + v.getUint16(p + 2);
    }
  }
  return null;
}
