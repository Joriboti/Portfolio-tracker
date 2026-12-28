// A ZIP file with its entries stored, not compressed: all a .docx needs, and
// the texts in ours are a few kilobytes.

const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});

export function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff;
  for (const b of bytes) c = CRC_TABLE[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

/** `files` in order; names and contents as UTF-8. */
export function zipFiles(files: { name: string; text: string }[]): Uint8Array {
  const enc = new TextEncoder();
  const parts: Uint8Array[] = [];
  const directory: Uint8Array[] = [];
  let offset = 0;

  // The fields both headers share. 0x0800 = names in UTF-8, 33 = 1 Jan 1980.
  const common = (view: DataView, at: number, data: Uint8Array, name: Uint8Array) => {
    view.setUint16(at, 20, true);
    view.setUint16(at + 2, 0x0800, true);
    view.setUint16(at + 8, 33, true);
    view.setUint32(at + 10, crc32(data), true);
    view.setUint32(at + 14, data.length, true);
    view.setUint32(at + 18, data.length, true);
    view.setUint16(at + 22, name.length, true);
  };

  for (const { name, text } of files) {
    const n = enc.encode(name);
    const data = enc.encode(text);

    const local = new Uint8Array(30 + n.length);
    const lv = new DataView(local.buffer);
    lv.setUint32(0, 0x04034b50, true);
    common(lv, 4, data, n);
    local.set(n, 30);

    const central = new Uint8Array(46 + n.length);
    const cv = new DataView(central.buffer);
    cv.setUint32(0, 0x02014b50, true);
    cv.setUint16(4, 20, true);
    common(cv, 6, data, n);
    cv.setUint32(42, offset, true);
    central.set(n, 46);

    parts.push(local, data);
    directory.push(central);
    offset += local.length + data.length;
  }

  const size = directory.reduce((s, d) => s + d.length, 0);
  const end = new Uint8Array(22);
  const ev = new DataView(end.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(8, files.length, true);
  ev.setUint16(10, files.length, true);
  ev.setUint32(12, size, true);
  ev.setUint32(16, offset, true);

  const out = new Uint8Array(offset + size + end.length);
  let at = 0;
  for (const p of [...parts, ...directory, end]) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}
