// Two how-to videos of the page (web/README.md, "How-to videos"): how to edit a saved game (and a data set), and how
// to use the app around the game. A player asked where the editor is (18 November 2026). The page is recorded in
// Chromium on a real site (the real engine and the game's files), with a pointer drawn on it, so the game's own screens
// are in the films. The waits (the game files' download, the game starting, a save loading) are cut out. Each step's
// words and the box it points at go into a log, and videos-compose.mjs makes the film of it with HyperFrames: a title
// card, the capture in a frame with a caption under it for each step and a zoom on what the step points at, an end card.
// CM_VIDEO_SAVE=<a .sav of a Juventus game> NODE_PATH=$(npm root -g) node web/test/make-videos.mjs <folder> [editor|app]
//   → <folder>/editor.mp4 and <folder>/app.mp4 (and <folder>/<name>-project/, the HyperFrames project, to edit or
//   render again: node .claude/skills/hyperframes/scripts/plugin-cli.mjs render, in it)
// The online films (online play: hosting, and a friend joining), no CM_VIDEO_SAVE needed:
//   NODE_USE_ENV_PROXY=1 NODE_PATH=$(npm root -g) node web/test/make-videos.mjs <folder> online
//   → online-host.mp4, online-join.mp4 (a friend in the browser) and online-pc.mp4 (a friend on the standard PC game).
//   `online` makes the three from one game; online-host, online-join or online-pc alone make one (the join films
//   need the host's game, so they play it too). They are recorded on a local mirror of the live site (test/video-site.mjs):
//   the page, the engine and the game files are the live site's, the lobby and relay are a local one (the host pass
//   needs a member's account), so the game code is ours and the game ends with the film. The films of the PC route use
//   the Link installer's pictures (CM_VIDEO_SHOTS: the artifact `link-installer-shots` of the workflow run, unzipped;
//   desktop/ci/installer-shots.ps1 makes them) and the window of CM01/02.app Link (desktop/ui) with its commands faked.
//   online-pc-address alone makes the fourth, not part of `online`: a host in the browser and a friend on the standard PC game
//   who joins by address, with no download (features.js online-pc-address). It joins two recordings (the host's page, the friend's
//   page and the game's Network Play screens) into one film, on the same local relay with an example address.
// CM_VIDEO_SITE: the site to record (default https://cm0102-web.fly.dev; or a local server with the game's files,
// http://127.0.0.1:8080). Each film starts in a new browser profile, so it downloads the game files once (cut out).
// The page's scripts (web/*.js) come from this checkout, so a change to the page shows before it is deployed.
// CM_VIDEO_SAVE: a saved game of the real game, Juventus in 2001/02 (the editor film edits Del Piero in it); a new game
// with Italy and Juventus, saved on its first day, is enough. The music is the film's take of "Matchday Manager"
// (test/video-music/); CM_VIDEO_MUSIC (or CM_VIDEO_MUSIC_APP, CM_VIDEO_MUSIC_EDITOR) names another file, or none.
// Other music on a film already made: node web/test/videos-music.mjs <folder> [editor|app].
import { createRequire } from 'node:module';
import { execFileSync } from 'node:child_process';
import http from 'node:http';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { composeVideo, musicOf, render } from './videos-compose.mjs';
import { startSite } from './video-site.mjs';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const OUT = resolve(process.argv[2] ?? '.');
const BASE = (process.env.CM_VIDEO_SITE || 'https://cm0102-web.fly.dev').replace(/\/+$/, '');
const SITE = new URL(BASE).host;
const WHICH = process.argv[3];
const ONLINE = ['online', 'online-host', 'online-join', 'online-pc', 'online-pc-address'];
if (!process.env.CM_VIDEO_SAVE && !ONLINE.includes(WHICH)) throw new Error('CM_VIDEO_SAVE: a .sav of the real game (Juventus, 2001/02)');
const SAVE = process.env.CM_VIDEO_SAVE ? { name: basename(process.env.CM_VIDEO_SAVE), buffer: readFileSync(process.env.CM_VIDEO_SAVE), mimeType: 'application/octet-stream' } : null;
mkdirSync(OUT, { recursive: true });
const tmp = mkdtempSync(join(tmpdir(), 'cm0102-videos-'));
const WEB = resolve(fileURLToPath(import.meta.url), '../..');
const PAGE_JS = new Set(readdirSync(WEB).filter((f) => f.endsWith('.js') && f !== 'sw.js'));

// Places on the game's own screen, in its pixels (the picture is 1280x800, scaled into the canvas's box).
const GAME = { w: 1280, h: 800 };
const AT = {
  ok: [1060, 698],            // Game Settings (the first start): Ok; on the main menu, an empty place
  options: [71, 459],         // in a game: Game Options (Save Game is its first line)
  find: [72, 400],            // in a game: Find
  findPlayer: [176, 444],     // Find's list: Player
  found: [267, 274],          // the first player the search found
  physical: [1060, 336],      // a player's Profile: Pace, in the Physical column
};

// On the page: the pointer (with a ring at each click). It is a popover, raised above each dialog the page opens
// (dialogs sit in the top layer).
const OVERLAY = String.raw`(() => {
  if (window.top !== window) return;                 // a frame (the Link window in the PC film) has no pointer of its own
  const css = '#vid-ptr{position:fixed;inset:auto;margin:0;padding:0;border:0;background:transparent;overflow:visible;pointer-events:none;color:inherit}'
    + '#vid-ptr{left:0;top:0;width:30px;height:30px}'
    + '#vid-ptr .ring{position:absolute;left:-16px;top:-16px;width:34px;height:34px;border-radius:50%;border:3px solid #35b673;opacity:0}'
    + '#vid-ptr.down .ring{animation:vring .55s ease-out}@keyframes vring{from{transform:scale(.35);opacity:1}to{transform:scale(1.5);opacity:0}}';
  const raise = () => { const el = document.getElementById('vid-ptr'); if (!el) return; try { if (el.matches(':popover-open')) el.hidePopover(); el.showPopover(); } catch {} };
  addEventListener('DOMContentLoaded', () => {
    const style = document.createElement('style'); style.textContent = css; document.head.append(style);
    const ptr = document.createElement('div'); ptr.id = 'vid-ptr'; ptr.popover = 'manual';
    ptr.innerHTML = '<div class="ring"></div><svg width="30" height="30" viewBox="0 0 24 24"><path d="M4 2l15 10.5-6.6 1.3 3.9 7.2-2.7 1.4-3.9-7.3L4 20z" fill="#fff" stroke="#111" stroke-width="1.4" stroke-linejoin="round"/></svg>';
    ptr.style.left = '640px'; ptr.style.top = '400px'; document.body.append(ptr);
    raise();
    new MutationObserver(raise).observe(document.body, { subtree: true, attributes: true, attributeFilter: ['open'] });
  });
  addEventListener('mousemove', (e) => { const p = document.getElementById('vid-ptr'); if (p) { p.style.left = e.clientX + 'px'; p.style.top = e.clientY + 'px'; } }, true);
  addEventListener('mousedown', () => { const p = document.getElementById('vid-ptr'); if (!p) return; p.classList.remove('down'); void p.offsetWidth; p.classList.add('down'); }, true);
})();`;

const browser = await chromium.launch();
let current = null;                                      // the film being recorded: a failure leaves its screen

// The parts of the capture that are cut out of the film ([start, end] on its clock), and a time on the film's clock.
function cutTime(cuts, t) {
  let gone = 0;
  for (const c of cuts) {
    if (t >= c.end) gone += c.end - c.start;
    else if (t > c.start) gone += t - c.start;
  }
  return Math.round((t - gone) * 1000) / 1000;
}

async function recorder(name, { base = BASE, role = null, mirror = false } = {}) {
  const dir = join(tmp, `video-${name}`);
  // A new profile: no game files, no saves, the game's first start (its Game Settings).
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, acceptDownloads: true,
    serviceWorkers: 'block', recordVideo: { dir, size: { width: 1280, height: 800 } },
    ...(role ? { permissions: ['clipboard-read', 'clipboard-write'] } : {}) });
  if (role) await ctx.addCookies([{ name: 'video-role', value: role, url: base }]);       // video-site.mjs: who the page is
  await ctx.addInitScript(OVERLAY);
  // The first-visit tour (tour.js) is not in the films: they show the buttons themselves.
  await ctx.addInitScript(() => { try { localStorage.setItem('cm0102-tour-seen', '1'); localStorage.setItem('cm0102-news-seen', '9999-12-31'); } catch { /* none */ } });
  // The page's own scripts from this checkout (the films show the page about to be released); the engine, the game
  // files and the server's answers from the site. The service worker is off: it would answer for the page.
  if (!mirror) await ctx.route((url) => url.origin === new URL(BASE).origin && PAGE_JS.has(url.pathname.slice(1)), (route) =>
    route.fulfill({ contentType: 'text/javascript', body: readFileSync(join(WEB, new URL(route.request().url()).pathname.slice(1))) }));
  const p = await ctx.newPage();
  current = { name, p };
  const t0 = Date.now();                                 // the capture starts with the page
  const now = () => (Date.now() - t0) / 1000;
  p.on('dialog', (d) => d.accept());
  p.on('download', (d) => d.cancel().catch(() => {}));
  const pause = (ms) => p.waitForTimeout(ms);
  // A step: its words, shown for ms, in the log; the box pointed at just before it (point, not click) is its zoom.
  const captions = [];
  const cuts = [];
  let pointed = null;
  const say = async (text, sub = '', ms = 3000) => {
    const start = now();
    await pause(ms);
    captions.push({ text, sub, start, end: now(), focus: pointed });
    pointed = null;
  };
  const point = async (sel, { steps = 24, wait = 350 } = {}) => {
    const el = typeof sel === 'string' ? p.locator(sel).first() : sel;       // a selector, or a locator (in the PC film's frame)
    await el.scrollIntoViewIfNeeded();
    const b = await el.boundingBox();
    await p.mouse.move(b.x + b.width / 2, b.y + b.height / 2, { steps });
    await pause(wait);
    pointed = { x: b.x, y: b.y, w: b.width, h: b.height };
    return b;
  };
  const click = async (sel, opts) => { const b = await point(sel, opts); pointed = null; await p.mouse.click(b.x + b.width / 2, b.y + b.height / 2); await pause(500); };
  const type = async (sel, text) => {
    const b = await point(sel);
    await p.mouse.click(b.x + b.width / 2, b.y + b.height / 2, { clickCount: 3 });
    await p.keyboard.press('ControlOrMeta+A');
    await p.keyboard.type(text, { delay: 85 });
    await pause(400);
  };
  // The game's own screen: a place in its pixels → the page; a press held as a hand would (a quick one can be missed).
  const onGame = async (x, y) => {
    const b = await p.locator('#canvas').boundingBox();
    return { x: b.x + x * b.width / GAME.w, y: b.y + y * b.height / GAME.h, s: b.width / GAME.w };
  };
  const pointGame = async ([x, y], [w, h] = [0, 0], { steps = 24, wait = 350 } = {}) => {
    const c = await onGame(x, y);
    await p.mouse.move(c.x, c.y, { steps });
    await pause(wait);
    pointed = w ? { x: c.x - (w * c.s) / 2, y: c.y - (h * c.s) / 2, w: w * c.s, h: h * c.s } : null;
    return c;
  };
  const clickGame = async (at, opts) => {
    const c = await pointGame(at, undefined, opts);
    pointed = null;
    await p.mouse.down(); await pause(150); await p.mouse.up(); await pause(600);
    return c;
  };
  const typeGame = async (text) => {
    await p.evaluate(() => document.activeElement?.blur());          // a key goes to the game, not to a page's button
    for (const ch of text) { await p.keyboard.down(ch); await pause(70); await p.keyboard.up(ch); await pause(70); }
  };
  const keyGame = async (key) => { await p.evaluate(() => document.activeElement?.blur()); await p.keyboard.down(key); await pause(80); await p.keyboard.up(key); await pause(300); };
  // The game busy (its progress in the bar's status) until it has been quiet for a few seconds.
  const settle = async (min = 2000, quiet = 4) => {
    await pause(min);
    for (let n = 0, t = Date.now(); n < quiet && Date.now() - t < 600000; await pause(1000)) {
      const s = await p.evaluate(() => document.getElementById('status')?.textContent.trim() ?? '');
      n = !s || s === 'Ready' ? n + 1 : 0;
    }
  };
  // Work that is not in the film: what it shows is cut from the capture.
  const offscreen = async (fn) => {
    const start = now();
    await fn();
    cuts.push({ start, end: now() });
    pointed = null;
  };
  // After Start: the game files come down, the game starts; on its first start, its Game Settings: Ok. The press goes
  // on until the main menu is surely there (on the menu that place is empty).
  const boot = async () => {
    await p.waitForFunction(() => !/Loading the game files/.test(document.getElementById('overlay')?.innerText ?? ''), null, { timeout: 600000 });
    await settle(20000);
    for (let i = 0; i < 12; i++) { await clickGame(AT.ok, { steps: 2, wait: 100 }); await pause(4000); }
    await settle(1000);
  };
  const uploadSave = async () => {
    await click('#saves-open');
    const [chooser] = await Promise.all([p.waitForEvent('filechooser'), click('#saves-upload')]);
    await chooser.setFiles(SAVE);
    await p.waitForSelector(`#saves-list tr:has-text("${SAVE.name}")`, { timeout: 60000 });
  };
  // queue: the render waits in it (the online films: the host's game stays open while the others are recorded).
  // The capture at 30 fps without the cut parts, and the steps' times on the cut clock (finish makes the film of them;
  // the film made of two recordings, online-pc-address, joins them first).
  const harvest = async () => {
    const video = p.video();
    await ctx.close();
    const webm = await video.path();
    const capture = join(tmp, `${name}-capture.mp4`);
    const keep = cuts.length ? `,select='not(${cuts.map((c) => `between(t,${c.start.toFixed(3)},${c.end.toFixed(3)})`).join('+')})',setpts=N/30/TB` : '';
    execFileSync('ffmpeg', ['-y', '-v', 'error', '-i', webm, '-vf', `fps=30${keep}`, '-c:v', 'libx264', '-preset', 'slow', '-crf', '14', '-r', '30', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', capture]);
    return { capture, steps: captions.map((c) => ({ ...c, start: cutTime(cuts, c.start), end: cutTime(cuts, c.end) })), cuts };
  };
  const finish = async (file, queue = null) => {
    const { capture, steps, cuts: cut } = await harvest();
    const mp4 = join(OUT, file), project = join(OUT, `${name}-project`);
    rmSync(project, { recursive: true, force: true });
    const music = musicOf(name);
    const seconds = composeVideo({ dir: project, capture, log: { captions: steps }, music });
    writeFileSync(join(project, 'steps.json'), JSON.stringify({ steps, cuts: cut }, null, 1));
    const make = async () => {
      render(project, `${mp4}.part.mp4`);
      renameSync(`${mp4}.part.mp4`, mp4);
      console.log(`made ${mp4} (${Math.round(seconds)} s)`);
    };
    if (queue) queue.push(make); else await make();
  };
  // The page before the film's first step: the statistics question answered (No thanks).
  const open = async (url = base) => {
    await p.goto(url);
    await p.getByText('Got it', { exact: true }).click({ timeout: role === 'host' ? 6000 : 1 }).catch(() => {});   // a Club Legend's What's new
    await p.waitForSelector('#go');
    await p.click('#consent-no', { timeout: 8000 }).catch(() => {});
  };
  return { p, ctx, pause, say, point, click, type, pointGame, clickGame, typeGame, keyGame, settle, offscreen, boot, uploadSave, open, harvest, finish };
}

// In a game: Find, Player, the name, the first player found; his Profile, pointed at his Pace.
async function findPlayer(v, name) {
  await v.clickGame(AT.find);
  await v.clickGame(AT.findPlayer);
  await v.typeGame(name);
  await v.keyGame('Enter');
  await v.settle(1500, 2);
  await v.clickGame(AT.found);
  await v.settle(1500, 2);
  await v.pointGame(AT.physical, [330, 60]);
}

// ---- How to edit a saved game (and a data set) ----
async function editorVideo() {
  const v = await recorder('editor');
  const { p } = v;
  await v.open();
  await v.say('How to edit a saved game', 'its players, or your own database for new games', 3800);
  await v.point('#go');
  await v.say('Start the game as usual', '', 2000);
  await v.click('#go');
  await v.offscreen(async () => { await v.boot(); await v.uploadSave(); await v.click('#saves-close'); });
  await v.point('#saves-open');
  await v.say('The editor is in Saved games', 'the button at the top of the page', 2600);
  await v.click('#saves-open');
  const row = `#saves-list tr:has-text("${SAVE.name}")`;
  await p.waitForSelector(`${row} button[data-more]`);
  await v.say('Edit in Squad Hub is in each saved game\'s ⋯ menu', '', 2200);
  await v.click(`${row} button[data-more]`);   // Edit is in the row's ⋯ menu
  await v.click(`${row} button[data-edit]`);
  await p.waitForSelector('#editor[open] .ed-row', { timeout: 120000 });
  await v.say('The editor lists the players of the save, best first', 'Search by a player\'s name or by a club', 3600);
  await v.type('#editor-search', 'del piero');
  await p.waitForFunction(() => /piero/i.test(document.querySelector('.ed-row')?.textContent ?? ''), null, { timeout: 60000 });
  await v.say('Pick the player', '', 1400);
  await v.click('.ed-row');
  await p.waitForSelector('#editor-form [data-f="Pace"]');
  await v.say('His ability, positions, attributes and hidden attributes', 'Attributes go from 1 to 20, ability from 1 to 200', 3800);
  await v.type('[data-f="ca"]', '190');
  await v.type('[data-f="Pace"]', '20');
  await p.press('[data-f="Pace"]', 'Tab');
  await v.say('A changed field is marked, and counts at once', 'change as many as you like, then pick another, or save', 3400);
  await v.point('#editor-save');
  await v.say('Save writes them into the saved game', 'The save as it was is kept too, as an older copy', 3400);
  await v.click('#editor-save');
  await p.waitForFunction(() => /^Saved:/.test(document.getElementById('editor-note').textContent), null, { timeout: 120000 });
  await v.pause(1200);
  await v.click('#editor-close');
  // The edited save in the game: Play, then Find.
  await v.click('#saves-open');
  await v.point(`${row} button[data-play]`);
  await v.say('Play it: the game loads the edited save', '', 2400);
  await v.click(`${row} button[data-play]`);
  await v.offscreen(() => v.settle(8000, 6));
  await v.pointGame(AT.find, [110, 50]);
  await v.say('In the game, Find the player', '', 2200);
  await findPlayer(v, 'Del Piero');
  await v.say('He has his new ratings', 'Pace 20, as set in the editor', 4200);
  // A data set: the Editor button.
  await v.point('#editor-open');
  await v.say('The Editor button edits data sets too', 'your own copy of the game\'s database, for new games', 3600);
  await v.click('#editor-open');
  await p.waitForSelector('#editor[open] #editor-new');
  await v.say('Make one from the game\'s own data', 'give it a name', 2400);
  await v.type('#editor-new-name', 'My database');
  await v.click('#editor-new');
  await p.waitForSelector('#editor .ed-row', { timeout: 180000 });
  await v.type('#editor-search', 'del piero');
  await p.waitForFunction(() => /piero/i.test(document.querySelector('.ed-row')?.textContent ?? ''), null, { timeout: 60000 });
  await v.click('.ed-row');
  await p.waitForSelector('#editor-form [data-f="club"]');
  await v.say('Move a player to another club, change his contract or ratings', '', 2800);
  await v.type('[data-f="club"]', 'AC Milan (Italy)');
  await p.press('[data-f="club"]', 'Tab');
  await v.point('#editor-add');
  await v.say('Add a player creates a new one', '', 2400);
  await v.click('#editor-save');
  await p.waitForFunction(() => /^Saved:/.test(document.getElementById('editor-note').textContent), null, { timeout: 180000 });
  await v.pause(800);
  await v.click('#editor-close');
  await v.click('#saves-open');
  await v.click('#saves .tabs [data-tab="sets"]');
  await p.waitForSelector('#sets-list [data-set-use]');
  await v.point('#sets-list [data-set-use]');
  await v.say('To play it: Saved games, Databases, Use', 'then start a new game: it uses your database', 4000);
  await v.click('#saves-close');
  await v.say('Have fun!', SITE, 3200);
  await v.finish('editor.mp4');
}

// ---- How to use the app ----
async function appVideo() {
  const v = await recorder('app');
  const { p } = v;
  await v.open();
  await v.say('How to play in your browser', 'the whole game, free, nothing to install', 3800);
  await v.point('#go');
  await v.say('The first visit downloads the game files into this browser', 'once; the next visits start at once', 3600);
  await v.click('#go');
  await v.pause(2500);
  await v.offscreen(() => v.boot());
  await v.pointGame([640, 420]);
  await v.say('The game runs in this tab', 'mouse and keys as in the original; on a touch screen, tap and long press', 3800);
  await v.point('#saves-open');
  await v.say('Your saved games stay in this browser', 'Saved games lists them', 2600);
  await v.click('#saves-open');
  await v.point('#saves-upload');
  await v.say('Upload brings a save in', 'a .sav file from the PC game, or a .zip of saves', 3000);
  const [chooser] = await Promise.all([p.waitForEvent('filechooser'), v.click('#saves-upload')]);
  await chooser.setFiles(SAVE);
  await p.waitForSelector(`#saves-list tr:has-text("${SAVE.name}")`, { timeout: 60000 });
  await v.say('It is in the list, ready to play', '', 2200);
  await v.point('#saves-list button[data-kind="save"]');
  await v.say('Download keeps a copy as a file', 'for the PC game, or to bring it to another device', 3200);
  await v.point('#saves-all');
  await v.say('Download all keeps a copy of everything', 'a browser may delete a site\'s data by itself: keep copies', 3800);
  await v.point('#saves-list button[data-play]');
  await v.say('Play loads a save at once', '', 2200);
  await v.click('#saves-list button[data-play]');
  await v.offscreen(() => v.settle(8000, 6));
  await v.say('Your game, where you left it', '', 3000);
  await v.pointGame(AT.options, [110, 50]);
  await v.say('Save in the game as usual: Game Options, Save Game', 'the save goes to Saved games', 3600);
  await v.click('#saves-open');
  await v.click('#saves .tabs [data-tab="tactics"]');
  await v.say('Tactics: the ones you saved in the game', 'download them, or upload a .tct from the PC game or a friend', 3800);
  await v.click('#saves .tabs [data-tab="sets"]');
  await p.waitForSelector('#sets-lib button[data-lib-get]', { timeout: 30000 });
  await v.say('Databases: play another season', 'free databases to download, or your own', 3600);
  await v.point('#sets-lib button[data-lib-get]');
  await v.say('Get one from the list', '', 2200);
  await v.click('#sets-lib button[data-lib-get]');
  await p.waitForSelector('#sets-season', { timeout: 180000 });
  await v.point('[data-set-go]');
  await v.say('Use it for your next new game', 'its season is chosen for you; the next new game is played with it', 4000);
  await v.click('[data-set-go]');
  await v.pause(1200);
  if (await p.isVisible('#saves[open]')) await v.click('#saves-close');
  if (await p.isVisible('#fullscreen')) {
    await v.point('#fullscreen');
    await v.say('Full screen gives the game the whole screen', '', 2600);
  }
  await v.click('#account-open');
  await p.waitForSelector('#account[open]');
  await v.say('Cloud Saves: your saves on every computer, iPad and phone', 'an optional membership; the game itself is free', 4000);
  await v.point('#account-signin');
  await v.say('Sign in with Google, then become a member', 'each save goes to the cloud, and comes to your other devices', 4000);
  await v.click('#account-close');
  await v.click('#help-open');
  await p.waitForSelector('#help[open]');
  await v.say('Help has the controls, the touch gestures and tips', '', 3200);
  if (await p.isVisible('#help-report-open')) {
    await v.point('#help-report-open');
    await v.say('Something wrong? Send to the developer', 'your note, the log and your save', 3600);
  }
  await v.click('#help-close').catch(() => p.keyboard.press('Escape'));
  await v.say('On an iPhone or iPad: Share, Add to Home Screen', 'it then opens like an app', 3800);
  await v.say('Have fun!', SITE, 3200);
  await v.finish('app.mp4');
}

// ---- Online play: hosting, and a friend joining (browser or the standard PC game) ----
// The game's own screens in the 800x600 places of tests/online/browser_two_pages.mjs (network_run.py), in the film's 1280x800.
const G = ([x, y]) => [Math.round(x * 1.6), Math.round(y * 4 / 3)];
const NET = { networkPlay: G([277, 346]), startNetwork: G([277, 177]), next: G([705, 572]), ok: AT.ok };
const REPO = resolve(WEB, '..');
const SHOTS = process.env.CM_VIDEO_SHOTS ? resolve(process.env.CM_VIDEO_SHOTS) : null;

// The first start of an online film's page: the game files down, Game Settings: Ok. The Bosman Edition's main menu has
// Extras where Ok was, so Ok is pressed only while Game Settings is up (the menu's photo makes a much larger PNG
// than the dialog's flat colours). The statistics question and the site's notices are cleared, off the film.
async function startOnline(v, done = () => false) {
  const { p } = v;
  await v.offscreen(async () => {
    await p.waitForFunction(() => !/Loading the game files/.test(document.getElementById('overlay')?.innerText ?? ''), null, { timeout: 600000 });
    await v.settle(20000);
    for (let i = 0; i < 15; i++) {
      const png = await p.screenshot({ clip: { x: 300, y: 120, width: 800, height: 520 } });
      if (png.length > 200000 || done()) break;
      await v.clickGame(AT.ok, { steps: 2, wait: 100 });
      await v.pause(4000);
    }
    await clearNotices(p);
  });
}
async function clearNotices(p) {
  await p.click('#consent-no', { timeout: 1500 }).catch(() => {});
  await p.getByRole('button', { name: 'OK', exact: true }).click({ timeout: 1500 }).catch(() => {});
}

// Host: Network Play, Start Network Game, a new game; the invite card, the Invite button, Settings, Online. While the
// host's game is open (the tab stays in front), `during` plays the friends' films; their time is cut out of this one.
async function hostVideo(site, during, queue) {
  const v = await recorder('online-host', { base: site.base, role: 'host', mirror: true });
  const { p } = v;
  await v.open();
  await v.say('How to host an online game', 'your friends join from a link, free', 3800);
  await v.point('#go');
  await v.say('Start the game as usual', 'in your browser: the game runs in this tab', 2400);
  await v.click('#go');
  await startOnline(v);
  await v.pointGame(NET.networkPlay, [150, 50]);
  await v.say('On the start screen: Network Play', '', 2600);
  await v.clickGame(NET.networkPlay);
  await v.pause(2500);
  await v.pointGame(NET.startNetwork, [250, 50]);
  await v.say('Then Start Network Game', 'for a new game; Restore Network Game continues a saved one', 3400);
  await v.clickGame(NET.startNetwork);
  await v.pause(5000);
  await v.say('A new game: give it a name', 'then Next, as in the game', 2600);
  await v.typeGame('Sunday');
  await v.pause(800);
  await v.clickGame(NET.next);
  await v.pause(1500);
  await v.clickGame(NET.next);
  await v.offscreen(() => v.pause(4000));
  await v.say('Select League(s), then Next', 'the game opens online', 2600);
  await v.clickGame(NET.next);
  await v.offscreen(async () => { for (let i = 0; i < 480 && !(site.code() && await p.isVisible('#online-host-link')); i++) await v.pause(500); });
  if (!(await p.isVisible('#online-host-link'))) throw new Error('the Online window did not open on the invite');
  await v.say('Your game is online: the Online window opens on the invite', 'a code and a link, for each game', 3400);
  await v.point('#online-host-link');
  await v.say('The invite link holds the game code', '', 2400);
  await v.point('#online-host-copy');
  await v.say('Copy link, then send it to your friends', 'or Share, where your phone or browser has a share sheet', 3600);
  await v.click('#online-host-copy');
  await v.pause(800);
  await v.point('#online-host-share');
  await v.say('Share sends it from your device\'s own share sheet', 'friends open it and join free', 3000);
  await v.click('#online-close');
  await v.point('#online-open');
  await v.say('The Online button, with its dot, brings the invite back', 'for as long as the game is online', 3400);
  await v.click('#online-open');
  await p.waitForSelector('#online-host-link');
  await v.point('#online-plain');
  await v.say('A friend on the standard PC game (3.9.68)? Tick "Friends on the PC game may join"', 'it is new, and not yet tried with a real 3.9.68 game', 5000);
  await v.click('#online-plain');
  await v.pause(600);
  await v.click('#account-close');
  await v.pointGame([640, 420]);
  await v.say('Keep this tab open and in front while your friends play', 'closing it ends the game for them', 3600);
  await v.say('On a phone, switching apps pauses the game', 'it goes on when you are back', 3200);
  if (during) await v.offscreen(() => during());
  await v.say('Have fun!', 'cm0102.app', 3200);
  await v.finish('online-host.mp4', queue);
}

// A friend in the browser: the invite link, Start the game, and the game joins by itself.
async function joinVideo(site, queue) {
  const code = site.code();
  const v = await recorder('online-join', { base: site.base, role: 'friend', mirror: true });
  const { p } = v;
  await v.open(`${site.base}/?join=${code}`);
  await v.say('How to join a friend\'s online game', 'in your browser: free, no account, nothing to install', 3800);
  await v.say('Your friend sends you an invite link', `cm0102.app/?join=${code}`, 3000);
  await v.point('#online-invite');
  await v.say('Open it: the page says which game you join', 'and the game goes to it by itself', 3600);
  await v.point('#go');
  const goText = (await p.locator('#go').first().innerText()).trim();
  await v.say(`Press "${goText}"`, 'the first visit downloads the game files into this browser: once', 3600);
  await v.click('#go');
  await startOnline(v, () => site.managers() >= 1);
  await v.offscreen(async () => {
    for (let i = 0; i < 240 && site.managers() < 1; i++) await v.pause(500);      // the game joins by itself
    await v.pause(6000);
    await clearNotices(p);
  });
  if (site.managers() < 1) throw new Error('the friend did not join');
  await v.pointGame([640, 400]);
  await v.say('The game joins by itself', 'no list to pick, no address to type', 3400);
  await v.say('You are in your friend\'s game: the host\'s screens are yours', 'you enter your name and choose a club, as the host lets you', 4200);
  await v.say('Keep the tab open and in front while you play', 'on a phone, switching apps pauses the game', 3600);
  await v.say('Have fun!', 'cm0102.app', 3200);
  await v.finish('online-join.mp4', queue);
}

// A friend on the standard PC game (3.9.68): the join page's download, the installer's warning, CM01/02.app Link, the
// game's menus. The installer's pictures are real (CI, desktop/ci/installer-shots.ps1); the app's window is the real UI
// (desktop/ui) with its commands faked; the game's menus are drawn (not a real 3.9.68 here).
async function pcVideo(site, tmpDir, queue, code = site.code()) {
  if (!SHOTS) throw new Error('CM_VIDEO_SHOTS: the folder of the Link installer pictures (artifact link-installer-shots)');
  const stage = join(tmpDir, 'stage');
  mkdirSync(stage, { recursive: true });
  for (const f of ['02-smartscreen.png', '03-smartscreen-more-info.png', '04-page-1.png', '07-finish.png']) copyFileSync(join(SHOTS, f), join(stage, f));
  writeFileSync(join(stage, 'stage.html'), stageHtml(pathToFileURL(join(REPO, 'desktop', 'ui', 'index.html')).href));
  const v = await recorder('online-pc', { base: site.base, role: 'friend', mirror: true });
  const { p, ctx } = v;
  // The Link window's commands, faked as tests/online/link_ui_check.mjs does (every frame of the stage).
  await ctx.addInitScript(({ code }) => {
    if (!location.pathname.endsWith('/ui/index.html')) return;
    const listeners = {};
    window.__TAURI__ = {
      core: { invoke: async (cmd) => {
        if (cmd === 'version') return '0.1.0';
        if (cmd === 'open_code' || cmd === 'find_game') return { code, name: 'Sunday', hostName: 'Host', season: 2001, day: '2001-07-14', database: 'Original', managersOnline: 1, freeSeats: 15, password: false };
        return null;
      } },
      event: { listen: (name, f) => { listeners[name] = f; } },
    };
    window.fire = (name, payload) => listeners[name]?.({ payload });
  }, { code });
  const link = p.frameLocator('#linkui');
  const fire = (payload) => p.frames().find((f) => f.url().endsWith('/ui/index.html')).evaluate((x) => window.fire('link', x), payload);
  // The join page: its card, with the download.
  await v.open(`${site.base}/?join=${code}`);
  await v.say('How to join from the standard PC game', 'CM 01/02 3.9.68: no Bosman Edition needed', 3800);
  await v.say('This route is new', 'it is not yet tried with a real 3.9.68 game', 3800);
  await v.say('Open your friend\'s invite link in your browser', `cm0102.app/?join=${code}`, 2800);
  await p.waitForSelector('#online-invite-download', { timeout: 15000 });
  await v.point('#online-invite-download');
  await v.say('The card has a download for Windows: CM01/02.app Link', 'a small app that connects your game to your friend\'s game', 4200);
  await v.point('#online-invite p:has-text("Windows may say")');
  await v.say('Windows may say "Windows protected your PC"', 'the app is not signed yet', 3400);
  // The stage: the installer pictures, the app, the game.
  await p.goto(pathToFileURL(join(stage, 'stage.html')).href);
  await p.evaluate(() => window.scene('smart'));
  await v.pause(600);
  await v.say('Windows protected your PC', 'that is Windows being careful with a new app', 3200);
  await v.point('#hs-more');
  await v.say('Click More info', '', 2200);
  await v.click('#hs-more');
  await p.evaluate(() => window.scene('more'));
  await v.pause(500);
  await v.point('#hs-run');
  await v.say('Then Run anyway', '', 2200);
  await v.click('#hs-run');
  await p.evaluate(() => window.scene('setup'));
  await v.pause(500);
  await v.point('#hs-next');
  await v.say('The installer: Next, Next, then Finish', 'it installs for you only, with no administrator rights', 4000);
  await v.click('#hs-next');
  await p.evaluate(() => window.scene('finish'));
  await v.pause(500);
  await v.point('#hs-finish');
  await v.say('Finish: the app opens', '', 2200);
  await v.click('#hs-finish');
  await p.evaluate(() => window.scene('link'));
  await link.locator('#code').waitFor();
  await v.say('CM01/02.app Link', 'its window says it too: not yet tried with a real 3.9.68 game', 3800);
  await v.point('#linkui');
  // paste the link, Find the game
  await v.click(link.locator('#code'));
  await p.keyboard.insertText(`https://cm0102.app/?join=${code}`);
  await v.pause(600);
  await v.say('Paste the invite link, or just the game code', 'opening the link with the app installed does it for you', 3800);
  await v.click(link.locator('#code-go'));
  await link.locator('#v-game').waitFor({ state: 'visible' });
  await v.pause(600);
  await v.say('The app finds the game', 'its host, season and places left; a password is asked here if the game has one', 3800);
  await v.point(link.locator('#join-go'));
  await v.say('Click Join', 'now the app waits for your game', 2800);
  await v.click(link.locator('#join-go'));
  await link.locator('#v-play').waitFor({ state: 'visible' });
  await v.pause(500);
  // The game: drawn stills of the menus.
  await p.evaluate(() => window.scene('g-start'));
  await v.pause(400);
  await v.say('Start CM 01/02 in a window, not full screen', 'a full screen game cannot find the app', 3800);
  await v.point('#g-start-net');
  await v.say('Click Network Play', '', 2400);
  await v.click('#g-start-net');
  await p.evaluate(() => window.scene('g-net'));
  await v.point('#g-net-btn');
  await v.say('Then Join Network Game', '', 2000);
  await p.evaluate(() => window.scene('g-list'));
  await v.point('#g-list-row');
  await v.say('Pick the game in the list', 'the name your friend gave it', 3000);
  await v.point('#g-list-addr');
  await v.say('If the list is empty, type the address the app shows', 'then click Join', 3800);
  await p.evaluate(() => window.scene('link'));
  await fire({ event: 'waiting', addresses: ['192.168.1.23'] });
  await fire({ event: 'listAnswered' });
  await v.pause(400);
  await fire({ event: 'gameConnected' });
  await fire({ event: 'joined' });
  await v.pause(400);
  await v.say('You are in the game', 'the app says so: you play in your own 3.9.68 game', 3400);
  await v.say('Keep the app open while you play', 'closing it leaves the game', 3400);
  await v.say('Remember: this route is new', 'tell us how it went on cm0102.app', 3400);
  await v.say('Have fun!', 'cm0102.app', 3200);
  await v.finish('online-pc.mp4', queue);
}

// ---- Joining from the PC game by address (features.js online-pc-address) ----
// The address the film shows: 203.0.113.7 is reserved for examples (RFC 5737), as the films show example codes; the real
// address is the relay's setting (web/deploy/README.md), and the page shows whatever the relay names. The arming call goes
// to a host name that is answered in the browser (arm.video.test), and from there to the local relay: the page asks for an
// https address of the relay, as it does live.
const PC_EXAMPLE = '203.0.113.7';
const PC_ARM = 'https://arm.video.test';
const JOIN_NETWORK = [980, 322];                    // the Network Play screen: Join Network Game (the 4th button, right column)

async function armRoute(ctx, site) {
  const cors = { 'access-control-allow-origin': site.base, 'access-control-allow-headers': 'content-type', 'access-control-allow-methods': 'GET,POST,OPTIONS' };
  await ctx.route(`${PC_ARM}/**`, async (route) => {
    const req = route.request();
    if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: cors });
    const r = await new Promise((done, fail) => {
      const q = http.request(site.relayBase + new URL(req.url()).pathname, { method: req.method(), headers: { 'content-type': 'application/json', origin: site.base } }, (res) => {
        const chunks = []; res.on('data', (c) => chunks.push(c)); res.on('end', () => done({ status: res.statusCode, body: Buffer.concat(chunks) }));
      });
      q.on('error', fail); q.end(req.postData() ?? undefined);
    });
    return route.fulfill({ status: r.status, headers: { ...cors, 'content-type': 'application/json' }, body: r.body });
  });
}

// The friend's part: his invite card (Join from the PC game, the address), then his CM 01/02 (Network Play, Join Network
// Game, the address typed). Returns the recording to join to the host's.
async function pcAddressFriend(site) {
  const code = site.code();
  const v = await recorder('online-pc-address-friend', { base: site.base, role: 'friend', mirror: true });
  const { p } = v;
  await armRoute(v.ctx, site);
  await v.offscreen(async () => {
    await v.open(`${site.base}/?join=${code}`);
    await p.waitForSelector('#online-invite-pc-go', { timeout: 30000 });
  });
  await v.point('#online-invite');
  await v.say('Your friend opens your invite link', 'on the PC where he plays CM 01/02: in a browser, free', 3600);
  await v.point('#online-invite-pc-go');
  await v.say('He presses "Join from the PC game"', 'no download, no account; if the game has a password, he types it first', 3600);
  await v.click('#online-invite-pc-go');
  await p.waitForSelector('#online-invite-pc b', { timeout: 15000 });
  await v.point('#online-invite-pc');
  await v.say('The page shows the address to type', `${PC_EXAMPLE}: good for 2 minutes (the address here is an example)`, 3800);
  // Then his own game on the same PC: the page's engine plays the part of CM 01/02 (the Bosman Edition's screens are close to 3.9.68's).
  await v.offscreen(async () => {
    await v.open(site.base);
    await p.click('#go');
    await v.pause(500);
  });
  await startOnline(v);
  await v.pointGame(NET.networkPlay, [150, 50]);
  await v.say('Now, in your CM 01/02: click Network Play', 'start it in a window, not full screen. The screens here are the Bosman Edition\'s, close to 3.9.68\'s', 3600);
  await v.clickGame(NET.networkPlay);
  await v.pause(1000);
  await v.pointGame(JOIN_NETWORK, [240, 50]);
  await v.say('Then Join Network Game', '', 2000);
  await v.clickGame(JOIN_NETWORK);
  await v.pause(1000);
  await v.pointGame([700, 190], [330, 50]);
  await v.say('Type the address from the page', 'in the box next to Join', 2800);
  await v.typeGame(PC_EXAMPLE);
  await v.pause(800);
  await v.say(`${PC_EXAMPLE}, then Join: he is in`, 'the page said it: within 2 minutes', 3600);
  await v.say('Have fun!', 'cm0102.app', 3200);
  return v.harvest();
}

// The film: the host's part (the tick, the line under it, the link), then the friend's, joined into one capture.
async function pcAddressVideo(site, queue) {
  const v = await recorder('online-pc-address', { base: site.base, role: 'host', mirror: true });
  const { p } = v;
  await v.open();
  await v.say('Friends on the PC game join by address', 'no download for them, free: how it works', 3800);
  // The host's game online, as in the host film (cut out here): Network Play, Start Network Game, a new game.
  await p.click('#go');
  await startOnline(v);
  await v.offscreen(async () => {
    await v.clickGame(NET.networkPlay);
    await v.pause(2500);
    await v.clickGame(NET.startNetwork);
    await v.pause(5000);
    await v.typeGame('Sunday');
    await v.pause(800);
    await v.clickGame(NET.next);
    await v.pause(1500);
    await v.clickGame(NET.next);
    await v.pause(4000);
    await v.clickGame(NET.next);
    for (let i = 0; i < 480 && !(site.code() && await p.isVisible('#online-host-link')); i++) await v.pause(500);
  });
  if (!(await p.isVisible('#online-host-link'))) throw new Error('the Online window did not open on the invite');
  await v.say('You host your game online as usual', 'the Online window shows your invite', 2600);
  await v.point('#online-plain');
  await v.say('Step 1: tick "Friends on the PC game may join"', 'it is new, and not yet tried with a real 3.9.68 game', 3400);
  await v.click('#online-plain');
  // The window draws the line when it is opened again (the tick alone does not redraw it: reported in the handoff).
  await v.click('#online-close');
  await v.point('#online-open');
  await v.say('Open Online again: a line appears under the tick', 'the address your friend types', 2400);
  await v.click('#online-open');
  await p.waitForSelector('#online-pc-line', { timeout: 15000 });
  await v.point('#online-pc-line');
  await v.say('That is the address your friend types', `here ${PC_EXAMPLE}, an example; yours shows the real one`, 3800);
  await v.point('#online-host-copy');
  await v.say('Step 2: send your friend the invite link', 'Copy link, or Share', 2400);
  await v.click('#online-host-copy');
  await v.pause(600);
  // The relay has the game's PC offer before the friend's page asks.
  await v.offscreen(async () => {
    for (let i = 0; i < 60 && !JSON.parse(site.relay.dump())[0]?.pcAddress; i++) await v.pause(500);
    if (!JSON.parse(site.relay.dump())[0]?.pcAddress) throw new Error('the game does not offer the PC address to the relay');
  });
  let friend;
  await v.offscreen(async () => { friend = await pcAddressFriend(site); });
  const host = await v.harvest();
  queue.push(async () => {
    const dur = (f) => Number(execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', f], { encoding: 'utf8' }));
    const offset = dur(host.capture);
    const list = join(tmp, 'pc-address-list.txt'), capture = join(tmp, 'pc-address-capture.mp4');
    writeFileSync(list, `file '${host.capture}'\nfile '${friend.capture}'\n`);
    execFileSync('ffmpeg', ['-y', '-v', 'error', '-f', 'concat', '-safe', '0', '-i', list, '-c', 'copy', '-movflags', '+faststart', capture]);
    const steps = [...host.steps, ...friend.steps.map((c) => ({ ...c, start: Math.round((c.start + offset) * 1000) / 1000, end: Math.round((c.end + offset) * 1000) / 1000 }))];
    const mp4 = join(OUT, 'online-pc-address.mp4'), project = join(OUT, 'online-pc-address-project');
    rmSync(project, { recursive: true, force: true });
    const seconds = composeVideo({ dir: project, capture, log: { captions: steps }, music: musicOf('online-pc-address') });
    writeFileSync(join(project, 'steps.json'), JSON.stringify({ steps }, null, 1));
    render(project, `${mp4}.part.mp4`);
    renameSync(`${mp4}.part.mp4`, mp4);
    console.log(`made ${mp4} (${Math.round(seconds)} s)`);
  });
}


// The stage of the PC film: pictures and the app's window on a plain desktop; scene(name) shows one.
function stageHtml(uiUrl) {
  const shot = (id, img, w, h, hs) => `<div class="scene" id="${id}"><div class="shot" style="width:${w}px;height:${h}px;left:${Math.round((1280 - w) / 2)}px;top:${Math.round((800 - h) / 2)}px"><img src="${img}" style="width:100%;height:100%">${hs}</div><p class="tag">A picture of the installer on Windows, from our own test run</p></div>`;
  const hs = (id, [x, y, w, h], [W, H]) => `<div class="hs" id="${id}" style="left:${x / W * 100}%;top:${y / H * 100}%;width:${w / W * 100}%;height:${h / H * 100}%"></div>`;
  const S = [1136, 1054], I = [1046, 820];
  return `<!doctype html><meta charset="utf-8"><style>
  html,body{margin:0;width:1280px;height:800px;overflow:hidden;font-family:"Segoe UI",Inter,system-ui,sans-serif}
  body{background:linear-gradient(135deg,#0a3f7a,#1b78c4 55%,#6fb8ea)}
  .scene{position:absolute;inset:0;display:none}.scene.on{display:block}
  .shot{position:absolute;box-shadow:0 12px 40px #0008}.hs{position:absolute}
  .tag{position:absolute;left:0;right:0;bottom:10px;margin:0;text-align:center;color:#fffc;font-size:14px;text-shadow:0 1px 3px #0008}
  #win{position:absolute;left:410px;top:50px;width:460px;height:700px;background:#0b0d10;border:1px solid #444;box-shadow:0 14px 46px #000a;border-radius:8px;overflow:hidden}
  #win .bar{height:32px;background:#1b1b1b;color:#ddd;font-size:13px;line-height:32px;padding-left:12px}
  #linkui{position:absolute;top:32px;left:0;width:460px;height:640px;border:0;background:#0b0d10}
  .gwin{position:absolute;left:220px;top:90px;width:840px;height:620px;background:#050c05;border:2px solid #7a7a7a;box-shadow:0 14px 46px #000a;font-family:Verdana,Arial,sans-serif}
  .gwin .bar{height:28px;background:#1d4d1d;color:#e8e8a0;font-size:14px;line-height:28px;padding-left:10px;font-weight:700}
  .gwin .body{padding:26px 36px;color:#f0f0b0}
  .gbtn{display:block;width:300px;margin:0 0 12px;padding:13px 0;text-align:center;background:#16431c;border:2px solid #c8c850;color:#f0f0b0;font-size:19px;font-weight:700}
  .gbtn.dim{border-color:#3d5d3d;color:#8fa070}
  .gnote{position:absolute;left:0;right:0;bottom:10px;text-align:center;font-size:14px;color:#fffc;text-shadow:0 1px 3px #0008}
  .row{padding:9px 12px;border-bottom:1px solid #2d5a2d;font-size:17px}.row.sel{background:#1b5a28;color:#fff}
  .addr{margin-top:18px;border:2px solid #c8c850;padding:10px 14px;font-size:18px;width:360px;background:#000}
  h4{margin:0 0 14px;font-size:20px}
  </style>
  ${shot('smart', '02-smartscreen.png', 798, 740, hs('hs-more', [76, 262, 130, 34], S))}
  ${shot('more', '03-smartscreen-more-info.png', 798, 740, hs('hs-run', [598, 898, 218, 70], S))}
  ${shot('setup', '04-page-1.png', 944, 740, hs('hs-next', [676, 730, 146, 40], I))}
  ${shot('finish', '07-finish.png', 944, 740, hs('hs-finish', [676, 730, 146, 40], I))}
  <div class="scene" id="link"><div id="win"><div class="bar">CM01/02.app Link</div><iframe id="linkui" src="${uiUrl}"></iframe></div></div>
  <div class="scene" id="g-start"><div class="gwin"><div class="bar">CM 01/02 &nbsp; (a window, not full screen)</div><div class="body"><h4>Championship Manager 01/02</h4><span class="gbtn">Start New Game</span><span class="gbtn">Restore Saved Game</span><span class="gbtn" id="g-start-net">Network Play</span></div></div><p class="gnote">Drawn for this film: not a screenshot of 3.9.68</p></div>
  <div class="scene" id="g-net"><div class="gwin"><div class="bar">CM 01/02</div><div class="body"><h4>Network Play</h4><span class="gbtn dim">Start Network Game</span><span class="gbtn" id="g-net-btn">Join Network Game</span><span class="gbtn dim">Restore Network Game</span><span class="gbtn dim">Quick Start Network Game</span></div></div><p class="gnote">Drawn for this film: not a screenshot of 3.9.68</p></div>
  <div class="scene" id="g-list"><div class="gwin"><div class="bar">CM 01/02 &nbsp; Join Network Game</div><div class="body"><h4>Games</h4><div class="row sel" id="g-list-row">Sunday</div><div class="addr" id="g-list-addr">192.168.1.23</div><div style="margin-top:22px"><span class="gbtn" style="width:180px;display:inline-block">Join</span> <span class="gbtn dim" style="width:180px;display:inline-block">Cancel</span></div></div></div><p class="gnote">Drawn for this film: not a screenshot of 3.9.68</p></div>
  <script>window.scene = (n) => { for (const e of document.querySelectorAll('.scene')) e.classList.toggle('on', e.id === n); };</script>`;
}


try {
  const which = process.argv[3];
  if (!which || which === 'editor') await editorVideo();
  if (!which || which === 'app') await appVideo();
  if (ONLINE.includes(which)) {
    // One game for the three films: the host's film plays the friends' films while its game is open, then ends the game.
    const site = await startSite({ upstream: process.env.CM_VIDEO_UPSTREAM || 'https://cm0102.app', cacheDir: join(tmpdir(), 'cm0102-video-mirror'),
      // The page's scripts from this checkout; the invite link is the live site's address, not the mirror's (the only
      // change: onlineui.js builds the link from location.origin).
      localJs: (path) => {
        if (!PAGE_JS.has(path.slice(1))) return null;
        const code = readFileSync(join(WEB, path.slice(1)), 'utf8');
        return Buffer.from(path === '/onlineui.js' ? code.replace('base = () => location.origin', "base = () => 'https://cm0102.app'") : code);
      }, log: () => {}, pc: which === 'online-pc-address' ? { address: PC_EXAMPLE, arm: PC_ARM } : null });
    const queue = [];
    try {
      // online-pc alone does not play a game (the app's window is faked, the page's card only needs a code): the
      // glossary's example code. `online` plays the one game of the host's film.
      if (which === 'online-pc-address') await pcAddressVideo(site, queue);
      else if (which === 'online-pc') await pcVideo(site, tmp, queue, 'K7M2Q9RT');
      else await hostVideo(site, async () => {
        if (which === 'online' || which === 'online-join') await joinVideo(site, queue);
        if (which === 'online' || which === 'online-pc') await pcVideo(site, tmp, queue);
      }, queue);
    } finally { await site.close(); }          // the game ends here, before the films are rendered
    for (const make of queue) await make();
  }
} catch (err) {
  if (current) await current.p.screenshot({ path: join(OUT, `${current.name}-failed.png`) }).catch(() => {});
  throw err;
} finally {
  await browser.close();
  rmSync(tmp, { recursive: true, force: true });
}
