// A friend's invite is used once (the owner, 17 December 2026). ?join=<code> (and ?via=open, from Open games) is read
// once and taken out of the address, so a reload, the page's own restarts or an app window that reopens at its last
// address starts normally and does not walk the game back to an old invite ("Unable To Join"). A load that restarts
// before the engine has taken the invite (the automatic memory reload, the reload for a newer release, a reload while
// the game starts) finds it in a note in the tab's storage, for INVITE_MS at most. The hop goes to another site and
// back: the page passes the invite on in its address (withInvite).
// Once the engine took it (online.js takeLink), the note marks the game this tab joined, while it is live (joinWatcher
// follows it; LIVE_MS without a sign of it, and it goes). A reload in that time does not walk to the game: it offers the
// way back, once (the owner: "It's ok to load online if it was the last one, but give ability to select not online").
// The joined game ending (the host left, the game over, the player leaves it for a save) and the game no longer in the
// list (inviteForget) take the note off. Pure but for its arguments, for the test (invitenote.test.js).
export const INVITE_KEY = 'cm0102-invite';
export const INVITE_MS = 10 * 60000;
// After the take: the walk to the game and a reload fit in this; a live game renews it every second (joinWatcher).
export const LIVE_MS = 2 * 60000;
const CODE_RE = /^[23456789ABCDEFGHJKMNPQRSTUVWXYZ]{8}$/;

// The invite still to be taken in this tab: { code, open } or null. A stale or broken note is taken off.
export function pendingInvite(storage, now = Date.now()) {
  try {
    const raw = storage?.getItem(INVITE_KEY);
    if (raw == null) return null;
    let n = null;
    try { n = JSON.parse(raw); } catch { /* broken: off */ }
    const age = now - Number(n?.at);
    if (n && !n.taken && CODE_RE.test(String(n.code)) && age >= 0 && age < INVITE_MS) return { code: String(n.code), open: Boolean(n.open) };
    if (!n?.taken) storage.removeItem(INVITE_KEY);
  } catch { /* no storage: no note */ }
  return null;
}

// The note of a game the engine took, still live: { code, open }, else null.
function liveNote(storage, now) {
  try {
    const n = JSON.parse(storage?.getItem(INVITE_KEY) ?? 'null');
    if (!n?.taken) return null;
    const age = now - Math.max(Number(n.taken) || 0, Number(n.seen) || 0);
    return CODE_RE.test(String(n.code)) && age >= 0 && age < LIVE_MS ? { code: String(n.code), open: Boolean(n.open) } : null;
  } catch { return null; }
}

// The way back to offer after a restart of the page's own (the hop, a new tab: C191), without taking it: { code, open } or null.
export function wayBack(storage, now = Date.now()) { return liveNote(storage, now); }

// This load's invite: { code, open, back, search, changed }. code: the invite to walk to. back: { code, open } of the
// game this tab was in when it loaded again, to offer, never to walk to; the note goes with it, so it is offered once.
// search: the query to show in the address (join and via out); changed: the address had them (the page replaces it).
export function takeInvite({ search = '', storage, now = Date.now() } = {}) {
  const q = new URLSearchParams(search);
  if (!q.has('join') && !q.has('via') && !q.has('back')) {
    const back = liveNote(storage, now);
    if (back) { inviteForget(storage); return { code: '', open: false, back, search, changed: false }; }
    const n = pendingInvite(storage, now);
    if (!n) inviteForget(storage);
    return { code: n?.code ?? '', open: n?.open ?? false, back: null, search, changed: false };
  }
  const code = String(q.get('join') ?? '').toUpperCase(), open = q.get('via') === 'open', backCode = String(q.get('back') ?? '').toUpperCase();
  q.delete('join'); q.delete('via'); q.delete('back');
  const rest = q.toString() ? `?${q}` : '';
  // ?back=<code>: a restart of the page's own mid-game (withBack): the way back is offered, the tab's note goes.
  if (!code && backCode) {
    inviteForget(storage);
    return { code: '', open: false, back: CODE_RE.test(backCode) ? { code: backCode, open } : null, search: rest, changed: true };
  }
  if (!CODE_RE.test(code)) return { code: '', open: false, back: null, search: rest, changed: true };
  try { storage?.setItem(INVITE_KEY, JSON.stringify({ code, open, at: now })); } catch { /* this load has it all the same */ }
  return { code, open, back: null, search: rest, changed: true };
}

// The engine took the invite (online.js takeLink): no later load walks to it; the note now follows the joined game.
export function inviteTaken(storage, now = Date.now()) {
  try {
    const n = JSON.parse(storage?.getItem(INVITE_KEY) ?? 'null');
    if (n && CODE_RE.test(String(n.code))) storage.setItem(INVITE_KEY, JSON.stringify({ code: n.code, open: Boolean(n.open), taken: now }));
    else storage?.removeItem(INVITE_KEY);
  } catch { inviteForget(storage); }
}

// No way back to the game: it ended, is gone, or the player chose their own games.
export function inviteForget(storage) {
  try { storage?.removeItem(INVITE_KEY); } catch { /* none */ }
}

// A tick for every second: live() is the code of the game this tab has joined while its link is live (online.js
// joinedCode), leaving() is true once the page goes (a reload closes the sockets: that is no end of the game). While the
// noted game is live the note is renewed; once it was live and is not, the note goes.
export function joinWatcher({ storage, live, leaving }) {
  let was = '';
  return (now = Date.now()) => {
    if (leaving()) return;
    const code = live() || '';
    try {
      const n = JSON.parse(storage?.getItem(INVITE_KEY) ?? 'null');
      if (n?.taken && code && n.code === code) storage.setItem(INVITE_KEY, JSON.stringify({ ...n, seen: now }));
      else if (n?.taken && was && n.code === was && !code) inviteForget(storage);
    } catch { /* no storage: no note */ }
    was = code;
  };
}

// url with the invite in its query (the hop, a new tab), or url as it is without one.
export function withInvite(url, invite) {
  if (!invite?.code) return url;
  try {
    const to = new URL(url);
    to.searchParams.set('join', invite.code);
    if (invite.open) to.searchParams.set('via', 'open');
    return to.href;
  } catch { return url; }
}

// url with the way back in its query (?back=<code>, and via=open): the restarted page offers it, never walks to it.
export function withBack(url, back) {
  if (!back?.code) return url;
  try {
    const to = new URL(url);
    to.searchParams.set('back', back.code);
    if (back.open) to.searchParams.set('via', 'open');
    return to.href;
  } catch { return url; }
}
