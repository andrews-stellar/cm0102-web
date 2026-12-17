// Christmas 2026 on screen (christmas.js; docs/superpowers/specs/2026-12-07-christmas-design.md; web/README.md,
// "Christmas 2026"), on the stand-in site with /api/me played as the server answers on each day:
//   - 24 December: the account dialog names "Christmas Club Legend until 1 January"; on other days the plain line;
//   - after Christmas: the warm line in Account and once as a toast, with the saves to download; never the goodbye;
//   - Help's "Pretend the date is …": for an admin on the preview only (not a player, not the main site);
//   - "Your 2026 in CM" (yearcard.js), 20 December to 6 January: from Help, the year story of the saves slide by slide
//     (tap, back, hold, X, Escape, skip, swipe down, reduced motion, a slide shared as a picture), then the card to share;
//   - snow on the start screen and the Santa hat (snow.js), 20 December to 1 January: the snow stops once the game runs,
//     none with prefers-reduced-motion, and Settings' switch turns both off;
//   - the note of 24 December in What's new, with its button to the card; not before, not after 1 January;
//   - the admin page's People at Christmas: the account's own level, the Christmas line, and Give still there.
// The page's clock is set by a stand-in Date.now (christmas.js pageNow reads it).
//   NODE_PATH=$(npm root -g) node web/test/christmas-check.mjs [folder for screenshots]
import { createRequire } from 'node:module';
import { mkdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { startDemoSite } from './demo-site.mjs';
import { careerSave } from './career-fake.mjs';
import { richCareers } from './year-story-fake.mjs';
import { decodeFigures, encodeFigures } from '../yearcardart.js';
import { renderCard } from '../yearlink.mjs';
import { INTRO_MS, INVITE_KEY } from '../yearcard.js';

const require = createRequire(import.meta.url);
const { chromium, devices } = require('playwright');
const SHOTS = process.argv[2] ? resolve(process.argv[2]) : null;
if (SHOTS) mkdirSync(SHOTS, { recursive: true });
let ok = true;
const check = (what, cond, detail = '') => { console.log(`${cond ? 'ok  ' : 'FAIL'} ${what}${detail ? `: ${detail}` : ''}`); ok &&= Boolean(cond); };
const TOKEN = 'an-admin-token-of-16-chars-x';
const site = await startDemoSite({ adminToken: TOKEN, yearInvite: true });
const browser = await chromium.launch();
const errors = [];
const shot = async (p, name) => { if (SHOTS) await p.screenshot({ path: join(SHOTS, `${name}.png`) }); };

// /api/me as the server answers: a signed-in player, with what the day gives.
const ME = (user = {}, more = {}) => ({ auth: true, offer: { price: '$5 a month', free: false, url: 'https://example.com/club', coffee: true }, maxSaves: 30,
  early: { legend: user.level === 'legend', features: {}, opened: {} }, ...more,
  user: { email: 'player@example.com', name: 'P', level: 'free', cloud: false, cloudFrom: null, stats: 'off', options: {}, shown: { tour: true, news: '2099-01-01' },
    prize: null, christmas: null, kept: null, admin: false, ...user } });

// A page with /api/me played (and files.json's channel, for the preview).
// view: the context's options (a viewport, a phone); share: a stand-in share sheet that takes files (window.__shared).
async function page(me, { channel = null, clock = null, local = {}, reduced = false, view = { viewport: { width: 1280, height: 800 } }, share = false, draw = { on: false }, link = 'ok', rich = false, richDelay = 0, patch = null } = {}) {
  const ctx = await browser.newContext({ ...view, acceptDownloads: true, reducedMotion: reduced ? 'reduce' : 'no-preference', permissions: ['clipboard-read', 'clipboard-write'] });
  if (share) await ctx.addInitScript(() => {
    window.__shared = [];
    navigator.canShare = (d) => Boolean(d?.files?.length);
    navigator.share = async (d) => {
      const size = d.files[0] ? await createImageBitmap(d.files[0]).then((b) => `${b.width}x${b.height}`, () => '') : '';
      window.__shared.push({ files: d.files.map((f) => `${f.name} ${f.type}`), text: d.text, size });
    };
  });
  if (rich) await richCareers(ctx, undefined, { delay: richDelay });
  // patch: [find, replace] in yearcard.js as served (a fault the page must handle).
  if (patch) {
    const src = readFileSync(new URL('../yearcard.js', import.meta.url), 'utf8');
    if (!src.includes(patch[0])) throw new Error(`patch: ${patch[0]} not in yearcard.js`);
    await ctx.route(/\/yearcard\.js(\?.*)?$/, (r) => r.fulfill({ contentType: 'text/javascript', body: src.replace(patch[0], patch[1]) }));
  }
  const posted = [];
  await ctx.addInitScript((kv) => { for (const [k, v] of Object.entries(kv)) localStorage.setItem(k, v); }, { 'cm0102-tour-seen': '1', 'cm0102-stats': 'off', ...local });
  if (clock) await ctx.addInitScript((t) => { const now = Date.now; const off = t - now(); Date.now = () => now() + off; }, Date.parse(clock));
  await ctx.route('**/api/me', (r) => r.fulfill({ contentType: 'application/json', body: JSON.stringify(me) }));
  await ctx.route('**/api/draw', (r) => r.fulfill({ contentType: 'application/json', body: JSON.stringify(draw) }));
  // The signing route (yearlink.mjs), as the server answers it: 'ok' at once, 'slow' after 2.5 s, 'fail' a 500.
  await ctx.route('**/api/yearcard/link', async (r) => {
    if (link === 'fail') { await r.fulfill({ status: 500, contentType: 'application/json', body: '{"error":"x"}' }); return; }
    if (link === 'slow') await new Promise((ok) => setTimeout(ok, 2500));
    posted.push(r.request().postData());
    const d = Buffer.from(r.request().postData() ?? '').toString('base64url');
    // A short link, as the server makes it, on another address than the page's: the page shares its own site's address
    // with the id (review C90: a link made on the preview names the preview).
    await r.fulfill({ contentType: 'application/json', body: JSON.stringify({ url: d ? 'https://elsewhere.example/y/Sh0rtL1nk_9' : null }) }).catch(() => {});
  });
  await ctx.route('**/api/saves/kept', (r) => r.fulfill({ contentType: 'application/json', body: JSON.stringify({ saves: [{ name: 'Arsenal.sav', size: 1000 }] }) }));
  if (channel) {
    await ctx.route('**/files.json', async (r) => {
      try {
        const res = await r.fetch();
        await r.fulfill({ response: res, json: { ...(await res.json()), channel } });
      } catch { /* the page went meanwhile (a reload, the context closed) */ }
    });
  }
  const p = await ctx.newPage();
  p.on('pageerror', (e) => errors.push(e.message));
  await p.goto(site.BASE);
  await p.waitForFunction(() => document.getElementById('go')?.offsetParent || window.__fake || document.getElementById('whatsnew')?.open, null, { timeout: 30000 });
  return { ctx, p, posted };
}
// The story from Help (its first slide shown), and its last slide, the card with its buttons.
const openStory = async (p) => {
  if (!await p.locator('#help-yearcard').isVisible()) await p.click('#help-open');
  await p.click('#help-yearcard');
  await p.waitForSelector('#yearcard[open] #yearcard-body[data-slide]', { timeout: 30000 });
};
const toCard = async (p) => {
  await p.click('#yearcard-skip');
  await p.waitForSelector('#yearcard[open] #yearcard-share', { timeout: 10000 });
};
const slideOf = (p) => p.evaluate(() => document.getElementById('yearcard-body').dataset.slide ?? null);
const accountText = async (p) => {
  await p.click('#account-open');
  await p.waitForSelector('#account[open] #account-body p');
  const text = await p.locator('#account-body').innerText();
  return text;
};

try {
  // 24 December: a Christmas Club Legend.
  {
    const { ctx, p } = await page(ME({ level: 'legend', cloud: true, cloudFrom: 'christmas', christmas: { until: '2027-01-02T00:00:00Z' } }));
    const text = await accountText(p);
    check('24 December: the account dialog names the Christmas Club Legend until 1 January', /Christmas Club Legend until (1 January|January 1):/.test(text), text.slice(0, 200));
    check('24 December: no "Given to this account"', !/Given to this account/.test(text));
    await shot(p, 'account-christmas');
    await ctx.close();
  }
  // A Club Legend of its own at Christmas, and any other day: the plain line.
  {
    const { ctx, p } = await page(ME({ level: 'legend', cloud: true, cloudFrom: 'given' }));
    const text = await accountText(p);
    check('a Club Legend of its own: the plain line', /Club Legend: early access/.test(text) && !/Christmas/.test(text));
    await ctx.close();
  }
  // After Christmas: the warm line, and the saves to download.
  {
    const me = ME({ kept: { count: 1, until: '2027-01-15T00:00:00.000Z', christmas: true } });
    const { ctx, p } = await page(me);
    const toast = await p.waitForFunction(() => [...document.querySelectorAll('.toast, #toasts *')].map((e) => e.textContent).join(' ').match(/Hope you enjoyed Christmas/), null, { timeout: 8000 })
      .then(() => true).catch(() => false);
    check('after Christmas: the warm line once, as the page starts', toast);
    const text = await accountText(p);
    check('after Christmas: Account has the warm line with the day', /Hope you enjoyed Christmas as a Club Legend\. Your cloud saves stay until (15 Jan 2027|Jan 15, 2027): download them, or keep them with a membership\./.test(text), text.slice(0, 300));
    check('after Christmas: never the goodbye', !/sorry to see you go/i.test(text));
    await shot(p, 'account-after-christmas');
    await p.reload();
    await p.waitForFunction(() => document.getElementById('go')?.offsetParent || window.__fake, null, { timeout: 30000 });
    await p.waitForTimeout(2500);
    const again = await p.evaluate(() => /Hope you enjoyed Christmas/.test(document.body.innerText) && !document.getElementById('account').open);
    check('after Christmas: the toast once in this browser', !again);
    await ctx.close();
  }
  // Pretend the date is …: an admin on the preview only.
  {
    const { ctx, p } = await page(ME({ level: 'legend', cloud: true, admin: true }), { channel: 'preview' });
    await p.click('#help-open');
    const shown = await p.locator('#help-pretend').isVisible();
    const days = await p.locator('#pretend-days button').allInnerTexts();
    check('pretend: an admin on the preview has the switch', shown);
    check('pretend: 20 December, 24 December, 2 January, 15 January and Today', days.join('|') === '20 December|24 December|2 January|15 January|Today', days.join('|'));
    await shot(p, 'help-pretend');
    let asked = null;
    await ctx.route('**/api/admin/pretend', (r) => { asked = JSON.parse(r.request().postData()); r.fulfill({ contentType: 'application/json', body: JSON.stringify({ pretend: asked.day }) }); });
    await Promise.all([p.waitForEvent('load'), p.locator('#pretend-days button', { hasText: '24 December' }).click()]);
    check('pretend: a day goes to the server, and the page reloads', asked?.day === '2026-12-24');
    await ctx.close();
  }
  for (const [name, me, channel] of [['a player on the preview', ME(), 'preview'], ['an admin on the main site', ME({ admin: true }), null]]) {
    const { ctx, p } = await page(me, { channel });
    await p.click('#help-open');
    check(`pretend: never for ${name}`, !(await p.locator('#help-pretend').isVisible()));
    await ctx.close();
  }
  // While an admin pretends: the toast says so.
  {
    const { ctx, p } = await page(ME({ level: 'legend', cloud: true, admin: true, cloudFrom: 'christmas', christmas: { until: '2027-01-02T00:00:00Z' } }, { pretend: '2026-12-24' }), { channel: 'preview' });
    const said = await p.waitForFunction(() => /Pretending the date is 24 December/.test(document.body.innerText), null, { timeout: 8000 }).then(() => true).catch(() => false);
    check('pretend: the page says the day it pretends', said);
    await ctx.close();
  }
  // ---- The card, the snow and the note, on their days. ----
  const withCareer = await careerSave();
  const toGame = async (p) => {
    // The start box comes a moment after What's new closes: wait for it, unless the game runs already (review C82).
    const go = await p.waitForFunction(() => document.getElementById('go')?.offsetParent || window.__fake, null, { timeout: 15000 }).then(() => true, () => false);
    if (go && await p.locator('#go').isVisible().catch(() => false)) await p.click('#go');
    await p.waitForFunction(() => window.__fake && window.Module?.FS, null, { timeout: 30000 });
  };
  const seen = { 'cm0102-news-seen': '2026-12-18' };
  // 21 December: the snow and the hat on the start screen; the snow stops once the game runs; the card from Help.
  {
    const { ctx, p } = await page(ME(), { clock: '2026-12-21T10:00:00Z', local: seen });
    await p.waitForTimeout(400);
    const start = await p.evaluate(() => ({ snow: Boolean(document.getElementById('snow')), hat: Boolean(document.querySelector('.brand .santa-hat')),
      go: Boolean(document.getElementById('go')?.offsetParent) }));
    check('21 December: snow on the start screen, and the hat on the badge', start.snow && start.hat, JSON.stringify(start));
    // C85: before the game runs the start screen snows everywhere, the game canvas's box too (it is laid out already).
    await p.waitForTimeout(1500);
    const startBox = await p.evaluate(() => {
      const snow = document.getElementById('snow'), g = document.getElementById('canvas').getBoundingClientRect();
      if (!snow || g.width < 10 || g.height < 10) return { lit: -1, w: g.width };
      const s0 = snow.getBoundingClientRect();
      const d = snow.getContext('2d').getImageData(Math.ceil(g.left - s0.left), Math.ceil(g.top - s0.top), Math.floor(g.width), Math.floor(g.height)).data;
      let lit = 0;
      for (let i = 3; i < d.length; i += 4) if (d[i]) lit++;
      return { lit, w: Math.round(g.width) };
    });
    check('21 December, the start screen: snow over the game canvas\'s box too (it is only cleared while the game runs)', startBox.lit > 400 || startBox.lit === -1, JSON.stringify(startBox));
    await shot(p, 'snow-start');
    await toGame(p);
    await p.waitForTimeout(300);
    // The game shows: a light snow over the picture for 20 seconds, then it fades (2 s) and only the margins have snow.
    const overPicture = () => p.evaluate(() => {
      const snow = document.getElementById('snow'), g = document.getElementById('canvas').getBoundingClientRect();
      if (!snow) return -1;
      const s0 = snow.getBoundingClientRect();
      const box = snow.getContext('2d').getImageData(Math.ceil(g.left - s0.left), Math.ceil(g.top - s0.top), Math.floor(g.width), Math.floor(g.height)).data;
      let n = 0;
      for (let i = 3; i < box.length; i += 4) if (box[i]) n++;
      return n;
    });
    await p.waitForTimeout(1500);
    check('21 December: a light snow over the picture once the game shows', await overPicture() > 0);
    await p.waitForTimeout(21500);
    // After it: the snow keeps falling around the picture, and not one pixel of it over the game picture.
    const game = await p.evaluate(() => {
      const snow = document.getElementById('snow'), g = document.getElementById('canvas').getBoundingClientRect();
      if (!snow) return { snow: false };
      const s0 = snow.getBoundingClientRect(), c = snow.getContext('2d');
      const box = c.getImageData(Math.ceil(g.left - s0.left), Math.ceil(g.top - s0.top), Math.floor(g.width), Math.floor(g.height)).data;
      let over = 0;
      for (let i = 3; i < box.length; i += 4) if (box[i]) over++;
      let all = 0;
      const d = c.getImageData(0, 0, snow.width, snow.height).data;
      for (let i = 3; i < d.length; i += 4) if (d[i]) all++;
      return { snow: true, over, flakesAround: all > 0, margin: Math.round(s0.width - g.width), hat: Boolean(document.querySelector('.brand .santa-hat')) };
    });
    check('21 December: the snow goes on while the game runs, around the picture', game.snow && (game.margin < 4 || game.flakesAround), JSON.stringify(game));
    check('21 December: after its 20 seconds and the fade, never a flake over the game picture; the hat stays on the badge', game.snow && game.over === 0 && game.hat, JSON.stringify(game));
    await shot(p, 'snow-game');
    await p.evaluate((a) => window.Module.FS.writeFile('/user/Juventus 2002-05-30.sav', new Uint8Array(a)), Array.from(withCareer));
    await p.click('#help-open');
    check('21 December: Help has Your 2026 in CM', await p.locator('#help-yearcard-row').isVisible());
    await openStory(p);
    const intro = await p.evaluate(() => document.getElementById('yearcard-body').innerText);
    check('the story: the career of the saves and its finished seasons', /2 seasons finished, across \d+ careers?\./.test(intro.replace(/\s+/g, ' ')), intro.slice(0, 200));
    const story = [];
    for (let i = 0; i < 12 && await slideOf(p) !== 'final'; i++) { story.push([await slideOf(p), await p.evaluate(() => document.getElementById('yearcard-body').innerText)]); await p.click('#yearcard-frame', { position: { x: 300, y: 400 } }); }
    check('the story of the saved game: its best scorer, Del Piero, on Your hero', story.some(([k, text]) => k === 'hero' && /Del Piero/.test(text)), story.map(([k]) => k).join(' '));
    await p.waitForSelector('#yearcard[open] #yearcard-canvas', { timeout: 10000 });
    const card = await p.evaluate(() => ({ text: document.getElementById('yearcard-body').innerText, w: document.getElementById('yearcard-canvas').width }));
    check('the card: no list of facts above it (the owner removed it), no Close at the bottom', await p.locator('#yearcard .yc-facts, #yearcard-close').count() === 0);
    check('the card: a picture of 1080 by 1350', card.w === 1080);
    check('the card: says the saves are only read, and that the card\'s figures and names go to the server for the links',
      /which the card only reads\./.test(card.text) && /the card's figures and names are kept on our server for 90 days\./.test(card.text)
      && !/nothing is (stored|sent)/.test(card.text), card.text.slice(-260));
    await shot(p, 'yearcard');
    const [download] = await Promise.all([p.waitForEvent('download', { timeout: 10000 }), p.click('#yearcard-download')]);
    check('the card: Download saves the PNG', /\.png$/.test(download.suggestedFilename()), download.suggestedFilename());
    check('the card: Share… is the main button, then Facebook, X, WhatsApp and Download (an icon); no Copy image',
      JSON.stringify(await p.$$eval('#yearcard-actions > *', (es) => es.map((e) => e.id || e.dataset.post))) === JSON.stringify(['yearcard-share', 'facebook', 'x', 'whatsapp', 'yearcard-download'])
      && await p.locator('#yearcard-share.primary').count() === 1 && await p.locator('#yearcard-copy').count() === 0);
    const dl = await p.evaluate(() => { const d = document.getElementById('yearcard-download'), f = document.querySelector('[data-post="facebook"]').getBoundingClientRect(), b = d.getBoundingClientRect();
      return { label: d.getAttribute('aria-label'), title: d.title, icon: Boolean(d.querySelector('svg')), text: d.textContent.trim(), sameSize: Math.abs(b.width - f.width) < 1 && Math.abs(b.height - f.height) < 1 }; });
    check('the card: Download is an icon button, named Download, the size of the social icons', dl.label === 'Download' && dl.title === 'Download' && dl.icon && !dl.text && dl.sameSize, JSON.stringify(dl));
    const hrefs = await p.$$eval('#yearcard-actions [data-post]', (as) => as.map((a) => a.href));
    check('the card: each site\'s share page with the line and the short link', hrefs.length === 3
      && hrefs.every((h) => decodeURIComponent(h).includes(`${site.BASE}/y/Sh0rtL1nk_9`))
      && /^https:\/\/www\.facebook\.com\/sharer/.test(hrefs[0]) && /^https:\/\/x\.com\/intent\/post/.test(hrefs[1]) && /^https:\/\/wa\.me\//.test(hrefs[2]), hrefs.join(' '));
    // No share sheet in this browser: Share… copies the picture.
    await p.evaluate(() => navigator.clipboard.writeText('-'));
    const noSheet = await p.evaluate(() => typeof navigator.share !== 'function');
    await p.click('#yearcard-share');
    const viaShare = await p.waitForFunction(async () => (await navigator.clipboard.read()).some((i) => i.types.includes('image/png')), null, { timeout: 5000 }).then(() => true, () => false);
    check('the card: with no share sheet, Share… copies the picture', !noSheet || viaShare, `share sheet here: ${!noSheet}`);

    await p.click('#yearcard-x');
    // Settings' switch turns the hat (and the snow) off.
    await p.click('#settings-open').catch(() => p.click('#account-open'));
    await p.click('#settings-tab-options').catch(() => {});
    const option = await p.locator('#snow-option').isVisible();
    check('21 December: Settings, Options has the Christmas switch', option);
    if (option) await p.uncheck('#snow-on');
    check('the switch off: no hat', !(await p.evaluate(() => Boolean(document.querySelector('.brand .santa-hat')))));
    await ctx.close();
  }
  // The card's buttons stay in view on a 13" laptop and a phone, beside Close; Share with the system's share sheet.
  for (const [name, view, lang] of [['a 13" laptop (1440 x 900)', { viewport: { width: 1440, height: 900 } }], ['a laptop of 800 high', { viewport: { width: 1280, height: 800 } }],
    // A Mac's Chrome at 1440 x 900 leaves about 760 for the page (its bars): the note was cut there after one line.
    ['Chrome on a 13" Mac (1440 x 760)', { viewport: { width: 1440, height: 760 } }], ['a laptop of 700 high', { viewport: { width: 1280, height: 700 } }], ['a short window (1280 x 600)', { viewport: { width: 1280, height: 600 } }],
    ['a phone', { ...devices['iPhone 13'] }], ['a small phone (320 wide)', { viewport: { width: 320, height: 640 }, isMobile: true, hasTouch: true }],
    // Review C86: a longer Share… (Portuguese "Compartilhar…") at 360 and 390 wide.
    ['a phone of 360 in Portuguese', { viewport: { width: 360, height: 740 }, isMobile: true, hasTouch: true }, 'pt'],
    ['a phone of 390 in Portuguese', { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true }, 'pt']]) {
    const { ctx, p } = await page(ME(), { clock: '2026-12-21T10:00:00Z', local: { ...seen, ...(lang ? { 'cm0102-lang': lang } : {}) }, view, share: true });
    await toGame(p);
    await p.evaluate((a) => window.Module.FS.writeFile('/user/Juventus 2002-05-30.sav', new Uint8Array(a)), Array.from(withCareer));
    await openStory(p);
    await toCard(p);
    const seen2 = await p.evaluate(() => {
      const r = (id) => document.getElementById(id).getBoundingClientRect();
      const inView = (id) => { const b = r(id); return b.height > 0 && b.top >= 0 && b.bottom <= innerHeight; };
      return { social: ['facebook', 'x', 'whatsapp'].every((k) => { const b = document.querySelector(`[data-post="${k}"]`).getBoundingClientRect(); return b.top >= 0 && b.bottom <= innerHeight; }),
        share: inView('yearcard-share'), close: inView('yearcard-x'), canvas: inView('yearcard-canvas') && r('yearcard-canvas').bottom <= document.querySelector('#yearcard-body .yc-note').getBoundingClientRect().top + 1,
        primary: document.getElementById('yearcard-share').classList.contains('primary'),
        fits: (() => { const d = document.getElementById('yearcard').getBoundingClientRect();
          return [...document.querySelectorAll('#yearcard-actions > *, #yearcard-x')].every((e) => { const b = e.getBoundingClientRect(); return b.left >= d.left - 0.5 && b.right <= d.right + 0.5; })
            && document.documentElement.scrollWidth <= innerWidth; })(),
        oneLine: (() => { const m = [...document.querySelectorAll('#yearcard-actions > *')].map((e) => { const b = e.getBoundingClientRect(); return (b.top + b.bottom) / 2; }); return Math.max(...m) - Math.min(...m) < 3; })(),
        noteSeen: (() => { const slide = document.querySelector('#yearcard-body .ys-final'), n = slide.querySelector('.yc-note'), nb = n.getBoundingClientRect(), a = r('yearcard-actions');
          return slide.scrollHeight <= slide.clientHeight + 1 && nb.top >= 0 && nb.bottom <= a.top + 1 && nb.height > 20 && a.bottom <= innerHeight; })(),
        // The X at the top right (the owner, 10 December 2026): a 44 px tap target, named Close in the page's language,
        // in view, inside the frame, on top.
        x: (() => { const el = document.getElementById('yearcard-x'), b = el.getBoundingClientRect(), f = r('yearcard-frame'), hit = document.elementFromPoint((b.left + b.right) / 2, (b.top + b.bottom) / 2);
          return { w: Math.round(b.width), h: Math.round(b.height), label: el.getAttribute('aria-label'), topRight: b.top - f.top < 80 && f.right - b.right < 30 && b.top >= 0, onTop: el.contains(hit) }; })(),
        note: (() => { const n = document.querySelector('#yearcard-body .yc-note'), b = document.getElementById('yearcard-body').getBoundingClientRect(), nb = n.getBoundingClientRect();
          return n.scrollWidth <= n.clientWidth + 1 && nb.right <= b.right + 1; })() };
    });
    check(`the card on ${name}: every button inside the dialog, no sideways scroll`, seen2.fits, JSON.stringify(seen2));
    check(`the card on ${name}: the note under the card wraps, not cut`, seen2.note, JSON.stringify(seen2));
    check(`the card on ${name}: the whole card, the note and the buttons in view, nothing scrolled`, seen2.noteSeen, JSON.stringify(seen2));
    // Review C89: on a phone the card keeps at least 200 px of height (it scrolls with the body there, as before).
    if (/phone/.test(name)) {
      const h = await p.evaluate(() => Math.round(document.getElementById('yearcard-canvas').getBoundingClientRect().height));
      check(`the card on ${name}: at least 200 px high`, h >= 199, `${h} px`);
    }
    check(`the card on ${name}: Share (main) and the X in view, with the whole card, no scrolling`, seen2.share && seen2.social && seen2.close && seen2.canvas && seen2.primary, JSON.stringify(seen2));
    // The owner, 10 December 2026: the footer is one row (Share… and the four icons, 8 px apart), or where that does not
    // fit, Share… the whole first row and the four icons spread evenly over the second: never a lone orphan. Every
    // target at least 44 px, the icons square.
    const foot = await p.evaluate(() => {
      const items = [...document.querySelectorAll('#yearcard-actions > *')].map((e) => ({ id: e.id || e.dataset.post, b: e.getBoundingClientRect() }));
      const a = document.getElementById('yearcard-actions').getBoundingClientRect(), rows = [];
      for (const it of items) { const mid = (b) => (b.top + b.bottom) / 2, row = rows.find((r) => Math.abs(mid(r[0].b) - mid(it.b)) < 3); if (row) row.push(it); else rows.push([it]); }
      const gaps = rows.flatMap((r) => r.slice(1).map((it, i) => Math.round(it.b.left - r[i].b.right)));
      const small = [...items, { id: 'x', b: document.getElementById('yearcard-x').getBoundingClientRect() }].filter((it) => it.b.width < 43.5 || it.b.height < 43.5).map((it) => it.id);
      const ws = (rows[1] ?? []).map((it) => it.b.width);
      return { rows: rows.map((r) => r.map((it) => it.id)), gaps, small,
        layout: rows.length === 1 ? 'one row' : rows.length === 2 && rows[0].length === 1 && rows[0][0].id === 'yearcard-share' && Math.abs(rows[0][0].b.width - a.width) < 1.5
          && rows[1].length === 4 && Math.max(...ws) - Math.min(...ws) < 1.5 && Math.abs(rows[1][0].b.left - a.left) < 1.5 && Math.abs(rows[1][3].b.right - a.right) < 1.5
          && (() => { const g = rows[1].slice(1).map((it, i) => it.b.left - rows[1][i].b.right); return Math.max(...g) - Math.min(...g) < 1.5; })() ? 'Share…, then the four icons' : 'other',
        square: items.filter((it) => it.id !== 'yearcard-share').every((it) => Math.abs(it.b.width - it.b.height) < 1) };
    });
    check(`the card on ${name}: the footer one row, or Share… then the four square icons spread evenly (no orphan), 8 px apart on one row`, foot.layout !== 'other' && (foot.layout !== 'one row' || foot.gaps.every((g) => g === 8)) && foot.square, JSON.stringify(foot));
    check(`the card on ${name}: every button at least 44 px`, foot.small.length === 0, JSON.stringify(foot.small));
    if (!/phone|600/.test(name)) check(`the card on ${name}: Share… and the four icons on one row`, foot.layout === 'one row', JSON.stringify(foot.rows));
    check(`the card on ${name}: an X at the top right, 44 px to tap, named Close, on top`,
      seen2.x.w >= 44 && seen2.x.h >= 44 && seen2.x.label === (lang === 'pt' ? 'Fechar' : 'Close') && seen2.x.topRight && seen2.x.onTop, JSON.stringify(seen2.x));
    if (SHOTS) await p.waitForTimeout(450);
    await shot(p, `yearcard-${name.replace(/\W+/g, '-')}`);
    await p.click('#yearcard-share');
    const shared = await p.waitForFunction(() => window.__shared.length, null, { timeout: 5000 }).then(() => p.evaluate(() => window.__shared[0]), () => null);
    check(`the card on ${name}: Share gives the share sheet the PNG and the site`, /\.png image\/png/.test(shared?.files?.[0] ?? '') && (shared?.text ?? '').includes(`${site.BASE}/y/Sh0rtL1nk_9`), JSON.stringify(shared));
    await (view.hasTouch ? p.tap('#yearcard-x') : p.click('#yearcard-x'));
    check(`the card on ${name}: the X closes it`, await p.waitForFunction(() => !document.getElementById('yearcard').open, null, { timeout: 3000 }).then(() => true, () => false));
    if (/1440 x 900/.test(name)) {
      // Keyboard: no focus on the X when it opens (the owner, 12 December 2026: no initial focus; the dialog itself has it, modal.js);
      // the X first in the tab order (top right, as read), then the card's
      // buttons; no Close. Escape closes, and the focus goes back to Help's button (it was opened from there).
      await p.waitForSelector('#canvas[data-engine="1"]', { timeout: 120000 }).catch(() => {});
      await p.waitForFunction(() => document.activeElement?.id === 'canvas', null, { timeout: 10000 }).catch(() => {});
      await openStory(p);
      const first = await p.evaluate(() => document.activeElement?.id);
      await toCard(p);
      const order = await p.evaluate(() => [...document.querySelectorAll('#yearcard button, #yearcard a[href]')].filter((e) => !e.closest('[hidden]') && !e.hidden).map((e) => e.id || e.dataset.post));
      check('the card: no focus on the X when it opens (the dialog has it); the tab order the X, Share…, the icons', first === 'yearcard'
        && JSON.stringify(order) === JSON.stringify(['yearcard-x', 'yearcard-share', 'facebook', 'x', 'whatsapp', 'yearcard-download']), `${first} ${JSON.stringify(order)}`);
      // Enter closes the card, though no button of it is focused (the X had the focus before, and Enter pressed it).
      await p.keyboard.press('Enter');
      check('the card: Enter closes it with the dialog itself focused', await p.waitForFunction(() => !document.getElementById('yearcard').open, null, { timeout: 3000 }).then(() => true, () => false));
      await openStory(p);
      // Review C98: the focus where it ends. Every dialog's close first gives the keys back to the game (loader.js
      // backToGame focuses its canvas at once), and the card then puts them on Help's button, a tick later. So the read
      // waits for that to settle; the game's own start focus was waited for before the card opened (above).
      await p.keyboard.press('Escape');
      const closed = () => p.waitForFunction(() => !document.getElementById('yearcard').open, null, { timeout: 3000 }).then(() => true, () => false);
      check('the card: Escape closes it', await closed());
      await p.waitForTimeout(500);
      const back = await p.evaluate(() => document.activeElement?.id || document.activeElement?.tagName);
      check('the card: on close, the focus back on Help (it was opened from there)', back === 'help-open', back);
      // A click outside the story's frame (its sides, the slide's colours) keeps it open (the owner, 11 December 2026: no
      // backdrop close any more, review C93's is gone); a text drag from the note out onto it too.
      await openStory(p);
      await toCard(p);
      const f = await p.evaluate(() => { const b = document.getElementById('yearcard-frame').getBoundingClientRect(), n = document.querySelector('#yearcard .yc-note').getBoundingClientRect();
        return { left: b.left, right: b.right, top: b.top, bottom: b.bottom, nx: n.left + 10, ny: (n.top + n.bottom) / 2 }; });
      await p.mouse.move(f.nx, f.ny); await p.mouse.down(); await p.mouse.move(f.right + 60, f.ny, { steps: 5 }); await p.mouse.up();
      check('the card: a text drag from the note out onto the backdrop keeps it open (C93)', await p.evaluate(() => document.getElementById('yearcard').open));
      await p.mouse.click(Math.max(4, f.left - 60), (f.top + f.bottom) / 2);
      await p.waitForTimeout(400);
      check('the card: a click on the sides keeps it open (the owner: the X, Escape and a swipe down close it)', await p.evaluate(() => document.getElementById('yearcard').open));
      await p.click('#yearcard-x');
    }
    await ctx.close();
  }
  // On a laptop (the owner, 11 December 2026: "on PC it looks like on iphone"): the sides around the frame carry the
  // slide's own colours, darker towards the screen's edges, and change with the slide; with reduced motion at once.
  for (const reduced of [false, true]) {
    const { ctx, p } = await page(ME(), { clock: '2026-12-21T10:00:00Z', local: seen, view: { viewport: { width: 1440, height: 900 } }, rich: true, reduced });
    await toGame(p);
    await p.evaluate((a) => window.Module.FS.writeFile('/user/Juventus 2002-05-30.sav', new Uint8Array(a)), Array.from(withCareer));
    await openStory(p);
    const { createCanvas, loadImage } = await import('@napi-rs/canvas');
    // The colour of the sides: beside the frame, and at the screen's edge (a screenshot's pixels).
    const sides = async () => {
      await p.waitForTimeout(reduced ? 80 : 700);
      const f = await p.evaluate(() => { const b = document.getElementById('yearcard-frame').getBoundingClientRect(); return { left: b.left, top: b.top, h: b.height }; });
      const img = await loadImage(await p.screenshot());
      const c = createCanvas(img.width, img.height), g = c.getContext('2d');
      g.drawImage(img, 0, 0);
      const px = (x, y) => [...g.getImageData(Math.round(x), Math.round(y), 1, 1).data].slice(0, 3);
      return { near: px(f.left - 12, f.top + f.h * 0.3), edge: px(3, f.top + f.h * 0.3), layer: await p.evaluate(() => document.querySelector('#yearcard-backdrop .ys-back-layer:last-child')?.className ?? '') };
    };
    const lum = (c) => c[0] + c[1] + c[2];
    const intro = await sides();
    if (SHOTS && !reduced) await shot(p, 'story-laptop-intro');
    await p.keyboard.press('ArrowRight'); await p.keyboard.press('ArrowRight');
    const work = await sides();
    check(`the story on a laptop${reduced ? ', reduced motion' : ''}: the sides carry the slide's colours, darker towards the edge`,
      /ys-bg-green/.test(intro.layer) && lum(intro.near) > lum(intro.edge) + 15 && intro.near[1] > intro.near[2], JSON.stringify(intro));
    check(`the story on a laptop${reduced ? ', reduced motion' : ''}: the sides change with the slide`,
      /ys-bg-blue/.test(work.layer) && work.near[2] > work.near[1] && JSON.stringify(work.near) !== JSON.stringify(intro.near), JSON.stringify({ intro: intro.near, work: work.near }));
    if (SHOTS && !reduced) { await toCard(p); await p.waitForTimeout(700); await shot(p, 'story-laptop-final'); }
    await ctx.close();
  }
  // The year story (the owner's mockups, docs/design/year-story/): a rich year on an iPhone 13, every slide in order.
  {
    const { ctx, p, posted } = await page(ME(), { clock: '2026-12-21T10:00:00Z', local: seen, view: { ...devices['iPhone 13'] }, share: true, rich: true });
    await toGame(p);
    await p.evaluate((a) => window.Module.FS.writeFile('/user/Juventus 2002-05-30.sav', new Uint8Array(a)), Array.from(withCareer));
    await openStory(p);
    const ALL = ['intro', 'clubs', 'work', 'night', 'hero', 'money', 'cabinet', 'hurt', 'type', 'final'];
    const state = () => p.evaluate(() => ({ slide: document.getElementById('yearcard-body').dataset.slide, at: Number(document.getElementById('yearcard-body').dataset.index),
      bars: document.querySelectorAll('#yearcard-bars i').length, done: document.querySelectorAll('#yearcard-bars i.done').length, open: document.getElementById('yearcard').open }));
    const first = await state();
    check('the story opens on its first slide, with a bar for each slide', first.slide === 'intro' && first.bars === ALL.length && first.done === 0, JSON.stringify(first));
    // Taps on the right: on, slide by slide, each shot.
    const W = await p.evaluate(() => innerWidth), H = await p.evaluate(() => innerHeight);
    const order = [];
    for (let i = 0; i < 12; i++) {
      const k = await slideOf(p);
      order.push(k);
      if (SHOTS) { await p.waitForTimeout(450); await shot(p, `story-${String(i).padStart(2, '0')}-${k}`); }
      if (k === 'final') break;
      await p.tap('#yearcard-frame', { position: { x: Math.round(W * 0.8), y: Math.round(H / 2) } });
    }
    check('the story: every slide in order on an iPhone 13', JSON.stringify(order) === JSON.stringify(ALL), order.join(' '));
    check('the story\'s last slide: the card with Share…, Facebook, X, WhatsApp and Download',
      JSON.stringify(await p.$$eval('#yearcard-actions > *', (es) => es.map((e) => e.id || e.dataset.post))) === JSON.stringify(['yearcard-share', 'facebook', 'x', 'whatsapp', 'yearcard-download'])
      && await p.locator('#yearcard-skip').isHidden() && await p.locator('#yearcard-slide-share').isHidden());
    const brand = await p.evaluate(() => ['facebook', 'x', 'whatsapp'].map((k) => { const e = document.querySelector(`[data-post="${k}"]`), cs = getComputedStyle(e);
      return [cs.backgroundColor, cs.borderTopColor, cs.borderTopWidth, getComputedStyle(e.querySelector('path')).fill]; }));
    check('the card\'s buttons in the brands\' colours, white marks: Facebook #1877F2, X black with a light border, WhatsApp #25D366',
      brand[0][0] === 'rgb(24, 119, 242)' && brand[1][0] === 'rgb(0, 0, 0)' && brand[1][2] !== '0px' && brand[2][0] === 'rgb(37, 211, 102)'
      && brand.every((b) => b[3] === 'rgb(255, 255, 255)'), JSON.stringify(brand));
    // The card from the server's figures (/y/<id>.png's drawing) is the page's picture.
    const pagePng = Buffer.from((await p.evaluate(() => document.getElementById('yearcard-canvas').toDataURL('image/png'))).split(',')[1], 'base64');
    const sent = JSON.parse(posted.at(-1) ?? 'null');
    const kept = sent && decodeFigures(encodeFigures(sent));
    const serverPng = kept && await renderCard(kept, { wide: false });
    if (SHOTS && serverPng) { const { writeFileSync } = await import('node:fs'); writeFileSync(join(SHOTS, 'card-page.png'), pagePng); writeFileSync(join(SHOTS, 'card-server.png'), serverPng); }
    // The server's PNG differs from the page's only in its font (the page's own, the server's bundled DejaVu): a small
    // mean difference of the pictures shrunk to 54 x 68.
    const { createCanvas, loadImage } = await import('@napi-rs/canvas');
    const small = async (buf) => { const c = createCanvas(54, 68), g = c.getContext('2d'); g.drawImage(await loadImage(buf), 0, 0, 54, 68); return g.getImageData(0, 0, 54, 68).data; };
    const meanDiff = async (x, y) => {
      const [a, b] = [await small(x), await small(y)];
      let sum = 0;
      for (let i = 0; i < a.length; i += 4) sum += (Math.abs(a[i] - b[i]) + Math.abs(a[i + 1] - b[i + 1]) + Math.abs(a[i + 2] - b[i + 2])) / 3;
      return sum / (a.length / 4);
    };
    const diff = serverPng ? await meanDiff(pagePng, serverPng) : 999;
    // The page draws again from the figures the server keeps (the one drawing, yearcardart.js): the very same picture.
    const again = kept && await p.evaluate(async (f) => {
      const [art, i18n, review] = await Promise.all([import('/yearcardart.js'), import('/i18n.js'), import('/review.js')]);
      const c = document.createElement('canvas');
      art.drawCardArt(c, f, { t: i18n.t, tn: i18n.tn, fee: review.feeText, font: (z, w = 400) => `${w} ${z}px system-ui, -apple-system, "Segoe UI", Roboto, sans-serif` });
      return c.toDataURL('image/png') === document.getElementById('yearcard-canvas').toDataURL('image/png');
    }, kept);
    check('the card from the figures the server keeps: the page\'s very picture', again === true);
    check('the card PNG from the server = the page\'s: the figures kept whole, the same picture', kept && JSON.stringify(kept) === JSON.stringify(sent) && sent.w === 96 && sent.mt === 'winner'
      && sent.bw?.o === 'Manchester United' && diff < 14, `mean difference ${diff.toFixed?.(2)} of 255; ${posted.at(-1)?.slice(0, 120)}`);
    // A tap on the left: back. The arrows too.
    await p.tap('#yearcard-frame', { position: { x: Math.round(W * 0.1), y: Math.round(H / 2) } });
    check('the story: a tap on the left goes back a slide', await slideOf(p) === 'type');
    await p.keyboard.press('ArrowLeft');
    check('the story: the left arrow goes back, the right one on', await slideOf(p) === 'hurt' && (await p.keyboard.press('ArrowRight'), await slideOf(p)) === 'type');
    // A slide shared as a picture: 9:16, through the share sheet, with the card's short link.
    await p.keyboard.press('ArrowLeft'); await p.keyboard.press('ArrowLeft');
    check('the story: the share button on the slide', await slideOf(p) === 'cabinet' && await p.locator('#yearcard-slide-share').isVisible());
    await p.evaluate(() => { window.__shared.length = 0; });
    await p.tap('#yearcard-slide-share');
    const one = await p.waitForFunction(() => window.__shared.length, null, { timeout: 8000 }).then(() => p.evaluate(() => window.__shared[0]), () => null);
    check('a slide shared: its picture (9:16) to the share sheet, with the card\'s short link', one?.files?.[0] === 'my-2026-in-cm-cabinet.png image/png' && one.size === '1080x1920'
      && (one.text ?? '').includes(`${site.BASE}/y/Sh0rtL1nk_9`), JSON.stringify(one));
    check('a slide shared: the story stays on its slide', await slideOf(p) === 'cabinet');
    // Skip to your card.
    await p.tap('#yearcard-skip');
    check('the story: Skip to your card goes to the card', await slideOf(p) === 'final' && await p.locator('#yearcard-canvas').isVisible());
    // The X closes; Escape closes; a swipe down closes.
    await p.tap('#yearcard-x');
    check('the story: the X closes it', !(await state()).open);
    await openStory(p);
    await p.keyboard.press('Escape');
    check('the story: Escape closes it', await p.waitForFunction(() => !document.getElementById('yearcard').open, null, { timeout: 3000 }).then(() => true, () => false));
    await openStory(p);
    await p.evaluate(() => {
      const f = document.getElementById('yearcard-frame'), at = (type, y) => f.dispatchEvent(new PointerEvent(type, { bubbles: true, pointerType: 'touch', isPrimary: true, clientX: 200, clientY: y }));
      at('pointerdown', 200); at('pointerup', 380);
    });
    check('the story: a swipe down closes it on a phone', await p.waitForFunction(() => !document.getElementById('yearcard').open, null, { timeout: 3000 }).then(() => true, () => false));
    check('the story: no page errors', !errors.length, errors.join(' | '));
    await ctx.close();
  }
  // The story's loading (the owner, 11 December 2026): while the saves are read, the intro (the wordmark, a ball into
  // the net, light snow, "Looking through your seasons…") plays its whole loop at least once, the first slide only after
  // it ends; slow saves loop it, and the slide comes at the end of a loop; reduced motion: a still intro of about 1 s;
  // the X closes it at any time; no saves: today's message after the loop. Its motion is transform and opacity only.
  {
    const timing = (p) => p.evaluate(() => {
      window.__t = { open: 0, slide: 0, loading: [] };
      const d = document.getElementById('yearcard'), b = document.getElementById('yearcard-body');
      new MutationObserver(() => { if (d.open && !window.__t.open) window.__t.open = performance.now(); }).observe(d, { attributes: true, attributeFilter: ['open'] });
      new MutationObserver(() => { if (b.dataset.slide && !window.__t.slide) window.__t.slide = performance.now(); }).observe(b, { attributes: true, attributeFilter: ['data-slide'] });
    });
    const intro = (p) => p.evaluate(() => {
      const el = document.querySelector('#yearcard-body .ys-loading');
      if (!el) return null;
      const anims = el.getAnimations({ subtree: true });
      const props = [...new Set(anims.flatMap((a) => a.effect.getKeyframes().flatMap((k) => Object.keys(k))))].filter((k) => !['offset', 'easing', 'composite', 'computedOffset'].includes(k));
      return { text: el.innerText.replace(/\s+/g, ' ').trim(), anims: anims.length, playing: anims.filter((a) => a.playState === 'running').length, props, loading: 'loading' in document.getElementById('yearcard-body').dataset };
    });
    const start = async (opts) => {
      const r = await page(ME(), { clock: '2026-12-21T10:00:00Z', local: seen, view: { ...devices['iPhone 13'] }, ...opts });
      await toGame(r.p);
      if (opts.save !== false) await r.p.evaluate((a) => window.Module.FS.writeFile('/user/Juventus 2002-05-30.sav', new Uint8Array(a)), Array.from(withCareer));
      await timing(r.p);
      if (!await r.p.locator('#help-yearcard').isVisible()) await r.p.click('#help-open');
      await r.p.click('#help-yearcard');
      return r;
    };
    // Data at once: the intro, then the first slide only once its loop has ended.
    {
      const { ctx, p } = await start({ rich: true });
      const strip = [400, 900, 1400, 1900, 2400];
      let shown = null, prev = 0;
      for (const at of strip) { await p.waitForTimeout(at - prev); prev = at; if (!shown) shown = await intro(p); if (SHOTS) await shot(p, `story-loading-${at}`); }
      await p.waitForSelector('#yearcard-body[data-slide]', { timeout: 15000 });
      const t = await p.evaluate(() => window.__t);
      check('the story\'s loading: the wordmark, the ball and "Looking through your seasons…", moving', shown?.loading && /CM 01\/02/.test(shown.text) && /Looking through your seasons…/.test(shown.text) && shown.playing >= 2, JSON.stringify(shown));
      check('the story\'s loading: its motion is transform and opacity only', shown && shown.props.length > 0 && shown.props.every((k) => k === 'transform' || k === 'opacity'), JSON.stringify(shown?.props));
      check('the story\'s loading: with the data at once, the first slide only after the whole loop', t.slide - t.open >= INTRO_MS - 60 && t.slide - t.open <= INTRO_MS + 700, `${Math.round(t.slide - t.open)} ms, the loop ${INTRO_MS} ms`);
      await ctx.close();
    }
    // Slow saves: it loops, and the first slide comes at the end of the loop that was playing.
    {
      const { ctx, p } = await start({ rich: true, richDelay: INTRO_MS + 1500 });
      await p.waitForTimeout(INTRO_MS + 900);
      const still = await intro(p);
      await p.waitForSelector('#yearcard-body[data-slide]', { timeout: 20000 });
      const t = await p.evaluate(() => window.__t), took = t.slide - t.open;
      check('the story\'s loading: slow saves keep it looping, no slide yet', still?.loading && still.playing >= 2, JSON.stringify(still));
      // Each save is read slowly (two saves here): the slide comes at the end of the loop playing when they are all read.
      check('the story\'s loading: then the first slide at the end of a loop, never in its middle', took >= 2 * INTRO_MS - 60 && took % INTRO_MS <= 700,
        `${Math.round(took)} ms, a loop ${INTRO_MS} ms`);
      await ctx.close();
    }
    // Reduced motion: a still intro, about a second.
    {
      const { ctx, p } = await start({ rich: true, reduced: true });
      await p.waitForTimeout(300);
      const still = await intro(p);
      await p.waitForSelector('#yearcard-body[data-slide]', { timeout: 15000 });
      const t = await p.evaluate(() => window.__t), took = t.slide - t.open;
      check('the story\'s loading, prefers-reduced-motion: still (nothing moves), about a second, then the first slide', still?.loading && still.playing === 0 && /Looking through your seasons…/.test(still.text)
        && took >= 900 && took <= 2000, `${Math.round(took)} ms ${JSON.stringify(still)}`);
      await ctx.close();
    }
    // The X during the loading: closed, and nothing comes after.
    {
      const { ctx, p } = await start({ rich: true });
      await p.waitForTimeout(900);
      await p.tap('#yearcard-x');
      const closed = await p.evaluate(() => !document.getElementById('yearcard').open);
      await p.waitForTimeout(INTRO_MS + 800);
      const after = await p.evaluate(() => ({ open: document.getElementById('yearcard').open, slide: window.__t.slide }));
      check('the story\'s loading: the X closes it at once, and no slide comes after', closed && !after.open && !after.slide, JSON.stringify(after));
      await openStory(p);
      check('the story\'s loading: opened again, it starts from its first slide', await slideOf(p) === 'intro');
      await ctx.close();
    }
    // Review C100: closed during the read and opened again while it goes on: the intro at once, then the story once the
    // read ends and a loop has played (the reviewer's probe: saves at 6 s each, the X at 0.9 s, open again at 1.2 s).
    {
      const { ctx, p } = await start({ rich: true, richDelay: 6000 });
      await p.waitForTimeout(900);
      await p.tap('#yearcard-x');
      await p.waitForTimeout(300);
      await timing(p);
      await p.click('#help-open');
      await p.click('#help-yearcard');
      await p.waitForTimeout(500);
      const again = await intro(p);
      const open = await p.evaluate(() => document.getElementById('yearcard').open);
      const came = await p.waitForSelector('#yearcard-body[data-slide]', { timeout: 30000 }).then(() => true, () => false);
      const t = await p.evaluate(() => window.__t), took = t.slide - t.open;
      check('C100: opened again during the read, the intro at once', open && again?.loading, JSON.stringify(again));
      check('C100: then the story, once the read has ended and at the end of a loop', came && took >= INTRO_MS - 60 && took % INTRO_MS <= 700 && await slideOf(p) === 'intro',
        `${Math.round(took)} ms after the second open`);
      await ctx.close();
    }
    // Review C101: a story closed during its read sends nothing to the server (the card's figures go only for a story
    // that is shown). The reviewer's probe: saves at 2.5 s each, the X at 0.9 s.
    {
      const { ctx, p, posted } = await start({ rich: true, richDelay: 2500 });
      await p.waitForTimeout(900);
      await p.tap('#yearcard-x');
      await p.waitForTimeout(2 * 2500 + INTRO_MS + 800);
      check('C101: closed during its read, the story sends no figures to the server', posted.length === 0, `${posted.length} POST(s)`);
      await ctx.close();
    }
    // The summary fails (a fault in the saves the reading did not foresee): no endless loop; after the loop, the message.
    {
      const { ctx, p } = await start({ rich: true, patch: ['const made = yearSummary(careers)', 'const made = (() => { throw new Error(\'a test fault\'); })()'] });
      const shown = await p.waitForFunction(() => /could not be read for your year/.test(document.getElementById('yearcard-body').innerText), null, { timeout: 15000 }).then(() => true, () => false);
      const took = await p.evaluate(() => performance.now() - window.__t.open);
      const state = await p.evaluate(() => ({ loading: 'loading' in document.getElementById('yearcard-body').dataset, slide: document.getElementById('yearcard-body').dataset.slide ?? null }));
      check('the story\'s loading: a summary that fails ends the loop with the message, after the whole loop', shown && took >= INTRO_MS - 60 && !state.loading && !state.slide, `${Math.round(took)} ms ${JSON.stringify(state)}`);
      await ctx.close();
    }
    // No saves: today's message, after the loop.
    {
      const { ctx, p } = await start({ save: false });
      await p.waitForFunction(() => /No career in your saved games yet/.test(document.getElementById('yearcard-body').innerText), null, { timeout: 15000 });
      const took = await p.evaluate(() => performance.now() - window.__t.open);
      check('the story\'s loading: no saves, today\'s message after the whole loop', took >= INTRO_MS - 60, `${Math.round(took)} ms`);
      await ctx.close();
    }
  }
  // The invite before the game (the owner, 11 December 2026; docs/design/year-story/invite-*.png): once, while the story
  // is on, for a player with a save in this browser; the game only after the choice; afterwards the pill (above the start box; in the bar on a laptop).
  {
    // A save in the browser's storage (the vault's record, as the game leaves it), then the page again.
    const saveHere = async (p, { reload = true } = {}) => {
      await p.evaluate(async (bytes) => {
        const r = indexedDB.open('cm0102-vault', 2);
        r.onupgradeneeded = () => { if (!r.result.objectStoreNames.contains('files')) r.result.createObjectStore('files'); };
        const d = await new Promise((ok, bad) => { r.onsuccess = () => ok(r.result); r.onerror = () => bad(r.error); });
        const tx = d.transaction('files', 'readwrite');
        tx.objectStore('files').put({ size: bytes.length, mtime: Date.now(), blob: new Blob([new Uint8Array(bytes)]) }, '/user/Juventus 2002-05-30.sav');
        await new Promise((ok) => { tx.oncomplete = ok; });
        d.close();
      }, Array.from(withCareer));
      if (reload) await p.reload();
    };
    const invite = (p) => p.waitForSelector('#overlay .year-invite', { timeout: 15000 }).then(() => true, () => false);
    const gameRuns = (p) => p.evaluate(() => Boolean(window.__fake && window.Module?.FS));
    for (const [name, view] of [['a phone', { ...devices['iPhone 13'] }], ['a laptop', { viewport: { width: 1440, height: 900 } }]]) {
      const { ctx, p } = await page(ME(), { clock: '2026-12-21T10:00:00Z', local: seen, view });
      check(`the invite, ${name}: none for a player with no save`, !await invite(p) && await p.locator('#year-pill:not([hidden]), #yi-chip').count() === 0);
      await saveHere(p);
      const shown = await invite(p);
      const text = shown ? (await p.locator('#overlay .year-invite').innerText()).replace(/\s+/g, ' ') : '';
      check(`the invite before the game: on its day, a player with a save (${name})`, shown && /Let's wrap up your 2026\./.test(text) && /Watch your year/.test(text) && /Start the game/.test(text), text);
      check(`the pill, ${name}: not before the invite`, await p.locator('#year-pill').isHidden() && await p.locator('#yi-chip').count() === 0);
      check(`the invite, ${name}: before the game, never over it`, !await gameRuns(p));
      const still = await p.evaluate(() => document.querySelector('#overlay .year-invite').getAnimations({ subtree: true }).length);
      check(`the invite, ${name}: nothing moves`, still === 0, String(still));
      const fits = await p.evaluate(() => { const b = document.querySelector('#overlay .year-invite').getBoundingClientRect(); return b.top >= 0 && b.bottom <= innerHeight && document.documentElement.scrollWidth <= innerWidth; });
      check(`the invite, ${name}: whole in view`, fits);
      await shot(p, `invite-${name.replace(/\W+/g, '-')}`);
      if (name === 'a phone') {
        // Sign in still there: the bar's Account opens over it, and closes back to it.
        await p.click('#account-open');
        check('the invite: Account (sign in) opens over it', await p.waitForSelector('#account[open]', { timeout: 5000 }).then(() => true, () => false));
        await p.keyboard.press('Escape');
        // Watch your year: the story, from the saves in the browser's storage, before the game.
        await p.tap('#yi-watch');
        await p.waitForSelector('#yearcard[open] #yearcard-body[data-slide]', { timeout: 30000 });
        const intro = (await p.locator('#yearcard-body').innerText()).replace(/\s+/g, ' ');
        check('the invite: Watch your year opens the story, the saves read before the game', /seasons? finished/.test(intro) && !await gameRuns(p), intro.slice(0, 120));
        await p.tap('#yearcard-x');
        check('the invite: the story closed, the invite is there again, and still no game', await invite(p) && !await gameRuns(p));
      }
      // Start the game: the game starts as usual (the start box first when files are to be fetched).
      await p.click('#yi-start');
      await toGame(p);
      check(`the invite, ${name}: Start the game starts the game`, await gameRuns(p) && await p.locator('#overlay .year-invite').count() === 0);
      const had = await p.evaluate((k) => localStorage.getItem(k), INVITE_KEY);
      check(`the invite, ${name}: had once (this browser keeps it)`, had === '1');
      // In the game: on a laptop the pill in the bar (no row of the game's), on a phone none (no room in its bar: Help).
      const pill = await p.evaluate(() => { const s = document.getElementById('year-pill'), b = s.getBoundingClientRect(), bar = document.getElementById('bar').getBoundingClientRect();
        return { shown: getComputedStyle(s).display !== 'none' && b.height > 0, text: s.innerText.replace(/\s+/g, ' ').trim(), inBar: b.top >= bar.top - 0.5 && b.bottom <= bar.bottom + 0.5,
          strip: Boolean(document.querySelector('#year-strip')) }; });
      if (name === 'a laptop') check(`the pill after the invite, in the game, in the bar (${name}): no row of the game's`, pill.shown && /Your 2026 in CM/.test(pill.text) && pill.inBar && !pill.strip, JSON.stringify(pill));
      else check(`the pill after the invite, in the game (${name}): none in a phone's bar (Help's line is the way in), and no strip`, !pill.shown && !pill.strip, JSON.stringify(pill));
      await shot(p, `pill-game-${name.replace(/\W+/g, '-')}`);
      await ctx.close();
    }
    // Had already: no invite again. On the start screen the pill above the start box (the owner, 12 December 2026: "I
    // liked this kind of wrap 2026 year style button, just add an X to close"), not the strip; its ✕ hides it for good
    // (after a reload too), never opens the story, and the story stays in Help.
    {
      const { ctx, p } = await page(ME(), { clock: '2026-12-21T10:00:00Z', local: { ...seen, [INVITE_KEY]: '1' }, view: { ...devices['iPhone 13'] } });
      await saveHere(p);
      await p.waitForFunction(() => document.getElementById('go')?.offsetParent || window.__fake, null, { timeout: 30000 });
      check('the invite: had once, not again', await p.locator('#overlay .year-invite').count() === 0);
      const pill = await p.locator('#yi-chip').isVisible().catch(() => false);
      check('the pill after the invite, on the start screen, above the start box', pill && await p.locator('#year-pill').isHidden(), await p.locator('#overlay').innerText().catch(() => ''));
      const x = await p.evaluate(() => { const e = document.getElementById('yi-chip-x'); if (!e) return null; const b = e.getBoundingClientRect(); return { w: b.width, h: b.height, label: e.getAttribute('aria-label'), focused: document.activeElement === e || document.activeElement === document.getElementById('yi-chip') }; });
      check('the pill: a ✕ inside it, 32 px or more to tap, named Close, not focused on open', x && x.w >= 32 && x.h >= 32 && x.label === 'Close' && !x.focused, JSON.stringify(x));
      await shot(p, 'pill-start');
      await p.tap('#yi-chip-x');
      await p.waitForTimeout(400);
      const gone = await p.evaluate((k) => ({ pill: Boolean(document.getElementById('yi-chip')), story: document.getElementById('yearcard').open, key: localStorage.getItem(k), go: Boolean(document.getElementById('go')?.offsetParent) }), 'cm0102-year-chip-2026');
      check('the pill: its ✕ hides it for good, and does not open the story', !gone.pill && !gone.story && gone.key === 'closed' && gone.go, JSON.stringify(gone));
      await p.reload();
      await p.waitForFunction(() => document.getElementById('go')?.offsetParent || window.__fake, null, { timeout: 30000 });
      await p.waitForTimeout(1500);
      check('the pill: closed, it stays hidden after a reload', await p.locator('#yi-chip').count() === 0 && await p.locator('#year-pill').isHidden());
      await p.click('#help-open');
      await p.click('#help-yearcard');
      check('the pill closed: the story still opens from Help', await p.waitForSelector('#yearcard[open] #yearcard-body[data-slide]', { timeout: 30000 }).then(() => true, () => false));
      await ctx.close();
    }
    // The pill opens the story; then in the game, on a laptop, the pill in the bar: it opens the story, its ✕ hides it
    // for good (after a reload too), never opens the story, takes no room of the game's, and gives the keys back to it.
    {
      const { ctx, p } = await page(ME(), { clock: '2026-12-21T10:00:00Z', local: { ...seen, [INVITE_KEY]: '1' }, view: { viewport: { width: 1440, height: 900 } } });
      await saveHere(p);
      await p.waitForFunction(() => document.getElementById('go')?.offsetParent || window.__fake, null, { timeout: 30000 });
      check('the pill on the start screen, none in the bar meanwhile', await p.locator('#yi-chip').isVisible() && await p.locator('#year-pill').isHidden());
      await p.click('#yi-chip');
      check('the pill opens the story', await p.waitForSelector('#yearcard[open] #yearcard-body[data-slide]', { timeout: 30000 }).then(() => true, () => false));
      await p.click('#yearcard-x');
      await toGame(p);
      check('the pill: Start the game starts the game', await gameRuns(p));
      const inBar = await p.locator('#year-pill').isVisible().catch(() => false);
      check('the pill in the bar, in the game (the start box\'s gone with the box)', inBar && await p.locator('#yi-chip').count() === 0);
      await shot(p, 'pill-bar-laptop');
      if (inBar) {
        await p.click('#year-pill-open');
        check('the pill in the bar opens the story', await p.waitForSelector('#yearcard[open] #yearcard-body[data-slide]', { timeout: 30000 }).then(() => true, () => false));
        await p.click('#yearcard-x');
        await p.waitForTimeout(400);
      }
      const before = await p.evaluate(() => Math.round(document.getElementById('stage').getBoundingClientRect().height));
      const x = await p.evaluate(() => { const b = document.getElementById('year-pill-x').getBoundingClientRect(); return { w: b.width, h: b.height, label: document.getElementById('year-pill-x').getAttribute('aria-label') }; });
      check('the pill in the bar: its ✕ 32 px or more, named Close', x.w >= 32 && x.h >= 32 && x.label === 'Close', JSON.stringify(x));
      await p.click('#year-pill-x');
      await p.waitForTimeout(400);
      check('the pill in the bar: its ✕ does not open the story', !await p.evaluate(() => document.getElementById('yearcard').open));
      // Review C103: in a game, the keys go back to the game after the ✕ (the focus on its canvas, as after the bar's buttons).
      const focus = await p.evaluate(() => document.activeElement?.id || document.activeElement?.tagName);
      check('the pill in the bar: after its ✕ in a game, the keys go back to the game (the focus on its canvas)', focus === 'canvas', focus);
      const after = await p.evaluate((k) => ({ hidden: document.getElementById('year-pill').hidden, stage: Math.round(document.getElementById('stage').getBoundingClientRect().height), key: localStorage.getItem(k) }), 'cm0102-year-chip-2026');
      check('the pill in the bar: its ✕ hides it for good, and the game\'s room is the same (it took none)', after.hidden && after.stage === before && after.key === 'closed', JSON.stringify({ before, ...after }));
      await p.reload();
      await p.waitForFunction(() => document.getElementById('go')?.offsetParent || window.__fake, null, { timeout: 30000 });
      await p.waitForTimeout(2000);
      check('the pill in the bar: closed, it stays hidden after a reload', await p.locator('#year-pill').isHidden() && await p.locator('#yi-chip').count() === 0);
      await ctx.close();
    }
    // Review C115: in the bar, the pill shows its words or does not show at all, and it never makes the bar's buttons
    // lose their names sooner than without it (main): at 768, 1024 and 1140 px, in English and German.
    for (const lang of ['en', 'de']) {
      const { ctx, p } = await page(ME(), { clock: '2026-12-21T10:00:00Z', local: { ...seen, [INVITE_KEY]: '1', 'cm0102-lang': lang }, view: { viewport: { width: 1440, height: 900 } } });
      await saveHere(p);
      await p.waitForFunction(() => document.getElementById('go')?.offsetParent || window.__fake, null, { timeout: 30000 });
      await toGame(p);
      for (const width of [768, 1024, 1140]) {
        await p.setViewportSize({ width, height: 900 });
        await p.waitForTimeout(400);
        const r = await p.evaluate(async () => {
          const pill = document.getElementById('year-pill'), bar = document.getElementById('bar'), open = document.getElementById('year-pill-open');
          const shown = pill.offsetParent !== null, words = shown ? open.innerText.trim() : '';
          const name = open.getAttribute('aria-label') || open.innerText.trim();
          const withPill = bar.classList.contains('compact');
          pill.hidden = true;                    // as without the pill (closed, or main): the bar fits itself again
          await new Promise((k) => setTimeout(k, 300));
          const without = bar.classList.contains('compact');
          pill.hidden = false;
          await new Promise((k) => setTimeout(k, 300));
          return { shown, words, name, withPill, without };
        });
        check(`the pill in the bar, ${lang}, ${width} px: its words or not at all, a name always, and the bar's buttons keep their names as without it`,
          (!r.shown || r.words.length > 3) && r.name.length > 3 && r.withPill === r.without, JSON.stringify(r));
      }
      await ctx.close();
    }
    // The owner, 11 December 2026: a lookup of the saves that never answers (a stuck browser storage) must not keep the
    // player from the game: past its time, no invite and no chip this time, said in the log, and not marked as had.
    {
      const { ctx, p } = await page(ME(), { clock: '2026-12-21T10:00:00Z', local: seen });
      await saveHere(p, { reload: false });
      await ctx.addInitScript(() => { indexedDB.databases = () => new Promise(() => {}); });
      await p.reload();
      const reached = await p.waitForFunction(() => document.getElementById('go')?.offsetParent || window.__fake, null, { timeout: 8000 }).then(() => true, () => false);
      await p.waitForTimeout(1500);
      const after = await p.evaluate((k) => ({ invite: document.querySelectorAll('#overlay .year-invite, #year-pill:not([hidden]), #yi-chip').length, had: localStorage.getItem(k),
        log: /year story invite: skipped/.test(document.getElementById('log').textContent) }), INVITE_KEY);
      check('the invite: a lookup of the saves that never answers: the game all the same, no invite, said in the log, not marked as had',
        reached && after.invite === 0 && after.log && after.had === null, JSON.stringify({ reached, ...after }));
      await ctx.close();
    }
    // Outside the days: no invite, no chip, with a save.
    for (const day of ['2026-12-19T23:00:00Z', '2027-01-07T10:00:00Z']) {
      const { ctx, p } = await page(ME(), { clock: day, local: seen });
      await saveHere(p);
      await p.waitForFunction(() => document.getElementById('go')?.offsetParent || window.__fake, null, { timeout: 30000 });
      await p.waitForTimeout(800);
      check(`the invite: ${day.slice(0, 10)}, none, and no pill`, await p.locator('#overlay .year-invite, #year-pill:not([hidden]), #yi-chip').count() === 0);
      await ctx.close();
    }
  }
  // Review C94: every slide fits its frame, whatever its shape: on a phone in landscape, a short laptop window and a
  // small phone, no element of any slide past the slide's bottom or its side, and the card at least 200 px tall.
  for (const [name, view, lang] of [['an iPhone 13 in landscape', { ...devices['iPhone 13 landscape'] }], ['a laptop window of 1280 x 600', { viewport: { width: 1280, height: 600 } }],
    ['a small phone (320 x 568)', { viewport: { width: 320, height: 568 }, isMobile: true, hasTouch: true }], ['a small phone (320 x 568) in German', { viewport: { width: 320, height: 568 }, isMobile: true, hasTouch: true }, 'de']]) {
    const { ctx, p } = await page(ME(), { clock: '2026-12-21T10:00:00Z', local: { ...seen, ...(lang ? { 'cm0102-lang': lang } : {}) }, view, rich: true, reduced: true });
    await toGame(p);
    await p.evaluate((a) => window.Module.FS.writeFile('/user/Juventus 2002-05-30.sav', new Uint8Array(a)), Array.from(withCareer));
    await openStory(p);
    const out = [];
    let card = 0, kinds = [], workZoom = 1;
    for (let i = 0; i < 12; i++) {
      await p.waitForTimeout(120);
      const m = await p.evaluate(() => {
        const slide = document.querySelector('#yearcard-body .ys-slide'), b = slide.getBoundingClientRect();
        const past = [...slide.querySelectorAll('*')].filter((e) => { const r = e.getBoundingClientRect(); return r.height > 0 && (r.bottom > b.bottom + 0.5 || r.right > b.right + 0.5); })
          .map((e) => e.className || e.tagName);
        const c = document.getElementById('yearcard-canvas');
        return { slide: slide.dataset.slide, past: [...new Set(past)].slice(0, 6), card: c ? Math.round(c.getBoundingClientRect().height) : 0 };
      });
      kinds.push(m.slide);
      if (/iPhone/.test(name) && m.slide === 'work') workZoom = await p.evaluate(() => Number(document.querySelector('#yearcard-body .ys-in').style.zoom || 1));
      if (SHOTS && /iPhone/.test(name) && ['work', 'type', 'final'].includes(m.slide)) await shot(p, `story-landscape-${m.slide}`);
      if (m.past.length) out.push(`${m.slide}: ${m.past.join(', ')}`);
      if (m.slide === 'final') { card = m.card; break; }
      await p.keyboard.press('ArrowRight');
    }
    check(`C94, ${name}: every slide whole in its frame, nothing past its bottom or side`, kinds.length === 10 && !out.length, JSON.stringify(out));
    check(`C94, ${name}: the card at least 200 px tall`, card >= 200, `${card} px`);
    // The reviewer's remark on C94: in landscape the work slide's big number sits beside its line, so it is shrunk little.
    if (/iPhone/.test(name)) check(`C94, ${name}: the work slide shrunk to 0.68 at the least`, workZoom >= 0.68, String(workZoom));
    await ctx.close();
  }
  // The story in the ten languages: each slide's words are its language's (none left in English, names aside), and
  // nothing runs off the side of a phone.
  {
    const words = () => p0.evaluate(() => {
      const out = [];
      const add = (t) => { t = (t ?? '').replace(/\s+/g, ' ').trim(); if (t && !/^[\d\s.,:%–+×-]*$/.test(t)) out.push(t); };
      const slide = document.querySelector('#yearcard-body .ys-slide');
      for (const e of slide.querySelectorAll('.ys-k, .ys-h, .ys-p, .ys-teams, .ys-foot-line, .ys-type, .ys-stats div, .ys-t, .ys-chips span')) {
        if (e.querySelector('[data-raw]') || e.closest('[data-raw]')) continue;
        add([...e.childNodes].filter((n) => n.nodeType === 3).map((n) => n.textContent).join(' '));
      }
      if (!document.getElementById('yearcard-skip').hidden) add(document.getElementById('yearcard-skip').textContent);
      if (!document.getElementById('yearcard-slide-share').hidden) add(document.getElementById('yearcard-slide-share').getAttribute('aria-label'));
      return { slide: slide.dataset.slide, out, wide: slide.scrollWidth > slide.clientWidth + 1 || document.documentElement.scrollWidth > innerWidth };
    });
    let p0, english = null;
    const SAME = new Set(['Championship Manager 01/02']);
    for (const lang of ['en', 'es', 'pt', 'it', 'fr', 'de', 'nl', 'da', 'no', 'sv']) {
      const { ctx, p } = await page(ME(), { clock: '2026-12-21T10:00:00Z', local: { ...seen, 'cm0102-lang': lang }, view: { viewport: { width: 360, height: 740 }, isMobile: true, hasTouch: true }, rich: true, reduced: true });
      p0 = p;
      await toGame(p);
      await p.evaluate((a) => window.Module.FS.writeFile('/user/Juventus 2002-05-30.sav', new Uint8Array(a)), Array.from(withCareer));
      await openStory(p);
      const seenWords = [];
      for (let i = 0; i < 12; i++) {
        const w = await words();
        seenWords.push(w);
        if (w.slide === 'final') break;
        await p.keyboard.press('ArrowRight');
      }
      if (lang === 'en') english = new Set(seenWords.flatMap((w) => w.out));
      else {
        const left = seenWords.flatMap((w) => w.out.filter((t) => english.has(t) && !SAME.has(t)).map((t) => `${w.slide}: ${t}`));
        const wide = seenWords.filter((w) => w.wide).map((w) => w.slide);
        check(`the story in ${lang}: every slide's words translated, none off the side at 360`, seenWords.length === 10 && !left.length && !wide.length, JSON.stringify({ left, wide, n: seenWords.length }));
      }
      await ctx.close();
    }
    // CI's fonts run wider than ours (run 48852953083: the type slide went off the side at 360 in no and sv). The long
    // compound words, at 300 wide and with the letters spaced out a little: every slide still within its side.
    for (const lang of ['de', 'nl', 'da', 'no', 'sv']) {
      const { ctx, p } = await page(ME(), { clock: '2026-12-21T10:00:00Z', local: { ...seen, 'cm0102-lang': lang }, view: { viewport: { width: 300, height: 640 }, isMobile: true, hasTouch: true }, rich: true, reduced: true });
      p0 = p;
      await p.addStyleTag({ content: '#yearcard .ys-slide { letter-spacing: .12em; }' });
      await toGame(p);
      await p.evaluate((a) => window.Module.FS.writeFile('/user/Juventus 2002-05-30.sav', new Uint8Array(a)), Array.from(withCareer));
      await openStory(p);
      const wide = [];
      for (let i = 0; i < 12; i++) {
        await p.waitForTimeout(60);
        const w = await words();
        if (w.wide) wide.push(w.slide);
        if (w.slide === 'final') break;
        await p.keyboard.press('ArrowRight');
      }
      check(`the story in ${lang}, 300 wide with a wider font: no word off the side`, !wide.length, JSON.stringify(wide));
      await ctx.close();
    }
  }
  // The story by itself: each slide goes on after its time; a hold pauses it; with prefers-reduced-motion nothing moves
  // and nothing goes on by itself.
  for (const reduced of [false, true]) {
    const { ctx, p } = await page(ME(), { clock: '2026-12-21T10:00:00Z', local: seen, view: { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true }, rich: true, reduced });
    await toGame(p);
    await p.evaluate((a) => window.Module.FS.writeFile('/user/Juventus 2002-05-30.sav', new Uint8Array(a)), Array.from(withCareer));
    await openStory(p);
    if (!reduced) {
      await p.waitForTimeout(3000);
      const half = await p.evaluate(() => getComputedStyle(document.querySelector('#yearcard-bars i.now b')).transform);
      check('the story: the bar fills while a slide shows', /matrix\(0\.[2-8]/.test(half), half);
      await p.waitForTimeout(3600);
      check('the story: a slide goes on by itself after its time', await slideOf(p) === 'clubs');
      // A hold: the mouse (a finger) down on the slide for longer than a slide's time, then up: still the same slide.
      await p.mouse.move(200, 420); await p.mouse.down();
      await p.waitForTimeout(7000);
      const during = await slideOf(p);
      await p.mouse.up();
      await p.waitForTimeout(200);
      check('the story: a hold pauses it, and letting go does not skip a slide', during === 'clubs' && await slideOf(p) === 'clubs', `${during}, then ${await slideOf(p)}`);
    } else {
      await p.waitForTimeout(7000);
      const still = await p.evaluate(() => ({ slide: document.getElementById('yearcard-body').dataset.slide, anim: getComputedStyle(document.querySelector('#yearcard-body .ys-slide')).animationName }));
      check('prefers-reduced-motion: no slide goes on by itself, and no motion', still.slide === 'intro' && still.anim === 'none', JSON.stringify(still));
      await p.tap('#yearcard-frame', { position: { x: 320, y: 420 } });
      check('prefers-reduced-motion: a tap still goes on', await slideOf(p) === 'clubs');
    }
    await ctx.close();
  }
  // No share sheet that takes a picture: a slide's picture is saved instead.
  {
    const { ctx, p } = await page(ME(), { clock: '2026-12-21T10:00:00Z', local: seen, rich: true });
    await toGame(p);
    await p.evaluate((a) => window.Module.FS.writeFile('/user/Juventus 2002-05-30.sav', new Uint8Array(a)), Array.from(withCareer));
    await openStory(p);
    const [dl] = await Promise.all([p.waitForEvent('download', { timeout: 10000 }), p.click('#yearcard-slide-share')]);
    check('a slide shared with no share sheet: its picture saved', dl.suggestedFilename() === 'my-2026-in-cm-intro.png', dl.suggestedFilename());
    await ctx.close();
  }
  // Signed out: the story is every player's (no Club Legends gate, the owner: a Christmas gift).
  {
    const { ctx, p } = await page({ auth: false, user: null, early: { legend: false, features: {}, opened: {} } }, { clock: '2026-12-21T10:00:00Z', local: seen });
    await toGame(p);
    await p.evaluate((a) => window.Module.FS.writeFile('/user/Juventus 2002-05-30.sav', new Uint8Array(a)), Array.from(withCareer));
    await openStory(p);
    check('signed out: the year story, with no locked line', await slideOf(p) === 'intro' && await p.locator('#yearcard .early-locked').count() === 0);
    await ctx.close();
  }
  // The switch stays off on the next visit: no snow, no hat.
  {
    const { ctx, p } = await page(ME(), { clock: '2026-12-21T10:00:00Z', local: { ...seen, 'cm0102-christmas-off': '1' } });
    await p.waitForTimeout(400);
    check('the switch off, the next visit: no snow (none over the picture either), no hat', await p.evaluate(() => !document.getElementById('snow') && !document.querySelector('.brand .santa-hat')));
    await ctx.close();
  }
  // A save's load ("Loading game data", the engine's progress line) stops the snow over the picture at once.
  {
    const { ctx, p } = await page(ME(), { clock: '2026-12-21T10:00:00Z', local: seen });
    await toGame(p);
    const over = () => p.evaluate(() => {
      const snow = document.getElementById('snow'), g = document.getElementById('canvas').getBoundingClientRect();
      if (!snow) return -1;
      const s0 = snow.getBoundingClientRect();
      const d = snow.getContext('2d').getImageData(Math.ceil(g.left - s0.left), Math.ceil(g.top - s0.top), Math.floor(g.width), Math.floor(g.height)).data;
      let n = 0;
      for (let i = 3; i < d.length; i += 4) if (d[i]) n++;
      return n;
    });
    await p.waitForTimeout(1000);
    const before = await over();
    await p.evaluate(() => window.Module.print('recomp: progress: Loading game data'));
    await p.waitForTimeout(300);
    const after = await over();
    check('loading a save: the snow over the picture stops at once', before > 0 && after === 0, `before ${before}, after ${after}`);
    await ctx.close();
  }
  // Reduced motion: no falling snow; the hat stays.
  {
    const { ctx, p } = await page(ME(), { clock: '2026-12-21T10:00:00Z', local: seen, reduced: true });
    await p.waitForTimeout(400);
    check('prefers-reduced-motion: no falling snow, the hat stays', await p.evaluate(() => !document.getElementById('snow') && Boolean(document.querySelector('.brand .santa-hat'))));
    await ctx.close();
  }
  // Outside the days: none of it.
  for (const [day, cardToo] of [['2026-12-19T23:00:00Z', false], ['2027-01-02T10:00:00Z', true], ['2027-01-07T10:00:00Z', false]]) {
    const { ctx, p } = await page(ME(), { clock: day, local: seen });
    await p.waitForTimeout(400);
    const out = await p.evaluate(() => ({ snow: Boolean(document.getElementById('snow')), hat: Boolean(document.querySelector('.brand .santa-hat')),
      panel: document.getElementById('whatsnew').open }));
    check(`${day.slice(0, 10)}: no snow, no hat, no Christmas note`, !out.snow && !out.hat && !out.panel, JSON.stringify(out));
    await toGame(p);
    await p.click('#help-open');
    const row = await p.locator('#help-yearcard-row').isVisible();
    check(`${day.slice(0, 10)}: Your 2026 in CM ${cardToo ? 'still in Help (until 6 January)' : 'not in Help'}`, row === cardToo);
    await ctx.close();
  }
  // 24 December: the note in What's new, before the start box, with its button to the card.
  {
    const { ctx, p } = await page(ME({ level: 'legend', cloud: true, cloudFrom: 'christmas', christmas: { until: '2027-01-02T00:00:00Z' }, shown: { tour: true, news: '2026-12-07' } }),
      { clock: '2026-12-24T09:00:00Z', local: seen });
    const opened = await p.waitForFunction(() => document.getElementById('whatsnew')?.open, null, { timeout: 15000 }).then(() => true, () => false);
    const text = opened ? await p.locator('#whatsnew-body').innerText() : '';
    check('24 December: What\'s new opens with the note', opened && /Merry Christmas! Thank you for playing CM 01\/02 with us this year\./.test(text) && /Mike/.test(text), text.slice(0, 160));
    await shot(p, 'whatsnew-24-december');
    const button = p.locator('#whatsnew-body .wn-show[data-where="yearcard"]');
    check('24 December: the note\'s button to Your 2026 in CM', await button.isVisible());
    await button.click();
    await toGame(p);
    await p.evaluate((a) => window.Module.FS.writeFile('/user/Juventus 2002-05-30.sav', new Uint8Array(a)), Array.from(withCareer));
    const card = await p.waitForSelector('#yearcard[open]', { timeout: 15000 }).then(() => true, () => false);
    check('24 December: the button opens the card once the game runs', card);
    await ctx.close();
  }
  // A share sheet that takes no file: Share… gives it the line and the link.
  {
    const { ctx, p } = await page(ME(), { clock: '2026-12-21T10:00:00Z', local: seen });
    await ctx.addInitScript(() => { window.__shared = []; navigator.canShare = () => false; navigator.share = async (d) => { window.__shared.push(d); }; });
    await p.reload();
    await toGame(p);
    await p.evaluate((a) => window.Module.FS.writeFile('/user/Juventus 2002-05-30.sav', new Uint8Array(a)), Array.from(withCareer));
    await openStory(p);
    await toCard(p);
    await p.click('#yearcard-share');
    const d = await p.waitForFunction(() => window.__shared[0], null, { timeout: 5000 }).then(() => p.evaluate(() => window.__shared[0]), () => null);
    check('the card: a share sheet without files gets the line and the link', d && !d.files && d.url === `${site.BASE}/y/Sh0rtL1nk_9` && /2026/.test(d.text), JSON.stringify(d));
    await ctx.close();
  }
  // The signed link: asked for as the card is drawn. Failed: the shares carry the bare address. Slow: an icon tapped
  // meanwhile opens its window at once and goes on to the signed link when it comes.
  for (const mode of ['fail', 'slow']) {
    const { ctx, p } = await page(ME(), { clock: '2026-12-21T10:00:00Z', local: seen, link: mode });
    await toGame(p);
    await p.evaluate((a) => window.Module.FS.writeFile('/user/Juventus 2002-05-30.sav', new Uint8Array(a)), Array.from(withCareer));
    await openStory(p);
    await toCard(p);
    if (mode === 'fail') {
      await p.waitForTimeout(800);
      const hrefs = await p.$$eval('#yearcard-actions [data-post]', (as) => as.map((a) => decodeURIComponent(a.href)));
      check('the signed link failed: each icon shares the bare address', hrefs.every((h) => /https:\/\/cm0102\.app(?!\/y)/.test(h)) && hrefs.every((h) => !/\/y\/2026/.test(h)), hrefs.join(' '));
    } else {
      await ctx.route('https://x.com/**', (r) => r.fulfill({ contentType: 'text/html', body: 'x' }));
      const [popup] = await Promise.all([ctx.waitForEvent('page', { timeout: 5000 }), p.click('[data-post="x"]')]);
      const went = await popup.waitForURL(/x\.com\/intent\/post/, { timeout: 8000 }).then(() => decodeURIComponent(popup.url()), () => popup.url());
      check('the signed link slow: the icon\'s window opens on the tap, then goes to the share page with the signed link', went.includes(`url=${site.BASE}/y/Sh0rtL1nk_9`), went);
    }
    await ctx.close();
  }
  // A paying player (Membership by payment): the note's thank-you, and Account's line, never the gift's words.
  {
    const { ctx, p } = await page(ME({ level: 'legend', cloud: true, cloudFrom: 'membership', paying: true, christmas: { until: '2027-01-02T00:00:00Z' }, shown: { tour: true, news: '2026-12-18' } }),
      { clock: '2026-12-24T09:00:00Z', local: seen });
    const opened = await p.waitForFunction(() => document.getElementById('whatsnew')?.open, null, { timeout: 15000 }).then(() => true, () => false);
    const text = opened ? await p.locator('#whatsnew-body').innerText() : '';
    check('a paying player, 24 December: the thank-you note, without "every signed-in player is a Club Legend" or Cloud Saves',
      /and for supporting it/.test(text) && !/everything is yours/.test(text) && !/Cloud Saves/.test(text), text.slice(0, 200));
    await p.locator('#whatsnew-ok').click();
    const acc = await accountText(p);
    check('a paying player: Account thanks, and says nothing of a gift to every player', /A Christmas thank-you for your support/.test(acc) && !/Our Christmas gift to you/.test(acc), acc.slice(0, 200));
    await shot(p, 'account-paying-christmas');
    await ctx.close();
  }
  // A paying player after Christmas, should a kept line ever reach the page: no warm line, no toast.
  {
    const { ctx, p } = await page(ME({ paying: true, kept: { count: 1, until: '2027-01-15T00:00:00.000Z', christmas: true } }));
    await p.waitForTimeout(2500);
    check('a paying player after Christmas: no warm toast', !(await p.evaluate(() => /Hope you enjoyed Christmas/.test(document.body.innerText))));
    const acc = await accountText(p);
    check('a paying player after Christmas: no warm line in Account', !/Hope you enjoyed Christmas/.test(acc));
    await ctx.close();
  }
  // The monthly draw: no invitation for a player who pays for Club Legend (the prize is what they have); a paying Squad
  // Player and a free player still get it; a paying Club Legend in the draw can still leave it.
  {
    const month = '2026-12', DRAW = (joined) => ({ on: true, month, joined, drawOn: '2027-01-01', entries: 3, last: null });
    for (const [name, user, joined, card, line] of [
      ['a free player', {}, false, true, /Join the draw/],
      ['a paying Squad Player', { paying: true, paidLevel: 'squad', level: 'squad', cloud: true, cloudFrom: 'membership' }, false, true, /Join the draw/],
      ['a paying Club Legend', { paying: true, paidLevel: 'legend', level: 'legend', cloud: true, cloudFrom: 'membership' }, false, false, null],
      ['a paying Club Legend in the draw', { paying: true, paidLevel: 'legend', level: 'legend', cloud: true, cloudFrom: 'membership' }, true, false, /Leave the draw/],
    ]) {
      const { ctx, p } = await page(ME(user), { clock: '2026-12-10T10:00:00Z', local: { ...seen, 'cm0102-christmas-off': '1' }, draw: DRAW(joined) });
      await toGame(p);
      const shown = await p.waitForFunction(() => /Win a month of Club Legend/.test(document.getElementById('draw-card')?.textContent ?? '')
        && !document.getElementById('draw-card').hidden, null, { timeout: 6000 }).then(() => true, () => false);
      check(`the draw, ${name}: the invitation card ${card ? 'shows' : 'does not show'}`, shown === card);
      if (shown) await p.click('#draw-later');
      await p.click('#account-open');
      await p.waitForSelector('#account[open] #account-body p');
      const text = (await p.locator('#account-draw').innerText()).trim();
      check(`the draw, ${name}: Account ${line ? `has ${line.source}` : 'has no draw line'}`, line ? line.test(text) : text === '', text);
      if (!line || /Leave/.test(line.source)) check(`the draw, ${name}: no invitation in Account`, !/Win a month/.test(text));
      await ctx.close();
    }
  }
  // The draw's news of a winner ("… won a month of Club Legend … free to join"): never to a player who pays for Club
  // Legend, in the draw or not; a free player and a paying Squad Player get it.
  {
    const NEWS = (joined) => ({ on: true, month: '2026-12', joined, drawOn: '2027-01-01', entries: 3, last: { month: '2026-11', shown: 'Ana S.' } });
    for (const [name, user, joined, shows] of [
      ['a free player', {}, false, true],
      ['a paying Squad Player', { paying: true, paidLevel: 'squad', level: 'squad', cloud: true, cloudFrom: 'membership' }, false, true],
      ['a paying Club Legend', { paying: true, paidLevel: 'legend', level: 'legend', cloud: true, cloudFrom: 'membership' }, false, false],
      ['a paying Club Legend in the draw', { paying: true, paidLevel: 'legend', level: 'legend', cloud: true, cloudFrom: 'membership' }, true, false],
    ]) {
      const { ctx, p } = await page(ME(user), { clock: '2026-12-10T10:00:00Z', local: { ...seen, 'cm0102-christmas-off': '1' }, draw: NEWS(joined) });
      await toGame(p);
      const news = await p.waitForFunction(() => /won a month of Club Legend/.test(document.getElementById('draw-card')?.textContent ?? '')
        && !document.getElementById('draw-card').hidden, null, { timeout: 6000 }).then(() => true, () => false);
      const any = await p.evaluate(() => !document.getElementById('draw-card').hidden && /free to join|Free to join/.test(document.getElementById('draw-card').textContent));
      check(`the draw's winner news, ${name}: ${shows ? 'shows' : 'not shown, nor any card saying it is free'}`, news === shows && (shows || !any));
      await ctx.close();
    }
  }
  // 23 December: the note is not out yet.
  {
    const { ctx, p } = await page(ME({ shown: { tour: true, news: '2026-12-18' } }), { clock: '2026-12-23T23:00:00Z', local: seen });
    await p.waitForTimeout(1500);
    check('23 December: no note yet', !(await p.evaluate(() => document.getElementById('whatsnew').open)));
    await ctx.close();
  }
  // The admin page at Christmas: a free account shows its own level and the Christmas line, and can still be given one.
  {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, extraHTTPHeaders: { authorization: `Bearer ${TOKEN}` } });
    await ctx.route('**/api/admin/stats*', async (r) => {
      try {
        const res = await r.fetch(), data = await res.json();
        data.accountsOn = true;
        data.people = [{ id: 'g:7700001', kind: 'account', email: 'xmas@example.com', name: 'Xmas', first: Date.now(), last: Date.now(), seconds: 0, sessions: 0, days: 0, reports: 0,
          plan: { level: 'legend', cloud: true, from: 'christmas', given: false, givenLevel: null, paidLevel: null, admin: false, christmasUntil: '2027-01-02T00:00:00Z',
            cloudOwn: false, ownLevel: 'free', readFailed: false } }, ...(data.people ?? [])];
        data.totals.people = data.people.length;
        await r.fulfill({ response: res, json: data });
      } catch { /* the page went */ }
    });
    const a = await ctx.newPage();
    a.on('pageerror', (e) => errors.push(e.message));
    await a.goto(`${site.BASE}/admin#people`);
    await a.waitForSelector('#people tr.person');
    const row = a.locator('#people tr.person', { hasText: 'xmas@example.com' });
    const text = (await row.locator('.plan').textContent()).replace(/\s+/g, ' ').trim();
    check('admin, People at Christmas: the Christmas line and the account\'s own level', /Club Legend · Christmas, to (1 Jan 2027|Jan 1, 2027)/.test(text) && /Free/.test(text), text);
    check('admin, People at Christmas: Give Squad Player and Give Club Legend are still there', await row.locator('[data-give-level="legend"]').count() === 1
      && await row.locator('[data-give-level="squad"]').count() === 1);
    await ctx.close();
  }
  // The privacy page names the year card: what goes to the server, what it keeps, who sees a shared card (review C88).
  {
    const html = await (await fetch(`${site.BASE}/privacy`)).text();
    const part = /<h2>Your year card<\/h2>\s*<p>([\s\S]*?)<\/p>/.exec(html)?.[1].replace(/\s+/g, ' ') ?? '';
    check('privacy: the section "Your year card", with what is sent, what is kept and who sees it',
      /the card's figures and the player and club names on it are sent to our server, which keeps them for 90 days under a short link, with no account and no address linked to them, and then deletes them\./.test(part)
      && /may keep the picture in memory for a while/.test(part) && /Your saved games themselves are never sent for this\./.test(part), part.slice(0, 160));
  }
  check('no page errors', !errors.length, errors.join(' | '));
} finally {
  await browser.close();
  await site.close();
}
console.log(ok ? 'christmas check: all ok' : 'christmas check: FAILED');
process.exit(ok ? 0 : 1);
