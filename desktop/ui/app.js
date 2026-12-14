// The window of CM01/02.app Link (src-tauri/src/lib.rs has the commands). Words: GLOSSARY.md, "Network play".
'use strict';

const T = window.__TAURI__;
const invoke = (cmd, args) => T.core.invoke(cmd, args);
const $ = (id) => document.getElementById(id);

// The relay's error codes (web/online.mjs MESSAGES) and the app's own (link-core), in the window's words.
const ERRORS = {
  bad_code: 'That is not a game code. A game code has 8 letters and digits, for example K7M2Q9RT.',
  unknown_game: 'This game is not open. Ask the host for a new invite link.',
  wrong_password: 'Wrong game password.',
  too_many_attempts: 'Too many wrong passwords. Try again in a minute.',
  plain_not_allowed: 'The host has not let friends on the PC game join. Ask the host to turn on "Friends on the PC game may join".',
  host_not_connected: 'The host is not connected. Try again when the host is back.',
  relay_full: 'The game has 16 human managers.',
  bad_ticket: 'The join took too long. Join again from your game.',
  unavailable: 'Online games are not available now. Try again later.',
  network: 'cm0102.app could not be reached. Check your internet connection.',
  bad_answer: 'cm0102.app could not be reached. Try again later.',
  port_in_use: 'Port 6667 is in use on this computer. Close the program that uses it (another copy of CM 01/02, or a chat program), then click Join again.',
  no_network: 'This computer has no network address. Connect to a network, then click Join again.',
  update_failed: 'The update did not work. Try again later.',
};
const say = (e) => ERRORS[e?.code] ?? (e?.message || String(e));

const ENDED = {
  host_left: 'The host left the game.',
  kicked: 'The host removed you from the game.',
  game_left: 'You left the game. Join again from your game when you want.',
  connection_lost: 'The connection to the game broke. Join again from your game.',
};

let game = null;
let playing = false;   // the bridge runs (from Join until Leave the game)
let waitingLink = null; // a link that came during play, until Leave and open or Stay

function show(view) {
  for (const v of ['v-code', 'v-game', 'v-play']) $(v).hidden = v !== view;
}
function error(id, text) {
  $(id).textContent = text || '';
  $(id).hidden = !text;
}
function status(text, kind = '') {
  $('status').textContent = text;
  $('status').className = `status ${kind}`;
}

async function openCode(input) {
  error('code-error', '');
  $('code-go').disabled = true;
  try {
    game = await invoke('open_code', { input });
    $('g-name').textContent = game.name;
    $('g-host').textContent = game.hostName;
    $('g-season').textContent = `${game.season}/${String((game.season + 1) % 100).padStart(2, '0')}`;
    $('g-day').textContent = game.day || '—';
    $('g-database').textContent = game.database || '—';
    $('g-managers').textContent = `${game.managersOnline} online, ${game.freeSeats} places left`;
    $('pw-row').hidden = !game.password;
    $('pw').value = '';
    error('join-error', '');
    show('v-game');
    (game.password ? $('pw') : $('join-go')).focus();
  } catch (e) {
    show('v-code');
    $('code').value = input;
    error('code-error', say(e));
  } finally {
    $('code-go').disabled = false;
  }
}

async function join() {
  error('join-error', '');
  $('join-go').disabled = true;
  try {
    await invoke('join', { password: game.password ? $('pw').value : null });
    playing = true;
    $('switch').hidden = true;
    $('p-name').textContent = game.name;
    $('p-typed').textContent = '';
    error('play-error', '');
    status('Waiting for your game…', 'wait');
    show('v-play');
  } catch (e) {
    error('join-error', say(e));
  } finally {
    $('join-go').disabled = false;
  }
}

// What the bridge says (link-core bridge::Event).
function onEvent(e) {
  switch (e.event) {
    case 'waiting':
      if (e.addresses?.length) $('p-typed').textContent = `Not in the list? Type ${e.addresses[0]} in Join Network Game, then click Join.`;
      break;
    case 'listAnswered': status('Your game found the game. Pick it in the list.', 'wait'); break;
    case 'gameConnected': error('play-error', ''); status('Your game is joining…', 'wait'); break;
    case 'joined': status('You are in the game.', 'ok'); break;
    case 'hostAway': status('The host has paused the game.', 'wait'); break;
    case 'hostBack': status('You are in the game.', 'ok'); break;
    case 'ended': status(ENDED[e.reason] ?? ENDED.connection_lost); break;
    case 'error': status('Waiting for your game…', 'wait'); error('play-error', say(e)); break;
  }
}

async function checkUpdate() {
  try {
    const v = await invoke('check_update');
    if (!v) return;
    $('update-text').textContent = `Version ${v} is ready.`;
    $('update').hidden = false;
  } catch { /* no update this time */ }
}

$('code-form').addEventListener('submit', (ev) => { ev.preventDefault(); openCode($('code').value); });
$('join-form').addEventListener('submit', (ev) => { ev.preventDefault(); join(); });
$('back').addEventListener('click', () => { show('v-code'); $('code').focus(); });
async function leave() {
  await invoke('stop');
  playing = false;
  $('switch').hidden = true;
}
$('stop').addEventListener('click', async () => { await leave(); show('v-game'); });

// A link that comes while the friend plays: the game goes on until they choose to leave it (review C149).
async function onLink(url) {
  if (!playing) return openCode(url);
  try {
    const other = await invoke('find_game', { input: url });
    waitingLink = url;
    $('switch-name').textContent = other.name;
    $('switch-host').textContent = other.hostName;
    $('switch').hidden = false;
  } catch (e) {
    error('play-error', say(e));
  }
}
$('switch-stay').addEventListener('click', () => { $('switch').hidden = true; waitingLink = null; });
$('switch-go').addEventListener('click', async () => {
  const url = waitingLink;
  waitingLink = null;
  await leave();
  openCode(url);
});
for (const a of document.querySelectorAll('.site')) a.addEventListener('click', (ev) => { ev.preventDefault(); invoke('open_page', { url: 'https://cm0102.app/' }); });
$('update-go').addEventListener('click', async () => {
  $('update-go').disabled = true;
  $('update-text').textContent = 'Updating…';
  try { await invoke('install_update'); } catch (e) { $('update-text').textContent = say(e); }
});

T.event.listen('link', (m) => onEvent(m.payload));
T.event.listen('link-url', (m) => onLink(m.payload));
(async () => {
  $('version').textContent = await invoke('version');
  const url = await invoke('opened_with');
  if (url) openCode(url); else $('code').focus();
  checkUpdate();
})();
