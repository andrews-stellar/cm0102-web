// Settings (docs/superpowers/specs/2026-12-01-settings-screen-design.md): one screen for the account and the options.
// The Account dialog (#account) is the Settings dialog: its Account tab is account.js's as before, its Options tab
// holds the page's settings (Language, Colours, Statistics: moved from Help with their ids, so their own code runs
// them) and the game's options. The game's options are the rows of the game's options box
// (src/recomp_rt/win/options_screen.c), in its groups and order, with its words, less the rows a browser has no use
// for (Remember window, Save folder; Best attributes is the Colours row above) and Online play (not supported in the
// browser yet). They come from the engine each time
// the tab is drawn (rt_web_options) and a change goes to it (rt_web_option); the engine holds it and makes it the next
// time the game waits for the player (web_options.c), as a click in the game's box would. The game's options here are a
// feature in early access (features.js 'game-options'): a Club Legend sees them with the badge while it is early, any
// other player the locked line (early.js) in their place; the game's own Options box has them for everyone.
// The Patches tab holds the options this site added to the game (a feature key of their own, the fifth field of GROUPS;
// the game's Options box has them on its Squads tab); Options the game's others. A patch still in early access for
// this player is locked in the engine too (applyLocks, web_options.c): it runs at its default and the game's own Options
// box leaves its row out, so the box is no way round the lock.
// The rules of the game in play (features.js 'rules-this-game'): six rule options can change for a loaded game in the
// game's own Options box, Rules tab. The engine offers it only when the page opens it (rt_web_rules_this_game, sent at
// each applyLocks: a restarted engine starts locked); Options shows its row with the badge, or the locked line.
import { openModal } from './modal.js';
import { onLanguage, t } from './i18n.js';

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

// [option, label, note, choices, feature, open, info]: choices null is On / Off; feature: the option's own key in features.js
// (every new option has one: it is Club Legends' first, as any new feature); open: for an option that gained choices,
// how many of them stay open while the feature is locked (the rest show the locked line under them); info: lines an
// info tag (ⓘ after the choice) opens under the row, in plain words. The labels and
// notes as the game's box has them.
const RULES_THIS_GAME = 'rules-this-game';
const GROUPS = () => [
  [t('Screen'), [
    ['display', t('Display mode'), t('When the page loads again'), [['widescreen', t('Widescreen')], ['classic', t('Classic')]]],
    ['sharp_picture', t('Sharp picture'), ''],
    ['sound', t('All sound'), t('When the page loads again')],
    ['attribute_colours', t('Attribute colours'), '', [['bosman', t('On')], ['classic', t('Classic')], ['off', t('Off')]]],
    ['condition_colours', t('Condition colours'), ''],
    ['foreign_colours', t('Foreign colours'), ''],
    ['match_columns', t('Match columns'), t('When the tactics or match screen opens next')],
    ['attribute_groups', t('Attribute groups'), t('When a profile opens next')],
  ]],
  [t('Game'), [
    ['space_to_continue', t('Space to continue'), ''],
    ['shortcuts', t('Shortcut keys'), ''],
    ['clickable_names', t('Clickable names'), ''],
    ['squad_views', t('Team views'), ''],
    ['full_player_search', t('Full player search'), t('From the next game day')],
    ['faster_days', t('Faster holidays'), ''],
    ['save_backups', t('Save backups'), ''],
    ['changing_rules', t('Changing rules'), t('Default for a new game: Setup Game sets each game')],
    // Off and On were the game box's switch for everyone: they stay open under early access (the sixth field), and
    // only the two new levels wait (the engine's partial lock, options_lock_open).
    ['pause_minor_injury', t('Pause on injury'),
      t('At the next stop in play, your tactics open after a knock to one of your players.'),
      [['off', t('Off')], ['on', t("Game's own warnings")], ['knocks_20', t('Bigger knocks')], ['every_knock', t('Every knock')]],
      'pause-injury-levels', 2,
      // The info tag (the owner, 8 December 2026). How often: a 75-day holiday from start.sav, 1014 matches with a knock,
      // per side and match (bigger knocks: injure_player 0x6d0980 strength 20 and up, the player stays on).
      [t('Off: the match stops only when one of your players has to come off injured, as it always has.'),
        t("Game's own warnings: also when the game itself warns of a minor injury to one of your players. About once in ten matches."),
        t('Bigger knocks: also after a harder knock to one of your players, warned or not. About once a match.'),
        t('Every knock: after any knock to one of your players, even the lightest. About two or three times a match.'),
        t('The match stops at the next stop in play and your tactics open, so you can see who was hurt.')]],
  ]],
  [t('Squads'), [
    ['squad_numbers_99', t('Squad numbers 1 to 99'), t('New numbers from now on; new games keep database numbers')],
    ['uncapped_attributes', t('Attributes above 20'), t('When a profile opens next'), null, 'uncapped-attributes'],
    ['school_wonderkids', t('School: wonderkids only'), t('Find, Player: type School'), null, 'school-wonderkids'],
    ['any_club_finances', t("Any club's finances"), t('When a club screen opens next'), null, 'any-club-finances'],
    ['manager_attributes', t("Your manager's attributes"), t('When a profile opens next'), null, 'manager-attributes-own'],
    ['hidden_attributes', t('Hidden attributes column'), t('When a profile opens next'), null, 'hidden-attributes'],
    ['all_jobs_together', t('All jobs together'), t('When Job Information opens next'), null, 'all-jobs-together'],
    ['chairman_attributes', t("Chairmen's attributes"), t('When a profile opens next'), null, 'chairman-attributes'],
    ['history_appearances', t('History appearances'), t('Player History: 10 (10), 20, or league only'),
      [['split', t('Starts (subs)')], ['total', t('Total')], ['league', t('League only')]], 'history-appearances'],
  ]],
  [t('Transfers'), [
    ['board_allows_any_fee', t('Board allows any fee'), t('Deals go through; board confidence still drops'), null, 'board-allows-any-fee'],
    // A rule option of a new game (rules_list.h squad_size_limit; off is the original's 50): your club's squad may
    // hold more players (src/recomp_rt/win/squad_size.c).
    ['squad_size_limit', t('Squad size limit'), t('Your club only; a new game takes it and keeps it'),
      [['off', '50'], ['60', '60'], ['75', '75']], 'squad-size-limit'],
  ]],
];

// module(): the engine's Module; running(): the game runs (its options are read from settings.txt by then); log.
// onAccount(): the Account tab is chosen (account.js draws the account). access(): the early access of the game's options
// (loader.js featureAccess: { state, badge, locked }); joining(): a player who goes to become a Club Legend; onOption(name,
// value): a change the engine took, to keep for the player (gameoptions.js).
export function mountSettings({ module, running, log, onAccount = () => {}, access = () => ({ state: 'open', badge: '', locked: '' }),
  joining = () => {}, onOption = () => {}, onBackgrounds = () => {}, onPageKey = null }) {
  // access(key): the early access of features.js key (the section's own without one).
  const OPEN = { state: 'open', badge: '', locked: '' };
  const accessOf = (key) => (key ? access(key) ?? OPEN : access());
  const dialog = $('account'), gameBox = $('settings-game'), patchBox = $('settings-patches');
  const boxes = [gameBox, patchBox];
  const held = new Set();                         // options changed here since the tab was last drawn
  const tabs = [...document.querySelectorAll('#settings-tabs [role="tab"]')];
  const visibleTabs = () => tabs.filter((b) => b.dataset.tab !== 'account');
  const show = (name) => {
    dialog.dataset.view = name === 'account' ? 'account' : 'settings';
    dialog.setAttribute('aria-labelledby', name === 'account' ? 'account-title-account' : 'account-title');
    for (const b of tabs) {
      const on = b.dataset.tab === name;
      b.setAttribute('aria-selected', String(on));
      b.tabIndex = on ? 0 : -1;
      $(b.getAttribute('aria-controls')).hidden = !on;
      if (on) b.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });   // a phone: the chosen tab in view
    }
    if (name === 'options' || name === 'patches') { held.clear(); drawGame(); } else if (name === 'backgrounds') onBackgrounds();
    else onAccount();
  };
  for (const b of tabs) b.onclick = () => show(b.dataset.tab);
  // Left and Right between the tabs: from a tab (it takes the focus) and from the dialog itself, which has the focus when it
  // opens (modal.js: no tab is outlined; it stays so). keyboard.js hands the keys of an open dialog to onPageKey.
  const tabKeys = (e) => {
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
    if (dialog.dataset.view === 'account') return;                 // the Account view has no tabs
    const onDialog = e.target === dialog;
    if (!onDialog && !$('settings-tabs').contains(e.target)) return;
    const vt = visibleTabs(), i = vt.findIndex((b) => b.getAttribute('aria-selected') === 'true');
    const next = vt[(i + (e.key === 'ArrowRight' ? 1 : vt.length - 1)) % vt.length];
    e.preventDefault();
    show(next.dataset.tab);
    if (!onDialog) next.focus();
  };
  $('settings-tabs').addEventListener('keydown', tabKeys);
  dialog.addEventListener('keydown', (e) => { if (e.target === dialog) tabKeys(e); });
  onPageKey?.(tabKeys);

  const engine = () => {
    const M = module();
    return running() && typeof M?._rt_web_options === 'function' && typeof M.ccall === 'function' ? M : null;
  };
  function values(M) {
    const out = {};
    try {
      for (const line of String(M.ccall('rt_web_options', 'string', [], []) ?? '').split('\n')) {
        const k = line.indexOf('=');
        if (k > 0) out[line.slice(0, k)] = line.slice(k + 1);
      }
    } catch (e) { log(`page: settings: the game's options not read: ${e.message}`); }
    return out;
  }
  // Each patch still in early access for this player is locked in the engine (rt_web_option_lock): at its default, out
  // of the game's own Options box; unlocked (a Club Legend now, or the period over), the player's value is back. The
  // engine makes the change when the game next waits for the player, as it does a change of an option.
  const lockedNow = new Map();
  function applyLocks() {
    const M = engine();
    if (M && typeof M._rt_web_rules_this_game === 'function') {
      const open = accessOf(RULES_THIS_GAME).state === 'locked' ? 0 : 1;
      try { M.ccall('rt_web_rules_this_game', 'number', ['number'], [open]); } catch (e) { log(`page: settings: ${e.message}`); }
    }
    if (!M || typeof M._rt_web_option_lock !== 'function') return;
    for (const [, rows] of GROUPS()) {
      for (const [id, , , , feature] of rows) {
        if (!feature) continue;
        const locked = accessOf(feature).state === 'locked' ? 1 : 0;
        if (lockedNow.get(id) === locked) continue;
        let r = 0;
        try { r = M.ccall('rt_web_option_lock', 'number', ['string', 'number'], [id, locked]); } catch (e) { log(`page: settings: ${e.message}`); }
        if (r === 1) { lockedNow.set(id, locked); log(`page: settings: ${id} ${locked ? 'locked (early access)' : 'unlocked'}`); }
      }
    }
  }
  // Options (the game's, in its groups) and Patches (the options this site added, one list), both from the engine.
  const drawGame = () => { applyLocks(); drawRows(gameBox, false); drawRows(patchBox, true); };
  // An info tag (the seventh field of GROUPS): a button after the choice that opens its lines under the row; open stays
  // open over a redraw (a change, the language).
  const infoOpen = new Set();
  const infoTag = (id) => `<button type="button" class="info-tag" data-info="${id}" aria-controls="info-${id}" aria-expanded="${infoOpen.has(id)}"
    aria-label="${esc(t('What each choice does'))}" title="${esc(t('What each choice does'))}">ⓘ</button>`;
  const infoText = (id, lines) => `<div class="small info-text" id="info-${id}" data-info-text="${id}"${infoOpen.has(id) ? '' : ' hidden'}>${
    lines.map((l) => `<p>${esc(l)}</p>`).join('')}</div>`;
  function drawRows(box, patches) {
    const a = accessOf();
    if (a.state === 'locked') { box.innerHTML = a.locked; return; }
    const badge = a.state === 'early' ? `<p class="small">${a.badge}</p>` : '';
    const M = engine();
    if (!M) {
      box.innerHTML = `${badge}<p class="small">${esc(t('Start the game to change its options. The game\'s own Options box has them too.'))}</p>`;
      return;
    }
    const v = values(M);
    // A redraw (a change, the language) replaces the rows: the focus goes back to the setting that had it.
    const had = box.contains(document.activeElement) ? document.activeElement.dataset.option : null;
    box.innerHTML = badge + GROUPS().map(([group, all]) => [group, all.filter((r) => Boolean(r[4]) === patches && r[0] in v)]).filter(([, rows]) => rows.length)
      .map(([group, rows]) => `${patches ? '' : `<h4>${esc(group)}</h4>`}${rows.map(([id, label, note, choices, feature, open, info]) => {
      const own = feature ? accessOf(feature) : OPEN;
      const part = own.state === 'locked' && open > 0;                  // the open choices, the locked line under them
      if (own.state === 'locked' && !part) return `<p class="row lang-row"><span>${esc(label)}</span></p>${own.locked}`;
      const opts = (choices ?? [['on', t('On')], ['off', t('Off')]]).slice(0, part ? open : undefined);
      // A value that waits (the player chose it as a Club Legend) runs as the last open one (options_enum).
      const now = part && !opts.some(([w]) => w === v[id]) ? opts[opts.length - 1][0] : v[id];
      const hint = held.has(id) ? t('Applies when the game next waits for you') : note;
      return `<p class="row lang-row"><label for="opt-${id}">${esc(label)}</label> <select id="opt-${id}" data-option="${id}">${opts.map(([w, text]) =>
        `<option value="${w}"${w === now ? ' selected' : ''}>${esc(text)}</option>`).join('')}</select>${info ? infoTag(id) : ''}${own.badge}</p>${hint ? `<p class="small">${esc(hint)}</p>` : ''}${info ? infoText(id, info) : ''}${part ? own.locked : ''}`;
    }).join('')}`).join('');
    if (!patches) box.insertAdjacentHTML('beforeend', rulesRow());
    if (had) box.querySelector(`select[data-option="${had}"]`)?.focus();
  }
  // The rules of the game in play: where to change them, with the badge; the locked line in place of the words.
  function rulesRow() {
    const own = accessOf(RULES_THIS_GAME);
    const head = `<h4>${esc(t('Rules'))}</h4><p class="row lang-row" id="rules-this-game"><span>${esc(t('Rules of the game in play'))}</span>${own.state === 'locked' ? '' : own.badge}</p>`;
    if (own.state === 'locked') return `<div data-feature="${RULES_THIS_GAME}">${head}${own.locked}</div>`;
    return `<div data-feature="${RULES_THIS_GAME}">${head}<p class="small">${esc(t("Six rules can change for the game you play, in the game's Options box, Rules tab."))}</p></div>`;
  }
  for (const box of boxes) box.addEventListener('click', (e) => {                // the locked line (early.js)
    const tag = e.target.closest('button.info-tag');
    if (tag) {                                                                    // the info tag: open or shut its text
      const id = tag.dataset.info, text = box.querySelector(`[data-info-text="${id}"]`);
      if (infoOpen.has(id)) infoOpen.delete(id); else infoOpen.add(id);
      if (text) text.hidden = !infoOpen.has(id);
      tag.setAttribute('aria-expanded', String(infoOpen.has(id)));
      return;
    }
    if (e.target.closest('[data-early-signin]')) show('account');
    else if (e.target.closest('.early-join')) joining();
  });
  for (const box of boxes) box.addEventListener('change', (e) => {
    const s = e.target.closest('select[data-option]');
    const M = engine();
    if (!s || !M) return;
    let taken = 0;
    try { taken = M.ccall('rt_web_option', 'number', ['string', 'string'], [s.dataset.option, s.value]); } catch (err) { log(`page: settings: ${err.message}`); }
    log(`page: settings: ${s.dataset.option} = ${s.value}${taken ? '' : ' not taken'}`);
    if (taken) { held.add(s.dataset.option); onOption(s.dataset.option, s.value); }   // kept for the player at once (gameoptions.js)
    drawGame();
  });
  onLanguage(() => { if (dialog.open && (!$('settings-options').hidden || !$('settings-patches-panel').hidden)) drawGame(); });

  return {
    show,
    // The game has started, or the account changed (signed in, a Club Legend now): the engine's locks and the open
    // tab of options follow.
    refresh() { applyLocks(); if (dialog.open && (!$('settings-options').hidden || !$('settings-patches-panel').hidden)) drawGame(); },
    // Settings on a tab: 'options' (the gear), 'patches', 'backgrounds' or 'account' (account.js opens it so).
    open(tab = 'options') { show(tab); openModal(dialog); },
    // Settings, Options at the Colours row (Help, Colours): the choice in view with the focus, or, while the colours
    // are someone else's early access, the access line (its first link, else the line itself).
    openColours() {
      this.open('options');
      const pick = $('help-colours-pick'), locked = $('help-colours-locked');
      let target = pick;
      if (pick.hidden) {
        target = locked.querySelector('a, button') ?? locked;
        if (target === locked) locked.tabIndex = -1;
      }
      $('help-colours').scrollIntoView({ block: 'center' });
      target.focus({ preventScroll: true });
    },
  };
}
