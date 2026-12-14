// Download for the PC game (without the Bosman Edition): a copy of a saved game that CM 01/02 3.9.68 loads whole.
// features.js 'plain-pc-download', Club Legends first. Made in the page at download time from the save's bytes; the
// game code and the save in the browser are not touched. It runs in the page and in Node (the tests); no DOM, no i18n.
//
// Why (docs/research/2026-12-14-plain-pc-download.md): since 0.6.2 the Bosman Edition writes the temporary files of
// one type ("fixtures_2001.tmp", "fixtures_2002.tmp", ...) as one merged part of the save, "fixtures_#.tmp.parts"
// (src/recomp_rt/win/save_parts.c, add_matching_files 0x933610). The original's load extracts only the parts whose
// name ends in ".tmp" (zextract_matching_files 0x933320 with "*.tmp" at 0x82acbc; the name test 0x933a00 compares the
// text after the last dot), so it leaves a merged part alone. Then load_fixtures 0x5ac3b0 finds no fixtures_<year>.tmp
// and quietly returns an empty list: no fixtures, results or Last Match. A merged part of a competition's files would
// stop the load at the box "Cup..cpp 5246".
//
// The copy: each merged part is split back into the parts the original writes, one a file (as RECOMP_SAVE_PARTS=keep),
// at the merged part's place. A merged part holds "BEPARTS1", the count of files (u32), and for each file the length of
// its name (u32), the name, its size (u32) and its bytes (save_parts.c write_merged). The container (zip.cpp,
// tools/save/savfile.py, savedit.js): a header of 0x416ec bytes (version, archive id, count, 1000 rows of 0x10c bytes:
// offset, size, name of 260 bytes), read by zopen 0x9326e0 (0x9328a3..0x9328f8), and the parts after it; version 2
// and 4 code each part with the byte run code of zwrite 0x932e10, which zread 0x932c30 decodes.
// The other parts stay as they are, byte for byte, the Bosman Edition's own among them (bosman_season.dat,
// bosman_rules.dat, ...): the original opens a part by its exact name (zopen 0x9326e0, the compare at
// 0x93293b..0x932981) and extracts only "*.tmp", so it never reads them (docs/research/2026-10-17-season-save-part.md,
// section 2), and the copy still loads in the Bosman Edition with everything.
import { SaveFile, decodeRuns, encodeRuns } from './savedit.js';

const HEADER = 0x416ec, ENTRY = 0x10c, NAME_ROOM = 259;
const MAX_PARTS = 999;          // zopen 0x9326e0 adds no part when the count is 999 (cmp edi, 0x3e7 at 0x932a3e)
const MAGIC = 'BEPARTS1', ENDING = '.parts';
const MAX_FILES = 100000;       // save_parts.c's MAX_FILES

const fail = ({ key, vars }) => Object.assign(new Error(vars ? key.replace(/\{(\w+)\}/g, (_, k) => vars[k]) : key), { key, vars });
const latin1 = (b, o, n) => { let s = ''; for (let i = 0; i < n; i++) s += String.fromCharCode(b[o + i]); return s; };
// The type of a file (save_parts.c type_of): its name with each run of digits as '#'.
const typeOf = (name) => name.replace(/[0-9]+/g, '#');
export const isMerged = (name) => name.toLowerCase().endsWith(ENDING);

// The files of a merged part's bytes, [{ name, data }], checked as the Bosman Edition's load checks them (save_parts.c
// extract): the mark, names of the part's own type ending in .tmp with no folder in them, sizes inside the part, no
// bytes after the last file. A part that fails is damaged: the copy is not made.
export function splitMerged(partName, data) {
  const type = partName.slice(0, -ENDING.length), dv = new DataView(data.buffer, data.byteOffset, data.byteLength);
  const damaged = () => fail({ key: 'the part {part} of the save is damaged', vars: { part: partName } });
  if (data.length < 12 || latin1(data, 0, 8) !== MAGIC) throw damaged();
  const count = dv.getUint32(8, true), files = [];
  if (count > MAX_FILES) throw damaged();
  let at = 12;
  for (let k = 0; k < count; k++) {
    if (at + 4 > data.length) throw damaged();
    const n = dv.getUint32(at, true);
    if (n === 0 || n > NAME_ROOM || at + 8 + n > data.length) throw damaged();
    const name = latin1(data, at + 4, n), size = dv.getUint32(at + 4 + n, true);
    if (/[\\/:\0]/.test(name) || !name.toLowerCase().endsWith('.tmp') || typeOf(name) !== type) throw damaged();
    at += 8 + n;
    if (at + size > data.length) throw damaged();
    files.push({ name, data: data.subarray(at, at + size) });
    at += size;
  }
  if (at !== data.length) throw damaged();
  return files;
}

// The copy for the PC game. blob: the save (a Blob). Returns { blob, parts, files }: the copy, the merged parts split
// and the files they gave. A save with no merged part comes back as it is (blob itself): the original loads it whole.
// Throws an Error with key and vars when the save cannot be split (damaged, or more parts than the original takes).
export async function plainSave(blob) {
  const file = await SaveFile.open(blob);
  const merged = file.members.filter((m) => isMerged(m.name));
  if (!merged.length) return { blob, parts: 0, files: 0 };
  await file.load(merged.map((m) => m.name));
  const taken = new Set(file.members.filter((m) => !isMerged(m.name)).map((m) => m.name.toLowerCase()));
  const split = new Map();
  let files = 0;
  for (const m of merged) {
    if (!file.compressed && m.raw.length < m.size) throw fail({ key: 'the part {part} of the save is damaged', vars: { part: m.name } });
    const data = file.compressed ? decodeRuns(m.raw, m.size).data : m.raw.subarray(0, m.size);
    if (data.length !== m.size) throw fail({ key: 'the part {part} of the save is damaged', vars: { part: m.name } });
    const list = splitMerged(m.name, data);
    for (const f of list) {
      if (taken.has(f.name.toLowerCase())) throw fail({ key: 'the part {part} of the save is damaged', vars: { part: m.name } });
      taken.add(f.name.toLowerCase());
    }
    split.set(m, list);
    files += list.length;
  }
  // Each member's rows: a merged part's files, else the member itself as it is. The rows go in the header's order and
  // the parts in the file's order, a merged part's files in its place in both.
  const entries = new Map(file.members.map((m) => [m, split.has(m)
    ? split.get(m).map((f) => ({ name: f.name, size: f.data.length, raw: file.compressed ? encodeRuns(f.data) : f.data, row: null }))
    : [{ name: m.name, size: m.size, raw: m.raw, row: m.index }]]));
  const rows = [...file.members].sort((a, b) => a.index - b.index).flatMap((m) => entries.get(m));
  if (rows.length > MAX_PARTS) throw fail({ key: 'it has {n} parts in the PC game, more than the {max} it takes', vars: { n: rows.length, max: MAX_PARTS } });
  const order = [...file.members].sort((a, b) => a.offset - b.offset).flatMap((m) => entries.get(m));
  const old = file.header, header = old.slice(0, HEADER), dv = new DataView(header.buffer);
  dv.setInt32(8, rows.length, true);
  const rowOf = new Map(rows.map((r, k) => [r, k]));
  let at = HEADER;
  for (const r of order) {
    const o = 12 + rowOf.get(r) * ENTRY;
    if (r.row !== null) header.set(old.subarray(12 + r.row * ENTRY, 12 + (r.row + 1) * ENTRY), o);
    else {
      header.fill(0, o, o + ENTRY);
      for (let i = 0; i < r.name.length; i++) header[o + 8 + i] = r.name.charCodeAt(i);
      dv.setUint32(o + 4, r.size, true);
    }
    if (at > 0xffffffff) throw fail({ key: 'it is too large for the PC game' });
    dv.setUint32(o, at, true);
    at += r.raw.length ?? r.raw.size;
  }
  return { blob: new Blob([header, ...order.map((r) => r.raw)]), parts: merged.length, files };
}

// The copy's file name: the save's with " PC" ("Juventus.sav" gives "Juventus PC.sav").
export const plainName = (name) => name.replace(/(\.sav)?$/i, ' PC.sav');
