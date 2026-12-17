// The page's features in early access (web/README.md, "Levels and early access"): a new feature adds its line here
// when it is built, { key, name } (key: a-z, 0-9 and -, the name in English for the admin page), and gates its entry
// point with early.js (earlyState, lockedHtml). The server (early.mjs) gives a key it sees for the first time 14 days
// of Club Legends only; the admin page's Early access tab changes the day. Features already out are not listed. A new
// option of the game is a feature too: its own key here, and in settings.js GROUPS. A feature the owner gives every
// player at once has everyone: true: no day, no gate (early.mjs leaves it out), and a check that shows it as any other.
// What's new (whatsnew.js) shows a feature to the players it opens to: title (its name for the player), line (one line
// of what it does) and where (where Show me takes the player: squad-hub, saves, options, patches, colours, backgrounds, online,
// online-games, pinch). title and line are English texts of the page, translated in the tables (web-languages skill).
export const FEATURES = [
  { key: 'shortlist', name: 'Scout to shortlist',
    title: 'Scout to shortlist', where: 'squad-hub',
    line: "Put a player the Scout finds on your manager's Short List." },          // Squad Hub: a Scout player onto a manager's Short List (shortlist.js)
  { key: 'scout-request', name: 'Scout a player',
    title: 'Scout a player', where: 'squad-hub',
    line: "Your club's scouts watch a player you pick in Squad Hub." },          // Squad Hub: the manager's club asks its scouts to watch him (shortlist.js)
  { key: 'nationality', name: 'Nationality filter',
    title: 'Nationality filter', where: 'squad-hub',
    line: "The Players list and the Scout by a player's nation." },        // Squad Hub: the Players list and the Scout by a player's nation
  { key: 'league-club', name: 'League and club filter',
    title: 'League and club filter', where: 'squad-hub',
    line: "The Players list by a club's league and by club." },     // Squad Hub: the Players list by a club's league and by club (editor.js)
  { key: 'manager-attributes', name: 'Manager attributes',
    title: 'Manager attributes', where: 'squad-hub',
    line: "Change any manager's or coach's attributes, on the Staff tab." }, // Squad Hub, Managers tab: any manager's or coach's attributes, changed
  { key: 'club-finances', name: 'Club finances',
    title: 'Club finances', where: 'squad-hub',
    line: "Change any club's record, stadium and finances, on the Clubs tab." },           // Squad Hub, Clubs tab: any club's record, stadium and finances, changed as the GK editor does
  { key: 'own-club', name: 'Create your own club',
    title: 'Create your own club', where: 'squad-hub',
    line: 'Replace a club of any league with your own: its name, kits and ground, and a squad of new players in a style you choose.' }, // Squad Hub, a data set: the Create club tab (ownclub.js) and Create player
  { key: 'player-details', name: 'Player details',
    title: 'Player details', where: 'squad-hub',
    line: "Change a player's details, reputation, personality and contract." },        // Squad Hub, a player: details, reputation, personality, contract (GK editor's)
  { key: 'attribute-colours', name: 'Attribute colours',
    title: 'Attribute colours', where: 'squad-hub',
    line: 'Green or red for the best 1-20 values in Squad Hub.' },  // Squad Hub: green or red for the best 1-20 values (the viewer's choice)
  { key: 'game-colours', name: 'Game colours',
    title: 'Game colours', where: 'colours',
    line: "The game's attribute numbers in the colours you chose for Squad Hub." },            // Help: the game's attribute numbers with Squad Hub's choice (gamecolours.js)
  { key: 'game-options', name: 'Game options',
    title: 'Game options', where: 'options',
    line: "The game's options from the page, in Settings." },            // Settings, Options: the game's options from the page (settings.js)
  { key: 'season-review', name: 'Season review',
    title: 'Season review', where: 'saves',
    line: 'A finished season of a save, and a picture to share.' },         // Saved games and Squad Hub: a finished season of a save, and a picture to share (review.js)
  { key: 'plain-pc-download', name: 'Download for the PC game (without the Bosman Edition)',
    title: 'Download for the PC game', where: 'saves',
    line: 'A copy of a save that the PC game without the Bosman Edition loads with its fixtures and results.' },   // Saved games, a save's ⋯ menu: the copy for CM 01/02 3.9.68 (pcsave.js)
  // Each new game option is a feature (settings.js GROUPS, its fifth field): its row in Settings, Options.
  { key: 'uncapped-attributes', name: 'Option: attributes above 20',
    title: 'Attributes above 20', where: 'patches',
    line: "A player's attributes above 20 on his profile, in blue. Off by default." },
  { key: 'school-wonderkids', name: 'Option: School wonderkids only',
    title: 'School: wonderkids only', where: 'patches',
    line: 'The search code School lists wonderkids only. Off by default.' },
  { key: 'any-club-finances', name: "Option: any club's finances",
    title: "Any club's finances", where: 'patches',
    line: 'The finances of any club on its Info page.' },
  { key: 'manager-attributes-own', name: "Option: your manager's attributes",
    title: "Your manager's attributes", where: 'patches',
    line: "Your own manager's attributes on his profile. Off by default." },
  { key: 'hidden-attributes', name: 'Option: hidden attributes column',
    title: 'Hidden attributes', where: 'patches',
    line: 'A 4th column on the player profile with the attributes the game hides. Off by default.' },
  { key: 'all-jobs-together', name: 'Option: all jobs together',
    title: 'All jobs together', where: 'patches',
    line: 'Job Information lists the jobs of every nation together. Off by default.' },
  { key: 'chairman-attributes', name: "Option: chairmen's attributes",
    title: "Chairmen's attributes", where: 'patches',
    line: "A chairman's attributes on his profile. Off by default." },
  { key: 'board-allows-any-fee', name: 'Option: board allows any fee',
    title: 'Board allows any fee', where: 'patches',
    line: 'Your board no longer cancels a transfer for its fee. Off by default.' },
  { key: 'history-appearances', name: 'Option: history appearances',
    title: 'History appearances', where: 'patches',
    line: "A player's appearances on Player History as one number, or league games only. Starts (subs) by default." },
  { key: 'squad-size-limit', name: 'Option: squad size limit',
    title: 'Squad size limit', where: 'patches',
    line: 'Up to 60 or 75 players in your club\'s squad, chosen for each new game. 50 by default.' },
  // The rules of the game in play: six rule options can change for a loaded game in the game's Options box, Rules tab
  // (options_screen.c, rules.c rule_game_changeable); the page opens them in the engine (rt_web_rules_this_game) and
  // shows the row in Settings, Options (settings.js RULES_THIS_GAME). The owner's decision of 14 December 2026.
  { key: 'rules-this-game', name: 'Rules of the game in play',
    title: 'Rules of the game in play', where: 'options',
    line: "Six rules can change for the game you play, in the game's Options box, Rules tab." },
  // Pause on injury gains levels: Off and On stay open to everyone (the engine locks it in part, options_lock_open),
  // the two new levels are Club Legends' first.
  { key: 'pause-injury-levels', name: 'Option: pause on injury levels',
    title: 'Pause on injury', where: 'patches',
    line: 'The match can also pause for a bigger knock, or for every knock to one of your players. Off by default.' },
  { key: 'backgrounds', name: 'Backgrounds',
    title: 'Backgrounds', where: 'backgrounds',
    line: "The game's background pictures: a set, or your own." },                  // Settings, Options: the game's background pictures, a set or a Club Legend's own (backgrounds.js)
  { key: 'pinch-zoom', name: 'Pinch to zoom',
    title: 'Pinch to zoom', where: 'pinch',
    line: 'On a touch screen, pinch the game to zoom in and look around.' },                // A touch screen: a pinch zooms the game's picture (touch.js); its row in Help's touch table
  // Everyone's from the first day (everyone: true): no day, no gate, never locked; the line records it and its check.
  { key: 'year-story', name: 'Your 2026 in CM: the year story', everyone: true },   // Help and the note of 24 December: the year story and its card (yearcard.js; the owner, 10 December 2026: a Christmas gift, signed in or not)
  { key: 'year-invite', name: 'Your 2026 in CM: the invite before the game', everyone: true },   // before the game, once, for a player with a save, then the pill (loader.js yearInvite, yearPill; the owner, 12 December 2026)
  { key: 'browser-tip', name: 'Online play: the browser tip', everyone: true },   // A phone in a browser: a dismissible line about the Home Screen app, with the code of a ?join= link and its Copy code (onlineui.js drawTip; the owner, 16 December 2026: for everyone at once, joining is free)
  // The Club Legends' for good (legends: true): no day, never opens to everyone (the owner, 7 December 2026).
  { key: 'online-play', name: 'Online play: host a game',
    title: 'Online play', where: 'online',
    line: "Host a network game in your browser and invite friends: they join free." },   // the Online panel, Host and join: the invite link, and the game's Start Network Game (onlineui.js; hosting stays for members after the early days)
  { key: 'online-plain-pc', name: 'Online play: friends on the PC game' },   // the Online panel, Host and join: "Friends on the PC game may join" (CM01/02.app Link; untested with real 3.9.68)
  { key: 'online-phone-host', name: 'Online play: host from a phone (experimental)' },   // Online, Host and join on an iPhone, iPad or Android: Host a game, marked Experimental; the screen kept on and the save on leaving the page (phonehost.js)
  { key: 'online-reload-pause', name: 'Online play: a host\'s reload is a pause' },   // Online, Host and join: the line about a reload while the game is open; the online save every 5 minutes, the relay's 5-minute hold, the Resume your online game box, the friends' join again (reloadpause.js; docs/specs/2026-12-16-online-reload-pause.md)
  { key: 'online-open-games', name: 'Online play: Open games',
    title: 'Open games', where: 'online-games',
    line: "Find a game other players have opened online, and join it." },   // the Online panel, Open games: the games hosts listed, each joins as a code does; "List my game in Open games" on Host and join (onlineui.js; the list pass, onlinepass.mjs)
  { key: 'online-my-games', name: 'Online play: My games',
    title: 'My games', where: 'online-mine',
    line: 'The online games you hosted and joined, to play them again with the same code.' },   // the Online panel, My games: this browser's hosted careers (code, link, Share, Host again) and joined games (Join again, whether the host is online), Remove (onlineui.js drawMine; online.js myGames)
  { key: 'online-pc-address', name: 'Online play: PC friends join by address, no download' },   // Online, Host and join, under "Friends on the PC game may join": what the PC friend types (the address, the code); the friend's invite card: Join from the PC game, first, Link after it (onlineui.js pcHostHtml, pcCardHtml; onlinepc.mjs; untested with real 3.9.68)
  { key: 'preview', name: 'Preview of the next update', legends: true },   // Settings, Account: Open the preview (preview.js); the preview site itself (preview.mjs)
];
