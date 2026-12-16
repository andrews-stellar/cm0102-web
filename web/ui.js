// Small parts of the page around the game (web/README.md, "The page"): messages, the sign that the game is busy, the
// question before the page is left, and the screen kept awake.

// A short message at the bottom of the game, one at a time: a message that comes while another shows waits for it, and
// each shows for its own time (an error 8-12 s); none is dropped unseen. The same text again only moves its time on.
const waiting = [];
let current = null;
export function toast(text, { ms = 2600, kind = '' } = {}) {
  const host = document.getElementById('toasts');
  if (!host) return;
  if (current?.isConnected && current.textContent === text) { clearTimeout(current.timer); current.timer = setTimeout(nextToast, ms); return; }
  const same = waiting.find((w) => w.text === text);
  if (same) { same.ms = Math.max(same.ms, ms); return; }
  waiting.push({ text, ms, kind });
  if (!current?.isConnected) nextToast();
}
function nextToast() {
  current?.remove();
  current = null;
  const host = document.getElementById('toasts'), w = waiting.shift();
  if (!host || !w) return;
  const el = document.createElement('div');
  el.className = `toast ${w.kind}`;
  el.textContent = w.text;
  host.appendChild(el);
  current = el;
  el.timer = setTimeout(nextToast, w.ms);
}

// A wheel or a trackpad over a focused number field: Chrome steps its value at each tick, and a trackpad's swipe sends
// dozens, so the value ran to its lowest or highest (Squad Hub's 1-20, a player's report). The field lets go of the
// focus first, so the wheel scrolls the form as everywhere else; leaving the field is when a typed change counts.
export function calmNumberWheel(root = document) {
  root.addEventListener('wheel', (e) => {
    const i = e.target;
    if (i instanceof HTMLInputElement && i.type === 'number' && i === document.activeElement) i.blur();
  }, { capture: true, passive: true });
}

// The busy sign. The game runs on the page's own thread; while it works without asking for input (a database load,
// a long day), the page cannot run any script, so it cannot decide to show a sign then. So the sign is an animation
// that would fade in after BUSY_MS, and a timer sets it back to its start four times a second. While the page's
// thread is free the sign never shows; when the thread is held, the timer stops and the browser's compositor, which
// goes on without the thread, plays the animation to its end.
// Each setting back costs Chrome a new style and frame, whose objects it frees only in a full collection, and an idle
// game causes none (1.5 MB a minute, docs/research/idle-memory-growth.md). So the sign rests (its animation paused at
// the start, its spinner too: class rest) once nothing has happened for BUSY_REST_MS, where the caller allows it
// (mayRest: a JSPI engine, whose sleeps the page sees). What happens: the player's input (it comes before the work it
// asks for), and note() from the caller (the engine at work). At either the sign is set going again, as before.
export const BUSY_MS = 1500, BUSY_REST_MS = 10000;
const BUSY_INPUT = ['pointerdown', 'pointermove', 'pointerup', 'keydown', 'keyup', 'wheel', 'touchstart', 'touchmove', 'focus'];
export function mountBusy(el, { restAfter = BUSY_REST_MS, now = () => performance.now(), set = (f, ms) => setInterval(f, ms),
  clear = (id) => clearInterval(id), listen = (type, f) => addEventListener(type, f, { capture: true, passive: true }) } = {}) {
  if (!el || !el.animate) return { note() {}, mayRest() {}, resting: () => false };
  const anim = el.animate([{ opacity: 0 }, { opacity: 0, offset: 0.9 }, { opacity: 1 }], { duration: BUSY_MS, fill: 'forwards' });
  let timer = null, last = now(), may = false;
  const rest = () => { clear(timer); timer = null; anim.pause(); anim.currentTime = 0; el.classList.add('rest'); };
  const beat = () => { anim.currentTime = 0; if (may && now() - last >= restAfter) rest(); };
  const go = () => { el.classList.remove('rest'); anim.currentTime = 0; anim.play(); timer = set(beat, 250); };
  const note = (t) => { last = t ?? now(); if (timer === null) go(); };
  for (const type of BUSY_INPUT) listen(type, () => note());
  go();
  return { note, mayRest(yes = true) { may = yes; last = now(); }, resting: () => timer === null };
}

// Asks before the page is left while a game runs: what was played since the last save would be lost. It also keeps the
// unload away from SDL (a capture listener made before the engine): some versions of SDL tell the game to quit at this
// point, and the player may choose to stay.
export function guardLeave(running) {
  addEventListener('beforeunload', (e) => {
    e.stopImmediatePropagation();
    if (!running()) return;
    e.preventDefault();
    e.returnValue = '';
  }, true);
}

// Keeps the screen on while the game shows: a holiday of the manager can run for minutes with no touch.
export function keepAwake() {
  if (!navigator.wakeLock) return;
  const ask = () => { if (document.visibilityState === 'visible') navigator.wakeLock.request('screen').catch(() => {}); };
  document.addEventListener('visibilitychange', ask);
  ask();
}

// 1 while the page runs as an installed app (from the home screen or the dock), without the browser's bars.
// Full screen is not offered where the page is full already: an iPhone or iPad home-screen app (navigator.standalone),
// or an app in the display mode fullscreen. A computer's app window (standalone) can still go full screen: it once got
// no button either, and a player's Mac app had none.
// The bar's buttons with their names when they fit in one row, else without its extras (class shed: the year
// story's pill, index.html .bar-extra), else icons only (class compact), else icons closer
// together (class tight), else without the title (class bare): a phone held sideways had the Full screen button past
// the edge. Again at each resize and each button shown or hidden. Not in full screen,
// where the bar has rules of its own.
export function fitBar(bar, app) {
  let queued = false;
  const fit = () => {
    queued = false;
    bar.classList.remove('shed', 'compact', 'tight', 'bare', 'packed');
    if (app.classList.contains('fs')) return;
    // Past the right edge (scrollWidth), or, once bare puts the buttons at the right, past the left edge (scrollWidth
    // does not count that side).
    const status = bar.querySelector('#status');
    const over = () => bar.scrollWidth > bar.clientWidth + 1
      || [...bar.children].some((e) => e.offsetParent && e.getBoundingClientRect().left < bar.getBoundingClientRect().left - 1)
      || Boolean(status?.offsetParent && status.clientWidth < 48 && status.scrollWidth > status.clientWidth + 1);   // the status squeezed to a sliver
    if (over() && bar.querySelector('.bar-extra:not([hidden])')) bar.classList.add('shed');   // an extra (the year pill) goes first
    if (over()) bar.classList.add('compact');
    if (over()) bar.classList.add('tight');
    if (over()) bar.classList.add('bare');
    if (over()) bar.classList.add('packed');          // a phone upright with ten buttons (Online, 16 December 2026): closer still
  };
  const soon = () => { if (!queued) { queued = true; requestAnimationFrame(fit); } };
  new ResizeObserver(soon).observe(bar);
  new MutationObserver(soon).observe(bar, { subtree: true, attributes: true, attributeFilter: ['hidden'], childList: true });
  new MutationObserver(soon).observe(app, { attributes: true, attributeFilter: ['class'] });
  fit();
  return fit;
}

export function isFullAlready() {
  return matchMedia('(display-mode: fullscreen)').matches || navigator.standalone === true;
}

export function isStandalone() {
  return matchMedia('(display-mode: standalone)').matches || matchMedia('(display-mode: fullscreen)').matches ||
    navigator.standalone === true;
}

// The engine's sleeps while the tab is hidden. The game hands the page time through emscripten_sleep: a sleep of 0 ms
// at least every 12 ms of its work (host/web.c, rt_web_yield) and every 100 ms of a day's processing (rt_web_breathe),
// one of 1 ms while it waits for the player. Emscripten waits with setTimeout, and Chrome runs a hidden tab's timers
// once a second, and after five minutes once a minute (its intensive throttling of timer chains): a player who moved to
// another window found the game's days stopped until he came back (22 November 2026). A dedicated worker's timers are
// not slowed so, and its message wakes the page at once: while the tab is hidden, the page sleeps through it. The
// worker is made at the first hidden sleep; in view the engine's own sleep runs, as before.
export function workerTimer(makeWorker = () => new Worker(URL.createObjectURL(new Blob(
  ['onmessage = (e) => setTimeout(() => postMessage(e.data.id), e.data.ms);'], { type: 'text/javascript' })))) {
  let worker = null, next = 0;
  const waiting = new Map();
  return (ms) => {
    if (worker === null) {
      try {
        worker = makeWorker();
        worker.onmessage = (e) => { const done = waiting.get(e.data); waiting.delete(e.data); done?.(); };
      } catch { worker = false; }                     // no worker here: the engine's own sleep
    }
    if (!worker) return null;
    return new Promise((resolve) => { const id = ++next; waiting.set(id, resolve); worker.postMessage({ id, ms: Math.max(0, ms | 0) }); });
  };
}

// The sound while nothing sounds. SDL asks the page for samples through a ScriptProcessorNode: an event for every
// block (43 a second), sound or not, and Chrome frees an event's objects only in a full collection, which an idle game
// does not cause (0.5 MB a minute, docs/research/idle-memory-growth.md). So after SOUND_REST_MS of blocks that are all
// zero the node is taken off its output (no events then), and the page asks SDL for the blocks itself, at the same
// rate, into buffers of its own that it uses again: the game's mixer is asked as before (a sound with no voice
// playing takes nothing from it). The first block that is not silent is kept, the node goes back on its output, and
// its next event gets the kept block; every later event asks SDL as before. So a sound after a silence has every
// sample, in order, through SDL's own path, and starts a block or two later (some hundredths of a second).
// restingSound wraps one node; quietSound wraps every output node an AudioContext makes from now on.
export const SOUND_REST_MS = 3000;
export function restingSound(node, { frames, channels, rate, restAfter = SOUND_REST_MS, state = () => 'running', hidden = () => false,
  now = () => performance.now(), set = (f, ms) => setInterval(f, ms), clear = (id) => clearInterval(id), watch = () => {} }) {
  let proto = node, own = null;
  while (proto && !(own = Object.getOwnPropertyDescriptor(proto, 'onaudioprocess'))) proto = Object.getPrototypeOf(proto);
  if (!own?.set) return null;
  const blockMs = frames / rate * 1000, restBlocks = Math.ceil(restAfter / blockMs);
  const connect = node.connect.bind(node), disconnect = node.disconnect.bind(node);
  const mine = Array.from({ length: channels }, () => new Float32Array(frames));
  const ask = { outputBuffer: { numberOfChannels: channels, length: frames, sampleRate: rate, getChannelData: (c) => mine[c] } };
  let handler = null, live = true, silent = 0, kept = null, timer = null, due = 0;
  const outs = [];
  const quiet = (data) => { for (let i = 0; i < data.length; i++) if (data[i] !== 0) return false; return true; };
  const wake = () => { live = true; silent = 0; clear(timer); timer = null; for (const a of outs) connect(...a); };
  const rest = () => { live = false; disconnect(); due = now(); timer = set(peek, Math.max(4, blockMs / 2)); };
  // One block from SDL into the page's own buffers; true when the node went back on its output for it.
  const pull = () => {
    for (const d of mine) d.fill(0);
    handler.call(node, ask);
    if (mine.every(quiet)) return false;
    kept = mine.map((d) => d.slice());
    wake();
    return true;
  };
  function peek() {
    const t = now();
    if (live || !handler || state() !== 'running') { due = t; return; }
    if (hidden()) { wake(); return; }
    if (t - due > 4 * blockMs) due = t - 4 * blockMs; // a held thread loses blocks, as events did
    while (!live && t - due >= blockMs) { due += blockMs; pull(); }
  }
  own.set.call(node, (e) => {
    if (!handler) return;
    if (!live) { pull(); return; }                    // an event still on its way after the node was taken off
    if (kept) { for (let c = 0; c < channels; c++) e.outputBuffer.getChannelData(c).set(kept[c]); kept = null; return; }
    handler.call(node, e);
    for (let c = 0; c < channels; c++) if (!quiet(e.outputBuffer.getChannelData(c))) { silent = 0; return; }
    if (hidden()) { silent = 0; return; }
    if (++silent >= restBlocks && outs.length) rest();
  });
  // No rest in a hidden tab (review C108). There the mixer writes zeros while its voices play (no focus), the game
  // waits for a sound to end (a commentary line), and a hidden page's timers come once a second, then once a minute:
  // only the node's events keep the audio's rate. Chrome collects a hidden tab, so nothing piles up there.
  watch(() => { if (hidden() && !live) wake(); });
  Object.defineProperty(node, 'onaudioprocess', { configurable: true, get: () => handler, set: (f) => { handler = typeof f === 'function' ? f : null; } });
  node.connect = (...a) => { outs.push(a); return live ? connect(...a) : a[0]; };
  node.disconnect = (...a) => { outs.length = 0; if (!live) wake(); return disconnect(...a); };
  return { resting: () => !live };
}
export function quietSound(scope = globalThis) {
  const proto = (scope.BaseAudioContext ?? scope.AudioContext ?? scope.webkitAudioContext)?.prototype;
  const real = proto?.createScriptProcessor;
  if (typeof real !== 'function') return false;
  proto.createScriptProcessor = function (frames, ins, outs) {
    const node = real.call(this, frames, ins, outs);
    try {
      if (!ins && outs) restingSound(node, { frames: node.bufferSize, channels: outs, rate: this.sampleRate, state: () => this.state, hidden: () => scope.document?.hidden,
        watch: (f) => scope.document?.addEventListener?.('visibilitychange', f) });
    } catch { /* the node as the browser made it */ }
    return node;
  };
  return true;
}

// The engine's short sleeps in view. A game that waits for the player sleeps 1 ms at each input poll (user32.c), about
// 240 times a second, and Emscripten's sleep makes a new timer each time. Chrome frees a timer's objects only in a
// full collection, and an idle game causes none: measured with the real engine, the tab grew 6 MB a minute for an hour
// and gave it all back at a forced collection (docs/research/idle-memory-growth.md). So the short sleeps wait on one
// repeating timer: a sleep ends at the first tick after its time. A browser runs a chain of 0 or 1 ms timers every
// 4 ms, and so does this tick. The timer stops after a second without a sleep and starts again at the next one.
export const TICK_MS = 4;
export function tickTimer({ every = TICK_MS, restAfter = 250, set = (f, ms) => setInterval(f, ms), clear = (id) => clearInterval(id),
  now = () => performance.now() } = {}) {
  let waiting = [], timer = null, empty = 0;
  const tick = () => {
    if (!waiting.length) {
      if (++empty >= restAfter) { clear(timer); timer = null; }
      return;
    }
    empty = 0;
    const t = now(), due = waiting.filter((w) => w.until <= t);
    if (!due.length) return;
    waiting = waiting.filter((w) => w.until > t);
    for (const w of due) w.resolve();
  };
  return (ms) => new Promise((resolve) => {
    waiting.push({ resolve, until: now() + Math.max(0, Number(ms) || 0) });
    if (timer === null) { empty = 0; timer = set(tick, every); }
  });
}
