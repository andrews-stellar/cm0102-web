// A big upload in WebKit and the tab's memory (web/README.md, "Saved games", the upload of a big save). Two iPhones
// (Safari 27, the JSPI engine with 896 MB) closed the tab when a save of 646 MB was uploaded (reports of 15 December
// 2026): the page gave the vault a copy of the picked file made with new Response(file.stream()).blob() (disk.js
// ownable), because WebKit's storage keeps a reference to a file's Blob, and WebKit makes that copy in the page's memory.
// This runs the page's own upload step (upload.js sortUpload, then saves.js storeUploadedSave into a vault on WebKit's
// IndexedDB) on a save of --mb MB (default 646), picked through a file input as a player picks it, and as a .zip
// (deflate) and a .sav.gz of it. Each in a browser of its own; the peak of the web process (VmHWM, /proc) is read
// before and after. It passes when each upload is stored whole (its size, its first and last bytes read back from the
// vault), says each step in the log, and the peak grows by less than --limit MB (default 200).
//
//   PLAYWRIGHT_BROWSERS_PATH=<folder with webkit> NODE_PATH=$(npm root -g) node web/test/upload-memory-check.mjs
//        [--mb n] [--limit n] [--only sav|zip|gz] [--chromium [--private]]
//
// --chromium: the same in Chromium (its renderer processes; Playwright's own Chromium, no PLAYWRIGHT_BROWSERS_PATH).
// --private: in a private context, where Chromium's storage keeps references to files, as a player's Chrome did (a
//   save uploaded from Downloads broke when it was deleted there, 18 November 2026): the way in parts.
//
// Linux only (/proc). Needs Playwright with WebKit (and its system libraries: playwright install-deps webkit), and
// --mb free on the disk; in no CI.
import { createRequire } from 'node:module';
import http from 'node:http';
import { closeSync, mkdtempSync, openSync, readFileSync, readdirSync, rmSync, statSync, writeSync, createReadStream, createWriteStream } from 'node:fs';
import { tmpdir } from 'node:os';
import { randomFillSync } from 'node:crypto';
import { join, dirname, basename } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createGzip, createDeflateRaw, crc32 } from 'node:zlib';
import { pipeline } from 'node:stream/promises';

const require = createRequire(`${process.env.NODE_PATH ?? ''}/`);
const { webkit, chromium } = require('playwright');
const WEB = join(dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const value = (name, fallback) => (args.includes(name) ? args[args.indexOf(name) + 1] : fallback);
const sizeMb = Number(value('--mb', 646)), limitMb = Number(value('--limit', 200)), only = value('--only', null);
const onChromium = args.includes('--chromium');                    // the same in Chromium (its renderer process)
const engine = onChromium ? chromium : webkit;
const privately = onChromium && args.includes('--private');      // Chromium's private context: its storage keeps references
const TAB = onChromium ? /--type=renderer/ : /W(PE|ebKit)WebProcess/;
let ok = true;
const check = (what, cond, detail = '') => { console.log(`${cond ? 'ok  ' : 'FAIL'} ${what}${detail ? `: ${detail}` : ''}`); ok &&= Boolean(cond); };
const MB = 1048576;

// The save: a container header (saves.js checkSave: version 2, one part at the header's end), then the part: in each
// 64 KB, a marker byte of 1 to 255 first (so a copy that drops or moves a piece shows), then 16 KB of noise and zeros, so
// it packs about as a real save does (a quarter); the last byte is 0x5a.
const HEADER = 0x416ec, SIZE = sizeMb * MB;
const dir = mkdtempSync(join(tmpdir(), 'cm-upload-'));
const savPath = join(dir, 'Big Career.sav');
{
  const fd = openSync(savPath, 'w');
  const head = Buffer.alloc(HEADER);
  head.writeInt32LE(2, 0); head.writeInt32LE(1, 8); head.writeUInt32LE(HEADER, 12);
  writeSync(fd, head);
  const chunk = Buffer.alloc(4 * MB);
  for (let at = HEADER; at < SIZE; at += chunk.length) {
    const n = Math.min(chunk.length, SIZE - at);
    chunk.fill(0);
    for (let k = 0; k < n; k += 65536) { randomFillSync(chunk, k + 1, Math.min(16384, n - k - 1)); chunk[k] = ((at + k) >>> 16) % 255 + 1; }
    if (at + n === SIZE) chunk[n - 1] = 0x5a;
    writeSync(fd, chunk, 0, n);
  }
  closeSync(fd);
}
const expect = (at) => (at === SIZE - 1 ? 0x5a : at === 0 ? 2 : (at - HEADER) % 65536 === 0 ? ((at >>> 16) % 255) + 1 : null);

// The same save in a zip (deflate, as a phone's or a PC's zip makes it) and as a .sav.gz (a report's).
async function makeZip() {
  const zipPath = join(dir, 'Big Career.zip'), body = join(dir, 'body.deflate');
  let crc = 0;
  for await (const c of createReadStream(savPath)) crc = crc32(c, crc);
  await pipeline(createReadStream(savPath), createDeflateRaw(), createWriteStream(body));
  const compressed = statSync(body).size, name = Buffer.from('Big Career.sav');
  const local = Buffer.alloc(30); local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(20, 4); local.writeUInt16LE(8, 8);
  local.writeUInt32LE(crc >>> 0, 14); local.writeUInt32LE(compressed, 18); local.writeUInt32LE(SIZE, 22); local.writeUInt16LE(name.length, 26);
  const central = Buffer.alloc(46); central.writeUInt32LE(0x02014b50, 0); central.writeUInt16LE(20, 4); central.writeUInt16LE(20, 6); central.writeUInt16LE(8, 10);
  central.writeUInt32LE(crc >>> 0, 16); central.writeUInt32LE(compressed, 20); central.writeUInt32LE(SIZE, 24); central.writeUInt16LE(name.length, 28); central.writeUInt32LE(0, 42);
  const cdAt = 30 + name.length + compressed;
  const end = Buffer.alloc(22); end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(1, 8); end.writeUInt16LE(1, 10);
  end.writeUInt32LE(46 + name.length, 12); end.writeUInt32LE(cdAt, 16);
  const out = createWriteStream(zipPath);
  out.write(local); out.write(name);
  await pipeline(createReadStream(body), out, { end: false }).catch(() => {});
  await new Promise((r) => out.end(Buffer.concat([central, name, end]), r));
  rmSync(body);
  return zipPath;
}
async function makeGz() {
  const gzPath = join(dir, 'Big Career.sav.gz');
  await pipeline(createReadStream(savPath), createGzip(), createWriteStream(gzPath));
  return gzPath;
}

// The page: the upload step of Saved games on a vault in WebKit's IndexedDB, with a small file system like MEMFS (as
// vault-check.cjs).
const PAGE = `<!doctype html><meta charset="utf-8"><input type="file" id="f"><script type="module">
  const { createVault } = await import('/vault.js');
  const saves = await import('/saves.js');
  const { sortUpload } = await import('/upload.js');
  const nodes = new Map(), dirs = new Set(['/', '/user']);
  const enoent = (p) => Object.assign(new Error('ENOENT ' + p), { errno: 44 });
  const memRead = (stream, buffer, offset, length, position) => {
    const c = stream.node.contents, n = Math.max(0, Math.min(length, stream.node.usedBytes - position));
    buffer.set(c.subarray(position, position + n), offset);
    return n;
  };
  const FS = {
    streams: [], cwd: () => '/',
    mkdirTree: (p) => { let cur = ''; for (const part of p.split('/').filter(Boolean)) { cur += '/' + part; dirs.add(cur); } },
    mkdir: (p) => dirs.add(p),
    modeStringToFlags: (m) => (m.includes('w') ? 577 : 0),
    lookupPath(p) { if (nodes.has(p)) return { node: nodes.get(p) }; if (dirs.has(p)) return { node: { path: p } }; throw enoent(p); },
    getPath: (n) => n.path,
    writeFile(p, data) { const n = nodes.get(p) ?? { path: p, stream_ops: { read: memRead } }; nodes.set(p, n); n.contents = data; n.usedBytes = data.length; n.mtime = Date.now(); },
    readFile(p) { const n = nodes.get(p); if (!n) throw enoent(p); return n.contents.slice(0, n.usedBytes); },
    unlink(p) { if (!nodes.delete(p)) throw enoent(p); },
    rename(a, b) { const n = nodes.get(a); if (!n) throw enoent(a); nodes.delete(a); nodes.set(b, n); n.path = b; },
    utime() {},
    readdir(d) {
      if (!dirs.has(d)) throw enoent(d);
      const names = new Set(['.', '..']);
      for (const p of [...nodes.keys(), ...dirs]) if (p.startsWith(d + '/')) names.add(p.slice(d.length + 1).split('/')[0]);
      return [...names];
    },
    stat(p) {
      if (nodes.has(p)) return { mode: 0o100644, size: nodes.get(p).usedBytes, mtime: new Date(nodes.get(p).mtime) };
      if (dirs.has(p)) return { mode: 0o040755, size: 0, mtime: new Date(0) };
      throw enoent(p);
    },
    isFile: (m) => (m & 0o170000) === 0o100000, isDir: (m) => (m & 0o170000) === 0o040000,
  };
  const lines = [];
  const vault = createVault({ FS, stable: 0, log: (l) => lines.push(l) });
  await vault.open(); vault.active = true; await vault.mount();
  saves.useVault(vault);
  window.lines = lines;
  window.upload = async (at) => {
    const file = document.getElementById('f').files[0];
    const sorted = await sortUpload(file);
    const out = { why: sorted.why, stored: [] };
    for (const one of sorted.saves) {
      const why = await saves.storeUploadedSave(FS, one.name, one, { log: (l) => lines.push(l) });
      const path = '/user/' + one.name;
      let back = null;
      if (!why) {
        const blob = await vault.blob(path);
        const bytes = [];
        for (const a of at) bytes.push(a < blob.size ? new Uint8Array(await blob.slice(a, a + 1).arrayBuffer())[0] : null);
        back = { size: blob.size, bytes, state: FS.lookupPath(path).node.vault };
      }
      out.stored.push({ name: one.name, why: why?.message ?? why ?? null, back });
    }
    return out;
  };
  window.ready = true;
</script>`;

const server = http.createServer((req, res) => {
  const p = new URL(req.url, 'http://x').pathname;
  if (p === '/') { res.writeHead(200, { 'Content-Type': 'text/html' }); res.end(PAGE); return; }
  try { const body = readFileSync(join(WEB, basename(p))); res.writeHead(200, { 'Content-Type': 'text/javascript' }); res.end(body); }
  catch { res.writeHead(404); res.end(); }
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const SITE = `http://127.0.0.1:${server.address().port}/`;

// The tab's processes (WebKit's WPEWebProcess or WebKitWebProcess, Chromium's renderers): [{ pid, hwm, rss }] in MB.
const webProcesses = () => readdirSync('/proc').filter((d) => /^\d+$/.test(d)).flatMap((pid) => {
  try {
    if (!TAB.test(readFileSync(`/proc/${pid}/cmdline`, 'utf8'))) return [];
    const s = readFileSync(`/proc/${pid}/status`, 'utf8');
    return [{ pid, hwm: Math.round(/VmHWM:\s+(\d+)/.exec(s)[1] / 1024), rss: Math.round(/VmRSS:\s+(\d+)/.exec(s)[1] / 1024) }];
  } catch { return []; }
});

const markers = Math.floor((SIZE - HEADER - 2) / 65536);
const at = [0, HEADER, HEADER + 65536, HEADER + Math.floor(markers / 2) * 65536, HEADER + markers * 65536, SIZE - 1];
const cases = [['sav', () => savPath], ['zip', makeZip], ['gz', makeGz]].filter(([k]) => !only || k === only);
try {
  for (const [kind, make] of cases) {
    const file = await make();
    // A profile on the disk: WebKit's private (ephemeral) session stores no Blob in IndexedDB at all.
    const profile = mkdtempSync(join(dir, 'profile-'));
    const browser = privately ? await (await engine.launch()).newContext() : await engine.launchPersistentContext(profile);
    try {
      const page = (privately ? null : browser.pages()[0]) ?? await browser.newPage();
      await page.goto(SITE);
      await page.waitForFunction(() => window.ready === true, null, { timeout: 60000 });
      const before = new Set(webProcesses().map((p) => p.pid));
      await page.setInputFiles('#f', file);
      const base = webProcesses().filter((p) => before.has(p.pid));
      const start = Date.now();
      const r = await page.evaluate((a) => window.upload(a), at).catch((e) => ({ why: `the upload threw: ${e.message.split('\n')[0]}`, stored: [] }));
      const secs = ((Date.now() - start) / 1000).toFixed(1);
      const after = webProcesses().filter((p) => before.has(p.pid));
      const grew = Math.max(...after.map((p) => p.hwm - (base.find((b) => b.pid === p.pid)?.rss ?? 0)));
      const lines = (await page.evaluate(() => window.lines)).filter((l) => /upload/.test(l));
      const one = r.stored[0];
      const same = one?.back && one.back.size === SIZE && at.every((a, i) => one.back.bytes[i] === expect(a));
      console.log(`     ${kind}: ${basename(file)} (${Math.round(statSync(file).size / MB)} MB), ${secs} s; the web process: ${JSON.stringify(base)} -> ${JSON.stringify(after)}`);
      for (const l of lines) console.log(`     log: ${l}`);
      check(`${kind}: the save is stored whole, in the vault (a placeholder in the folder)`, !r.why && same && one.back.state === 'out', JSON.stringify(r).slice(0, 400));
      check(`${kind}: the tab's peak grows by less than ${limitMb} MB for a save of ${sizeMb} MB`, grew < limitMb, `${grew} MB`);
      check(`${kind}: the log says the size, the way chosen, and that it was stored`,
        lines.some((l) => /upload: .*\d+(\.\d+)? MB/.test(l)) && lines.some((l) => /upload: .*the way: /.test(l)) && lines.some((l) => /upload: .*: stored in \d/.test(l)), JSON.stringify(lines));
    } finally { await (privately ? browser.browser() : browser).close(); rmSync(profile, { recursive: true, force: true }); }
    if (file !== savPath) rmSync(file);
  }
} finally {
  server.close();
  rmSync(dir, { recursive: true, force: true });
}
console.log(ok ? 'upload-memory-check: all passed' : 'upload-memory-check: FAILED');
process.exit(ok ? 0 : 1);
