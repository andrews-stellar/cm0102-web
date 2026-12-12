// No initial focus (the owner, 12 December 2026: "I see in many screens we have initial focus, let's remove it"): a screen
// or dialog that opens leaves document.activeElement on the page body or on the dialog itself, never on a button or a
// field of its own, so nothing is outlined, and no keyboard opens on a phone, until the player does something. Focus that
// follows the player's own action (a menu a click opened, the opener when a dialog closes, the arrow keys of a tab row)
// stays: web/test/README of the change, and web/README.md "Focus".
// Needs Playwright: NODE_PATH=$(npm root -g) node web/test/focus-check.mjs
import { createRequire } from 'node:module';
import { startDemoSite } from './demo-site.mjs';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
let ok = true;
const check = (what, cond, detail = '') => { console.log(`${cond ? 'ok  ' : 'FAIL'} ${what}${detail ? `: ${detail}` : ''}`); ok &&= Boolean(cond); };
const site = await startDemoSite({ draw: { first: '2026-11' } });
const browser = await chromium.launch();
// What has the focus: the page body, a dialog itself, or an element (named, with the dialog or card it is in).
const focused = (p) => p.evaluate(() => {
  const e = document.activeElement;
  if (!e || e === document.body || e === document.documentElement) return 'body';
  if (e.tagName === 'DIALOG') return `the dialog #${e.id}`;
  return `${e.tagName.toLowerCase()}${e.id ? `#${e.id}` : ''} in ${e.closest('dialog,#tour,.consent-card')?.id ?? 'the page'}`;
});
const idle = (f) => f === 'body' || f.startsWith('the dialog') || f === 'div#tour in tour';   // the tour's card holds the keys itself (tour.js)
// The game's canvas has the keys once the game runs (loader.js): that is not a control of a screen.
const idleOrGame = (f) => idle(f) || f.startsWith('canvas');
const toGame = async (p) => {
  await p.waitForFunction(() => document.getElementById('go')?.offsetParent || window.__fake, null, { timeout: 30000 });
  if (await p.locator('#go').isVisible().catch(() => false)) await p.locator('#go').click();
  await p.waitForFunction(() => window.__fake, null, { timeout: 30000 });
};
try {
  // A new player: the start box, then the game, with the first visit's cards and tour.
  {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    const p = await ctx.newPage();
    await p.goto(site.BASE);
    await p.waitForSelector('#go', { state: 'visible', timeout: 30000 });
    await p.waitForTimeout(500);
    check('the start box: nothing focused', idle(await focused(p)), await focused(p));
    await toGame(p);
    await p.waitForSelector('#tour, #consent:not(.card-wait):not([hidden])', { timeout: 15000 }).catch(() => {});
    await p.waitForTimeout(1500);
    const f = await focused(p);
    check('the first visit\'s card or tour: no button of it focused', idleOrGame(f), f);
    await ctx.close();
  }
  // A returning player with a new release: What's new opens by itself.
  {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    await ctx.addInitScript(() => { try { localStorage.setItem('cm0102-tour-seen', '1'); localStorage.setItem('cm0102-news-seen', '2026-01-01'); } catch { /* none */ } });
    const p = await ctx.newPage();
    await p.goto(site.BASE);
    await p.waitForSelector('#whatsnew[open]', { timeout: 30000 }).catch(() => {});
    await p.waitForTimeout(500);
    check('What\'s new opened by itself: the panel is open', await p.locator('#whatsnew[open]').count() === 1);
    const f = await focused(p);
    check('What\'s new: its OK button is not focused', idle(f), f);
    await p.keyboard.press('Enter');
    await p.waitForTimeout(400);
    check('What\'s new: Enter closes it though nothing is focused (the key goes to the panel)', await p.locator('#whatsnew[open]').count() === 0);
    await ctx.close();
  }
  // The screens a player opens: the dialog is open and nothing in it is focused.
  {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    await ctx.addInitScript(() => { try { localStorage.setItem('cm0102-tour-seen', '1'); localStorage.setItem('cm0102-news-seen', '9999'); localStorage.setItem('cm0102-draw-seen', '1'); } catch { /* none */ } });
    const p = await ctx.newPage();
    await p.goto(site.BASE);
    await toGame(p);
    await p.waitForTimeout(800);
    // The game itself is as on main: it has the keys as soon as it runs, with no click, and again when a page dialog closes.
    const game = await focused(p);
    check('the game takes the keys without a click: the canvas has the focus once it runs', game.startsWith('canvas#canvas'), game);
    for (const [name, opener, dialog] of [['Help', '#help-open', '#help'], ['Settings', '#settings-open', '#account'], ['Saved games', '#saves-open', '#saves'], ['Squad Hub', '#editor-open', '#editor']]) {
      if (!await p.locator(opener).isVisible().catch(() => false)) { check(`${name}: its button is on the page`, false); continue; }
      await p.locator(opener).click();
      await p.waitForSelector(`${dialog}[open]`, { timeout: 5000 }).catch(() => {});
      await p.waitForTimeout(300);
      const f = await focused(p);
      check(`${name}: opened, nothing of it focused`, await p.locator(`${dialog}[open]`).count() === 1 && idle(f), f);
      // Left and Right switch the tabs while the dialog itself has the focus, and no tab takes it (nothing outlined).
      const rows = { '#saves': '#saves .tabs [aria-selected="true"]', '#account': '#settings-tabs [aria-selected="true"]' };
      if (rows[dialog]) {
        const sel = () => p.evaluate((q) => document.querySelector(q)?.id, rows[dialog]);
        const before = await sel();
        await p.keyboard.press('ArrowRight');
        const after = await sel();
        check(`${name}: Right switches the tab with the dialog focused, and no tab takes the focus`, after !== before && idle(await focused(p)), `${before} -> ${after}, ${await focused(p)}`);
        await p.keyboard.press('ArrowLeft');
        check(`${name}: Left goes back`, await sel() === before && idle(await focused(p)), await sel());
      }
      await p.keyboard.press('Escape');
      await p.waitForTimeout(300);
      const back = await focused(p);
      check(`${name}: closed, the keys are the game's again (the canvas has the focus)`, back.startsWith('canvas#canvas'), back);
    }
    // The tour (Help, Show the tour): its card has the focus, no button of it, and its keys still work.
    await p.locator('#help-open').click();
    await p.waitForSelector('#help[open]');
    if (await p.locator('#help-tour').isVisible().catch(() => false)) {
      await p.locator('#help-tour').click();
      await p.waitForSelector('#tour', { timeout: 5000 }).catch(() => {});
      await p.waitForTimeout(300);
      const f = await focused(p);
      check('the tour: its card is up and none of its buttons is focused', await p.locator('#tour').count() === 1 && idle(f), f);
      const count = await p.textContent('#tour-count');
      await p.keyboard.press('Enter');
      await p.waitForTimeout(300);
      check('the tour: Enter goes to the next step', (await p.textContent('#tour-count')) !== count, `${count} -> ${await p.textContent('#tour-count')}`);
      await p.keyboard.press('Escape');
      await p.waitForTimeout(300);
      check('the tour: Escape ends it', await p.locator('#tour').count() === 0);
    } else check('the tour: Help offers Show the tour', false);
    // The error report from Help.
    await p.locator('#help-open').click();
    await p.waitForSelector('#help[open]');
    if (await p.locator('#help-report-open').isVisible().catch(() => false)) {
      await p.locator('#help-report-open').click();
      await p.waitForSelector('#report[open]', { timeout: 5000 }).catch(() => {});
      await p.waitForTimeout(300);
      const f = await focused(p);
      check('Send to the developer: opened, no field focused (no keyboard on a phone)', await p.locator('#report[open]').count() === 1 && idle(f), f);
    }
    await ctx.close();
  }
  // A phone: the same, and a focused field would open the keyboard.
  {
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
    await ctx.addInitScript(() => { try { localStorage.setItem('cm0102-tour-seen', '1'); localStorage.setItem('cm0102-news-seen', '9999'); } catch { /* none */ } });
    const p = await ctx.newPage();
    await p.goto(site.BASE);
    await toGame(p);
    await p.waitForTimeout(800);
    for (const [name, opener, dialog] of [['Help', '#help-open', '#help'], ['Saved games', '#saves-open', '#saves']]) {
      if (!await p.locator(opener).isVisible().catch(() => false)) { check(`phone, ${name}: its button is on the page`, false); continue; }
      await p.locator(opener).tap();
      await p.waitForSelector(`${dialog}[open]`, { timeout: 5000 }).catch(() => {});
      await p.waitForTimeout(300);
      const f = await focused(p);
      check(`phone, ${name}: opened, no field or button focused`, await p.locator(`${dialog}[open]`).count() === 1 && idle(f), f);
      await p.keyboard.press('Escape');
      await p.waitForTimeout(300);
    }
    await ctx.close();
  }
} finally {
  await browser.close();
  await site.close();
}
console.log(ok ? 'focus check: all ok' : 'focus check: FAILED');
process.exit(ok ? 0 : 1);
