// touch.js without a browser: the two-finger start when both fingers arrive in ONE touchstart (Firefox on iPhone
// reports them so), and still when they come one after the other.
import { test } from 'node:test';
import assert from 'node:assert/strict';

const handlers = {};
globalThis.window = globalThis;
globalThis.addEventListener = (type, fn) => { handlers[type] = fn; };
globalThis.document = { addEventListener() {}, createElement: () => ({ style: {}, addEventListener() {}, remove() {} }) };
globalThis.MouseEvent = class { constructor(type, o) { this.type = type; Object.assign(this, o); } };
globalThis.WheelEvent = class { constructor(type, o) { this.type = type; Object.assign(this, o); } };
globalThis.navigator ??= {};

const { mountTouch } = await import('../touch.js');

function setup() {
  const sent = [], props = {}, buttons = [], events = [], states = [];
  const canvas = {
    dispatchEvent: (e) => { sent.push(e.type); events.push(e); if (e.type === 'mousedown') buttons.push(e.button); },
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 640, height: 400 }),
    style: { setProperty: (k, v) => { props[k] = v; } },
    classList: { add() {}, remove() {} },
  };
  const api = mountTouch({ canvas, stage: { getBoundingClientRect: () => ({ left: 0, top: 0 }) }, zoom: () => true,
    onPlacement: (button, source) => states.push({button, source}) });
  const T = (id, x, y) => ({ identifier: id, clientX: x, clientY: y, target: canvas });
  const fire = (type, touches, changed, target = canvas) => handlers[type]({ type, target, touches, changedTouches: changed,
    preventDefault() {}, stopImmediatePropagation() {} });
  return { sent, buttons, props, events, states, api, T, fire, scale: () => Number(props['--zs'] ?? 1) };
}

test('both fingers in one touchstart, then a spread change over PINCH_PX: a pinch zooms', () => {
  const { T, fire, scale, sent } = setup();
  const a = T(1, 300, 200), b = T(2, 340, 200);
  fire('touchstart', [a, b], [a, b]);
  for (let i = 1; i <= 6; i++) { const m = [T(1, 300 - 20 * i, 200), T(2, 340 + 20 * i, 200)]; fire('touchmove', m, m); }
  assert.ok(scale() > 1, `scale ${scale()}`);
  assert.deepEqual(sent.filter((t) => t !== 'mousemove'), [], 'the game gets nothing');
  fire('touchend', [], [a, b]);
});

test('both fingers in one touchstart, moving together: the wheel, as with two starts', () => {
  const { T, fire, scale, sent } = setup();
  const a = T(1, 300, 200), b = T(2, 400, 200);
  fire('touchstart', [a, b], [a, b]);
  for (let i = 1; i <= 6; i++) { const m = [T(1, 300, 200 + 20 * i), T(2, 400, 200 + 20 * i)]; fire('touchmove', m, m); }
  assert.equal(scale(), 1);
  assert.equal(sent.filter((t) => t === 'wheel').length, 3);
  fire('touchend', [], [a, b]);
});

test('two touchstarts one after the other still pinch (as before)', () => {
  const { T, fire, scale } = setup();
  const a = T(1, 300, 200), b = T(2, 340, 200);
  fire('touchstart', [a], [a]);
  fire('touchstart', [a, b], [b]);
  for (let i = 1; i <= 6; i++) { const m = [T(1, 300 - 20 * i, 200), T(2, 340 + 20 * i, 200)]; fire('touchmove', m, m); }
  assert.ok(scale() > 1);
  fire('touchend', [], [a, b]);
});

test('one finger: a tap is still a click', () => {
  const { T, fire, sent } = setup();
  const a = T(1, 300, 200);
  fire('touchstart', [a], [a]);
  fire('touchend', [], [a]);
  assert.ok(sent.includes('mousedown'));
});

test('a thumb resting off the game, then a tap on it: the left click, not the two-finger right click (C84)', () => {
  const { T, fire, sent, buttons } = setup();
  const thumb = { identifier: 9, clientX: 20, clientY: 20, target: {} };
  const a = T(1, 300, 200);
  fire('touchstart', [thumb, a], [a]);
  fire('touchend', [thumb], [a]);
  const down = sent.filter((t) => t === 'mousedown');
  assert.deepEqual(buttons, [0]);
  assert.equal(down.length, 1);
  assert.ok(!sent.includes('wheel'));
});

// A thumb resting off the game (the bar, the letterbox): its events go to its own target, not the canvas.
const other = {};
const thumbOf = () => ({ identifier: 9, clientX: 20, clientY: 20, target: other });

test('a thumb resting off the game: the second and third taps on the game still click', () => {
  const { T, fire, buttons } = setup();
  const thumb = thumbOf();
  fire('touchstart', [thumb], [thumb], other);
  for (let i = 0; i < 3; i++) {
    const a = T(1 + i, 300, 200);
    fire('touchstart', [thumb, a], [a]);
    fire('touchend', [thumb], [a]);
  }
  assert.deepEqual(buttons, [0, 0, 0]);
});

test('a thumb lifted while a finger is down on the game: that tap still clicks', () => {
  const { T, fire, buttons } = setup();
  const thumb = thumbOf(), a = T(1, 300, 200);
  fire('touchstart', [thumb], [thumb], other);
  fire('touchstart', [thumb, a], [a]);
  fire('touchend', [a], [thumb], other);              // the thumb lifts first
  fire('touchend', [], [a]);
  assert.deepEqual(buttons, [0]);
});

test('a finger on the game plus a resting thumb is one finger: a drag is a drag, no wheel, no pinch', () => {
  const { T, fire, sent, buttons, scale } = setup();
  const thumb = thumbOf(), a = T(1, 300, 200);
  fire('touchstart', [thumb], [thumb], other);
  fire('touchstart', [thumb, a], [a]);
  for (let i = 1; i <= 5; i++) {
    fire('touchmove', [thumb, T(1, 300, 200 + 30 * i)], [T(1, 300, 200 + 30 * i)]);
    fire('touchmove', [thumbOf(), T(1, 300, 200 + 30 * i)], [thumbOf()], other);   // the thumb's own move
  }
  fire('touchend', [thumb], [T(1, 300, 350)]);
  assert.deepEqual(buttons, [0]);
  assert.ok(!sent.includes('wheel'));
  assert.equal(scale(), 1);
});

test('a long press with a thumb resting: still the right button', async () => {
  const { T, fire, buttons } = setup();
  const thumb = thumbOf(), a = T(1, 300, 200);
  fire('touchstart', [thumb], [thumb], other);
  fire('touchstart', [thumb, a], [a]);
  await new Promise((r) => setTimeout(r, 520));
  fire('touchend', [thumb], [a]);
  assert.deepEqual(buttons, [2]);
});

test('two fingers on the game and a resting thumb: the pinch and the two-finger tap work', () => {
  let r = setup();
  const thumb = thumbOf();
  const a = r.T(1, 300, 200), b = r.T(2, 340, 200);
  r.fire('touchstart', [thumb], [thumb], other);
  r.fire('touchstart', [thumb, a], [a]);
  r.fire('touchstart', [thumb, a, b], [b]);
  for (let i = 1; i <= 6; i++) { const m = [r.T(1, 300 - 20 * i, 200), r.T(2, 340 + 20 * i, 200)]; r.fire('touchmove', [thumb, ...m], m); }
  assert.ok(r.scale() > 1);
  r = setup();
  const c = r.T(1, 300, 200), d = r.T(2, 340, 200);
  r.fire('touchstart', [thumb], [thumb], other);
  r.fire('touchstart', [thumb, c], [c]);
  r.fire('touchstart', [thumb, c, d], [d]);
  r.fire('touchend', [thumb, c], [d]);
  r.fire('touchend', [thumb], [c]);
  assert.deepEqual(r.buttons, [2]);
});

const gameButtons = (events) => events.filter(e => ['mousedown', 'mouseup'].includes(e.type));
const tap = (s, t) => { s.fire('touchstart', [t], [t]); s.fire('touchend', [], [t]); };

for (const button of [0, 2]) {
  test('two-tap tactics placement emits one precise drag, button ' + button, async () => {
    const s = setup();
    s.api.armPlacement(button);
    tap(s, s.T(1, 44, 51));
    assert.deepEqual(gameButtons(s.events), []);
    assert.deepEqual(s.states.at(-1), { button, source: { x: 44, y: 51 } });
    tap(s, s.T(2, 143, 99));
    assert.deepEqual(gameButtons(s.events).map(e => [e.type, e.button, e.clientX]), [['mousedown', button, 44]]);
    await new Promise(resolve => setTimeout(resolve, 200));
    assert.ok(s.events.some(e => e.type === 'mousemove' && e.clientX === 143 && e.buttons === (button ? 2 : 1)));
    assert.deepEqual(gameButtons(s.events).map(e => [e.type, e.button, e.clientX]), [['mousedown', button, 44], ['mouseup', button, 143]]);
    assert.equal(s.states.at(-1).button, null);
  });
}

test('cancel before choosing destination is inert, then ordinary taps resume', () => {
  const s = setup();
  s.api.armPlacement(0);
  tap(s, s.T(1, 44, 51));
  s.api.cancelPlacement();
  assert.deepEqual(gameButtons(s.events), []);
  tap(s, s.T(2, 143, 99));
  assert.deepEqual(s.buttons, [0]);
});

test('cancelling in-flight releases at the source and prevents a late drop', async () => {
  const s = setup();
  s.api.armPlacement(2);
  tap(s, s.T(1, 44, 51));
  tap(s, s.T(2, 143, 99));
  s.api.resetZoom();
  await new Promise(resolve => setTimeout(resolve, 200));
  assert.deepEqual(gameButtons(s.events).map(e => [e.type, e.button, e.clientX]), [['mousedown', 2, 44], ['mouseup', 2, 44]]);
});

test('cancel while a placement finger is down does not turn its release into a click', () => {
  const s = setup();
  s.api.armPlacement(0);
  const a = s.T(1, 44, 51);
  s.fire('touchstart', [a], [a]);
  s.api.cancelPlacement();
  s.fire('touchend', [], [a]);
  assert.deepEqual(gameButtons(s.events), []);
});
