// The window of CM01/02.app Link (desktop/ui) with the app's commands faked: what an invite link does while the
// friend is in a game (review C149). Playwright's Chromium, as the web checks:
//
//   NODE_PATH="$(npm root -g)" node tests/online/link_ui_check.mjs
//
// - A link that arrives during play leaves the game running and asks first; Stay keeps it, Leave stops it and opens
//   the link's game.
// - A link to a game that is not open, during play: the play view stays, with the error, and nothing stops.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const { chromium } = createRequire(import.meta.url)('playwright');
const page = fileURLToPath(new URL('../../desktop/ui/index.html', import.meta.url));

const fake = () => {
  const games = {
    AAAAAAAA: { code: 'AAAAAAAA', name: 'Tonight', hostName: 'Matt', season: 2001, day: '2001-07-14', database: 'Original', managersOnline: 2, freeSeats: 3, password: false },
    BBBBBBBB: { code: 'BBBBBBBB', name: 'Next week', hostName: 'Jo', season: 2001, day: '2001-07-14', database: 'Original', managersOnline: 1, freeSeats: 3, password: false },
  };
  const listeners = {};
  window.calls = [];
  const find = (input) => {
    const g = games[String(input).split('/').pop().toUpperCase()];
    return g ? Promise.resolve(g) : Promise.reject({ code: 'unknown_game', message: 'The game is no longer open' });
  };
  window.__TAURI__ = {
    core: {
      invoke: async (cmd, args) => {
        window.calls.push(cmd);
        if (cmd === 'open_code' || cmd === 'find_game') return find(args.input);
        if (cmd === 'version') return '0.1.0';
        return null;
      },
    },
    event: { listen: (name, f) => { listeners[name] = f; } },
  };
  window.fire = (name, payload) => listeners[name]({ payload });
};

const browser = await chromium.launch();
let failed = 0;
async function step(name, f) {
  const p = await browser.newPage();
  await p.addInitScript(fake);
  await p.goto(`file://${page}`);
  try {
    await p.fill('#code', 'AAAAAAAA');
    await p.click('#code-go');
    await p.click('#join-go');
    await p.waitForSelector('#v-play', { state: 'visible' });
    await p.evaluate(() => { window.fire('link', { event: 'joined' }); window.calls.length = 0; });
    await f(p);
    console.log(`ok - ${name}`);
  } catch (e) { failed++; console.log(`not ok - ${name}\n  ${e.message}`); }
  await p.close();
}
const stops = (p) => p.evaluate(() => window.calls.filter((c) => c === 'stop').length);
const shown = (p, sel) => p.isVisible(sel);

await step('a link during play asks first; Stay keeps the game', async (p) => {
  await p.evaluate(() => window.fire('link-url', 'cm0102link://join/BBBBBBBB'));
  await p.waitForSelector('#switch', { state: 'visible', timeout: 2000 });
  assert.match(await p.textContent('#switch'), /Next week/);
  assert.ok(await shown(p, '#v-play'), 'the play view stays');
  assert.equal(await stops(p), 0, 'nothing stopped');
  await p.click('#switch-stay');
  assert.ok(!(await shown(p, '#switch')));
  assert.ok(await shown(p, '#v-play'));
  assert.equal(await p.textContent('#status'), 'You are in the game.');
  assert.equal(await stops(p), 0);
});

await step('Leave stops the game and opens the link\'s game', async (p) => {
  await p.evaluate(() => window.fire('link-url', 'cm0102link://join/BBBBBBBB'));
  await p.waitForSelector('#switch', { state: 'visible', timeout: 2000 });
  await p.click('#switch-go');
  await p.waitForSelector('#v-game', { state: 'visible', timeout: 2000 });
  assert.equal(await p.textContent('#g-name'), 'Next week');
  assert.equal(await stops(p), 1);
});

await step('a link to a game that is not open, during play: the game goes on', async (p) => {
  await p.evaluate(() => window.fire('link-url', 'cm0102link://join/CCCCCCCC'));
  await p.waitForSelector('#play-error', { state: 'visible', timeout: 2000 });
  assert.match(await p.textContent('#play-error'), /not open/);
  assert.ok(await shown(p, '#v-play'));
  assert.ok(await shown(p, '#stop'), 'Leave the game is still there');
  assert.equal(await stops(p), 0);
});

await step('a link when not playing opens its game at once', async (p) => {
  await p.click('#stop');
  await p.evaluate(() => { window.calls.length = 0; window.fire('link-url', 'cm0102link://join/BBBBBBBB'); });
  await p.waitForSelector('#v-game', { state: 'visible', timeout: 2000 });
  assert.equal(await p.textContent('#g-name'), 'Next week');
  assert.ok(!(await shown(p, '#switch')));
});

await browser.close();
console.log(failed ? `${failed} failed` : 'all passed');
process.exit(failed ? 1 : 0);
