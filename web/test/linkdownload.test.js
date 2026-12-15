// CM01/02.app Link's download under the site's own address (linkdownload.mjs, GET /download/link-windows), with a
// mocked GitHub: the newest link-v release's -setup.exe, never link-updates; no release gives 404; the look-up and the
// file are kept; a refused address gets 429; GitHub down gives 502.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { createLinkDownload, HEAD_RATE, LOOKUP_MS, MAX_BYTES, PATH, RATE } from '../linkdownload.mjs';

const EXE = Buffer.from('MZ fake installer bytes');
const asset = (id, name) => ({ id, name, size: EXE.length, browser_download_url: `https://github.example/dl/${id}` });
const RELEASES = [
  { tag_name: 'link-updates', draft: false, prerelease: false, assets: [asset(9, 'latest.json')] },           // newest: never it
  { tag_name: 'v0.8.1', draft: false, prerelease: false, assets: [asset(8, 'CM0102 Bosman_0.8.1_x64-setup.exe')] },   // not Link's
  { tag_name: 'link-v1.3.0', draft: true, prerelease: false, assets: [asset(7, 'CM0102.app Link_1.3.0_x64-setup.exe')] },
  { tag_name: 'link-v1.2.0', draft: false, prerelease: false, assets: [asset(5, 'CM0102.app Link_1.2.0_x64-setup.exe.sig'), asset(6, 'CM0102.app Link_1.2.0_x64-setup.exe'), asset(4, 'latest.json')] },
  { tag_name: 'link-v1.1.0', draft: false, prerelease: false, assets: [asset(3, 'CM0102.app Link_1.1.0_x64-setup.exe')] },
];

async function setup({ releases = RELEASES, down = false } = {}) {
  let t = 1e9;
  const calls = { list: 0, file: 0 };
  const fetch = async (url) => {
    if (down) return new Response('no', { status: 503 });
    if (url.includes('/releases')) { calls.list++; return Response.json(releases); }
    calls.file++;
    return new Response(EXE);
  };
  const dl = createLinkDownload({ fetch, now: () => t });
  const server = http.createServer((req, res) => dl.handle(req, res, new URL(req.url, 'http://x')).then((mine) => { if (!mine) { res.writeHead(404); res.end(); } }));
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  return { base, calls, later: (ms) => { t += ms; }, close: () => server.close() };
}

test('GET: the newest link-v release\'s -setup.exe, as an attachment with its own name; link-updates and others skipped', async () => {
  const s = await setup();
  try {
    const r = await fetch(`${s.base}${PATH}`);
    assert.equal(r.status, 200);
    assert.deepEqual(Buffer.from(await r.arrayBuffer()), EXE);
    assert.match(r.headers.get('content-disposition'), /^attachment; filename="CM0102\.app Link_1\.2\.0_x64-setup\.exe"/);
    assert.equal(r.headers.get('content-length'), String(EXE.length));
  } finally { s.close(); }
});

test('HEAD answers without fetching the file (the page asks whether to show the link)', async () => {
  const s = await setup();
  try {
    const r = await fetch(`${s.base}${PATH}`, { method: 'HEAD' });
    assert.equal(r.status, 200);
    assert.equal(s.calls.file, 0);
  } finally { s.close(); }
});

test('no Link release yet: 404 with a plain line', async () => {
  const s = await setup({ releases: [RELEASES[0], RELEASES[1]] });
  try {
    const r = await fetch(`${s.base}${PATH}`);
    assert.equal(r.status, 404);
    assert.match(await r.text(), /No CM01\/02\.app Link download yet/);
    assert.equal((await fetch(`${s.base}${PATH}`, { method: 'HEAD' })).status, 404);
  } finally { s.close(); }
});

test('the cache: one look-up in ten minutes, one fetch of the file; a new look-up after', async () => {
  const s = await setup();
  try {
    for (let i = 0; i < 3; i++) assert.equal((await fetch(`${s.base}${PATH}`)).status, 200);
    assert.deepEqual(s.calls, { list: 1, file: 1 });
    s.later(LOOKUP_MS);
    assert.equal((await fetch(`${s.base}${PATH}`)).status, 200);
    assert.deepEqual(s.calls, { list: 2, file: 1 }, 'the same asset: the file is not fetched again');
  } finally { s.close(); }
});

test('many at once: one fetch of the file for all', async () => {
  const s = await setup();
  try {
    const all = await Promise.all(Array.from({ length: 5 }, () => fetch(`${s.base}${PATH}`).then((r) => r.status)));
    assert.deepEqual(all, [200, 200, 200, 200, 200]);
    assert.deepEqual(s.calls, { list: 1, file: 1 });
  } finally { s.close(); }
});

test(`more than ${RATE} downloads a minute from one address: 429`, async () => {
  const s = await setup();
  try {
    for (let i = 0; i < RATE; i++) assert.equal((await fetch(`${s.base}${PATH}`)).status, 200);
    assert.equal((await fetch(`${s.base}${PATH}`)).status, 429);
    s.later(60000);
    assert.equal((await fetch(`${s.base}${PATH}`)).status, 200);
  } finally { s.close(); }
});

test('GitHub down: 502; another path: not this route\'s; POST: 405', async () => {
  const s = await setup({ down: true });
  try {
    assert.equal((await fetch(`${s.base}${PATH}`)).status, 502);
    assert.equal((await fetch(`${s.base}/download/other`)).status, 404);
    assert.equal((await fetch(`${s.base}${PATH}`, { method: 'POST' })).status, 405);
  } finally { s.close(); }
});

// The first real release (link-v0.1.0, 15 December 2026): GitHub writes the spaces of the name as dots, and the release
// also holds the .sig and latest.json; link-updates holds only latest.json.
test('the real release\'s shape: CM0102.app.Link_0.1.0_x64-setup.exe, not its .sig or latest.json', async () => {
  const s = await setup({ releases: [
    { tag_name: 'link-v0.1.0', draft: false, prerelease: false, assets: [asset(21, 'CM0102.app.Link_0.1.0_x64-setup.exe'), asset(22, 'CM0102.app.Link_0.1.0_x64-setup.exe.sig'), asset(23, 'latest.json')] },
    { tag_name: 'link-updates', draft: false, prerelease: false, assets: [asset(24, 'latest.json')] },
  ] });
  try {
    const r = await fetch(`${s.base}${PATH}`, { method: 'HEAD' });
    assert.equal(r.status, 200);
    assert.match(r.headers.get('content-disposition'), /filename="CM0102\.app\.Link_0\.1\.0_x64-setup\.exe"/);
  } finally { s.close(); }
});

// C158: a failed look-up is kept for a minute, so a GitHub that refuses is not asked at each page load.
test('C158: GitHub down: one look-up in a minute, whatever the requests; asked again after it', async () => {
  let t = 1e9, lists = 0;
  const github = async (url) => { if (url.includes('/releases')) lists++; return new Response('no', { status: 503 }); };
  const dl = createLinkDownload({ fetch: github, now: () => t });
  const server = http.createServer((req, res) => dl.handle(req, res, new URL(req.url, 'http://x')));
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const url = `http://127.0.0.1:${server.address().port}${PATH}`;
  try {
    for (let i = 0; i < 5; i++) assert.equal((await fetch(url, { method: 'HEAD' })).status, 502);
    assert.equal(lists, 1, 'one call to GitHub for five page loads');
    t += 61000;
    await fetch(url, { method: 'HEAD' });
    assert.equal(lists, 2);
  } finally { server.close(); }
});

test('C158: HEAD has a limit of its own too', async () => {
  const s = await setup();
  try {
    let last = 0;
    for (let i = 0; i < HEAD_RATE + 1; i++) last = (await fetch(`${s.base}${PATH}`, { method: 'HEAD' })).status;
    assert.equal(last, 429);
  } finally { s.close(); }
});

// C159: an asset over MAX_BYTES is never taken (and so never downloaded again and again): the release before it is.
test('C159: an installer over the size limit is skipped at the look-up, with no download of it', async () => {
  const big = { ...asset(31, 'CM0102.app.Link_0.2.0_x64-setup.exe'), size: MAX_BYTES + 1 };
  const s = await setup({ releases: [
    { tag_name: 'link-v0.2.0', draft: false, prerelease: false, assets: [big] },
    { tag_name: 'link-v0.1.0', draft: false, prerelease: false, assets: [asset(21, 'CM0102.app.Link_0.1.0_x64-setup.exe')] },
  ] });
  try {
    const r = await fetch(`${s.base}${PATH}`);
    assert.equal(r.status, 200);
    assert.match(r.headers.get('content-disposition'), /0\.1\.0/);
    assert.equal(s.calls.file, 1);
  } finally { s.close(); }
});

// C160 (the owner's finding): GitHub that stalls. Every request settles by the deadline, a stall counts as a failure
// (kept a minute), and no one waits on a request that never ends.
const never = () => new Promise(() => {});
async function stallSetup({ stallList = false, stallFileBody = false, cachedFirst = false } = {}) {
  let t = 1e9, stall = !cachedFirst && stallList;
  const calls = { list: 0, file: 0 };
  const github = async (url) => {
    if (url.includes('/releases')) {
      calls.list++;
      if (stall) return never();
      return Response.json([RELEASES[3]]);
    }
    calls.file++;
    if (stallFileBody) return { ok: true, status: 200, arrayBuffer: never, json: never, body: null };
    return new Response(EXE);
  };
  const dl = createLinkDownload({ fetch: github, now: () => t, timeoutMs: 200 });
  const server = http.createServer((req, res) => dl.handle(req, res, new URL(req.url, 'http://x')));
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const url = `http://127.0.0.1:${server.address().port}${PATH}`;
  return { url, calls, stallNow: () => { stall = true; }, later: (ms) => { t += ms; }, close: () => { server.closeAllConnections(); server.close(); } };
}
const timed = async (f) => { const t0 = Date.now(); const r = await f(); return { r, ms: Date.now() - t0 }; };
const soon = () => ({ signal: AbortSignal.timeout(3000) });     // the test's own limit: a request that never ends fails

test('C160 (1): a stalled look-up with an installer known: the known one, within the deadline', async () => {
  const s = await stallSetup({ stallList: true, cachedFirst: true });
  try {
    assert.equal((await fetch(s.url, soon())).status, 200);
    s.stallNow();
    s.later(LOOKUP_MS);
    const { r, ms } = await timed(() => fetch(s.url, soon()));
    assert.equal(r.status, 200);
    assert.ok(ms < 2000, `${ms} ms`);
  } finally { s.close(); }
});

test('C160 (2): a stalled look-up with none known: 502 within the deadline (the page then links to GitHub)', async () => {
  const s = await stallSetup({ stallList: true });
  try {
    const { r, ms } = await timed(() => fetch(s.url, { method: 'HEAD', ...soon() }));
    assert.equal(r.status, 502);
    assert.ok(ms < 2000, `${ms} ms`);
    const again = await timed(() => fetch(s.url, { method: 'HEAD', ...soon() }));
    assert.equal(again.r.status, 502);
    assert.ok(again.ms < 150, `kept a minute: ${again.ms} ms`);
    assert.equal(s.calls.list, 1);
  } finally { s.close(); }
});

test('C160 (3): a stalled body of the installer: 502 within the deadline', async () => {
  const s = await stallSetup({ stallFileBody: true });
  try {
    const { r, ms } = await timed(() => fetch(s.url, soon()));
    assert.equal(r.status, 502);
    assert.ok(ms < 2000, `${ms} ms`);
  } finally { s.close(); }
});

test('C160 (4): many requests during a stall all settle by the deadline', async () => {
  const s = await stallSetup({ stallList: true });
  try {
    const t0 = Date.now();
    const all = await Promise.all(Array.from({ length: 6 }, () => fetch(s.url, { method: 'HEAD', ...soon() }).then((r) => r.status)));
    assert.deepEqual(all, [502, 502, 502, 502, 502, 502]);
    assert.ok(Date.now() - t0 < 2000);
  } finally { s.close(); }
});
