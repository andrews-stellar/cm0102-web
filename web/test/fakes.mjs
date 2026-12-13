// Stand-ins for the services of the cloud saves, for the tests: an S3 store that checks every signature (as Tigris
// does), and Google's sign-in (its authorization endpoint answers at once, as if the person had picked an account).
import { createHash, createHmac, randomBytes } from 'node:crypto';
import http from 'node:http';
import { signV4, signatureV4 } from '../s3.mjs';
import { KEY_CLUB_NAME_ADDRESSES } from '../keyclubs.js';

const sha256 = (b) => createHash('sha256').update(b).digest('hex');
const xmlEsc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

function body(req) {
  return new Promise((resolve) => { const c = []; req.on('data', (d) => c.push(d)); req.on('end', () => resolve(Buffer.concat(c))); });
}

// An S3 store, path style (http://127.0.0.1:<port>/<bucket>/<key>). objects: key -> { body, etag, type, meta, modified }.
// deleteIfMatch: false makes a DELETE ignore If-Match (a store that does not honour it); the default honours it as S3 does.
export async function fakeS3({ bucket = 'cm-test', accessKeyId = 'tid_test', secretAccessKey = 'tsec_test', region = 'auto', pageSize = 1000, deleteIfMatch = true } = {}) {
  let deleteConflicts = 0;           // the next n DELETEs with If-Match answer 409 ConditionalRequestConflict (review C56)
  const objects = new Map(), requests = [];
  // failPuts: the next n PUTs (of keys that match failMatch) answer 500 InternalError, as a store that has a bad moment.
  // noCors: the store takes no CORS rules (as one that does not have them), so a page cannot reach it directly.
  // corsGone: the rules it took no longer let any page in (as a bucket whose rules someone changed).
  // rejectLinks: the store refuses the signature of every signed link (other Fly users saw Tigris answer so for a link
  // that signs content-type).
  // corsHost: the rules let pages in only at this host (as Tigris may at one of its addresses and not the other).
  // failGets: the next n GETs of keys that match failGetMatch answer 500 InternalError.
  const faults = { failPuts: 0, failMatch: /./, failGets: 0, failGetMatch: /./, noCors: false, corsGone: false, rejectLinks: false, corsHost: null, failDeletes: 0, failDeleteMatch: /./ };
  let cors = null;                            // the bucket's CORS rules: { origins }
  const server = http.createServer(async (req, res) => {
    const data = await body(req);
    const url = new URL(req.url, 'http://x');
    requests.push(`${req.method} ${url.pathname}${url.search}`);
    // CORS, as S3 answers it: only with rules that name the page's origin (or *).
    const from = req.headers.origin;
    const allowed = from && cors && !faults.corsGone && (!faults.corsHost || String(req.headers.host).startsWith(faults.corsHost))
      && (cors.origins.includes('*') || cors.origins.includes(from));
    const corsHeaders = allowed ? { 'Access-Control-Allow-Origin': cors.origins.includes('*') ? '*' : from, 'Access-Control-Expose-Headers': 'ETag', Vary: 'Origin' } : {};
    const reply = (status, xml = '', headers = {}) => { res.writeHead(status, { 'Content-Type': 'application/xml', ...corsHeaders, ...headers }); res.end(xml); };
    const error = (status, code) => reply(status, `<?xml version="1.0"?><Error><Code>${code}</Code><Message>${code}</Message></Error>`);
    if (req.method === 'OPTIONS') {
      if (!allowed) return error(403, 'CORSResponse');
      return reply(200, '', { 'Access-Control-Allow-Methods': 'GET, PUT, HEAD', 'Access-Control-Allow-Headers': req.headers['access-control-request-headers'] ?? '',
        'Access-Control-Max-Age': '3600' });
    }
    const query = Object.fromEntries(url.searchParams);
    if (query['X-Amz-Signature']) {
      // A link of presign: the signature over the signed headers as they came, the body unsigned, within its time.
      const signedNames = (query['X-Amz-SignedHeaders'] ?? '').split(';');
      const [akid, day, reg] = (query['X-Amz-Credential'] ?? '').split('/');
      if (akid !== accessKeyId || reg !== region) return error(403, 'InvalidAccessKeyId');
      const at = Date.UTC(+query['X-Amz-Date'].slice(0, 4), +query['X-Amz-Date'].slice(4, 6) - 1, +query['X-Amz-Date'].slice(6, 8),
        +query['X-Amz-Date'].slice(9, 11), +query['X-Amz-Date'].slice(11, 13), +query['X-Amz-Date'].slice(13, 15));
      if (Date.now() > at + Number(query['X-Amz-Expires']) * 1000 || !query['X-Amz-Date'].startsWith(day)) return error(403, 'AccessDenied');
      const lower = Object.fromEntries(signedNames.map((h) => [h, String(req.headers[h] ?? '').trim()]));
      const { 'X-Amz-Signature': sig, ...rest } = query;
      const want = signatureV4({ method: req.method, path: url.pathname, query: rest, lower, signed: signedNames, payloadHash: 'UNSIGNED-PAYLOAD',
        amzDate: query['X-Amz-Date'], secretAccessKey, region });
      if (want !== sig || faults.rejectLinks) return error(403, 'SignatureDoesNotMatch');
      return objectRequest(url, query, data, req, res, reply, error, corsHeaders);
    }
    // The signature, as S3 checks it.
    const auth = req.headers.authorization ?? '';
    const m = /^AWS4-HMAC-SHA256 Credential=([^/]+)\/(\d{8})\/([^/]+)\/s3\/aws4_request, SignedHeaders=([\w;-]+), Signature=(\w+)$/.exec(auth);
    if (!m || m[1] !== accessKeyId || m[3] !== region) return error(403, 'InvalidAccessKeyId');
    if (req.headers['x-amz-content-sha256'] !== sha256(data)) return error(400, 'XAmzContentSHA256Mismatch');
    const signedHeaders = Object.fromEntries(m[4].split(';').map((h) => [h, req.headers[h]]));
    const want = signV4({ method: req.method, path: url.pathname, query, headers: signedHeaders, payloadHash: req.headers['x-amz-content-sha256'],
      accessKeyId, secretAccessKey, region, alsoSign: m[4].split(';') });
    if (want !== auth) return error(403, 'SignatureDoesNotMatch');
    if ('cors' in query && req.method === 'PUT') {
      if (faults.noCors) return error(501, 'NotImplemented');
      cors = { origins: [...data.toString().matchAll(/<AllowedOrigin>([^<]*)<\/AllowedOrigin>/g)].map((x) => x[1]), xml: data.toString() };
      return reply(200);
    }
    if ('cors' in query && req.method === 'GET') {
      if (faults.noCors) return error(501, 'NotImplemented');
      return cors ? reply(200, cors.xml) : error(404, 'NoSuchCORSConfiguration');
    }
    return objectRequest(url, query, data, req, res, reply, error, corsHeaders);
  });
  function objectRequest(url, query, data, req, res, reply, error, corsHeaders) {
    const parts = url.pathname.split('/');
    if (parts[1] !== bucket) return error(404, 'NoSuchBucket');
    const key = decodeURIComponent(parts.slice(2).join('/'));
    if (!key && req.method === 'GET' && query['list-type'] === '2') {
      const keys = [...objects.keys()].filter((k) => k.startsWith(query.prefix ?? '')).sort();
      const start = query['continuation-token'] ? Number(Buffer.from(query['continuation-token'], 'base64').toString()) : 0;
      const page = keys.slice(start, start + pageSize), more = start + pageSize < keys.length;
      return reply(200, `<?xml version="1.0"?><ListBucketResult><IsTruncated>${more}</IsTruncated>${page.map((k) => {
        const o = objects.get(k);
        return `<Contents><Key>${xmlEsc(k)}</Key><LastModified>${o.modified}</LastModified><ETag>${xmlEsc(o.etag)}</ETag><Size>${o.body.length}</Size></Contents>`;
      }).join('')}${more ? `<NextContinuationToken>${Buffer.from(String(start + pageSize)).toString('base64')}</NextContinuationToken>` : ''}</ListBucketResult>`);
    }
    const o = objects.get(key);
    if (req.method === 'PUT' && faults.failPuts > 0 && faults.failMatch.test(key)) { faults.failPuts--; return error(500, 'InternalError'); }
    if (req.method === 'GET' && faults.failGets > 0 && faults.failGetMatch.test(key)) { faults.failGets--; return error(500, 'InternalError'); }
    if (req.method === 'PUT' && req.headers['x-amz-copy-source']) {
      const src = objects.get(decodeURIComponent(req.headers['x-amz-copy-source'].split('/').slice(2).join('/')));
      if (!src) return error(404, 'NoSuchKey');
      const replace = req.headers['x-amz-metadata-directive'] === 'REPLACE';
      objects.set(key, { ...src, modified: new Date().toISOString(),
        ...(replace ? { type: req.headers['content-type'], meta: Object.fromEntries(Object.entries(req.headers).filter(([k]) => k.startsWith('x-amz-meta-'))) } : {}) });
      return reply(200, `<?xml version="1.0"?><CopyObjectResult><ETag>${xmlEsc(src.etag)}</ETag></CopyObjectResult>`);
    }
    if (req.method === 'PUT' && req.headers['if-none-match'] === '*' && o) return error(412, 'PreconditionFailed');
    if (req.method === 'PUT' && req.headers['if-match'] && req.headers['if-match'] !== o?.etag) return error(412, 'PreconditionFailed');
    if (req.method === 'PUT') {
      const meta = Object.fromEntries(Object.entries(req.headers).filter(([k]) => k.startsWith('x-amz-meta-')));
      const etag = `"${createHash('md5').update(data).digest('hex')}"`;
      objects.set(key, { body: data, etag, type: req.headers['content-type'], meta, modified: new Date().toISOString() });
      return reply(200, '', { ETag: etag });
    }
    if (req.method === 'DELETE') {
      if (faults.failDeletes > 0 && faults.failDeleteMatch.test(key)) { faults.failDeletes--; return error(500, 'InternalError'); }
      if (req.headers['if-match'] && deleteConflicts > 0) { deleteConflicts--; return error(409, 'ConditionalRequestConflict'); }
      if (deleteIfMatch && req.headers['if-match'] && req.headers['if-match'] !== o?.etag) return error(412, 'PreconditionFailed');
      objects.delete(key);
      return reply(204);
    }
    if (!o) return error(404, 'NoSuchKey');
    if ((req.method === 'GET' || req.method === 'HEAD') && req.headers['if-match'] && req.headers['if-match'] !== o.etag) return error(412, 'PreconditionFailed');
    res.writeHead(200, { 'Content-Type': o.type ?? 'application/octet-stream', 'Content-Length': o.body.length, ETag: o.etag, ...o.meta, ...corsHeaders });
    res.end(req.method === 'HEAD' ? undefined : o.body);
  }
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const endpoint = `http://127.0.0.1:${server.address().port}`;
  return { server, objects, requests, endpoint, bucket, faults, close: () => server.close(),
    conflictDeletes: (n = 1) => { deleteConflicts = n; },
    env: { AWS_ENDPOINT_URL_S3: endpoint, AWS_ACCESS_KEY_ID: accessKeyId, AWS_SECRET_ACCESS_KEY: secretAccessKey, AWS_REGION: region,
      BUCKET_NAME: bucket, CM_S3_PATH_STYLE: '1' } };
}

// Google's sign-in. The next sign-in is as fake.user (claims of the ID token); claims may be changed for a test.
export async function fakeGoogle({ clientId = 'test-client.apps.googleusercontent.com', clientSecret = 'test-secret' } = {}) {
  const codes = new Map();
  const fake = { user: { sub: '1000001', email: 'player@example.com', email_verified: true, name: 'A Player' }, extra: {}, tokenCalls: 0 };
  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://x');
    if (url.pathname === '/auth') {
      const q = Object.fromEntries(url.searchParams);
      if (q.client_id !== clientId || q.response_type !== 'code' || q.code_challenge_method !== 'S256' || !/openid/.test(q.scope)) {
        res.writeHead(400); res.end('bad request'); return;
      }
      const code = randomBytes(12).toString('hex');
      codes.set(code, { challenge: q.code_challenge, redirectUri: q.redirect_uri, user: { ...fake.user } });
      const back = new URL(q.redirect_uri);
      back.searchParams.set('code', code);
      back.searchParams.set('state', q.state);
      res.writeHead(302, { Location: back.href });
      res.end();
      return;
    }
    if (url.pathname === '/token' && req.method === 'POST') {
      fake.tokenCalls++;
      const p = Object.fromEntries(new URLSearchParams((await body(req)).toString()));
      const c = codes.get(p.code);
      codes.delete(p.code);
      const verifierHash = createHash('sha256').update(p.code_verifier ?? '').digest('base64url');
      if (!c || p.client_id !== clientId || p.client_secret !== clientSecret || p.redirect_uri !== c.redirectUri
        || p.grant_type !== 'authorization_code' || verifierHash !== c.challenge) {
        res.writeHead(400, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ error: 'invalid_grant' })); return;
      }
      const now = Math.floor(Date.now() / 1000);
      const claims = { iss: 'https://accounts.google.com', aud: clientId, iat: now, exp: now + 3600, ...c.user, ...fake.extra };
      const seg = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ id_token: `${seg({ alg: 'RS256', kid: 'test' })}.${seg(claims)}.c2ln`, access_token: 'x', token_type: 'Bearer' }));
      return;
    }
    res.writeHead(404); res.end();
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  fake.server = server;
  fake.close = () => server.close();
  fake.google = { authUrl: `${base}/auth`, tokenUrl: `${base}/token`, issuers: ['https://accounts.google.com'] };
  fake.clientId = clientId;
  fake.clientSecret = clientSecret;
  return fake;
}

// The bytes of a small saved game as saves.js checks it: the container header, one part, and some data.
export function fakeSaveBytes(fill = 7, extra = 4000) {
  const HEADER = 0x416ec;
  const b = Buffer.alloc(HEADER + extra, fill);
  b.writeInt32LE(1, 0);
  b.writeInt32LE(1, 8);
  b.writeUInt32LE(HEADER, 12);
  return b;
}

// A small saved game in the format of the game's own (savedit.js has the facts): the container (version 4, members
// run-coded), index.dat with the 22 entries, and the tables the editor reads. Three people: two players and one
// coach. players: [{ first, second, common, club, ca, pa, gk, born: [y, m, d], attrs: byte of each attribute }].
// managers (optional): human managers and their lists in scout_manager.dat, as the game saves them
// (docs/research/2026-11-25-shortlist-in-save.md): [{ first, second, shortlist: [player index], capacity, removed:
// [player index], clubTable, club (his club id, 100 + his place when not given; null for none) }], then one reserved
// place with no name; general.dat then holds the game date, 14 July 2001, at 0xf85. requests: the scout requests after
// the searches (docs/research/2026-11-25-scout-request-in-save.md), [{ club, player: staff id, reports, date }], written
// in the order given.
// finance.dat (docs/research/2026-11-26-club-finances.md): a 359-byte record for Juventus (0) and Italy (1); finance:
// { balance, wageBill, topWage, wageLimit, bankrupt, thisYear: { offset: value }, lastYear: { offset: value } } for Juventus.
function financeDat(f) {
  const b = Buffer.alloc(2 * 359);
  for (const k of [0, 1]) b.writeInt32LE(k, k * 359 + 8);
  b.writeBigInt64LE(BigInt(f.balance ?? 0), 0); b.writeInt32LE(f.wageBill ?? 0, 0x0c); b.writeInt32LE(f.topWage ?? 0, 0x10);
  b.writeInt32LE(f.wageLimit ?? 0, 0x14); b[0x165] = f.bankrupt ?? 0;
  for (const [block, at] of [['thisYear', 0x110], ['lastYear', 0xc0]]) {
    for (const [off, v] of Object.entries(f[block] ?? {})) {
      const o = at + Number(off);
      if (Number(off) <= 0x08) b.writeBigInt64LE(BigInt(v), o); else b.writeInt32LE(v, o);
    }
  }
  return b;
}

// With finance: Juventus's ground (stadium 0, Stadio delle Alpi in Turin, city 0) and two colours (White, Black), as
// stadium.dat (78 bytes), city.dat (56) and colour.dat (58) keep them (docs/research/2026-11-26-club-editor-fields.md).
function stadiumDat() {
  const b = Buffer.alloc(78); b.writeInt32LE(0, 0); b.write('Stadio delle Alpi', 4, 'latin1'); b.writeInt32LE(0, 0x38);
  b.writeInt32LE(69000, 0x3c); b.writeInt32LE(67000, 0x40); b.writeInt32LE(71000, 0x44); b[0x4c] = 0; b[0x4d] = 1;
  return b;
}
function cityDat() { const b = Buffer.alloc(56); b.writeInt32LE(0, 0); b.write('Turin', 4, 'latin1'); b.writeInt8(15, 0x33); return b; }
function colourDat() {
  const b = Buffer.alloc(2 * 58);
  [['White', 255, 255, 255], ['Black', 0, 0, 0]].forEach(([n, r, g, bl], k) => { const o = k * 58; b.writeInt32LE(k, o); b.write(n, o + 4, 'latin1'); b[o + 0x37] = r; b[o + 0x38] = g; b[o + 0x39] = bl; });
  return b;
}

// With contracts: contract.dat as the game saves it (0x4dc3a0): one talk of 21 bytes, then a contract of 80 bytes for
// each player (staff id, club 0, wage 20,000 + 1,000 x row, 30 June 2004, squad number -(row + 1), status First Team,
// not listed), no decision dates, an int, two empty offer lists, a byte.
// Player 0 also: the non-promotion clause active (2), played 3 in a row, two grievances (0x2 a new contract, 0x10
// first team football) and one about the club (0x10 topping the table). Then a loan of player 1 to Italy (1), row n:
// half his wage, 1 Aug 2001 to 30 May 2002, cup matches yes, against the parent no.
function contractDat(n, writeDate) {
  const head = Buffer.alloc(4 + 21); head.writeInt32LE(1, 0);
  const list = Buffer.alloc(4 + (n + 1) * 80); list.writeInt32LE(n + 1, 0);
  for (let i = 0; i < n; i++) {
    const o = 4 + i * 80; list.writeInt32LE(i, o); list.writeInt32LE(0, o + 4); list.writeInt32LE(20000 + 1000 * i, o + 0x0c);
    for (const k of [0x10, 0x14, 0x18]) list.writeInt32LE(-1, o + k);
    writeDate(list, o + 0x2d, { year: 2004, month: 6, day: 30 });
    list[o + 0x35] = 2; list.writeInt8(-(i + 1), o + 0x3a); list[o + 0x4f] = (2 << 4) | 3;
    if (i === 0) { list[o + 0x1c] = 2; list[o + 0x3e] = 3; list.writeUInt32LE(0x12, o + 0x45); list.writeUInt32LE(0x10, o + 0x40); }
  }
  const l = 4 + n * 80;
  list.writeInt32LE(1, l); list.writeInt32LE(1, l + 4); list.writeInt32LE(10500, l + 0x0c); list[l + 0x1c] = 1; list[l + 0x1d] = 0;
  writeDate(list, l + 0x25, { year: 2001, month: 8, day: 1 }); writeDate(list, l + 0x2d, { year: 2002, month: 5, day: 30 });
  list[l + 0x35] = 6; list[l + 0x4f] = 3 << 4;
  return Buffer.concat([head, list, Buffer.alloc(4), Buffer.alloc(4), Buffer.alloc(2), Buffer.alloc(2), Buffer.alloc(1)]);
}

// With prefs: preferences.dat (52 bytes a record, staff +0x65): each player's own id, favourite club Juventus (0),
// disliked club Italy (1), favourite staff the next player, no dislikes.
function prefsDat(n) {
  const b = Buffer.alloc(n * 52, 0xff);
  for (let i = 0; i < n; i++) { const o = i * 52; b.writeInt32LE(i, o); b.writeInt32LE(0, o + 4); b.writeInt32LE(1, o + 0x10); b.writeInt32LE((i + 1) % n, o + 0x1c); }
  return b;
}

export async function fakeSaveGame(players = [
  { first: 'Alessandro', second: 'Del Piero', ca: 181, pa: 190, gk: 1, born: [1974, 11, 9], club: 0, fill: 15 },
  { first: 'Gianluigi', second: 'Buffon', ca: 187, pa: 194, gk: 20, born: [1978, 1, 28], club: 0, fill: 12 },
], { managers = null, requests = [], finance = null, contracts = false, prefs = false, extra = [] } = {}) {
  const { encodeRuns, writeDate } = await import('../savedit.js');
  const names = (list) => { const b = Buffer.alloc(list.length * 60); list.forEach((n, i) => { b.write(n, i * 60, 'latin1'); b.writeInt32LE(i, i * 60 + 0x33); b.writeInt32LE(-1, i * 60 + 0x37); b[i * 60 + 0x3b] = 1; }); return b; };
  const first = ['', ...players.map((p) => p.first), 'Marcello'], second = ['', ...players.map((p) => p.second), 'Lippi'];
  const common = ['', ...players.map((p) => p.common).filter(Boolean)];
  let staff = Buffer.alloc((players.length + 1) * 110); const player = Buffer.alloc(players.length * 70);
  players.forEach((p, i) => {
    const o = i * 110;
    staff.writeInt32LE(i, o); staff.writeInt32LE(i + 1, o + 4); staff.writeInt32LE(i + 1, o + 8); staff.writeInt32LE(p.common ? common.indexOf(p.common) : 0, o + 0x0c);
    writeDate(staff, o + 0x10, { year: p.born[0], month: p.born[1], day: p.born[2] });
    // In a save +0x18 is the age on the game's date (a game of 14 July 2001 here), not the year of birth.
    staff.writeUInt16LE(2001 - p.born[0] - (p.born[1] > 7 || (p.born[1] === 7 && p.born[2] > 14) ? 1 : 0), o + 0x18);
    staff.writeInt32LE(p.nation ?? 0, o + 0x1a); staff.writeInt32LE(p.club, o + 0x39); staff[o + 0x3d] = 11;
    staff[o + 0x58] = 16; staff[o + 0x5f] = 2; staff.writeInt32LE(i, o + 0x61); staff.writeInt32LE(-1, o + 0x65); staff.writeInt32LE(-1, o + 0x69);
    const q = i * 70;
    player.writeInt32LE(i, q); player.writeInt16LE(p.ca, q + 5); player.writeInt16LE(p.pa, q + 7);
    for (let k = 0; k < 12; k++) player[q + 0x0f + k] = 1;
    player[q + 0x0f] = p.gk; if (p.gk !== 20) { player[q + 0x0f + 6] = 20; player[q + 0x0f + 10] = 20; }
    for (let k = 0x1b; k <= 0x44; k++) player[q + k] = p.fill;
    // The rest of what Squad Hub edits (docs/research/2026-11-26-player-editor-fields.md): second nation none, 5 caps
    // and 2 goals, value, Club Main, morale 14, reputations, personality 10 + its place.
    if (prefs) staff.writeInt32LE(i, o + 0x65);           // his preferences record (with prefs)
    staff.writeInt32LE(-1, o + 0x1e); staff[o + 0x22] = 5; staff[o + 0x23] = 2; staff.writeInt32LE(-1, o + 0x24);
    staff.writeInt32LE(4000000 + i, o + 0x52); staff[o + 0x5e] = 1;
    for (let k = 0x56; k <= 0x5d; k++) if (k !== 0x58) staff[o + k] = 10 + (k - 0x56);
    player[q + 0x45] = 14; player.writeInt16LE(7000, q + 0x09); player.writeInt16LE(7500, q + 0x0b); player.writeInt16LE(6800, q + 0x0d);
  });
  const c = players.length * 110;                         // the coach: no player data
  staff.writeInt32LE(players.length, c); staff.writeInt32LE(first.length - 1, c + 4); staff.writeInt32LE(second.length - 1, c + 8);
  staff.writeInt32LE(-1, c + 0x61); staff.writeInt32LE(-1, c + 0x65); staff.writeInt32LE(-1, c + 0x69); staff.writeInt32LE(0, c + 0x39);
  // The human managers' places: each manager's staff row (kind 1, no player data), then one reserved place with no name.
  let scoutManager = null, nonPlayer = null, general = Buffer.alloc(3000, 7);
  if (managers) {
    const firstId = players.length + 1, rows = Buffer.alloc((managers.length + 1) * 110);
    managers.forEach((m, k) => {
      const o = k * 110; first.push(m.first); second.push(m.second);
      rows.writeInt32LE(firstId + k, o); rows.writeInt32LE(first.length - 1, o + 4); rows.writeInt32LE(second.length - 1, o + 8);
      rows.writeInt32LE(m.club === null ? -1 : m.club ?? 100 + k, o + 0x39); rows[o + 0x5f] = 1; rows.writeInt32LE(-1, o + 0x61); rows.writeInt32LE(-1, o + 0x65);
      rows[o + 0x3d] = m.job ?? 5; rows.writeInt32LE(k, o + 0x69); rows[o + 0x56] = m.adaptability ?? 12; rows[o + 0x58] = m.determination ?? 14;   // non-player record k
    });
    const e = managers.length * 110;
    // The reserved place's own name rows, blank, as the game makes the last places (0x52a9d3): each manager's name rows
    // are then as far from the end of the name tables as his staff row from the end of the staff table.
    first.push(''); second.push('');
    rows.writeInt32LE(firstId + managers.length, e); rows.writeInt32LE(-1, e + 0x39); rows.writeInt32LE(-1, e + 0x61);
    staff = Buffer.concat([staff, rows]);
    general = Buffer.alloc(4000, 7);
    writeDate(general, 0xf85, { year: 2001, month: 7, day: 14 });
    // The save summary (build_save_game_summary 0x591f80, from general.dat +4): 16 places of 0x78 bytes from +0x7e4,
    // place i for staff row count - 1 - i, its manager's full name (60 bytes) and then his club.
    const rowsNow = staff.length / 110;
    managers.forEach((m, k) => {
      const at = 4 + 0x7e4 + (rowsNow - 1 - (firstId + k)) * 0x78;
      general.fill(0, at, at + 0x78); general.write(`${m.first} ${m.second}`, at, 'latin1'); general.write('A Club', at + 0x3c, 'latin1');
    });
    // A result as add_player 0x7af720 builds it: the row's names, id and date of birth, the date added, zeros, 0xff.
    const result = (i, removed) => {
      const r = Buffer.alloc(45), o = i * 110;
      staff.copy(r, 0, o + 4, o + 16); staff.copy(r, 12, o, o + 4); staff.copy(r, 16, o + 16, o + 24);
      writeDate(r, 0x18, { year: 2001, month: 7, day: 1 });
      r[0x20] = removed ? 1 : 0; r[0x2c] = 0xff;
      return r;
    };
    const search = (mgr, slot, ids = [], removed = [], capacity = 0, clubTable = false) => {
      const fixed = Buffer.alloc(494, 0);
      fixed.writeInt32LE(mgr, 0); fixed[4] = slot; fixed.write(`List ${slot}`, 5, 'latin1');
      fixed.writeInt32LE(clubTable ? 0 : -1, 4 + 1 + 0x16b + 0x18);        // +0x190, the club: -1 for none
      const all = [...ids.map((i) => [i, false]), ...removed.map((i) => [i, true])].sort((a, b) => a[0] - b[0]);
      fixed.writeInt32LE(capacity, 490);                                     // +0x1f2, the capacity
      const n = Buffer.alloc(4); n.writeInt32LE(all.length, 0);
      return Buffer.concat([fixed, n, ...all.map(([i, r]) => result(i, r)), Buffer.alloc(182, 3), clubTable ? Buffer.alloc(0x51a8, 9) : Buffer.alloc(0)]);
    };
    const places = [...managers.map((m, k) => [firstId + k, m]), [firstId + managers.length, null]];
    const searches = places.flatMap(([id, m]) => Array.from({ length: 10 }, (_, slot) => slot === 0 && m
      ? search(id, 0, m.shortlist ?? [], m.removed ?? [], m.capacity ?? ((m.shortlist ?? []).length ? 250 : 0), m.clubTable)
      : search(id, slot)));
    const count = Buffer.alloc(4); count.writeInt32LE(searches.length, 0);
    // The scout requests (add_scout_request 0x7f9290: club, player, the day asked, reports), then the 16 last-list bytes.
    const reqs = Buffer.alloc(4 + requests.length * 17); reqs.writeInt32LE(requests.length, 0);
    requests.forEach((q, k) => {
      const o = 4 + k * 17; reqs.writeInt32LE(q.club, o); reqs.writeInt32LE(q.player, o + 4);
      writeDate(reqs, o + 8, q.date ?? { year: 2001, month: 7, day: 1 }); reqs[o + 16] = q.reports ?? 0;
    });
    scoutManager = Buffer.concat([count, ...searches, reqs, Buffer.from([1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 3, 2])]);
    // The managers' non-player records (docs/research/2026-11-26-manager-attributes.md): 68 bytes, the id, the current
    // and potential ability, the attribute bytes (m.np: { offset: byte }).
    nonPlayer = Buffer.alloc(managers.length * 68);
    managers.forEach((m, k) => {
      const q = k * 68;
      nonPlayer.writeInt32LE(k, q); nonPlayer.writeInt16LE(m.ca ?? 200, q + 4); nonPlayer.writeInt16LE(m.pa ?? 200, q + 6);
      for (const [off, v] of Object.entries(m.np ?? {})) nonPlayer.writeInt8(v, q + Number(off));
    });
  }
  // Juventus's record (docs/research/2026-11-26-club-finances.md, "The club record"): nation, attendance, training, reputation.
  const club = Buffer.alloc(581); club.writeInt32LE(0, 0); club.write('Juventus', 4, 'latin1');
  club.writeInt32LE(0, 0x53); club.writeInt32LE(41000, 0x73); club[0x7f] = 18; club.writeInt16LE(9200, 0x80);
  // and the rest of what Squad Hub edits (docs/research/2026-11-26-club-editor-fields.md): professional, a PLC, owns
  // stadium 0, home day Sunday, crowds 20,000..67,000, euro seeding 2, kit White on Black (away and third -1), Del
  // Piero (staff 1) a favourite, no dislikes, no rivals.
  club[0x64] = 1; club[0x82] = 1; club.writeInt32LE(0, 0x69); club[0x6d] = 1; club[0x72] = 6;
  club.writeInt32LE(20000, 0x77); club.writeInt32LE(67000, 0x7b); club.writeInt8(2, 0x1df); club.writeInt32LE(326, 0x1db);
  [0, 1, -1, -1, -1, -1].forEach((c, k) => club.writeInt32LE(c, 0x83 + 4 * k));
  [1, -1, -1, -1, -1, -1, -1, -1, -1].forEach((v, k) => club.writeInt32LE(v, 0x9b + 4 * k));
  const natClub = Buffer.alloc(581); natClub.writeInt32LE(1, 0); natClub.write('Italy', 4, 'latin1');
  const nation = Buffer.alloc(2 * 290); nation.writeInt32LE(0, 0); nation.write('Italy', 4, 'latin1'); nation.writeInt32LE(1, 290); nation.write('France', 294, 'latin1');
  // The leagues (club_comp.dat, 107 bytes: +0 id, +4 name): Juventus's division (club +0x57) is 0, Serie A.
  const comps = Buffer.alloc(2 * 107); comps.writeInt32LE(0, 0); comps.write('Italian Serie A', 4, 'latin1'); comps.writeInt32LE(1, 107); comps.write('Italian Serie B', 111, 'latin1');
  const tables = [['first_names.dat', 13, names(first)], ['second_names.dat', 14, names(second)], ['common_names.dat', 15, names(common)],
    ['club.dat', 0, club], ['nat_club.dat', 1, natClub], ['nation.dat', 4, nation], ['staff.dat', 6, staff], ['player.dat', 10, player],
    ['club_comp.dat', 12, comps]];
  const sizes = { 13: 60, 14: 60, 15: 60, 0: 581, 1: 581, 4: 290, 6: 110, 10: 70, 12: 107 };
  const index = Buffer.alloc(8 + 22 * 0x43 + 0x1cc, 0xcc);           // the save writes stack bytes after the entries
  index.writeInt32LE(127, 0); index.writeInt32LE(16, 4);
  for (let k = 0; k < 22; k++) {
    const o = 8 + k * 0x43, t = tables[k];
    index.fill(0, o, o + 0x43);
    if (t) { index.write(t[0], o, 'latin1'); index.writeInt32LE(t[1], o + 0x33); index.writeInt32LE(t[2].length / sizes[t[1]], o + 0x37); index.writeInt32LE(2, o + 0x3f); }
    else index.writeInt32LE(100 + k, o + 0x33);
  }
  // With contracts: general.dat's staff state table (count at +4003, 79 bytes a staff id from +4007: +0x00 the main
  // contract row, +0x04 the loan row, +0x0b bits 4..5 the retirement state: the coach retiring), and injury.dat
  // (31 bytes a staff id: fitness 10000, match condition 9000, fatigue 1300 for player 0 (exhausted), else 0).
  let injury = null;
  if (contracts) {
    const count = staff.length / 110, g2 = Buffer.alloc(4007 + count * 79, 0);
    general.copy(g2, 0, 0, Math.min(general.length, 4003)); g2.writeInt32LE(count, 4003);
    for (let i = 0; i < count; i++) {
      const o = 4007 + i * 79;
      g2.writeInt32LE(i < players.length ? i : -1, o); g2.writeInt32LE(i === 1 ? players.length : -1, o + 4);
      if (i === players.length) g2[o + 0x0b] = 1 << 4;
    }
    general = g2;
    injury = Buffer.alloc(count * 31);
    for (let i = 0; i < count; i++) { injury.writeInt16LE(10000, i * 31 + 8); injury.writeInt16LE(9000, i * 31 + 0x0a); injury.writeInt16LE(i === 0 ? 1300 : 0, i * 31 + 0x0c); injury.writeInt32LE(-1, i * 31 + 0x0e); }
  }
  const replaced = new Set(extra.map(([name]) => name));   // an extra member takes the place of one of the same name
  const members = [['continent.dat', Buffer.from('stays as it is, byte for byte')], ...tables.map((t) => [t[0], t[2]]).filter(([n]) => !replaced.has(n)),
    ['index.dat', index], ['general.dat', general], ...(scoutManager ? [['scout_manager.dat', scoutManager], ['nonplayer.dat', nonPlayer]] : []),
    ...(contracts ? [['contract.dat', contractDat(players.length, writeDate)], ['injury.dat', injury]] : []),
    ...(prefs ? [['preferences.dat', prefsDat(players.length)]] : []),
    ...(finance ? [['finance.dat', financeDat(finance)], ['stadium.dat', stadiumDat()], ['city.dat', cityDat()], ['colour.dat', colourDat()]] : []),
    ...extra.map(([name, data]) => [name, Buffer.from(data)])];   // more members as they are (career-fake.mjs)
  const HEADER = 0x416ec, header = Buffer.alloc(HEADER);
  header.writeInt32LE(4, 0); header.writeInt32LE(0, 4); header.writeInt32LE(members.length, 8);
  const body = [];
  let at = HEADER;
  members.forEach(([name, data], k) => {
    const raw = Buffer.from(encodeRuns(data));
    header.writeUInt32LE(at, 12 + k * 0x10c); header.writeUInt32LE(data.length, 16 + k * 0x10c); header.write(name, 20 + k * 0x10c, 'latin1');
    body.push(raw);
    at += raw.length;
  });
  return new Uint8Array(Buffer.concat([header, ...body]));
}

// A small data set in the format of the game's own data (dataset.js has the facts): the 20 files, index.dat with 22
// entries, staff.dat with the staff (format 1, 157 bytes), table 8 (empty), the non-players and the players one after
// another, two clubs, two nations, the name tables with row 0 empty. Two players at Juventus, one coach at Milan, one
// free player. { files: { name: Uint8Array } }
// grounds: 'own' gives stadium.dat two rows (Stadio delle Alpi for Juventus, San Siro for Milan), 'shared' one row that
// both name, and colour.dat its two colours; each club then has a reputation (Juventus 8000, Milan 7000), cash 0 and
// status 1, and its kit White on Black.
// mixed: a division of clubs of four nations, "A Lower Division" (club_comp row 2), as the game's data has one: Pro
// Test and Roma Test (Italy), Rio Test (Brazil, nation 2), Paris Test (France, nation 3) and Plata Test (Argentina),
// clubs 2 to 6, with no players; Italy holds 2 of its 5 clubs.
// format: 2 for a data set in the Update Team's layout (docs/research/2026-12-09-update-team-create.md): 110-byte staff
// rows (player +0x61, preferences +0x65, non-player +0x69, none -1), and table 22 (one 52-byte row a person) after the
// players in staff.dat, in place of the empty table 8.
// extra: free agents added after the four people (a large stand-in data set: the iPhone's big-set check, bigset.js);
// history: rows of staff_history.dat (17 bytes each, all zero), so the files weigh as a real data set's do.
export function fakeDataSet({ grounds = null, mixed = false, format = 1, extra = 0, history = 0 } = {}) {
  const NAMES = (list, nation = 0) => { const b = Buffer.alloc(list.length * 60); list.forEach((n, i) => { b.write(n, i * 60, 'latin1'); b.writeInt32LE(i, i * 60 + 0x33); b.writeInt32LE(nation, i * 60 + 0x37); b[i * 60 + 0x3b] = 1; }); return b; };
  const first = ['', 'Alessandro', 'Gianluigi', 'Carlo', 'Mario'], second = ['', 'Del Piero', 'Buffon', 'Ancelotti', 'Rossi'];
  const people = [
    { f: 1, s: 1, club: 0, player: 0, born: [1974, 11, 9], ca: 183, pa: 190, gk: 1 },
    { f: 2, s: 2, club: 0, player: 1, born: [1978, 1, 28], ca: 187, pa: 194, gk: 20 },
    { f: 3, s: 3, club: 1, nonPlayer: 0, born: [1959, 6, 10] },
    { f: 4, s: 4, club: -1, player: 2, born: [1980, 3, 3], ca: 60, pa: 120, gk: 1, nation: 1 },
  ];
  for (let k = 0; k < extra; k++) people.push({ f: 4, s: 4, club: -1, player: 3 + k, born: [1990, 1, 1], ca: 100, pa: 120, gk: 1, nation: 1 });
  const nPlayers = 3 + extra;
  const two = format === 2, R = two ? 110 : 157;
  const staff = Buffer.alloc(people.length * R), nonPlayers = Buffer.alloc(68), players = Buffer.alloc(nPlayers * 70);
  const date = (b, o, [y, m, d]) => { const leap = y % 4 === 0; const t = leap ? [-1, 30, 59, 90, 120, 151, 181, 212, 243, 273, 304, 334] : [-1, 30, 58, 89, 119, 150, 180, 211, 242, 272, 303, 333]; b.writeInt16LE(t[m - 1] + d, o); b.writeUInt16LE(y, o + 2); b.writeUInt32LE(leap ? 1 : 0, o + 4); };
  const none = (b, o) => { b.writeInt16LE(31, o); b.writeUInt16LE(1900, o + 2); b.writeUInt32LE(1, o + 4); };
  people.forEach((p, i) => {
    const o = i * R;
    staff.writeInt32LE(i, o); staff.writeInt32LE(p.f, o + 4); staff.writeInt32LE(p.s, o + 8); staff.writeInt32LE(0, o + 12);
    date(staff, o + 0x10, p.born); staff.writeUInt16LE(p.born[0], o + 0x18); staff.writeInt32LE(p.nation ?? 0, o + 0x1a); staff.writeInt32LE(-2, o + 0x1e);
    staff.writeInt32LE(two ? -1 : -2, o + 0x1e); staff.writeInt32LE(two ? -1 : -2, o + 0x24); none(staff, o + 0x31); staff.writeInt32LE(p.club, o + 0x39); staff[o + 0x3d] = p.player !== undefined ? 11 : 9;
    date(staff, o + 0x3e, [1996, 1, 2]); none(staff, o + 0x46); staff[o + 0x5e] = 1; staff[o + 0x5f] = p.player !== undefined ? 2 : 1; staff[o + 0x58] = 14;
    if (two) {
      staff[o + 0x60] = 255;                                  // as most players of the Update Team's data
      staff.writeInt32LE(p.player ?? -1, o + 0x61); staff.writeInt32LE(i, o + 0x65); staff.writeInt32LE(p.nonPlayer ?? -1, o + 0x69);
    } else {
      for (let k = 0; k < 12; k++) staff.writeInt32LE(-1, o + 0x61 + 4 * k);
      staff.writeInt32LE(p.player ?? -1, o + 0x91); staff.writeInt32LE(-1, o + 0x95); staff.writeInt32LE(p.nonPlayer ?? -1, o + 0x99);
    }
    if (p.player !== undefined) {
      const q = p.player * 70;
      players.writeInt32LE(p.player, q); players.writeInt16LE(p.ca, q + 5); players.writeInt16LE(p.pa, q + 7);
      for (let k = 0; k < 12; k++) players[q + 0x0f + k] = 1;
      players[q + 0x0f] = p.gk; if (p.gk !== 20) { players[q + 0x0f + 6] = 20; players[q + 0x0f + 10] = 20; }
      for (let k = 0x1b; k <= 0x44; k++) players[q + k] = 12;
    }
  });
  nonPlayers.writeInt32LE(0, 0);
  const clubList = [['Juventus', [0, 1], 0, 0], ['AC Milan', [], 0, 1],
    ...(mixed ? [['Pro Test', [], 0, 2], ['Roma Test', [], 0, 2], ['Rio Test', [], 2, 2], ['Paris Test', [], 3, 2], ['Plata Test', [], 1, 2]] : [])];
  const clubs = Buffer.alloc(clubList.length * 581);
  clubList.forEach(([n, squad, nation, div], c) => {
    const o = c * 581;
    clubs.writeInt32LE(c, o); clubs.write(n, o + 4, 'latin1'); clubs.writeInt32LE(nation, o + 0x53); clubs.writeInt32LE(div, o + 0x57);   // Serie A, Serie B (A Lower Division)
    for (let k = 0; k < 50; k++) clubs.writeInt32LE(k < squad.length ? squad[k] : -1, o + 0xd7 + 4 * k);
    for (let k = 0; k < 20; k++) clubs.writeInt32LE(-1, o + 0x1e0 + 4 * k);
  });
  const natClub = Buffer.alloc(581); natClub.writeInt32LE(clubList.length, 0); natClub.write('Italy', 4, 'latin1');
  const nationList = ['Italy', 'Argentina', ...(mixed ? ['Brazil', 'France'] : [])];
  const nations = Buffer.alloc(nationList.length * 290);
  nationList.forEach((n, k) => { nations.writeInt32LE(k, k * 290); nations.write(n, k * 290 + 4, 'latin1'); });
  const prefs = Buffer.alloc(two ? people.length * 52 : 0);
  for (let i = 0; two && i < people.length; i++) { prefs.writeInt32LE(i, i * 52); for (let k = 0; k < 12; k++) prefs.writeInt32LE(-1, i * 52 + 4 + 4 * k); }
  if (two) prefs.writeInt32LE(0, 4);                              // the first person's first favourite club: Juventus
  const staffFile = Buffer.concat([staff, nonPlayers, players, prefs]);
  const files = { 'club.dat': clubs, 'nat_club.dat': natClub, 'nation.dat': nations, 'staff.dat': staffFile,
    'first_names.dat': NAMES(first), 'second_names.dat': NAMES(second), 'common_names.dat': NAMES(['']) };
  const compList = ['Italian Serie A', 'Italian Serie B', ...(mixed ? ['A Lower Division'] : [])];
  const comps = Buffer.alloc(compList.length * 107);
  compList.forEach((n, k) => { comps.writeInt32LE(k, k * 107); comps.write(n, k * 107 + 4, 'latin1'); });
  for (const f of ['city.dat', 'club_comp_history.dat', 'colour.dat', 'continent.dat', 'nation_comp.dat',
    'nation_comp_history.dat', 'officials.dat', 'stadium.dat', 'staff_comp.dat', 'staff_comp_history.dat', 'staff_history.dat']) files[f] = Buffer.alloc(0);
  files['club_comp.dat'] = comps;
  files['staff_history.dat'] = Buffer.alloc(history * 17);
  let nStadiums = 0, nColours = 0;
  if (grounds) {
    const names = grounds === 'own' ? ['Stadio delle Alpi', 'San Siro'] : ['Stadio delle Alpi'];
    const st = Buffer.alloc(names.length * 78);
    names.forEach((n, k) => { const o = k * 78; st.writeInt32LE(k, o); st.write(n, o + 4, 'latin1'); st.writeInt32LE(0, o + 0x38);
      st.writeInt32LE(69000 + k, o + 0x3c); st.writeInt32LE(67000, o + 0x40); st.writeInt32LE(71000, o + 0x44); });
    files['stadium.dat'] = st; nStadiums = names.length;
    files['city.dat'] = cityDat();
    files['colour.dat'] = colourDat(); nColours = 2;
    natClub.writeInt32LE(-1, 0x69);                                // Italy names no ground
    [0, 1].forEach((c) => {
      const o = c * 581;
      clubs[o + 0x64] = 1; clubs.writeInt32LE(0, o + 0x65); clubs.writeInt32LE(grounds === 'own' ? c : 0, o + 0x69);
      clubs.writeInt16LE(8000 - 1000 * c, o + 0x80);
      for (let k = 0; k < 6; k++) clubs.writeInt32LE(k % 2, o + 0x83 + 4 * k);
    });
  }
  const entries = [['club.dat', 0, clubList.length, 0, 2], ['nat_club.dat', 1, 1, 0, 2], ['colour.dat', 2, nColours, 0, 1], ['continent.dat', 3, 0, 0, 1],
    ['nation.dat', 4, nationList.length, 0, 2], ['officials.dat', 7, 0, 0, 1], ['stadium.dat', 5, nStadiums, 0, 1], ['staff.dat', 6, people.length, 0, format],
    two ? ['staff.dat', 22, people.length, staff.length + 68 + nPlayers * 70, 1] : ['staff.dat', 8, 0, staff.length, 1], ['staff.dat', 9, 1, staff.length, 2], ['staff.dat', 10, nPlayers, staff.length + 68, 2],
    ['staff_comp.dat', 11, 0, 0, 2], ['city.dat', 21, grounds ? 1 : 0, 0, 1], ['club_comp.dat', 12, compList.length, 0, 2], ['nation_comp.dat', 16, 0, 0, 2],
    ['first_names.dat', 13, first.length, 0, 1], ['second_names.dat', 14, second.length, 0, 1], ['common_names.dat', 15, 1, 0, 1],
    ['staff_history.dat', 17, history, 0, 1], ['staff_comp_history.dat', 18, 0, 0, 1], ['club_comp_history.dat', 19, 0, 0, 1],
    ['nation_comp_history.dat', 20, 0, 0, 1]];
  const index = Buffer.alloc(8 + 22 * 0x43);
  entries.forEach(([name, table, count, offset, format], k) => {
    const o = 8 + k * 0x43;
    index.write(name, o, 'latin1'); index.writeInt32LE(table, o + 0x33); index.writeInt32LE(count, o + 0x37);
    index.writeInt32LE(offset, o + 0x3b); index.writeInt32LE(format, o + 0x3f);
  });
  files['index.dat'] = index;
  return Object.fromEntries(Object.entries(files).map(([k, v]) => [k, new Uint8Array(v)]));
}

// A Buy Me a Coffee notification as it sends one (bmc-webhooks-openapi.json: the envelope and MembershipData), and
// its x-signature-sha256: the HMAC-SHA256 of the raw body, hex.
export function signCoffee(raw, secret) {
  return createHmac('sha256', secret).update(raw).digest('hex');
}
export function coffeeEvent(type, { email = 'fan@example.com', id = 501, level = 'Squad Player', levelId = 2, status = 'active',
  created = Math.floor(Date.now() / 1000), end = Math.floor(Date.now() / 1000) + 30 * 86400, atPeriodEnd = false, live = true } = {}) {
  const now = Math.floor(Date.now() / 1000);
  return {
    event_id: 1234, type, live_mode: live, created, attempt: 1,
    data: {
      object: 'membership', id, psp_id: 'sub_1Test', duration_type: 'month', status,
      canceled: String(status === 'canceled'), cancel_at_period_end: String(atPeriodEnd), paused: String(status === 'paused'),
      paused_at: null, paused_until: null, unpaused_at: null, paused_by: null,
      supporter_name: 'Fan', supporter_name_type: 'default', supporter_id: 42, supporter_email: email,
      supporter_feedback: null, support_note: null, note_hidden: false, amount: 5, currency: 'GBP',
      started_at: now - 86400, canceled_at: status === 'canceled' ? now : null, current_period_start: now - 86400, current_period_end: end,
      membership_level_id: levelId, membership_level_name: level,
    },
  };
}

// An RGN of w x h pixels (header of 12 numbers, then 16-bit pixels): RGB565 by default, else RGB555.
export function fakeRgn(w, h, pixel, { green = 0x07e0 } = {}) {
  const b = new Uint8Array(48 + w * h * 2), dv = new DataView(b.buffer);
  [w, h, w * h * 2, 0, 32, 64, 0, 16, 0xf800, green, 0x001f, 0].forEach((v, i) => dv.setInt32(i * 4, v, true));
  for (let i = 0; i < w * h; i++) dv.setUint16(48 + i * 2, pixel(i % w, Math.floor(i / w)), true);
  return b;
}

// A cm0102.exe as keyclubs.js reads it: a PE image (base 0x400000) with one section that holds the key clubs' names,
// "K<n>" at the n-th address of KEY_CLUB_NAME_ADDRESSES unless `names` ({ name: address }) puts another there.
export function fakeExe(names = {}) {
  const BASE = 0x400000, VA = 0x58a000, RAW = 0x400, SIZE = 0x58000, pe = 0x80;
  const b = Buffer.alloc(RAW + SIZE);
  b.write('MZ', 0, 'latin1'); b.writeUInt32LE(pe, 0x3c); b.writeUInt32LE(0x4550, pe);
  b.writeUInt16LE(1, pe + 6); b.writeUInt16LE(0xe0, pe + 20); b.writeUInt32LE(BASE, pe + 24 + 28);
  const s = pe + 24 + 0xe0;
  b.write('.rdata', s, 'latin1'); b.writeUInt32LE(SIZE, s + 8); b.writeUInt32LE(VA, s + 12); b.writeUInt32LE(SIZE, s + 16); b.writeUInt32LE(RAW, s + 20);
  const at = (address) => RAW + address - BASE - VA;
  KEY_CLUB_NAME_ADDRESSES.forEach((a, n) => b.write(`K${n}\0`, at(a), 'latin1'));
  for (const [name, a] of Object.entries(names)) b.write(`${name}\0`, at(a), 'latin1');
  return new Uint8Array(b);
}
