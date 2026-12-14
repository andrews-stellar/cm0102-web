// Online play in the browser, review C144: with online play off (no lobby: CM_ONLINE_URL unset, as on the main site
// today, or a player it is not for), Network Play does nothing, as on main before the browser had a network: the game's
// network check (the loopback test 0x8af290) fails, start_network_session 0x7ff500 drops the session (0x7ff59b..0x7ff5c9),
// and the original's box "Unable To Open Network" shows. The check plays the same steps with main's engine (--ref) and
// compares the two screens after Network Play: they must be the same picture (at most 1 % of pixels differ).
//
//   NODE_PATH=$(npm root -g) node tests/online/browser_offline_check.mjs <game folder> <build-web> --ref <main's build-web>
//       [--shots <folder>]
//
// Two pages, one after the other, with real engine builds; about four minutes.
import { createRequire } from 'node:module';
import { mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { createApp } from '../../web/server.mjs';

const { loadImage, createCanvas } = createRequire(new URL('../../web/package.json', import.meta.url))('@napi-rs/canvas');

const { chromium } = createRequire(import.meta.url)('playwright');
const args = process.argv.slice(2);
const [gameDir, buildDir] = args.filter((a, i) => !a.startsWith('--') && !['--shots', '--ref'].includes(args[i - 1]));
const refDir = args.includes('--ref') ? args[args.indexOf('--ref') + 1] : null;
const shots = resolve(args.includes('--shots') ? args[args.indexOf('--shots') + 1] : 'online-offline');
if (!gameDir || !buildDir || !refDir) { console.error('usage: browser_offline_check.mjs <game folder> <build-web> --ref <main build-web> [--shots <folder>]'); process.exit(2); }
mkdirSync(shots, { recursive: true });
process.env.CM_WEB_SKIP_VERIFY = '1';

// One page of one engine: the screen after Network Play (a PNG), and whether a network game was hosted.
async function run(build, name) {
  const site = createApp({ gameDir: resolve(gameDir), buildDir: resolve(build), log: () => {}, onlineUrl: null });
  await new Promise((r) => site.listen(0, '127.0.0.1', r));
  const BASE = `http://127.0.0.1:${site.address().port}`;
  const browser = await chromium.launch();
  try {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 860 } });
    await ctx.addInitScript(() => {
      let m;
      Object.defineProperty(window, 'Module', { configurable: true, get: () => m, set: (v) => {
        for (const k of ['print', 'printErr']) { const f = v[k]; v[k] = (t) => { console.log(`[engine] ${t}`); f?.(t); }; }
        m = v;
      } });
    });
    const page = await ctx.newPage();
    const lines = [];
    page.on('console', (m) => { const t = m.text(); if (t.startsWith('[engine] ')) lines.push(t.slice(9)); });
    await page.goto(BASE);
    await page.locator('#go').click({ timeout: 120000 }).catch(() => {});
    page.getByText('Skip the tour').click({ timeout: 240000 }).catch(() => {});
    const end = Date.now() + 240000;
    while (!lines.some((l) => /^recomp: /.test(l)) && Date.now() < end) await wait(500);
    const click = async (x, y) => {
      const box = await page.locator('#canvas').boundingBox();
      await page.mouse.click(box.x + (x / 800) * box.width, box.y + (y / 600) * box.height);
    };
    // The first start (tests/smoke/smoke_run.py START), then Network Play.
    await wait(5000);
    await click(400, 300); await wait(6000);
    await click(522, 272); await wait(800);
    await click(662, 524); await wait(4000);
    await click(277, 346); await wait(3500);
    await page.mouse.move(2, 2); await wait(1500);
    const png = await page.locator('#canvas').screenshot({ path: `${shots}/${name}-after-network-play.png` });
    return { png, hosted: lines.some((l) => /this game hosts/.test(l)) };
  } finally {
    await browser.close();
    site.close();
  }
}

async function differing(a, b) {
  const [x, y] = await Promise.all([loadImage(a), loadImage(b)]);
  if (x.width !== y.width || x.height !== y.height) return 1;
  const px = (img) => { const c = createCanvas(img.width, img.height); const g = c.getContext('2d'); g.drawImage(img, 0, 0); return g.getImageData(0, 0, img.width, img.height).data; };
  const p = px(x), q = px(y);
  let n = 0;
  for (let i = 0; i < p.length; i += 4) if (Math.abs(p[i] - q[i]) + Math.abs(p[i + 1] - q[i + 1]) + Math.abs(p[i + 2] - q[i + 2]) > 24) n++;
  return n / (p.length / 4);
}

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const main = await run(refDir, 'main');
const mine = await run(buildDir, 'this');
const diff = await differing(main.png, mine.png);
console.log(`the screens after Network Play differ in ${(diff * 100).toFixed(2)} % of pixels (main's: ${shots}/main-after-network-play.png)`);
console.log(mine.hosted ? 'this engine hosted a network game' : 'no network game');
const ok = diff <= 0.01 && !mine.hosted;
console.log(ok ? 'offline check: all ok (Network Play does nothing)' : `offline check: FAIL (shots in ${shots})`);
process.exit(ok ? 0 : 1);
