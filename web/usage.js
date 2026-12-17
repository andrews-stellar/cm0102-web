// The features whose use the statistics count (web/README.md, "Statistics and the admin panel", Feature use): the page
// (stats.js) counts a click on one of these buttons, by the button's id, only while the statistics are allowed; the
// server (stats.mjs) takes only these keys; the admin page's Insights tab shows them by their names. A new window or
// feature of the bar or a menu gets its line here.
export const FEATURES = [
  // [key, name on the admin page, ids of the buttons that open it]
  ['online', 'Online', ['online-open']],
  ['invite', 'Invite', ['online-invite']],
  ['link', 'Link download', ['online-link-download', 'online-invite-download']],
  ['saves', 'Saved games', ['saves-open']],
  ['tactics', 'Tactics', ['tab-tactics']],
  ['databases', 'Databases', ['tab-sets']],
  ['cloud', 'Cloud Saves', ['cloud-status']],
  ['squad-hub', 'Squad Hub', ['editor-open']],
  ['scout', 'Scout', ['editor-tab-scout']],
  ['create-club', 'Create club', ['editor-tab-ownclub']],
  ['create-player', 'Create player', ['editor-tab-ownplayer']],
  ['season-review', 'Season review', ['editor-review']],
  ['account', 'Account', ['account-open', 'help-account']],
  ['settings', 'Settings', ['settings-open', 'help-settings']],
  ['patches', 'Patches', ['settings-tab-patches']],
  ['backgrounds', 'Backgrounds', ['settings-tab-backgrounds']],
  ['help', 'Help', ['help-open']],
  ['whats-new', "What's new", ['help-news']],
  ['tour', 'Tour', ['help-tour']],
  ['report', 'Send to the developer', ['help-report-open', 'help-machine-report']],
  ['yearbook', 'Your year in CM', ['year-pill-open', 'help-yearcard']],
  ['keyboard', 'Keyboard', ['kbd-open']],
  ['right-click', 'Right click', ['right-click']],
  ['fullscreen', 'Full screen', ['fullscreen']],
];

export const FEATURE_KEYS = FEATURES.map(([key]) => key);
export const FEATURE_NAMES = Object.fromEntries(FEATURES.map(([key, name]) => [key, name]));
// The id of a button -> its feature's key.
export const FEATURE_OF_ID = Object.fromEntries(FEATURES.flatMap(([key, , ids]) => ids.map((id) => [id, key])));

// The steps of the funnel, in order: each person keeps the steps reached as bits, 1 << the step's place (stats.mjs,
// steps; member is the plan's, worked out by insights.mjs).
export const STEPS = ['visit', 'game', 'saved', 'signedin', 'member'];
export const STEP_NAMES = { visit: 'First visit', game: 'Started or loaded a game', saved: 'Has a saved game', signedin: 'Signed in', member: 'Became a member' };

// Where a visit came from, from the page's address and the site before it: the referring site's host name only (never
// its full address), without "www.", and utm_source when the address has one. Nothing when the site before is this one.
// Both the page (stats.js, at its start) and the server (stats.mjs, again on what it is sent) use it.
export function sourceOf(referrer = '', search = '', ownHost = '') {
  let ref = '';
  try {
    const u = new URL(String(referrer));
    if (/^https?:$/.test(u.protocol)) ref = u.hostname.toLowerCase().replace(/^www\./, '');
  } catch { /* no site before, or not an address */ }
  if (ref && ownHost && ref === String(ownHost).toLowerCase().replace(/^www\./, '').replace(/:\d+$/, '')) ref = '';
  let utm = '';
  try { utm = new URLSearchParams(String(search)).get('utm_source') ?? ''; } catch { /* no address */ }
  return cleanSource({ ref, utm });
}

// A source as the server keeps it: { ref, utm }, each only when it is a plain name; {} for none (a direct visit).
// A ref is a public site's name: never an IP address, a name with no dot (localhost, an intranet's) or a home network's
// (.local, .lan, .internal, .localhost). A utm_source is kept only as it came, when it is a plain name: one with an @, a
// + or a space (an email, a phone number) goes whole, never squeezed into one (review C188).
const PRIVATE_HOST = /\.(local|lan|internal|localhost|home|intranet)$/;
export function cleanSource(src) {
  const out = {};
  const ref = String(src?.ref ?? '').toLowerCase().replace(/^www\./, '');
  if (/^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$/.test(ref) && ref.length <= 100
    && !/^[\d.]+$/.test(ref) && !PRIVATE_HOST.test(ref)) out.ref = ref;
  const utm = String(src?.utm ?? '').toLowerCase();
  if (/^[a-z0-9._-]{1,40}$/.test(utm)) out.utm = utm;
  return out;
}
