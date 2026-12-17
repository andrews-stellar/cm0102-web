// The page's side of the insights (stats.js; web/README.md, "Statistics and the admin panel", Insights): a click on a
// feature's button counts only while the statistics are allowed, and goes with the next beat with the source of the
// visit (its host name only) and whether a game was in play. Nothing new goes while they are off.
import { test, mock } from 'node:test';
import assert from 'node:assert/strict';

const store = new Map();
globalThis.localStorage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k) };
globalThis.document = { visibilityState: 'visible', referrer: 'https://www.reddit.com/r/cm0102/comments/xyz?utm_x=1' };
globalThis.location = { search: '?utm_source=Forum&join=ABC', host: 'cm0102.app' };
const listeners = {};
globalThis.addEventListener = (type, fn) => { (listeners[type] ??= []).push(fn); };
const sent = [];
globalThis.fetch = async (path, o) => { sent.push({ path, body: JSON.parse(o.body) }); return { ok: true }; };
// A click on an element inside a button: the button's id names the feature.
const click = (id) => {
  const button = { id, parentElement: null };
  const target = { id: '', parentElement: button };
  for (const fn of listeners.click ?? []) fn({ target });
};

test('feature opens, the source and the game go with the beat only while the statistics are allowed', async () => {
  mock.timers.enable({ apis: ['setInterval', 'setTimeout', 'Date'] });
  try {
    const { startStats, setStatsAllowed } = await import('../stats.js');
    const flush = () => new Promise((r) => setImmediate(r));
    const beats = () => sent.filter((s) => s.path === '/api/stats/beat');
    let inGame = false;
    const s = startStats({ info: { stats: { mode: 'optin' } }, state: () => null, isRunning: () => true, inGame: () => inGame });
    click('online-open');                               // not answered yet: not counted
    inGame = true;
    mock.timers.tick(5000);
    setStatsAllowed(true);
    s.allowed();
    await flush();
    let b = beats().at(-1).body;
    assert.equal(b.uses, undefined, 'a click before the yes is not counted');
    assert.equal(b.game, undefined, 'nor a game in play before it');
    assert.deepEqual(b.src, { ref: 'reddit.com', utm: 'forum' }, 'the host name and utm_source only');
    click('online-open'); click('online-open'); click('editor-tab-scout'); click('not-a-feature');
    mock.timers.tick(5000);                             // a tick with the game in play
    s.allowed();
    await flush();
    b = beats().at(-1).body;
    assert.deepEqual(b.uses, { online: 2, scout: 1 });
    assert.equal(b.game, true);
    s.allowed();
    await flush();
    assert.equal(beats().at(-1).body.uses, undefined, 'sent once');
    click('help-open');
    setStatsAllowed(false);                             // off: what was counted goes, nothing new is counted
    click('help-open');
    setStatsAllowed(true);
    s.allowed();
    await flush();
    assert.equal(beats().at(-1).body.uses, undefined);
    assert.ok(!JSON.stringify(sent).includes('comments'), 'no path of the site before');
  } finally { mock.timers.reset(); }
});
