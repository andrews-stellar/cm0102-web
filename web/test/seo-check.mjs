// The start screen with About under it (web/index.html #about; C194): on a laptop the start box is centred in the
// overlay as before and About starts below the overlay's visible height; on a phone the box is not pushed off.
// NODE_PATH=$(npm root -g) node web/test/seo-check.mjs
import { createRequire } from 'node:module';
import { startDemoSite } from './demo-site.mjs';

const require = createRequire(import.meta.url);
const { chromium, devices } = require('playwright');
const site = await startDemoSite({});
const browser = await chromium.launch();
let bad = 0;
const check = (name, ok, extra = '') => { console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${extra ? `: ${extra}` : ''}`); if (!ok) bad++; };
const measure = (p) => p.evaluate(() => {
  const o = document.getElementById('overlay').getBoundingClientRect(), b = document.querySelector('#overlay > .box').getBoundingClientRect();
  const a = document.getElementById('about').getBoundingClientRect();
  return { oTop: o.top, oBottom: o.bottom, bTop: b.top, bBottom: b.bottom, aTop: a.top };
});
try {
  for (const [name, opts] of [['laptop', { viewport: { width: 1280, height: 800 } }], ['phone', { ...devices['iPhone 13'] }]]) {
    const ctx = await browser.newContext(opts);
    const p = await ctx.newPage();
    await p.goto(site.BASE);
    await p.waitForSelector('#go');
    const m = await measure(p);
    const info = JSON.stringify(m);
    if (name === 'laptop') {
      check('laptop: the start box is centred in the overlay', Math.abs((m.bTop - m.oTop) - (m.oBottom - m.bBottom)) <= 2, info);
      check('laptop: About starts below the overlay\'s visible height', m.aTop >= m.oBottom - 1, info);
    } else {
      check('phone: the start box starts at the top of the overlay (not pushed down)', m.bTop - m.oTop < 40, info);
      check('phone: About is below the box', m.aTop >= m.bBottom, info);
    }
    check(`${name}: About is in the page and readable (one h1 of its own)`, await p.evaluate(() => document.querySelectorAll('#about h1').length === 1));
    await ctx.close();
  }
} finally { await browser.close(); await site.close?.(); }
console.log(bad ? `seo check: ${bad} failed` : 'seo check: all ok');
process.exit(bad ? 1 : 0);
