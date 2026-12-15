// Zip files for the data sets (web/README.md, "Data sets"): a data set downloads as a zip of its 20 database files,
// and a zip that holds one or more data sets uploads. Deflate through the browser's CompressionStream; no library.
// The format: PKWARE APPNOTE 6.3 (local headers, central directory, end record); no Zip64, so each file and the zip
// stay under 4 GB, which a data set does by far.
// An error a player may see keeps its English message and has key (the English with {placeholders}) and vars: the page
// shows it translated (i18n.js, which this module never imports: the server imports it too).

import { pieceStream } from './disk.js';

// How much of a packed file (deflate, gzip) is read at a time while it is unpacked: deflate can unpack a piece to about
// a thousand times its size at once.
export const PACKED_PIECE = 64 << 10;
const TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; }
  return t;
})();

export function crc32(bytes) {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) c = TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

const through = async (bytes, stream) => new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(stream)).arrayBuffer());
const utf8 = new TextEncoder(), fromUtf8 = new TextDecoder();

// A zip of the files: [{ name (with folders, '/'), data: Uint8Array }]. Each file deflated, or stored when deflate
// does not make it smaller. date: the file time for every entry.
export async function writeZip(files, date = new Date()) {
  const dosTime = (date.getHours() << 11) | (date.getMinutes() << 5) | (date.getSeconds() >> 1);
  const dosDate = ((date.getFullYear() - 1980) << 9) | ((date.getMonth() + 1) << 5) | date.getDate();
  const parts = [], central = [];
  let at = 0;
  for (const f of files) {
    const name = utf8.encode(f.name), crc = crc32(f.data);
    let data = await through(f.data, new CompressionStream('deflate-raw')), method = 8;
    if (data.length >= f.data.length) { data = f.data; method = 0; }
    const local = new Uint8Array(30 + name.length), lv = new DataView(local.buffer);
    lv.setUint32(0, 0x04034b50, true); lv.setUint16(4, 20, true); lv.setUint16(6, 0x0800, true); lv.setUint16(8, method, true);
    lv.setUint16(10, dosTime, true); lv.setUint16(12, dosDate, true); lv.setUint32(14, crc, true);
    lv.setUint32(18, data.length, true); lv.setUint32(22, f.data.length, true); lv.setUint16(26, name.length, true);
    local.set(name, 30);
    const c = new Uint8Array(46 + name.length), cv = new DataView(c.buffer);
    cv.setUint32(0, 0x02014b50, true); cv.setUint16(4, 20, true); cv.setUint16(6, 20, true); cv.setUint16(8, 0x0800, true);
    cv.setUint16(10, method, true); cv.setUint16(12, dosTime, true); cv.setUint16(14, dosDate, true); cv.setUint32(16, crc, true);
    cv.setUint32(20, data.length, true); cv.setUint32(24, f.data.length, true); cv.setUint16(28, name.length, true);
    cv.setUint32(42, at, true);
    c.set(name, 46);
    parts.push(local, data);
    central.push(c);
    at += local.length + data.length;
  }
  const size = central.reduce((a, c) => a + c.length, 0);
  const end = new Uint8Array(22), ev = new DataView(end.buffer);
  ev.setUint32(0, 0x06054b50, true); ev.setUint16(8, files.length, true); ev.setUint16(10, files.length, true);
  ev.setUint32(12, size, true); ev.setUint32(16, at, true);
  const out = new Uint8Array(at + size + 22);
  let o = 0;
  for (const p of [...parts, ...central, end]) { out.set(p, o); o += p.length; }
  return out;
}

// The CRC-32 of a Blob, read a chunk at a time (a file of the vault: on disk, never all in memory). onBytes(n) after each.
export async function crc32Blob(blob, onBytes = () => {}) {
  let c = 0xffffffff;
  const reader = blob.stream().getReader();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    for (let i = 0; i < value.length; i++) c = TABLE[(c ^ value[i]) & 0xff] ^ (c >>> 8);
    onBytes(value.length);
  }
  return (c ^ 0xffffffff) >>> 0;
}

// A zip of the files [{ name, blob }] made of the Blobs themselves, each stored as it is: the browser writes it from the
// Blobs (from disk for the vault's), so a backup of every save needs no memory of its size. Up to 4 GB (no zip64).
export async function zipOfBlobs(files, { date = new Date(), onBytes = () => {} } = {}) {
  const dosTime = (date.getHours() << 11) | (date.getMinutes() << 5) | (date.getSeconds() >> 1);
  const dosDate = ((date.getFullYear() - 1980) << 9) | ((date.getMonth() + 1) << 5) | date.getDate();
  const parts = [], central = [];
  let at = 0;
  for (const f of files) {
    const name = utf8.encode(f.name), size = f.blob.size;
    if (at + 30 + name.length + size > 0xffffffff || files.length > 0xffff) throw Object.assign(new Error('more than 4 GB or 65,535 files: download fewer at once'), { key: 'more than 4 GB or 65,535 files: download fewer at once' });
    const crc = await crc32Blob(f.blob, onBytes);
    const local = new Uint8Array(30 + name.length), lv = new DataView(local.buffer);
    lv.setUint32(0, 0x04034b50, true); lv.setUint16(4, 20, true); lv.setUint16(6, 0x0800, true); lv.setUint16(8, 0, true);
    lv.setUint16(10, dosTime, true); lv.setUint16(12, dosDate, true); lv.setUint32(14, crc, true);
    lv.setUint32(18, size, true); lv.setUint32(22, size, true); lv.setUint16(26, name.length, true);
    local.set(name, 30);
    const c = new Uint8Array(46 + name.length), cv = new DataView(c.buffer);
    cv.setUint32(0, 0x02014b50, true); cv.setUint16(4, 20, true); cv.setUint16(6, 20, true); cv.setUint16(8, 0x0800, true);
    cv.setUint16(10, 0, true); cv.setUint16(12, dosTime, true); cv.setUint16(14, dosDate, true); cv.setUint32(16, crc, true);
    cv.setUint32(20, size, true); cv.setUint32(24, size, true); cv.setUint16(28, name.length, true);
    cv.setUint32(42, at, true);
    c.set(name, 46);
    parts.push(local, f.blob);
    central.push(c);
    at += local.length + size;
  }
  const csize = central.reduce((a, c) => a + c.length, 0);
  const end = new Uint8Array(22), ev = new DataView(end.buffer);
  ev.setUint32(0, 0x06054b50, true); ev.setUint16(8, files.length, true); ev.setUint16(10, files.length, true);
  ev.setUint32(12, csize, true); ev.setUint32(16, at, true);
  return new Blob([...parts, ...central, end], { type: 'application/zip' });
}

// The entries of a zip: [{ name, size, method, compressed, offset }] from its central directory. Throws on a file that
// is not a zip of this kind.
export function zipEntries(zip) {
  const dv = new DataView(zip.buffer, zip.byteOffset, zip.byteLength);
  let e = -1;
  for (let i = zip.length - 22; i >= Math.max(0, zip.length - 22 - 0xffff); i--) if (dv.getUint32(i, true) === 0x06054b50) { e = i; break; }
  if (e < 0) throw Object.assign(new Error('it is not a zip file'), { key: 'it is not a zip file' });
  const count = dv.getUint16(e + 10, true), start = dv.getUint32(e + 16, true);
  if (count === 0xffff || start === 0xffffffff) throw Object.assign(new Error('the zip is in the Zip64 format, which this page does not read'), { key: 'the zip is in the Zip64 format, which this page does not read' });
  const out = [];
  let p = start;
  for (let k = 0; k < count; k++) {
    if (p + 46 > zip.length || dv.getUint32(p, true) !== 0x02014b50) throw Object.assign(new Error('the zip is damaged'), { key: 'the zip is damaged' });
    const flags = dv.getUint16(p + 8, true), method = dv.getUint16(p + 10, true);
    const compressed = dv.getUint32(p + 20, true), size = dv.getUint32(p + 24, true);
    const n = dv.getUint16(p + 28, true), x = dv.getUint16(p + 30, true), c = dv.getUint16(p + 32, true);
    const name = fromUtf8.decode(zip.subarray(p + 46, p + 46 + n));
    if (flags & 1) throw Object.assign(new Error(`${name} is encrypted`), { key: '{name} is encrypted', vars: { name } });
    out.push({ name, size, method, compressed, crc: dv.getUint32(p + 16, true), offset: dv.getUint32(p + 42, true) });
    p += 46 + n + x + c;
  }
  return out;
}

// The bytes of one entry.
export async function zipRead(zip, entry) {
  const dv = new DataView(zip.buffer, zip.byteOffset, zip.byteLength), o = entry.offset;
  if (dv.getUint32(o, true) !== 0x04034b50) throw Object.assign(new Error(`${entry.name}: the zip is damaged`), { key: '{name}: the zip is damaged', vars: { name: entry.name } });
  const from = o + 30 + dv.getUint16(o + 26, true) + dv.getUint16(o + 28, true);
  const raw = zip.subarray(from, from + entry.compressed);
  let data;
  if (entry.method === 0) data = raw.slice();
  else if (entry.method === 8) {
    try { data = await through(raw, new DecompressionStream('deflate-raw')); }
    catch { throw Object.assign(new Error(`${entry.name} is damaged: it does not unpack`), { key: '{name} is damaged: it does not unpack', vars: { name: entry.name } }); }
  }
  else throw Object.assign(new Error(`${entry.name} is packed in a way this page does not read (method ${entry.method})`),
    { key: '{name} is packed in a way this page does not read (method {method})', vars: { name: entry.name, method: entry.method } });
  if (data.length !== entry.size) throw Object.assign(new Error(`${entry.name}: ${data.length} of ${entry.size} bytes`), { key: '{name}: {got} of {size} bytes', vars: { name: entry.name, got: data.length, size: entry.size } });
  if (crc32(data) !== entry.crc) throw Object.assign(new Error(`${entry.name} is damaged: its checksum does not match`), { key: '{name} is damaged: its checksum does not match', vars: { name: entry.name } });
  return data;
}

// A zip read as a Blob (an upload to Saved games: a save zipped by another site, or a part of Download all, up to 4 GB):
// its central directory from the end of the file, and each entry as a Blob of its own, so neither the zip nor a save is
// in memory whole. The entries: [{ name, size, method, compressed, crc, offset }].
export async function zipBlobEntries(blob) {
  const tailFrom = Math.max(0, blob.size - 22 - 0xffff);
  const tail = new Uint8Array(await blob.slice(tailFrom).arrayBuffer()), tv = new DataView(tail.buffer);
  let e = -1;
  for (let i = tail.length - 22; i >= 0; i--) if (tv.getUint32(i, true) === 0x06054b50) { e = i; break; }
  if (e < 0) throw Object.assign(new Error('it is not a zip file'), { key: 'it is not a zip file' });
  const count = tv.getUint16(e + 10, true), dirSize = tv.getUint32(e + 12, true), start = tv.getUint32(e + 16, true);
  if (count === 0xffff || start === 0xffffffff) throw Object.assign(new Error('the zip is in the Zip64 format, which this page does not read'), { key: 'the zip is in the Zip64 format, which this page does not read' });
  const dir = new Uint8Array(await blob.slice(start, start + dirSize).arrayBuffer()), dv = new DataView(dir.buffer);
  const out = [];
  let p = 0;
  for (let k = 0; k < count; k++) {
    if (p + 46 > dir.length || dv.getUint32(p, true) !== 0x02014b50) throw Object.assign(new Error('the zip is damaged'), { key: 'the zip is damaged' });
    const flags = dv.getUint16(p + 8, true), method = dv.getUint16(p + 10, true);
    const n = dv.getUint16(p + 28, true), x = dv.getUint16(p + 30, true), c = dv.getUint16(p + 32, true);
    const name = fromUtf8.decode(dir.subarray(p + 46, p + 46 + n));
    if (flags & 1) throw Object.assign(new Error(`${name} is encrypted`), { key: '{name} is encrypted', vars: { name } });
    out.push({ name, method, crc: dv.getUint32(p + 16, true), compressed: dv.getUint32(p + 20, true), size: dv.getUint32(p + 24, true),
      offset: dv.getUint32(p + 42, true) });
    p += 46 + n + x + c;
  }
  return out;
}

// One entry of a zip Blob as a Blob: a stored one is a slice of the zip, a deflated one unpacked as a stream (the browser
// keeps a large Blob on disk). Its size and CRC-32 are checked.
// The entry's bytes as they are stored in the zip (a slice of the Blob, nothing read but its local header).
async function storedPart(blob, entry) {
  const head = new DataView(await blob.slice(entry.offset, entry.offset + 30).arrayBuffer());
  if (head.byteLength < 30 || head.getUint32(0, true) !== 0x04034b50) throw Object.assign(new Error(`${entry.name}: the zip is damaged`), { key: '{name}: the zip is damaged', vars: { name: entry.name } });
  const from = entry.offset + 30 + head.getUint16(26, true) + head.getUint16(28, true);
  return blob.slice(from, from + entry.compressed);
}

export async function zipBlobEntry(blob, entry) {
  const raw = await storedPart(blob, entry);
  let data;
  if (entry.method === 0) data = raw;
  else if (entry.method === 8) {
    try { data = await new Response(raw.stream().pipeThrough(new DecompressionStream('deflate-raw'))).blob(); }
    catch { throw Object.assign(new Error(`${entry.name} is damaged: it does not unpack`), { key: '{name} is damaged: it does not unpack', vars: { name: entry.name } }); }
  } else throw Object.assign(new Error(`${entry.name} is packed in a way this page does not read (method ${entry.method})`),
    { key: '{name} is packed in a way this page does not read (method {method})', vars: { name: entry.name, method: entry.method } });
  if (data.size !== entry.size) throw Object.assign(new Error(`${entry.name}: ${data.size} of ${entry.size} bytes`), { key: '{name}: {got} of {size} bytes', vars: { name: entry.name, got: data.size, size: entry.size } });
  if (await crc32Blob(data) !== entry.crc) throw Object.assign(new Error(`${entry.name} is damaged: its checksum does not match`), { key: '{name} is damaged: its checksum does not match', vars: { name: entry.name } });
  return data;
}

// An entry of a zip in a Blob as a stream, unpacked as it is read: never whole in the page's memory, where zipBlobEntry
// makes a Blob of it (new Response(…).blob(), which WebKit keeps in the tab's memory: an iPhone closed the tab at the
// upload of a 646 MB save, 15 December 2026). Read in pieces as asked (disk.js pieceStream), the packed ones of
// PACKED_PIECE bytes, so what one piece unpacks to stays small. Its size and CRC-32 are checked at its end: the stream fails
// there, with zipBlobEntry's words, when they do not match or it does not unpack.
export async function zipStreamEntry(blob, entry) {
  const raw = await storedPart(blob, entry);
  const damaged = (key, vars = {}) => Object.assign(new Error(key.replace(/\{(\w+)\}/g, (m, k) => String({ name: entry.name, ...vars }[k] ?? m))), { key, vars: { name: entry.name, ...vars } });
  if (entry.method !== 0 && entry.method !== 8) throw damaged('{name} is packed in a way this page does not read (method {method})', { method: entry.method });
  const reader = (entry.method === 0 ? pieceStream(raw) : pieceStream(raw, PACKED_PIECE).pipeThrough(new DecompressionStream('deflate-raw'))).getReader();
  let c = 0xffffffff, n = 0;
  return new ReadableStream({
    async pull(ctl) {
      let r;
      try { r = await reader.read(); } catch { throw damaged('{name} is damaged: it does not unpack'); }
      if (r.done) {
        if (n !== entry.size) throw damaged('{name}: {got} of {size} bytes', { got: n, size: entry.size });
        if (((c ^ 0xffffffff) >>> 0) !== entry.crc) throw damaged('{name} is damaged: its checksum does not match');
        ctl.close();
        return;
      }
      const v = r.value;
      for (let i = 0; i < v.length; i++) c = TABLE[(c ^ v[i]) & 0xff] ^ (c >>> 8);
      n += v.length;
      ctl.enqueue(v);
    },
    cancel(why) { return reader.cancel(why); },
  });
}
