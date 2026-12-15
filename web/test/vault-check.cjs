// The vault alone (web/vault.js), in Chromium with a real IndexedDB and a small file system like MEMFS: a quick check
// (seconds), where page-check.cjs takes minutes. Needs Playwright: NODE_PATH=$(npm root -g) node web/test/vault-check.cjs
//
// Reading in pieces. A player's saves are 690 MB each. The game opens a save about 100 times during a load, and the
// vault once read the whole file from the browser's storage at every open (a run of the real engine, 15 November 2026:
// four saves of 690 MB, the Load Game list 17 s, a load 99 s with 5.6 GB of memory in the tab). A save opened to be
// read now loads nothing; each read takes the pieces of the stored Blob it needs.
const { chromium } = require('playwright');
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');

const WEB = path.resolve(__dirname, '..');

(async () => {
  const server = http.createServer((q, r) => {
    if (q.url === '/') { r.writeHead(200, { 'content-type': 'text/html' }); r.end('<!doctype html><title>vault check</title>'); return; }
    try { r.writeHead(200, { 'content-type': 'text/javascript' }); r.end(fs.readFileSync(path.join(WEB, path.basename(q.url)))); }
    catch { r.writeHead(404); r.end(); }
  });
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
  let ok = true;
  const check = (what, cond, detail = '') => { console.log(`${cond ? 'ok  ' : 'FAIL'} ${what}${detail ? `: ${detail}` : ''}`); ok &&= Boolean(cond); };
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    await page.goto(`http://127.0.0.1:${server.address().port}/`);
    const r = await page.evaluate(async () => {
      const { createVault } = await import('/vault.js');
      const nodes = new Map(), dirs = new Set(['/', '/user']);
      const enoent = (p) => Object.assign(new Error(`ENOENT ${p}`), { errno: 44 });
      // As MEMFS: a file node has contents, usedBytes, mtime and stream_ops.read.
      const memRead = (stream, buffer, offset, length, position) => {
        const c = stream.node.contents, n = Math.max(0, Math.min(length, stream.node.usedBytes - position));
        buffer.set(c.subarray(position, position + n), offset);
        return n;
      };
      const FS = {
        streams: [], cwd: () => '/',
        mkdirTree: (p) => { let cur = ''; for (const part of p.split('/').filter(Boolean)) { cur += `/${part}`; dirs.add(cur); } },
        modeStringToFlags: (m) => (m.includes('w') ? 577 : 0),
        lookupPath(p) { if (nodes.has(p)) return { node: nodes.get(p) }; if (dirs.has(p)) return { node: { path: p } }; throw enoent(p); },
        getPath: (n) => n.path,
        writeFile(p, data) { const n = nodes.get(p) ?? { path: p, stream_ops: { read: memRead } }; nodes.set(p, n); n.contents = data; n.usedBytes = data.length; n.mtime = Date.now(); },
        readFile(p) { const n = nodes.get(p); if (!n) throw enoent(p); return n.contents.slice(0, n.usedBytes); },
        unlink(p) { if (!nodes.delete(p)) throw enoent(p); },
        rename(a, b) { const n = nodes.get(a); if (!n) throw enoent(a); nodes.delete(a); nodes.set(b, n); n.path = b; },
        readdir(d) {
          if (!dirs.has(d)) throw enoent(d);
          const names = new Set(['.', '..']);
          for (const p of [...nodes.keys(), ...dirs]) if (p.startsWith(`${d}/`)) names.add(p.slice(d.length + 1).split('/')[0]);
          return [...names];
        },
        stat(p) {
          if (nodes.has(p)) return { mode: 0o100644, size: nodes.get(p).usedBytes, mtime: new Date(nodes.get(p).mtime) };
          if (dirs.has(p)) return { mode: 0o040755, size: 0, mtime: new Date(0) };
          throw enoent(p);
        },
        isFile: (m) => (m & 0o170000) === 0o100000, isDir: (m) => (m & 0o170000) === 0o040000,
      };
      const MB = 1 << 20, SIZE = 18 * MB + 123;
      const pattern = (i, salt = 0) => (i * 7 + (i >>> 16) + salt) & 255;
      const make = (salt) => { const b = new Uint8Array(SIZE); for (let i = 0; i < SIZE; i++) b[i] = pattern(i, salt); return b; };
      const vault = createVault({ FS, stable: 0 });
      await vault.open(); vault.active = true; await vault.mount();
      const name = '/user/Big 2011-12-11.sav';
      FS.writeFile(name, make(0));
      await vault.persist();
      const node = FS.lookupPath(name).node;
      // What comes from the browser's storage: the size of each Blob read.
      const reads = [];
      const realBuffer = Blob.prototype.arrayBuffer;
      Blob.prototype.arrayBuffer = function () { reads.push(this.size); return realBuffer.call(this); };
      const out = { stored: node.vault };
      const read = async (position, length, salt = 0) => {
        const wait = vault.readForGame(node, position, length);
        if (wait) await wait;
        const buf = new Uint8Array(length), n = node.stream_ops.read({ node }, buf, 0, length, position);
        let same = true;
        for (let i = 0; i < n; i++) if (buf[i] !== pattern(position + i, salt)) { same = false; break; }
        return { n, same };
      };
      try {
        const w = vault.openForGame(node, 0);
        if (w) await w;
        out.opened = { state: node.vault, inMemory: node.contents.length, storageReads: [...reads] };
        out.header = await read(0, 270336);
        out.afterHeader = { largest: Math.max(0, ...reads), total: reads.reduce((a, b) => a + b, 0) };
        out.acrossPieces = await read(4 * MB - 100, 200);
        out.atEnd = await read(SIZE - 10, 100);
        let unasked;
        try { node.stream_ops.read({ node }, new Uint8Array(10), 0, 10, 13 * MB); unasked = 'read'; } catch (e) { unasked = `error ${e.errno ?? e.message}`; }
        out.unasked = unasked;
        vault.settle(node);                                    // the game closed it
        out.closed = node.vault;
        const before = reads.length;
        const again = vault.openForGame(node, 0);
        out.reopenWaits = Boolean(again);
        if (again) await again;
        out.headerAgain = await read(0, 270336);
        out.readsForReopen = reads.length - before;
        vault.settle(node);
        // The whole file through the pieces, as a load reads it.
        vault.openForGame(node, 0);
        let all = true;
        for (let at = 0; at < SIZE; at += 65536) { const x = await read(at, 65536); if (!x.same) all = false; }
        out.whole = { all, largest: Math.max(0, ...reads) };
        vault.settle(node);
        // A new version of the save (the game opens it to write it anew, O_TRUNC): the old pieces are not served.
        vault.openForGame(node, 577);
        FS.writeFile(name, make(3));
        await vault.persist();
        const w2 = vault.openForGame(FS.lookupPath(name).node, 0);
        if (w2) await w2;
        out.newVersion = await read(0, 1000, 3);
        // Opened to be written (not truncated): the whole file comes into memory, as before.
        vault.settle(node);
        const w3 = vault.openForGame(node, 2);
        if (w3) await w3;
        out.forWriting = { state: node.vault, inMemory: node.contents.length };
        // An upload or a cloud download goes straight into the storage (adopt, and storeSave of saves.js): the page
        // once read the whole file into memory and copied it into the user folder (690 MB: 3.4 GB in the tab). Where the
        // storage keeps references to files (Chromium, WebKit), in parts of 4 MB read as they are stored (adoptStream).
        const { storeSave, useVault, SAVE_HEADER } = await import('/saves.js');
        const save = (n, fill) => { const b = new Uint8Array(SAVE_HEADER + n), dv = new DataView(b.buffer); dv.setInt32(0, 2, true); dv.setInt32(8, 1, true); dv.setUint32(12, SAVE_HEADER, true); b.fill(fill, SAVE_HEADER); return b; };
        const big = save(9 * MB, 5);
        useVault(vault);
        reads.length = 0;
        const why = await storeSave(FS, 'Uploaded 2002-01-05.sav', new Blob([big]), { mtime: 1762770000000 });
        const up = FS.lookupPath('/user/Uploaded 2002-01-05.sav').node;
        out.upload = { why, largestRead: Math.max(0, ...reads), state: up.vault, inMemory: up.contents.length, size: FS.stat('/user/Uploaded 2002-01-05.sav').size,
          mtime: +FS.stat('/user/Uploaded 2002-01-05.sav').mtime };
        out.uploadKept = (await vault.persist()).removed;
        const back = new Uint8Array(await (await vault.blob('/user/Uploaded 2002-01-05.sav')).arrayBuffer());
        out.uploadSame = back.length === big.length && back[SAVE_HEADER + 5] === 5 && back[back.length - 1] === 5;
        // A cloud download (disk.js, toStoredBlob) and a save the player picked (Upload): the vault keeps their bytes,
        // not a reference to a file. Chromium's IndexedDB keeps a reference to a file's Blob, and the save then broke
        // when that file went; storeSave gives the vault a copy the browser makes there (ownable).
        const { toStoredBlob, storageCopiesFiles } = await import('/disk.js');
        out.copiesFiles = await storageCopiesFiles();
        const fromCloud = save(6 * MB, 7);
        const unpacked = await toStoredBlob(new Blob([fromCloud]).stream());
        out.diskWhy = await storeSave(FS, 'From the cloud.sav', unpacked.blob, { mtime: 1762770000000, owned: unpacked.owned });
        await unpacked.done();
        const opfs = await (await navigator.storage.getDirectory()).getDirectoryHandle('cm0102-tmp', { create: true });
        const fromVault = new Uint8Array(await (await vault.blob('/user/From the cloud.sav')).arrayBuffer());
        out.diskSame = fromVault.length === fromCloud.length && fromVault[SAVE_HEADER + 1] === 7 && fromVault[fromVault.length - 1] === 7;
        const picked = save(5 * MB, 4);
        const ph = await opfs.getFileHandle('picked.sav', { create: true });
        const pw = await ph.createWritable(); await pw.write(picked); await pw.close();
        out.pickedWhy = await storeSave(FS, 'Picked.sav', await ph.getFile(), { mtime: 1762770000000 });
        await opfs.removeEntry('picked.sav');                        // the player deletes the file from Downloads
        try {
          const b2 = new Uint8Array(await (await vault.blob('/user/Picked.sav')).arrayBuffer());
          out.pickedSame = b2.length === picked.length && b2[SAVE_HEADER + 1] === 4 && b2[b2.length - 1] === 4;
        } catch (e) { out.pickedSame = `${e.name}`; }
        const left = [];
        for await (const [n] of opfs.entries()) left.push(n);
        out.diskLeft = left.length;
        // The save editor keeps the save as it was as an older copy (a rename), then stores the edited one under the
        // name (adopt) before the vault's round moved the renamed file's record: each keeps its own bytes.
        dirs.add('/user/backups');
        FS.rename('/user/Uploaded 2002-01-05.sav', '/user/backups/Uploaded 2002-01-05 (before edit).sav');
        await storeSave(FS, 'Uploaded 2002-01-05.sav', new Blob([save(2 * MB, 9)]));
        await vault.persist();
        const firstOf = async (p) => { const b = new Uint8Array(await (await vault.blob(p)).arrayBuffer()); return [b.length, b[SAVE_HEADER + 1]]; };
        out.renamedThenAdopted = { old: await firstOf('/user/backups/Uploaded 2002-01-05 (before edit).sav'), now: await firstOf('/user/Uploaded 2002-01-05.sav') };
        // The save editor's older copy is a copy of the record (copy): the save keeps its name all the time, so a cloud
        // sync in between never finds it missing; then the edited save is stored under the name (adopt).
        await storeSave(FS, 'Edited.sav', new Blob([save(3 * MB, 4)]));
        await vault.persist();
        const copied = await vault.copy('/user/Edited.sav', '/user/backups/Edited (before edit).sav');
        const listedBetween = (() => { try { return FS.stat('/user/Edited.sav').size; } catch { return null; } })();
        await storeSave(FS, 'Edited.sav', new Blob([save(1 * MB, 6)]));
        await vault.persist();
        out.copied = { copied, listedBetween, old: await firstOf('/user/backups/Edited (before edit).sav'), now: await firstOf('/user/Edited.sav'),
          backupState: FS.lookupPath('/user/backups/Edited (before edit).sav').node.vault };
        FS.writeFile('/user/Fresh.sav', save(10, 1));          // written by the game, not yet in the vault
        out.copyOfFresh = await vault.copy('/user/Fresh.sav', '/user/backups/Fresh (before edit).sav');
        out.junk = await storeSave(FS, 'Junk.sav', new Blob([new Uint8Array(3 * MB)]));
        out.junkStored = Boolean(nodes.get('/user/Junk.sav'));
        out.empty = await storeSave(FS, 'Empty.sav', new Blob([]));
        // A cloud download as a stream (storeSaveStream, vault.adoptStream): stored in parts of 4 MB as it comes, never one
        // Blob of the whole save (an iPhone could not hold a 446 MB one, 18 November 2026). The parts are no files.
        const { storeSaveStream } = await import('/saves.js');
        const { PART } = await import('/vault.js');
        const partKeys = async () => {
          const db = await new Promise((ok, bad) => { const q = indexedDB.open('cm0102-vault'); q.onsuccess = () => ok(q.result); q.onerror = () => bad(q.error); });
          const store = db.objectStoreNames[0];
          const all = await new Promise((ok, bad) => { const q = db.transaction(store).objectStore(store).getAllKeys(); q.onsuccess = () => ok(q.result); q.onerror = () => bad(q.error); });
          db.close();
          return all.filter((k) => typeof k === 'string' && k.startsWith(PART));
        };
        const inChunks = (bytes, size) => new ReadableStream({ start(c) { for (let i = 0; i < bytes.length; i += size) c.enqueue(bytes.slice(i, i + size)); c.close(); } });
        const streamed = save(9 * MB + 12345, 3);
        const partsBefore = (await partKeys()).length;
        reads.length = 0;
        out.streamWhy = await storeSaveStream(FS, 'Streamed.sav', inChunks(streamed, 1000003), { mtime: 1762770000000 });
        out.streamReads = Math.max(0, ...reads);                // what the store read back of it: its header at most
        const sn = nodes.get('/user/Streamed.sav');
        out.streamNode = { state: sn?.vault, inMemory: sn?.contents.length, size: FS.stat('/user/Streamed.sav').size, mtime: +FS.stat('/user/Streamed.sav').mtime };
        out.streamParts = (await partKeys()).length - partsBefore;
        out.streamListed = (await vault.records()).map((r) => r.key).filter((k) => k.startsWith(PART) || k === '/user/Streamed.sav');
        const sback = new Uint8Array(await (await vault.blob('/user/Streamed.sav')).arrayBuffer());
        out.streamSame = sback.length === streamed.length && sback.every((b, i) => b === streamed[i]);
        // The game reads it in pieces through the parts.
        await vault.openForGame(sn, 0);
        await vault.readForGame(sn, 5 * MB - 10, 30);
        const piece = new Uint8Array(30);
        out.streamPiece = { state: sn.vault, n: sn.stream_ops.read({ node: sn }, piece, 0, 30, 5 * MB - 10), same: piece.every((b, i) => b === streamed[5 * MB - 10 + i]) };
        // Its Blob fails at a read (as WebKit's did for a game file, an iPad, 7 December 2026): read again from its record.
        sn.vaultBlob.slice = () => ({ arrayBuffer: () => Promise.reject(Object.assign(new Error('The object can not be found here.'), { name: 'NotFoundError' })) });
        let serr = null;
        try { await vault.readForGame(sn, 1 * MB + 5, 40); } catch (e) { serr = e.message; }
        const spiece = new Uint8Array(40);
        let sn2 = -1;
        try { sn2 = sn.stream_ops.read({ node: sn }, spiece, 0, 40, 1 * MB + 5); } catch (e) { serr = serr ?? e.message; }
        out.streamReadAgain = { n: sn2, same: spiece.every((b, i) => b === streamed[1 * MB + 5 + i]), serr };
        vault.settle(sn);
        // A rename keeps its parts; an older copy shares them.
        FS.rename('/user/Streamed.sav', '/user/Streamed 2.sav');
        await vault.persist();
        out.streamCopied = await vault.copy('/user/Streamed 2.sav', '/user/backups/Streamed (before edit).sav');
        const renamed = new Uint8Array(await (await vault.blob('/user/Streamed 2.sav')).arrayBuffer());
        out.streamRenamed = renamed.length === streamed.length && renamed[renamed.length - 1] === 3;
        // A stream that is no save: refused, and none of its parts stay.
        const before2 = (await partKeys()).length;
        out.streamBad = await storeSaveStream(FS, 'Bad.sav', inChunks(new Uint8Array(5 * MB), 700000));
        out.streamBadParts = (await partKeys()).length - before2;
        out.streamBadFile = nodes.has('/user/Bad.sav');
        const other = createVault({ FS: (() => { const n2 = new Map(); return { ...FS, lookupPath(p) { if (n2.has(p)) return { node: n2.get(p) }; if (dirs.has(p)) return { node: { path: p } }; throw enoent(p); },
          writeFile(p, data) { const n = n2.get(p) ?? { path: p }; n2.set(p, n); n.contents = data; n.usedBytes = data.length; n.mtime = Date.now(); }, stat(p) { return { mode: 0o100644, size: n2.get(p).usedBytes, mtime: new Date(n2.get(p).mtime) }; } }; })(), stable: 0 });
        await other.open(); other.active = true;
        out.nextVisit = (await other.mount()).files;
        // The parts stay while a record names them (the save and its older copy), and go at the vault's round once none
        // does (and at the next start, for parts that a closed tab left).
        const streamedId = (await vault.records()).find((rec) => rec.key === '/user/Streamed 2.sav')?.partsId;
        const partsOf = async (id) => (await partKeys()).filter((k) => k.startsWith(`${PART}${id}:`)).length;
        out.partsKept = await partsOf(streamedId);
        FS.unlink('/user/Streamed 2.sav');
        await vault.persist();
        out.partsWhileCopy = await partsOf(streamedId);
        FS.unlink('/user/backups/Streamed (before edit).sav');
        await vault.persist();
        out.partsAfterRound = await partsOf(streamedId);
        const third = createVault({ FS: (() => { const n3 = new Map(); return { ...FS, lookupPath(p) { if (n3.has(p)) return { node: n3.get(p) }; if (dirs.has(p)) return { node: { path: p } }; throw enoent(p); },
          writeFile(p, data) { const n = n3.get(p) ?? { path: p }; n3.set(p, n); n.contents = data; n.usedBytes = data.length; n.mtime = Date.now(); }, stat(p) { return { mode: 0o100644, size: n3.get(p).usedBytes, mtime: new Date(n3.get(p).mtime) }; } }; })(), stable: 0 });
        await third.open(); third.active = true;
        await third.mount();
        out.partsAfter = await partsOf(streamedId);
        // A save the game wrote goes into the storage in parts of 4 MB, never as one Blob of its size: that Blob was a
        // second copy of the save in the tab's memory beside the game's own (an iPhone closed the tab after a save,
        // 21 November 2026). Saved again, the parts of the version it replaces go at the same round.
        const RealBlob = Blob, copies = [];
        globalThis.Blob = class extends RealBlob {
          constructor(parts = [], o) { super(parts, o); for (const x of parts) if (ArrayBuffer.isView(x) || x instanceof ArrayBuffer) copies.push(x.byteLength); }
        };
        const wname = '/user/Written 2003-05-01.sav', partsBefore3 = (await partKeys()).length;
        try {
          FS.writeFile(wname, make(11));
          await vault.persist();
          const wn = FS.lookupPath(wname).node;
          out.written = { largestCopy: Math.max(0, ...copies), state: wn.vault, inMemory: wn.contents.length, parts: (await partKeys()).length - partsBefore3 };
          const wb = new Uint8Array(await (await vault.blob(wname)).arrayBuffer());
          out.writtenSame = wb.length === SIZE && wb.every((x, i) => x === pattern(i, 11));
          const anew = (salt) => { vault.openForGame(FS.lookupPath(wname).node, 577); FS.writeFile(wname, make(salt)); vault.settle(FS.lookupPath(wname).node); };
          anew(12); await vault.persist();
          anew(13); await vault.persist();
          out.writtenPartsAfter = (await partKeys()).length - partsBefore3;
          const wb2 = new Uint8Array(await (await vault.blob(wname)).arrayBuffer());
          out.writtenSameAfter = wb2.length === SIZE && wb2[1000] === pattern(1000, 13) && wb2[SIZE - 1] === pattern(SIZE - 1, 13);
          // The cloud upload reads a save the game just wrote: it waits for the vault to store it and reads the stored
          // copy, not a Blob made from the file in memory (the upload once made a third copy while the vault stored).
          const { storedFirst, readBlobNow } = await import('/saves.js');
          anew(14);
          copies.length = 0;
          await storedFirst(FS, wname);
          const ub = readBlobNow(FS, wname);
          const ublob = ub instanceof Promise ? await ub : ub;
          out.uploadRead = { state: FS.lookupPath(wname).node.vault, size: ublob.size, largestCopy: Math.max(0, ...copies) };
        } finally { globalThis.Blob = RealBlob; }
        // A game file (gameFile, loader.js): a placeholder of its size that reads from its source (the browser's cache) in
        // pieces when the game opens it, never whole; the page reads it whole through the vault (the editor); the vault's
        // rounds and records leave it alone (it is no save of the player's).
        const gsize = 9 * MB + 77, gbytes = make(9).subarray(0, gsize);
        let sourced = 0;
        vault.gameFile('/game/Data/language.ldb', gsize, async () => { sourced++; return new Blob([gbytes]); });
        const gnode = FS.lookupPath('/game/Data/language.ldb').node;
        out.gamePlaceholder = { state: gnode.vault, inMemory: gnode.contents.length, size: FS.stat('/game/Data/language.ldb').size };
        reads.length = 0;
        const gw = vault.openForGame(gnode, 0);
        if (gw) await gw;
        const gwait = vault.readForGame(gnode, 4 * MB - 50, 100);
        if (gwait) await gwait;
        const gbuf = new Uint8Array(100), gn = gnode.stream_ops.read({ node: gnode }, gbuf, 0, 100, 4 * MB - 50);
        out.gameRead = { n: gn, same: gbuf.every((x, i) => x === pattern(4 * MB - 50 + i, 9)), largest: Math.max(0, ...reads), state: gnode.vault, sourced };
        // The Blob a game file was opened with fails at a read (WebKit, NotFoundError "The object can not be found here.",
        // after the browser closed its storage: an iPad, 7 December 2026, then the game's Setup..cpp 1672): the read asks the
        // source again for a fresh copy (not from the cache) and reads once more.
        const bsize = 5 * MB + 3, bbytes = make(5).subarray(0, bsize), asked = [];
        const broken = new Blob([bbytes]);
        broken.slice = () => ({ arrayBuffer: () => Promise.reject(Object.assign(new Error('The object can not be found here.'), { name: 'NotFoundError' })) });
        vault.gameFile('/game/Data/city.dat', bsize, async (opts) => { asked.push(opts?.fresh === true); return asked.length === 1 ? broken : new Blob([bbytes]); });
        const bnode = FS.lookupPath('/game/Data/city.dat').node;
        const bw = vault.openForGame(bnode, 0);
        if (bw) await bw;
        let berr = null;
        try { const w = vault.readForGame(bnode, 3 * MB, 64); if (w) await w; } catch (e) { berr = e.message; }
        const bbuf = new Uint8Array(64);
        let bn = -1;
        try { bn = bnode.stream_ops.read({ node: bnode }, bbuf, 0, 64, 3 * MB); } catch (e) { berr = berr ?? e.message; }
        out.gameReadAgain = { n: bn, same: bbuf.every((x, i) => x === pattern(3 * MB + i, 5)), asked, berr };
        vault.settle(bnode);
        vault.settle(gnode);
        const gb = await vault.bytes('/game/Data/language.ldb');
        out.gameBytes = { length: gb.length, same: gb.every((x, i) => x === pattern(i, 9)) };
        await vault.persist();
        out.gameNotStored = !(await vault.records()).some((rec) => rec.key.startsWith('/game/'));
        out.gameCount = vault.gameFiles;
        // The Asyncify engine (instantiate with its Asyncify) waits at most waitLimitMs for a read: a read the browser never
        // ends tries a fresh copy once, then fails with a reason (the game gets EIO), never a hang; a slow read within the
        // limit reads. Under JSPI (no instantiate with asyncify) there is no limit.
        const slowVault = createVault({ FS, waitLimitMs: 300 });
        const lim_A = { State: { Normal: 0, Unwinding: 1, Rewinding: 2 }, state: 0, currData: null, handleSleep() {} };
        out.limitHooked = slowVault.instantiate({ env: { __syscall_openat: () => 0, fd_read: () => 0 } }, () => {}, 'data:application/wasm;base64,AGFzbQEAAAA=', { asyncify: () => lim_A });
        const lim_hsize = 2 * MB, lim_hung = [];
        const lim_never = { size: lim_hsize, slice: () => ({ arrayBuffer: () => new Promise(() => {}) }) };
        slowVault.gameFile('/game/Data/hung.dat', lim_hsize, async (opts) => { lim_hung.push(opts?.fresh === true); return lim_never; });
        const lim_hnode = FS.lookupPath('/game/Data/hung.dat').node;
        const lim_hw = slowVault.openForGame(lim_hnode, 0);
        if (lim_hw) await lim_hw;
        const lim_t0 = performance.now();
        let lim_herr = null;
        try { const w = slowVault.readForGame(lim_hnode, 0, 64); if (w) await w; } catch (e) { lim_herr = e.message; }
        out.hung = { ms: Math.round(performance.now() - lim_t0), herr: lim_herr, hung: lim_hung };
        const lim_ssize = 2 * MB + 5, lim_sbytes = make(2).subarray(0, lim_ssize);
        const lim_slowBlob = new Blob([lim_sbytes]), lim_sliceOf = lim_slowBlob.slice.bind(lim_slowBlob);
        lim_slowBlob.slice = (...a) => { const part = lim_sliceOf(...a); return { arrayBuffer: () => new Promise((ok) => setTimeout(() => ok(part.arrayBuffer()), 100)) }; };
        slowVault.gameFile('/game/Data/slow.dat', lim_ssize, async () => lim_slowBlob);
        const lim_snode = FS.lookupPath('/game/Data/slow.dat').node;
        const lim_sw = slowVault.openForGame(lim_snode, 0);
        if (lim_sw) await lim_sw;
        let slowErr = null;
        try { const w = slowVault.readForGame(lim_snode, 1 * MB, 64); if (w) await w; } catch (e) { slowErr = e.message; }
        const lim_sbuf = new Uint8Array(64), lim_sn = lim_snode.stream_ops.read({ node: lim_snode }, lim_sbuf, 0, 64, 1 * MB);
        out.slow = { serr: slowErr, n: lim_sn, same: lim_sbuf.every((x, i) => x === pattern(1 * MB + i, 2)) };
        // Review C74: the limit is for the browser's storage only, not for a download from the server. A fresh copy that
        // comes slowly but steadily for longer than the limit (0.9 s at 0.3 s: a piece every 0.1 s), and an open whose
        // source is such a download (the cache lost the file), read the right bytes.
        const dlSize = 2 * MB + 9, dlBytes = make(4).subarray(0, dlSize);
        const download = () => new Promise((ok) => { const parts = []; let k = 0; const t = setInterval(() => { parts.push(dlBytes.subarray(k * (dlSize / 9 | 0), k === 8 ? dlSize : (k + 1) * (dlSize / 9 | 0))); if (++k === 9) { clearInterval(t); ok(new Blob(parts)); } }, 100); });
        const lostBlob = new Blob([dlBytes]);
        lostBlob.slice = () => ({ arrayBuffer: () => Promise.reject(Object.assign(new Error('The object can not be found here.'), { name: 'NotFoundError' })) });
        const dlAsked = [];
        slowVault.gameFile('/game/Data/lost.dat', dlSize, async (opts) => { dlAsked.push(opts?.fresh === true); return opts?.fresh ? download() : lostBlob; });
        const dlNode = FS.lookupPath('/game/Data/lost.dat').node;
        const dlOpen = slowVault.openForGame(dlNode, 0);
        if (dlOpen) await dlOpen;
        let dlErr = null;
        try { const w = slowVault.readForGame(dlNode, 1 * MB, 64); if (w) await w; } catch (x) { dlErr = x.message; }
        const dlBuf = new Uint8Array(64);
        let dlN = -1;
        try { dlN = dlNode.stream_ops.read({ node: dlNode }, dlBuf, 0, 64, 1 * MB); } catch (x) { dlErr = dlErr ?? x.message; }
        out.slowFresh = { dlErr, n: dlN, same: dlBuf.every((x, i) => x === pattern(1 * MB + i, 4)), dlAsked };
        slowVault.gameFile('/game/Data/missed.dat', dlSize, async () => download());
        const msNode = FS.lookupPath('/game/Data/missed.dat').node;
        let msErr = null;
        try { const w = slowVault.openForGame(msNode, 0); if (w) await w; } catch (x) { msErr = x.message; }
        out.slowOpen = { msErr, state: msNode.vault };
        // Without the vault (an Asyncify engine): the file is in the user folder, in memory, as before.
        useVault(null);
        out.plainWhy = await storeSave(FS, 'Plain.sav', new Blob([save(1000, 1)]));
        out.plain = { inMemory: nodes.get('/user/Plain.sav')?.contents.length, state: nodes.get('/user/Plain.sav')?.vault ?? null };
      } catch (e) { out.error = e.stack ?? String(e); }
      Blob.prototype.arrayBuffer = realBuffer;
      return out;
    });
    // A record the browser can no longer read (7 December 2026: "Legia 2001-06-16.sav", NotReadableError at every read,
    // then the game's "Disk Space Error" and Setup..cpp 1044): Chromium kept a record as a reference to a file that
    // changed or went. On another origin, so its storage starts empty.
    const page2 = await browser.newPage();
    await page2.goto(`http://localhost:${server.address().port}/`);
    const u = await page2.evaluate(async () => {
      const out = {};
      try {
        const { createVault, VAULT_DB, VAULT_VERSION } = await import('/vault.js');
        const makeFS = () => {
          const nodes = new Map(), dirs = new Set(['/', '/user']);
          const enoent = (p) => Object.assign(new Error(`ENOENT ${p}`), { errno: 44 });
          return { nodes, streams: [], cwd: () => '/',
            mkdirTree: (p) => { let cur = ''; for (const part of p.split('/').filter(Boolean)) { cur += `/${part}`; dirs.add(cur); } },
            lookupPath(p) { if (nodes.has(p)) return { node: nodes.get(p) }; if (dirs.has(p)) return { node: { path: p } }; throw enoent(p); },
            getPath: (n) => n.path,
            writeFile(p, data) { const n = nodes.get(p) ?? { path: p, stream_ops: { read: () => 0 } }; nodes.set(p, n); n.contents = data; n.usedBytes = data.length; n.mtime = Date.now(); },
            unlink(p) { if (!nodes.delete(p)) throw enoent(p); },
            stat(p) { return { mode: 0o100644, size: nodes.get(p).usedBytes, mtime: new Date(nodes.get(p).mtime) }; } };
        };
        const dir = await navigator.storage.getDirectory();
        const fileRef = async (name, bytes) => { const h = await dir.getFileHandle(name, { create: true }); const w = await h.createWritable(); await w.write(bytes); await w.close(); return { h, file: await h.getFile() }; };
        const idb = await new Promise((ok, bad) => { const r = indexedDB.open(VAULT_DB, VAULT_VERSION); r.onupgradeneeded = () => r.result.createObjectStore('files'); r.onsuccess = () => ok(r.result); r.onerror = () => bad(r.error); });
        const putRaw = (key, value) => new Promise((ok, bad) => { const t = idb.transaction('files', 'readwrite'); t.objectStore('files').put(value, key); t.oncomplete = ok; t.onerror = () => bad(t.error); });
        const bytes = (n, v) => new Uint8Array(n).fill(v);
        // Three records by reference (as an upload before 18 November 2026), and one the vault keeps itself.
        const changed = await fileRef('changed', bytes(64, 1)), gone = await fileRef('gone', bytes(64, 2)), later = await fileRef('later', bytes(64, 3));
        await putRaw('/user/Legia 2001-06-16.sav', { size: 64, mtime: 1000, blob: changed.file });
        await putRaw('/user/Gone.sav', { size: 64, mtime: 1000, blob: gone.file });
        await putRaw('/user/Later.sav', { size: 64, mtime: 1000, blob: later.file });
        await putRaw('/user/Good.sav', { size: 64, mtime: 1000, blob: new Blob([bytes(64, 4)]) });
        idb.close();
        { const w = await changed.h.createWritable(); await w.write(bytes(80, 9)); await w.close(); }    // the file changed
        await dir.removeEntry('gone');                                                                   // the file went
        // The next visit: the vault mounts its records.
        const FS = makeFS(), vault = createVault({ FS, stable: 0 });
        await vault.open(); vault.active = true;
        const mounted = await vault.mount();
        out.mounted = mounted.files;
        out.mountedList = (mounted.list ?? []).map((x) => `${x.key} ${x.size}`).sort();
        out.unreadable = vault.unreadable().map((x) => x.key).sort();
        out.unreadableSize = vault.unreadable().find((x) => x.key === '/user/Gone.sav')?.size;
        out.placeholders = [...FS.nodes.keys()].sort();
        await vault.persist();
        out.keptAfterRound = (await vault.records()).map((x) => x.key).sort();
        // One that becomes unreadable while the page runs: the game's open fails, and nothing is read for it.
        { const w = await later.h.createWritable(); await w.write(bytes(70, 8)); await w.close(); }
        const node = FS.lookupPath('/user/Later.sav').node;
        try { await vault.openForGame(node, 0); out.openLater = 'opened'; } catch (e) { out.openLater = `errno ${e.errno ?? e.message}`; }
        out.unreadableAfterOpen = vault.unreadable().map((x) => x.key).sort();
        out.laterPlaceholder = FS.nodes.has('/user/Later.sav');
        // The player's choice: Remove takes the record away; a new copy under the name clears the mark.
        await vault.forget('/user/Legia 2001-06-16.sav');
        await vault.adopt('/user/Gone.sav', new Blob([bytes(64, 5)]), 2000);
        out.afterForget = (await vault.records()).map((x) => x.key).sort();
        out.unreadableAtEnd = vault.unreadable().map((x) => x.key).sort();
        out.goneBack = new Uint8Array(await vault.blob('/user/Gone.sav').then((b) => b.arrayBuffer()))[0];
        // Review C46: a failure that passes. Remove reads the save again first: one that reads now is back (a placeholder,
        // no mark), and forget does not delete a save that reads.
        const realBuffer = Blob.prototype.arrayBuffer;
        let failing = true;
        Blob.prototype.arrayBuffer = function () { return failing ? Promise.reject(new DOMException('busy disk', 'NotReadableError')) : realBuffer.call(this); };
        const FS2 = makeFS(), vault2 = createVault({ FS: FS2, stable: 0 });
        try { await vault2.open(); vault2.active = true; await vault2.mount(); } finally { failing = false; Blob.prototype.arrayBuffer = realBuffer; }
        out.flakyMarked = vault2.unreadable().some((x) => x.key === '/user/Good.sav') && !FS2.nodes.has('/user/Good.sav');
        out.retry = await vault2.retry('/user/Good.sav');
        out.flakyBack = FS2.nodes.has('/user/Good.sav') && !vault2.unreadable().some((x) => x.key === '/user/Good.sav');
        out.forgetReadable = await vault2.forget('/user/Good.sav');
        out.retryBroken = await vault2.retry('/user/Later.sav');
        out.keptReadable = (await vault2.records()).some((x) => x.key === '/user/Good.sav');
        await vault2.persist();
        out.keptAfterRound2 = (await vault2.records()).map((x) => x.key).sort();
        // Review C47: without JSPI the files come back into the user folder (materialize) and the vault empties, all but
        // the record that cannot be read: the saves are not kept twice in the browser's storage.
        const FS3 = makeFS(), vault3 = createVault({ FS: FS3, stable: 0 });
        await vault3.open();
        out.materialized = await vault3.materialize();
        out.restoredFiles = [...FS3.nodes.keys()].sort();
        await vault3.clear();
        out.afterClear = (await vault3.records()).map((x) => x.key);
        out.unreadableAfterClear = vault3.unreadable().map((x) => x.key);
      } catch (e) { out.error = e.stack ?? String(e); }
      return out;
    });
    check('unreadable records: no error', !u.error, u.error ?? '');
    check('a record the browser can no longer read gets no placeholder: the game never sees it; the others do',
      u.mounted === 2 && JSON.stringify(u.placeholders) === '["/user/Good.sav","/user/Later.sav"]', JSON.stringify([u.mounted, u.placeholders]));
    check('the vault lists the records it mounted, with their size, for the log (looin4, 7 December 2026)',
      JSON.stringify(u.mountedList) === '["/user/Good.sav 64","/user/Later.sav 64"]', JSON.stringify(u.mountedList));
    check('the vault names them, with their size', JSON.stringify(u.unreadable) === '["/user/Gone.sav","/user/Legia 2001-06-16.sav"]' && u.unreadableSize === 64, JSON.stringify([u.unreadable, u.unreadableSize]));
    check('nothing is deleted by itself: the vault\'s round keeps their records', JSON.stringify(u.keptAfterRound) === '["/user/Gone.sav","/user/Good.sav","/user/Later.sav","/user/Legia 2001-06-16.sav"]', JSON.stringify(u.keptAfterRound));
    check('one that becomes unreadable while the page runs: the game\'s open fails, it is named, and its placeholder goes',
      /^errno 44$/.test(u.openLater ?? '') && u.unreadableAfterOpen?.includes('/user/Later.sav') && u.laterPlaceholder === false, JSON.stringify([u.openLater, u.unreadableAfterOpen, u.laterPlaceholder]));
    check('Remove takes the record away; a new copy under the name clears the mark and reads back',
      !u.afterForget?.includes('/user/Legia 2001-06-16.sav') && JSON.stringify(u.unreadableAtEnd) === '["/user/Later.sav"]' && u.goneBack === 5, JSON.stringify([u.afterForget, u.unreadableAtEnd, u.goneBack]));
    check('a failure that passes: the save is marked, then Remove\'s second read brings it back, and forget keeps a save that reads',
      u.flakyMarked && u.retry === true && u.flakyBack && u.forgetReadable === false && u.retryBroken === false && u.keptReadable
        && JSON.stringify(u.keptAfterRound2) === '["/user/Gone.sav","/user/Good.sav","/user/Later.sav"]', JSON.stringify([u.flakyMarked, u.retry, u.flakyBack, u.forgetReadable, u.retryBroken, u.keptAfterRound2]));
    check('without JSPI: the readable files come back into the user folder and leave the vault; the unreadable one stays there',
      u.materialized === 2 && JSON.stringify(u.restoredFiles) === '["/user/Gone.sav","/user/Good.sav"]' && JSON.stringify(u.afterClear) === '["/user/Later.sav"]'
        && JSON.stringify(u.unreadableAfterClear) === '["/user/Later.sav"]', JSON.stringify([u.materialized, u.restoredFiles, u.afterClear, u.unreadableAfterClear]));
    const MB = 1 << 20, SIZE = 18 * MB + 123;
    check('no error', !r.error, r.error ?? '');
    // One byte is read at the open, to see that the browser can still read the record (an unreadable one fails the open).
    check('a save opened to be read: nothing is loaded from the storage but one byte', r.opened?.state === 'lazy' && r.opened.inMemory === 0 && JSON.stringify(r.opened.storageReads) === '[1]', JSON.stringify(r.opened));
    check('its header (270 KB) comes with one piece of at most 4 MB, not the whole 18 MB',
      r.header?.n === 270336 && r.header.same && r.afterHeader.largest <= 4 * MB && r.afterHeader.total <= 4 * MB + 1, JSON.stringify([r.header, r.afterHeader]));
    check('a read across two pieces, and one at the end of the file', r.acrossPieces?.n === 200 && r.acrossPieces.same && r.atEnd?.n === 10 && r.atEnd.same, JSON.stringify([r.acrossPieces, r.atEnd]));
    check('a read whose pieces were not asked for fails, it gives no wrong bytes', /^error/.test(r.unasked ?? ''), r.unasked);
    check('closed, it is a placeholder again; opened again, nothing new is read from the storage',
      r.closed === 'out' && r.reopenWaits === false && r.headerAgain?.same && r.readsForReopen === 0, JSON.stringify([r.closed, r.reopenWaits, r.readsForReopen]));
    check('the whole file reads right through the pieces, never more than 4 MB at once', r.whole?.all && r.whole.largest <= 4 * MB, JSON.stringify(r.whole));
    check('a new version of the save: its bytes, not the old pieces', r.newVersion?.n === 1000 && r.newVersion.same, JSON.stringify(r.newVersion));
    check('opened to be written: the whole file is in memory', r.forWriting?.state === 'in' && r.forWriting.inMemory === SIZE, JSON.stringify(r.forWriting));
    check('an upload goes into the storage in parts: no read larger than a part (4 MB), the user folder gets a placeholder',
      r.upload?.why === null && r.upload.largestRead <= 4 * MB && r.upload.state === 'out' && r.upload.inMemory === 0
        && r.upload.size === 0x416ec + 9 * MB && r.upload.mtime === 1762770000000, JSON.stringify(r.upload));
    check('a cloud save goes into the vault as bytes the vault keeps, and leaves no file on the browser\'s disk',
      r.diskWhy === null && r.diskSame === true && r.diskLeft === 0, JSON.stringify([r.copiesFiles, r.diskWhy, r.diskSame, r.diskLeft]));
    check('a cloud download as a stream goes into the vault in parts of 4 MB, never read whole; the user folder gets a placeholder',
      r.streamWhy === null && r.streamNode?.state === 'out' && r.streamNode.inMemory === 0 && r.streamNode.size === 9 * MB + 12345 + 0x416ec
        && r.streamNode.mtime === 1762770000000 && r.streamParts === 3 && r.streamReads <= 0x416ec, JSON.stringify([r.streamWhy, r.streamNode, r.streamParts, r.streamReads]));
    check('its parts are no files: the vault lists the save once', JSON.stringify(r.streamListed) === '["/user/Streamed.sav"]', JSON.stringify(r.streamListed));
    check('it reads back whole, and the game reads a piece across two parts', r.streamSame && r.streamPiece?.n === 30 && r.streamPiece.same && r.streamPiece.state === 'lazy', JSON.stringify(r.streamPiece));
    check('renamed and copied (the editor\'s older copy), it keeps its bytes', r.streamRenamed && r.streamCopied === true, JSON.stringify([r.streamRenamed, r.streamCopied]));
    check('a stream that is no save is refused, and leaves no parts and no file', typeof r.streamBad === 'string' && r.streamBadParts === 0 && !r.streamBadFile, JSON.stringify([r.streamBad, r.streamBadParts]));
    check('a save the game wrote goes into the storage in parts of 4 MB, never as one copy of its size; it reads back the same',
      r.written?.largestCopy <= 4 * MB && r.written.state === 'out' && r.written.inMemory === 0 && r.written.parts === 5 && r.writtenSame, JSON.stringify(r.written));
    check('saved twice more: the parts of the versions it replaced go at the same round, and it reads the last version',
      r.writtenPartsAfter === 5 && r.writtenSameAfter, `${r.writtenPartsAfter} parts`);
    check('the cloud upload of a save just written waits for the vault and reads the stored copy, not one made from memory',
      r.uploadRead?.state === 'out' && r.uploadRead.size === SIZE && r.uploadRead.largestCopy <= 4 * MB, JSON.stringify(r.uploadRead));
    check('the parts stay while a record names them, and go at the vault\'s round once none does', r.partsKept >= 3 && r.partsWhileCopy === r.partsKept && r.partsAfterRound === 0 && r.partsAfter === 0, JSON.stringify([r.partsKept, r.partsWhileCopy, r.partsAfterRound, r.partsAfter]));
    check('a save the player picked (Upload) stays readable after its file is deleted (Chromium kept only a reference)',
      r.copiesFiles === false && r.pickedWhy === null && r.pickedSame === true, JSON.stringify([r.copiesFiles, r.pickedWhy, r.pickedSame]));
    check('it stays through the vault\'s round, reads back the same, and the next visit lists it', r.uploadKept === 0 && r.uploadSame && r.nextVisit >= 2, JSON.stringify([r.uploadKept, r.uploadSame, r.nextVisit]));
    check('a renamed save keeps its bytes when a new file is stored under its old name before the vault\'s round',
      JSON.stringify(r.renamedThenAdopted) === JSON.stringify({ old: [0x416ec + 9 * MB, 5], now: [0x416ec + 2 * MB, 9] }), JSON.stringify(r.renamedThenAdopted));
    check('the save editor\'s older copy is a copy of the record: the save stays listed, each keeps its bytes',
      JSON.stringify(r.copied) === JSON.stringify({ copied: true, listedBetween: 0x416ec + 3 * MB, old: [0x416ec + 3 * MB, 4], now: [0x416ec + MB, 6], backupState: 'out' }),
      JSON.stringify(r.copied));
    check('a file not yet in the vault is not copied by it (the editor copies it itself)', r.copyOfFresh === false, String(r.copyOfFresh));
    check('a file that is not a save is refused and not stored; an empty one says so',
      /not a saved game/.test(r.junk ?? '') && r.junkStored === false && /empty \(0 bytes\)/.test(r.empty ?? ''), JSON.stringify([r.junk, r.junkStored, r.empty]));
    check('a game file is a placeholder of its size: nothing of it in memory', r.gamePlaceholder?.state === 'out' && r.gamePlaceholder.inMemory === 0 && r.gamePlaceholder.size === 9 * MB + 77, JSON.stringify(r.gamePlaceholder));
    check('the game reads it in pieces from its source (the cache), across two pieces, never whole',
      r.gameRead?.n === 100 && r.gameRead.same && r.gameRead.largest <= 4 * MB && r.gameRead.state === 'lazy' && r.gameRead.sourced === 1, JSON.stringify(r.gameRead));
  check('a save whose Blob fails at a read is read again from its record', r.streamReadAgain?.n === 40 && r.streamReadAgain.same
    && !r.streamReadAgain.serr, JSON.stringify(r.streamReadAgain));
  check('a game file whose Blob fails at a read is read again from a fresh copy of its source (an iPad, 7 December 2026)',
    r.gameReadAgain?.n === 64 && r.gameReadAgain.same && JSON.stringify(r.gameReadAgain.asked) === '[false,true]' && !r.gameReadAgain.berr,
    JSON.stringify(r.gameReadAgain));
    check('the page reads it whole through the vault (the editor), and the vault\'s rounds and records leave it alone',
      r.gameBytes?.length === 9 * MB + 77 && r.gameBytes.same && r.gameNotStored === true && r.gameCount === 2, JSON.stringify([r.gameBytes, r.gameNotStored, r.gameCount]));
    check('the Asyncify engine: a read the browser never ends fails after the limit, with one fresh try, and says why',
      r.limitHooked === true && r.hung?.herr && /took more than 0.3 s/.test(r.hung.herr) && r.hung.ms >= 550 && r.hung.ms < 3000
        && JSON.stringify(r.hung.hung) === '[false,true]', JSON.stringify([r.limitHooked, r.hung]));
    check('the Asyncify engine: a fresh copy from the server that takes longer than the limit, bytes coming all along, is read (review C74)',
      r.slowFresh && !r.slowFresh.dlErr && r.slowFresh.n === 64 && r.slowFresh.same && JSON.stringify(r.slowFresh.dlAsked) === '[false,true]', JSON.stringify(r.slowFresh));
    check('the Asyncify engine: an open whose file comes from the server for longer than the limit opens (review C74)',
      r.slowOpen && !r.slowOpen.msErr && r.slowOpen.state === 'lazy', JSON.stringify(r.slowOpen));
    check('the Asyncify engine: a slow read within the limit reads the right bytes', r.slow && !r.slow.serr && r.slow.n === 64 && r.slow.same, JSON.stringify(r.slow));
    check('without the vault a save goes into the user folder in memory, as before', r.plainWhy === null && r.plain?.inMemory === 0x416ec + 1000 && r.plain.state === null, JSON.stringify([r.plainWhy, r.plain]));
    // ---- The saves vault on the Asyncify engine (10 December 2026, the owner's go) ----
    // An iPhone on the Asyncify engine read every stored save into memory at the start (IDBFS, or the vault's restore)
    // and iOS closed the tab in a loop. A hooked Asyncify engine now keeps the saves in the vault as JSPI does. In a fresh
    // browser context (its own IndexedDB): the saves IDBFS kept move into the vault one at a time (none lost, none twice,
    // one a JSPI visit stored kept); the game reads a save through the Asyncify engine's hooked open and read (a stand-in
    // of Emscripten's Asyncify, a real WebAssembly memory), one wait for its Blob and one per 4 MB piece, not one per
    // open; a page call while the game sleeps cannot open a placeholder (EIO, no wait); an open to write brings the whole
    // save in, and what the game writes is stored; a JSPI visit after it finds every save.
    {
      const ctx2 = await browser.newContext();
      const page2 = await ctx2.newPage();
      await page2.goto(`http://127.0.0.1:${server.address().port}/`);
      const a = await page2.evaluate(async () => {
        const { createVault } = await import('/vault.js');
        const out = {}, logs = [];
        const MB = 1 << 20, SIZE = 9 * MB + 77;
        const pattern = (i, salt = 0) => (i * 7 + (i >>> 16) + salt) & 255;
        const make = (salt) => { const b = new Uint8Array(SIZE); for (let i = 0; i < SIZE; i++) b[i] = pattern(i, salt); return b; };
        const sameAs = (b, salt, from = 0) => b.every((x, i) => x === pattern(from + i, salt));
        const memRead = (stream, buffer, offset, length, position) => {
          const c = stream.node.contents, n = Math.max(0, Math.min(length, stream.node.usedBytes - position));
          buffer.set(c.subarray(position, position + n), offset);
          return n;
        };
        const makeFS = () => {
          const nodes = new Map(), dirs = new Set(['/', '/user']);
          const enoent = (p) => Object.assign(new Error(`ENOENT ${p}`), { errno: 44 });
          const fs = { nodes, streams: [], cwd: () => '/',
            mkdirTree: (p) => { let cur = ''; for (const part of p.split('/').filter(Boolean)) { cur += `/${part}`; dirs.add(cur); } },
            modeStringToFlags: (m) => (m.includes('w') ? 577 : 0),
            lookupPath(p) { if (nodes.has(p)) return { node: nodes.get(p) }; if (dirs.has(p)) return { node: { path: p } }; throw enoent(p); },
            getPath: (n) => n.path,
            writeFile(p, data) { const n = nodes.get(p) ?? { path: p, stream_ops: { read: memRead } }; nodes.set(p, n); n.contents = data; n.usedBytes = data.length; n.mtime = Date.now(); },
            readFile(p) { const n = nodes.get(p); if (!n) throw enoent(p); return n.contents.slice(0, n.usedBytes); },
            open(p) { const node = fs.lookupPath(p).node; const st = { node, position: 0 }; fs.streams.push(st); return st; },
            close(st) { const i = fs.streams.indexOf(st); if (i >= 0) fs.streams[i] = null; },
            unlink(p) { if (!nodes.delete(p)) throw enoent(p); },
            rename(x, y) { const n = nodes.get(x); if (!n) throw enoent(x); nodes.delete(x); nodes.set(y, n); n.path = y; },
            readdir(d) {
              if (!dirs.has(d)) throw enoent(d);
              const names = new Set(['.', '..']);
              for (const p of [...nodes.keys(), ...dirs]) if (p.startsWith(`${d}/`)) names.add(p.slice(d.length + 1).split('/')[0]);
              return [...names];
            },
            stat(p) {
              if (nodes.has(p)) return { mode: 0o100644, size: nodes.get(p).usedBytes, mtime: new Date(nodes.get(p).mtime) };
              if (dirs.has(p)) return { mode: 0o040755, size: 0, mtime: new Date(0) };
              throw enoent(p);
            },
            isFile: (m) => (m & 0o170000) === 0o100000, isDir: (m) => (m & 0o170000) === 0o040000 };
          return fs;
        };
        const idbOpen = () => new Promise((ok, bad) => {
          const r = indexedDB.open('/user', 21);
          r.onupgradeneeded = () => { const st = r.result.createObjectStore('FILE_DATA'); st.createIndex('timestamp', 'timestamp', { unique: false }); };
          r.onsuccess = () => ok(r.result); r.onerror = () => bad(r.error);
        });
        const idbPut = async (entries) => { const d = await idbOpen(); await new Promise((ok, bad) => { const t = d.transaction('FILE_DATA', 'readwrite'); for (const [k, v] of entries) t.objectStore('FILE_DATA').put(v, k); t.oncomplete = ok; t.onerror = () => bad(t.error); }); d.close(); };
        const idbKeys = async () => { const d = await idbOpen(); const keys = await new Promise((ok) => { const q = d.transaction('FILE_DATA').objectStore('FILE_DATA').getAllKeys(); q.onsuccess = () => ok(q.result); }); d.close(); return keys.sort(); };
        try {
          // A JSPI visit stored one save in the vault (the owner's case: a JSPI device, then ?engine=asyncify).
          const FS0 = makeFS(), v0 = createVault({ FS: FS0, stable: 0 });
          await v0.open(); v0.active = true; await v0.mount();
          FS0.writeFile('/user/Jspi C.sav', make(3));
          await v0.persist();
          // An Asyncify visit before the vault kept two saves and the settings in IDBFS (Emscripten's format).
          await idbPut([['/user', { timestamp: new Date(1000), mode: 0o040755 }],
            ['/user/Old A.sav', { timestamp: new Date(2000), mode: 0o100644, contents: make(1) }],
            ['/user/Old B.sav', { timestamp: new Date(3000), mode: 0o100644, contents: make(2) }],
            ['/user/settings.txt', { timestamp: new Date(4000), mode: 0o100644, contents: new TextEncoder().encode('display = widescreen\n') }]]);
          // This visit: a hooked Asyncify engine, the vault on (loader.js prepareVault: migrateFrom, then mount).
          const FS = makeFS(), vault = createVault({ FS, stable: 0, log: (t) => logs.push(t) });
          await vault.open();
          out.moved = await vault.migrateFrom('/user');
          out.idbfsLeft = await idbKeys();
          vault.active = true;
          const m = await vault.mount();
          out.mounted = m.list.map((x) => `${x.key} ${x.size}`).sort();
          out.inMemory = [...FS.nodes.values()].reduce((t, n) => t + (n.contents?.length ?? 0), 0);
          // A visit that stopped between the vault's put and IDBFS's delete: the save is in both; the next one moves it again,
          // over its record, and lists it once.
          await idbPut([['/user/Old A.sav', { timestamp: new Date(2000), mode: 0o100644, contents: make(1) }]]);
          const vAgain = createVault({ FS: makeFS(), stable: 0 });
          await vAgain.open();
          out.movedAgain = await vAgain.migrateFrom('/user');
          out.recordsAfterAgain = (await vAgain.records()).map((x) => `${x.key} ${x.size}`).sort();

          // The engine: a stand-in of Emscripten's Asyncify (as asyncifyimport.test.js), counting the unwinds.
          const A = { State: { Normal: 0, Unwinding: 1, Rewinding: 2 }, state: 0, currData: null, value: 0, rewind: null, unwinds: 0 };
          A.handleSleep = (start) => {
            if (A.state === A.State.Normal) {
              let reached = false, after = false;
              start((v = 0) => { A.value = v; reached = true; if (!after) return; A.state = A.State.Rewinding; A.rewind(); });
              after = true;
              if (!reached) { A.state = A.State.Unwinding; A.currData = {}; A.unwinds++; }
            } else if (A.state === A.State.Rewinding) { A.state = A.State.Normal; A.currData = null; } else throw new Error(`invalid state ${A.state}`);
            return A.value;
          };
          A.call = (imp, args) => new Promise((resolve) => {
            const r = imp(...args);
            if (A.state !== A.State.Unwinding) { resolve(r); return; }
            A.state = A.State.Normal;
            A.rewind = () => resolve(imp(...args));
          });
          let mem = null;
          const cstr = (ptr) => { const b = new Uint8Array(mem.buffer); let e = ptr; while (b[e]) e++; return new TextDecoder().decode(b.subarray(ptr, e)); };
          const env = {
            __syscall_openat(dirfd, path) {                 // the engine's own open (MEMFS): a stream on the node
              let node;
              try { node = FS.lookupPath(cstr(path)).node; } catch { return -44; }
              FS.streams.push({ node, position: 0 });
              return FS.streams.length - 1;
            },
            fd_read(fd, iov, iovcnt, pnum) {                // the engine's own read, through the node's stream_ops
              const st = FS.streams[fd], words = new Uint32Array(mem.buffer);
              let total = 0;
              for (let i = 0; i < iovcnt; i++) {
                const n = st.node.stream_ops.read(st, new Uint8Array(mem.buffer), words[(iov >> 2) + 2 * i], words[(iov >> 2) + 2 * i + 1], st.position);
                st.position += n; total += n;
              }
              words[pnum >> 2] = total;
              return 0;
            },
          };
          const wasm = 'data:application/wasm;base64,' + btoa(String.fromCharCode(0, 0x61, 0x73, 0x6d, 1, 0, 0, 0, 5, 3, 1, 0, 1, 7, 10, 1, 6, 0x6d, 0x65, 0x6d, 0x6f, 0x72, 0x79, 2, 0));
          await new Promise((ok) => { out.hooked = vault.instantiate({ env, wasi_snapshot_preview1: env }, (inst) => { mem = inst.exports.memory; ok(); }, wasm, { asyncify: () => A }); });
          const open = (path, flags = 0) => { new Uint8Array(mem.buffer).set([...new TextEncoder().encode(path), 0], 1024); return A.call(env.__syscall_openat, [-100, 1024, flags, 0]); };
          vault.wrapFS();                                  // as loader.js prepareVault: the engine's close goes through the vault
          const close = (fd) => FS.close(FS.streams[fd]);
          const LEN = 32768;
          const readAt = async (fd, position) => {
            FS.streams[fd].position = position;
            const words = new Uint32Array(mem.buffer);
            words[256 >> 2] = 4096; words[260 >> 2] = LEN;
            const answer = await A.call(env.fd_read, [fd, 256, 1, 300]);
            const n = words[300 >> 2];
            return { answer, n, same: sameAs(new Uint8Array(mem.buffer, 4096, n), 1, position) };
          };
          // A load: the game opens the save about 100 times, reading here and there.
          const before = A.unwinds;
          let all = true, opens = 0;
          for (let k = 0; k < 100; k++) {
            const fd = await open('/user/Old A.sav');
            if (fd < 0) { all = false; break; }
            opens++;
            const at = (k * 93011) % (SIZE - LEN);
            const x = await readAt(fd, at);
            if (x.answer !== 0 || x.n !== LEN || !x.same) all = false;
            close(fd);
          }
          const node = FS.lookupPath('/user/Old A.sav').node;
          out.load = { opens, all, unwinds: A.unwinds - before, state: node.vault, inMemory: node.contents.length };
          // A page call into the engine while the game sleeps (its stack put away): an open of a placeholder whose Blob is
          // not there fails at once (EIO), with no wait and a log line; the game file it never opens is not affected.
          A.currData = {};
          const asleep = A.unwinds;
          out.whileAsleep = { answer: env.__syscall_openat(-100, (() => { new Uint8Array(mem.buffer).set([...new TextEncoder().encode('/user/Old B.sav'), 0], 1024); return 1024; })(), 2, 0),
            unwinds: A.unwinds - asleep, said: logs.some((l) => /Old B\.sav: the engine cannot wait here; the open fails/.test(l)) };
          A.currData = null;
          // Opened to be written (not emptied): the whole save comes in; the game writes it, closes it, and it is stored.
          const wfd = await open('/user/Old B.sav', 2);
          const wnode = FS.lookupPath('/user/Old B.sav').node;
          out.write = { fd: wfd >= 0, state: wnode.vault, inMemory: wnode.contents.length, same: sameAs(wnode.contents, 2) };
          wnode.contents = make(5); wnode.mtime = Date.now() - 5;   // what the game wrote into it
          close(wfd);
          await vault.persist();
          // The next visit, on JSPI (or Asyncify): every save is there, the written one with its new bytes.
          const FS2 = makeFS(), v2 = createVault({ FS: FS2, stable: 0 });
          await v2.open(); v2.active = true;
          const m2 = await v2.mount();
          out.next = m2.list.map((x) => `${x.key} ${x.size}`).sort();
          const b = await v2.bytes('/user/Old B.sav');
          out.nextWritten = b.length === SIZE && sameAs(b, 5);
          const c = await v2.bytes('/user/Jspi C.sav');
          out.nextJspi = c.length === SIZE && sameAs(c, 3);
        } catch (e) { out.error = e.stack ?? String(e); }
        return out;
      });
      await ctx2.close();
      const S = `${9 * 1048576 + 77}`;
      check('Asyncify vault: no error', !a.error, a.error ?? '');
      check('Asyncify vault: the two saves IDBFS kept move into the vault; IDBFS keeps only the folder and settings.txt',
        a.moved === 2 && JSON.stringify(a.idbfsLeft) === '["/user","/user/settings.txt"]', JSON.stringify([a.moved, a.idbfsLeft]));
      check('Asyncify vault: the user folder lists all three saves (one a JSPI visit stored), none in memory',
        JSON.stringify(a.mounted) === JSON.stringify([`/user/Jspi C.sav ${S}`, `/user/Old A.sav ${S}`, `/user/Old B.sav ${S}`]) && a.inMemory === 0, JSON.stringify([a.mounted, a.inMemory]));
      check('Asyncify vault: a save in both stores (a visit stopped mid-move) moves again and is listed once',
        a.movedAgain === 1 && JSON.stringify(a.recordsAfterAgain) === JSON.stringify([`/user/Jspi C.sav ${S}`, `/user/Old A.sav ${S}`, `/user/Old B.sav ${S}`]), JSON.stringify([a.movedAgain, a.recordsAfterAgain]));
      check('Asyncify vault: the engine is hooked, and a load of 100 opens reads the right bytes with one wait for the Blob and one per piece',
        a.hooked === true && a.load?.opens === 100 && a.load.all && a.load.unwinds <= 4 && a.load.state === 'out' && a.load.inMemory === 0, JSON.stringify(a.load));
      check('Asyncify vault: a page call while the game sleeps cannot open a save: EIO at once, no wait, a log line',
        a.whileAsleep?.answer === -29 && a.whileAsleep.unwinds === 0 && a.whileAsleep.said, JSON.stringify(a.whileAsleep));
      check('Asyncify vault: opened to be written, the whole save comes in with its bytes', a.write?.fd && a.write.state === 'in' && a.write.inMemory === 9 * 1048576 + 77 && a.write.same, JSON.stringify(a.write));
      check('Asyncify vault: the next visit (JSPI or Asyncify) finds every save, the written one with what the game wrote',
        JSON.stringify(a.next) === JSON.stringify([`/user/Jspi C.sav ${S}`, `/user/Old A.sav ${S}`, `/user/Old B.sav ${S}`]) && a.nextWritten && a.nextJspi, JSON.stringify([a.next, a.nextWritten, a.nextJspi]));
    }
  } finally {
    await browser.close();
    server.close();
  }
  console.log(ok ? 'vault check: all ok' : 'vault check: FAILED');
  process.exit(ok ? 0 : 1);
})();
