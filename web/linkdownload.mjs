// CM01/02.app Link's download under the site's own address (the owner, 15 December 2026): GET /download/link-windows
// serves the Windows installer of the newest release, as an attachment with its own file name ("CM0102.app
// Link_x.y.z_x64-setup.exe"), so a friend's download comes from cm0102.app and not from github.com.
//
// - The release: the newest of the repository's GitHub releases whose tag is link-v<version> (.github/workflows/
//   link-app.yml), not a draft or prerelease, with an asset ending in -setup.exe. The release link-updates (latest.json,
//   the app's own updates) is never it. The list is asked for at most every LOOKUP_MS (GitHub's unsigned API allows 60
//   calls an hour from one address).
// - The file: fetched once for each asset and kept in memory (it is a few MB; at most MAX_BYTES), then sent from there,
//   also to many at once (one fetch for all who wait).
// - No release yet: 404 with a plain line. HEAD answers without fetching the file (the page asks it whether to show the
//   link). GitHub down: 502.
// - No sign-in. At most RATE downloads and HEAD_RATE HEADs a minute from one address (yearlink.mjs addressKey: an IPv6
//   /64 is one), 429 past. A failed look-up is kept FAIL_MS, and the page then links to GitHub's newest release.
import { addressKey } from './yearlink.mjs';

export const PATH = '/download/link-windows';
export const LOOKUP_MS = 10 * 60000;
export const MAX_BYTES = 64 << 20;
export const RATE = 10, RATE_MS = 60000, ADDRESSES = 5000, HEAD_RATE = 60;
export const FAIL_MS = 60000;                       // a failed look-up or download is kept this long (review C158)
export const TIMEOUT_MS = 15000;                    // each call to GitHub, its body read included (review C160)
const TAG = /^link-v\d/;

export function createLinkDownload({ repo = 'mikepenzin/cm0102-web', fetch = globalThis.fetch, now = () => Date.now(), log = () => {},
  api = 'https://api.github.com', timeoutMs = TIMEOUT_MS } = {}) {
  // A call to GitHub with its body read, ended at the deadline whatever GitHub does (review C160): the signal stops the
  // request, the race stops a body read that a stalled stream would never end.
  function withDeadline(what, run) {
    const ctrl = new AbortController();
    let timer;
    const deadline = new Promise((_, reject) => {
      timer = setTimeout(() => { ctrl.abort(); reject(new Error(`GitHub did not answer ${what} in ${timeoutMs} ms`)); }, timeoutMs);
      timer.unref?.();
    });
    return Promise.race([run(ctrl.signal), deadline]).finally(() => clearTimeout(timer));
  }
  let release = { at: -Infinity, asset: null, asking: null, failedAt: -Infinity, failure: null };   // asset: { id, name, url, size } or null
  let file = { id: null, bytes: null, getting: null, failedAt: -Infinity, failure: null };
  const rates = new Map(), headRates = new Map();

  // GETs: RATE a minute from one address; HEADs (the page's question, once a page load): HEAD_RATE (review C158).
  function allowed(req, map = rates, max = RATE) {
    const key = addressKey(req.headers['fly-client-ip'] ?? req.socket?.remoteAddress ?? ''), t = now();
    const r = map.get(key);
    if (!r || t - r.from >= RATE_MS) {
      map.delete(key);
      map.set(key, { from: t, n: 1 });
      if (map.size > ADDRESSES) map.delete(map.keys().next().value);
      return true;
    }
    return ++r.n <= max;
  }

  async function lookUp() {
    const list = await withDeadline('the releases', async (signal) => {
      const res = await fetch(`${api}/repos/${repo}/releases?per_page=30`, { signal, headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'cm0102-web' } });
      if (!res.ok) throw new Error(`GitHub answered ${res.status}`);
      return res.json();
    });
    for (const r of Array.isArray(list) ? list : []) {       // newest first
      if (r.draft || r.prerelease || !TAG.test(r.tag_name ?? '')) continue;
      // Never one over MAX_BYTES (review C159): it would be downloaded and refused at each request.
      const a = (r.assets ?? []).find((x) => /-setup\.exe$/i.test(x.name ?? '') && !(x.size > MAX_BYTES));
      if (a) return { id: a.id, name: a.name, url: a.browser_download_url, size: a.size };
    }
    return null;
  }
  // The newest installer, from the cache while it is fresh. A failed look-up keeps the last one known, and is itself kept
  // FAIL_MS (review C158): GitHub is not asked again at each request while it refuses.
  function latest() {
    if (now() - release.at < LOOKUP_MS) return Promise.resolve(release.asset);
    if (now() - release.failedAt < FAIL_MS) return release.asset ? Promise.resolve(release.asset) : Promise.reject(release.failure);
    release.asking ??= lookUp().then((asset) => { release = { at: now(), asset, asking: null, failedAt: -Infinity, failure: null }; return asset; },
      (err) => {
        Object.assign(release, { asking: null, failedAt: now(), failure: err });
        log(`link download: the releases not read (${err.message})`);
        if (release.asset) return release.asset;
        throw err;
      });
    return release.asking;
  }
  function bytesOf(asset) {
    if (file.id === asset.id && file.bytes) return Promise.resolve(file.bytes);
    if (file.id === asset.id && file.getting) return file.getting;
    if (file.id === asset.id && now() - file.failedAt < FAIL_MS) return Promise.reject(file.failure);   // C158, C160
    const getting = withDeadline(asset.name, async (signal) => {
      const res = await fetch(asset.url, { signal, headers: { Accept: 'application/octet-stream', 'User-Agent': 'cm0102-web' } });
      if (!res.ok) throw new Error(`GitHub answered ${res.status} for ${asset.name}`);
      const b = Buffer.from(await res.arrayBuffer());
      if (b.length > MAX_BYTES) throw new Error(`${asset.name} is ${b.length} bytes`);
      return b;
    });
    file = { id: asset.id, bytes: null, getting, failedAt: -Infinity, failure: null };
    getting.then((b) => { if (file.getting === getting) file = { id: asset.id, bytes: b, getting: null, failedAt: -Infinity, failure: null }; },
      (err) => { if (file.getting === getting) file = { id: asset.id, bytes: null, getting: null, failedAt: now(), failure: err }; });
    return getting;
  }

  const plain = (res, status, text, extra = {}) => { res.writeHead(status, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store', ...extra }); res.end(`${text}\n`); };
  return {
    // true when the request was this route's.
    async handle(req, res, url) {
      if (url.pathname !== PATH) return false;
      req.resume();
      if (req.method !== 'GET' && req.method !== 'HEAD') { plain(res, 405, 'GET or HEAD', { Allow: 'GET, HEAD' }); return true; }
      if (req.method === 'HEAD' && !allowed(req, headRates, HEAD_RATE)) { plain(res, 429, 'Too many requests from here: try again in a minute.', { 'Retry-After': '60' }); return true; }
      if (req.method === 'GET' && !allowed(req)) { plain(res, 429, 'Too many downloads from here: try again in a minute.', { 'Retry-After': '60' }); return true; }
      let asset;
      try { asset = await latest(); } catch { plain(res, 502, 'The download is not available now: try again later.'); return true; }
      if (!asset) { plain(res, 404, 'No CM01/02.app Link download yet.'); return true; }
      const head = { 'Content-Type': 'application/vnd.microsoft.portable-executable', 'Cache-Control': 'public, max-age=600',
        'Content-Disposition': `attachment; filename="${asset.name.replace(/["\\\r\n]/g, '_')}"; filename*=UTF-8''${encodeURIComponent(asset.name)}`,
        'X-Content-Type-Options': 'nosniff' };
      if (req.method === 'HEAD') { res.writeHead(200, { ...head, ...(asset.size ? { 'Content-Length': String(asset.size) } : {}) }); res.end(); return true; }
      let bytes;
      try { bytes = await bytesOf(asset); } catch (err) { log(`link download: ${err.message}`); plain(res, 502, 'The download is not available now: try again later.'); return true; }
      res.writeHead(200, { ...head, 'Content-Length': String(bytes.length) });
      res.end(bytes);
      log(`link download: ${asset.name} sent`);
      return true;
    },
  };
}
