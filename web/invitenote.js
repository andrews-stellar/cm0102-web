// A friend's invite is used once (the owner, 17 December 2026). ?join=<code> (and ?via=open, from Open games) is read
// once and taken out of the address, so a reload, the page's own restarts or an app window that reopens at its last
// address starts normally and does not walk the game back to an old invite ("Unable To Join"). A load that restarts
// before the engine has taken the invite (the automatic memory reload, the reload for a newer release, a reload while
// the game starts) finds it in a note in the tab's storage, for INVITE_MS at most; the engine's take (online.js
// takeLink) takes the note off. The hop goes to another site and back: the page passes the invite on in its address
// (withInvite). Pure but for its arguments, for the test (invitenote.test.js).
export const INVITE_KEY = 'cm0102-invite';
export const INVITE_MS = 10 * 60000;
const CODE_RE = /^[23456789ABCDEFGHJKMNPQRSTUVWXYZ]{8}$/;

// The invite still to be taken in this tab: { code, open } or null. A stale or broken note is taken off.
export function pendingInvite(storage, now = Date.now()) {
  try {
    const raw = storage?.getItem(INVITE_KEY);
    if (raw == null) return null;
    let n = null;
    try { n = JSON.parse(raw); } catch { /* broken: off */ }
    const age = now - Number(n?.at);
    if (n && CODE_RE.test(String(n.code)) && age >= 0 && age < INVITE_MS) return { code: String(n.code), open: Boolean(n.open) };
    storage.removeItem(INVITE_KEY);
  } catch { /* no storage: no note */ }
  return null;
}

// This load's invite: { code, open, search, changed }. search: the query to show in the address (join and via out);
// changed: the address had them (the page replaces it).
export function takeInvite({ search = '', storage, now = Date.now() } = {}) {
  const q = new URLSearchParams(search);
  if (!q.has('join') && !q.has('via')) {
    const n = pendingInvite(storage, now);
    return { code: n?.code ?? '', open: n?.open ?? false, search, changed: false };
  }
  const code = String(q.get('join') ?? '').toUpperCase(), open = q.get('via') === 'open';
  q.delete('join'); q.delete('via');
  const rest = q.toString() ? `?${q}` : '';
  if (!CODE_RE.test(code)) return { code: '', open: false, search: rest, changed: true };
  try { storage?.setItem(INVITE_KEY, JSON.stringify({ code, open, at: now })); } catch { /* this load has it all the same */ }
  return { code, open, search: rest, changed: true };
}

// The engine took the invite (online.js takeLink): no later load gets it.
export function inviteTaken(storage) {
  try { storage?.removeItem(INVITE_KEY); } catch { /* none */ }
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
