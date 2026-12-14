// Download for the PC game (pcsave.js): a save of the Bosman Edition with merged parts (save_parts.c) split back into
// the parts the original writes (as RECOMP_SAVE_PARTS=keep), the other parts byte for byte as they were.
//
// The made saves: one game's temporary files written twice, once as the Bosman Edition writes them (merged) and once
// as RECOMP_SAVE_PARTS=keep writes them (a part each), stored (version 1) and coded (version 2).
//
// With real saves (not in CI: they hold the original's data): CM_SAVE_MERGED and CM_SAVE_KEEP name two saves of the same
// game and the same clicks (the same game, rule Q152), the first written as usual, the second with
// RECOMP_SAVE_PARTS=keep. From a save of two seasons or more in the fixtures folder (tests/fixtures/fixtures.py):
//   python3 tests/fixtures/fixtures.py play build/cm0102_recomp $G <save> steps.txt out-merged --days 3
//   RECOMP_SAVE_PARTS=keep python3 tests/fixtures/fixtures.py play build/cm0102_recomp $G <save> steps.txt out-keep --days 3
//   cd web && CM_SAVE_MERGED=../out-merged/samesave.sav CM_SAVE_KEEP=../out-keep/samesave.sav node --test test/pcsave.test.js
// (steps.txt: the holiday steps of tests/seasons/save_parts_run.py, HOLIDAY_STEPS.)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { plainSave, plainName, splitMerged } from '../pcsave.js';
import { SaveFile, encodeRuns } from '../savedit.js';

const HEADER = 0x416ec, ENTRY = 0x10c;

// A container of [name, bytes] in that order (zip.cpp's layout; savedit.js reads it).
function container(members, version = 1) {
  const coded = version === 2 || version === 4;
  const header = Buffer.alloc(HEADER);
  header.writeInt32LE(version, 0); header.writeInt32LE(0x16, 4); header.writeInt32LE(members.length, 8);
  const bodies = [];
  let at = HEADER;
  members.forEach(([name, data], k) => {
    const raw = Buffer.from(coded ? encodeRuns(data) : data), o = 12 + k * ENTRY;
    header.writeUInt32LE(at, o); header.writeUInt32LE(data.length, o + 4); header.write(name, o + 8, 'latin1');
    bodies.push(raw);
    at += raw.length;
  });
  return Buffer.concat([header, ...bodies]);
}

// A merged part as save_parts.c write_merged writes it: the files in name order.
function merged(files) {
  const head = Buffer.alloc(12); head.write('BEPARTS1', 0, 'latin1'); head.writeUInt32LE(files.length, 8);
  return Buffer.concat([head, ...files.flatMap(([name, data]) => {
    const n = Buffer.alloc(4); n.writeUInt32LE(name.length, 0);
    const s = Buffer.alloc(4); s.writeUInt32LE(data.length, 0);
    return [n, Buffer.from(name, 'latin1'), s, data];
  })]);
}

// Bytes with runs (so the byte run code has work) that differ by seed.
const bytes = (n, seed) => Buffer.from(Array.from({ length: n }, (_, i) => ((i >> 4) * 7 + seed) & 0xff));

const FIXTURES = [['fixtures_2001.tmp', bytes(5000, 1)], ['fixtures_2002.tmp', bytes(7000, 2)], ['fixtures_2003.tmp', bytes(300, 3)]];
const CUPS = [['2023 CONCACAF Gold Cup_437.tmp', bytes(900, 4)], ['2025 CONCACAF Gold Cup_438.tmp', bytes(800, 5)]];
const DATA = [['general.dat', bytes(4000, 6)], ['index.dat', bytes(600, 7)]];
const SINGLE = [['staff history.tmp', bytes(1200, 8)]];
const BOSMAN = [['bosman_season.dat', bytes(16, 9)], ['bosman_rules.dat', bytes(64, 10)]];

// The Bosman Edition's save: the data files, the single temporary files, the merged parts, its own parts last.
const bosmanSave = (v) => container([...DATA, ...SINGLE, ['# CONCACAF Gold Cup_#.tmp.parts', merged(CUPS)], ['fixtures_#.tmp.parts', merged(FIXTURES)], ...BOSMAN], v);
// The same game with RECOMP_SAVE_PARTS=keep: every temporary file a part of its own (the original's order, by name).
const keepSave = (v) => container([...DATA, ...[...SINGLE, ...CUPS, ...FIXTURES].sort((a, b) => (a[0] < b[0] ? -1 : 1)), ...BOSMAN], v);

async function membersOf(blob) {
  const f = await SaveFile.open(blob);
  await f.load(f.members.map((m) => m.name));
  return new Map(f.members.map((m) => [m.name, { data: Buffer.from(f.read(m.name)), raw: Buffer.from(m.raw), index: m.index }]));
}

for (const version of [1, 2]) {
  test(`a merged save (version ${version}) gives the parts of RECOMP_SAVE_PARTS=keep, byte for byte`, async () => {
    const src = bosmanSave(version);
    const { blob, parts, files } = await plainSave(new Blob([src]));
    assert.equal(parts, 2);
    assert.equal(files, 5);
    const out = Buffer.from(await blob.arrayBuffer());
    assert.equal(out.readInt32LE(0), version, 'the version stays');
    assert.equal(out.readInt32LE(4), 0x16, 'the archive id stays (check_saved_game_file 0x838e10 tests it)');
    const got = await membersOf(new Blob([out])), keep = await membersOf(new Blob([keepSave(version)]));
    assert.deepEqual([...got.keys()].sort(), [...keep.keys()].sort(), 'the same parts as the save with keep');
    for (const [name, m] of keep) assert.ok(got.get(name).data.equals(m.data), `${name}: the same bytes`);
    for (const [name] of [...FIXTURES, ...CUPS]) assert.ok(!name.endsWith('.parts'));
    assert.ok(![...got.keys()].some((n) => n.endsWith('.parts')), 'no merged part is left');
    // The parts that were not merged: the same stored bytes as in the Bosman Edition's save.
    const before = await membersOf(new Blob([src]));
    for (const [name] of [...DATA, ...SINGLE, ...BOSMAN]) assert.ok(got.get(name).raw.equals(before.get(name).raw), `${name}: its stored bytes stay`);
    // The split files take the merged part's place in the rows: the Gold Cups after staff history.tmp, then fixtures.
    const order = [...got.entries()].sort((a, b) => a[1].index - b[1].index).map(([n]) => n);
    assert.deepEqual(order, [...DATA, ...SINGLE, ...CUPS, ...FIXTURES, ...BOSMAN].map(([n]) => n));
    // The parts follow each other from the header on, with no gap: the original's layout.
    const rows = order.map((_, k) => [out.readUInt32LE(12 + k * ENTRY), out.readUInt32LE(16 + k * ENTRY)]);
    assert.equal(rows[0][0], HEADER);
    const ends = [...rows.map((r) => r[0]).slice(1), out.length];
    rows.forEach((r, k) => assert.ok(ends[k] > r[0] || r[1] === 0));
  });
}

test('the tool of the tests (tools/save/savfile.py) reads the copy as the save with keep', { skip: spawnSync('python3', ['--version']).status !== 0 && 'no python3' }, async () => {
  const here = dirname(fileURLToPath(import.meta.url)), tools = join(here, '..', '..', 'tools', 'save');
  const dir = mkdtempSync(join(tmpdir(), 'pcsave-'));
  try {
    const { blob } = await plainSave(new Blob([bosmanSave(2)]));
    writeFileSync(join(dir, 'pc.sav'), Buffer.from(await blob.arrayBuffer()));
    writeFileSync(join(dir, 'keep.sav'), keepSave(2));
    const py = `import sys, hashlib; sys.path.insert(0, ${JSON.stringify(tools)}); import savfile
for p in sys.argv[1:]:
    s = savfile.Sav(p)
    print(sorted((m.name, hashlib.sha1(s.read_member(m.name)).hexdigest(), m.merged_in) for m in s.members))`;
    const r = spawnSync('python3', ['-I', '-c', py, join(dir, 'pc.sav'), join(dir, 'keep.sav')], { encoding: 'utf8' });
    assert.equal(r.status, 0, r.stderr);
    const [a, b] = r.stdout.trim().split('\n');
    assert.equal(a, b);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('a save with no merged part comes back as it is', async () => {
  const src = new Blob([keepSave(2)]);
  const r = await plainSave(src);
  assert.equal(r.blob, src);
  assert.equal(r.parts, 0);
});

test('a damaged merged part is refused, and nothing is made', async () => {
  const bad = (part) => container([...DATA, ['fixtures_#.tmp.parts', part]], 1);
  const good = merged(FIXTURES);
  const cases = {
    'no mark': Buffer.concat([Buffer.from('BEPARTS2'), good.subarray(8)]),
    'bytes after the files': Buffer.concat([good, Buffer.from([1])]),
    'a file cut short': good.subarray(0, good.length - 5),
    'a file of another type': merged([['transfers_2001.tmp', bytes(10, 1)], ['fixtures_2002.tmp', bytes(10, 2)]]),
    'a folder in a name': merged([['..\\fixtures_2001.tmp', bytes(10, 1)], ['fixtures_2002.tmp', bytes(10, 2)]]),
  };
  for (const [what, part] of Object.entries(cases)) {
    await assert.rejects(plainSave(new Blob([bad(part)])), (e) => e.key === 'the part {part} of the save is damaged', what);
  }
  // A file that is also a part of its own.
  await assert.rejects(plainSave(new Blob([container([...DATA, FIXTURES[0], ['fixtures_#.tmp.parts', good]], 1)])), /damaged/);
});

test('more parts than the original takes (999) is refused', async () => {
  const many = Array.from({ length: 999 }, (_, i) => [`fixtures_${2000 + i}.tmp`, bytes(1, i)]);
  await assert.rejects(plainSave(new Blob([container([...DATA, ['fixtures_#.tmp.parts', merged(many)]], 1)])),
    (e) => e.key === 'it has {n} parts in the PC game, more than the {max} it takes' && e.vars.n === 1001);
});

test('splitMerged reads save_parts.c write_merged', () => {
  const files = splitMerged('fixtures_#.tmp.parts', merged(FIXTURES));
  assert.deepEqual(files.map((f) => f.name), FIXTURES.map(([n]) => n));
  files.forEach((f, k) => assert.ok(Buffer.from(f.data).equals(FIXTURES[k][1])));
});

test('the copy has its own name', () => {
  assert.equal(plainName('Juventus 2002-05-30.sav'), 'Juventus 2002-05-30 PC.sav');
  assert.equal(plainName('Matt'), 'Matt PC.sav');
  assert.equal(plainName('A.SAV'), 'A PC.sav');
});

// Real saves of the native build (see the head of this file).
const realMerged = process.env.CM_SAVE_MERGED, realKeep = process.env.CM_SAVE_KEEP;
test('a real save: the copy has every temporary file of the save with RECOMP_SAVE_PARTS=keep, byte for byte',
  { skip: !(realMerged && realKeep && existsSync(realMerged) && existsSync(realKeep)) && 'CM_SAVE_MERGED and CM_SAVE_KEEP are not set' }, async () => {
    const src = readFileSync(realMerged);
    const { blob, parts, files } = await plainSave(new Blob([src]));
    assert.ok(parts > 0, 'the save of the Bosman Edition has merged parts (a game of two seasons or more)');
    const got = await membersOf(blob), keep = await membersOf(new Blob([readFileSync(realKeep)]));
    const fixtures = [...keep.keys()].filter((n) => /^fixtures_\d+\.tmp$/i.test(n));
    assert.ok(fixtures.length >= 2, 'the save with keep has a fixtures file per year');
    for (const name of [...keep.keys()].filter((n) => /\.tmp$/i.test(n))) {
      assert.ok(got.has(name), `${name} is in the copy`);
      assert.ok(got.get(name).data.equals(keep.get(name).data), `${name}: the same bytes`);
    }
    assert.ok(![...got.keys()].some((n) => n.endsWith('.parts')));
    console.log(`# ${parts} merged parts gave ${files} files; ${fixtures.length} fixtures files equal`);
  });
