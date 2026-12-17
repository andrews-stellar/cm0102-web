# Buy Me a Coffee post, Thursday 18 or Friday 19 December 2026 (the owner schedules it)

> The online version fix is live (joining no longer breaks after a site update), and so are My games and the host's
> reload pause. Nothing is left to wait for.

Paste the title and the text into a new post. Visibility: public. Pictures: see the list at the end.

**Date.** The owner posts on 18 or 19 December 2026. Every early-access date below is the live site's (`/api/me`, 17
December 2026) and is still ahead on both days, so "until" is right for both. If the post slips past one of them, change
that sentence: online play and Friends on the PC game 28 December, hosting from a phone 29 December, Open games, My
games and the reload pause 30 December.

---

**Title:** Play CM 01/02 online with your friends, right in the browser

Hi everyone,

You asked for it for years: a network game without a LAN, a VPN or a weekend of setup. It's here. One of you hosts, friends
join, everyone manages their own club in the same career. Thank you for every test and every bug report that got us here. 💚

**🎮 To host**
1. On the start screen click *Network Play*, then *Start Network Game* for a new career (or *Restore Network Game* for a
   saved one).
2. Click *Online* in the bar, then *Host and join*. Your invite is there: a link and an 8-letter code, with *Copy link*,
   *Copy code* and *Share* (on a phone, *Share* opens the share sheet).
3. Send it to your friends. For now, keep the page open while they play (see "If the host steps away" below).

**🤝 To join**
Open the link, or click *Online*, type the code in *Join a friend's game* and click *Join*. Joining is free for everyone, signed in or
not, no account needed.

**🔎 No friends online? Open games**
Click *Online*, then *Open games* to see games other players have listed, and join one. When you host, your game is listed by
default (tick it off if you'd rather keep it to friends; a career with several human managers is not listed unless
you tick it). You choose how many players can come from the list, 2 to 16 (2 means one against one), and an optional nickname, never your email. Friends
with your link or code can always join, up to 16. Open games is for Club Legends first, until 30 December.

**🔒 Passwords and your career**
Set a game password in the game (Bosman Edition Options, Network tab) and only people who know it get in. The Network tab also
has the join link and a *Test* button that checks the lobby ("Lobby reachable"). Your career keeps
its code: host it again and your friends' old link and code still work, so next time you play the same way. If you
switch a previously listed career to private, send your friends the new invite.

**⏸ If the host steps away**
A reload or a closed tab no longer has to end the game. Club Legends first, until 30 December: the game waits 5 minutes for
the host. When the host's page is back, a box says *Resume your online game*; one click and the game opens again, and your
friends join again on their own (they type the game password and their manager password again). While you host, the game
also saves itself every 5 minutes as "<your career> (online).sav", next to your own save, which it never touches. Until
the host has this, the old rule stands: keep the page open, because closing it ends the game for your friends.
If the host only switches apps (on a phone, say), the game pauses for your friends ("The host has paused the game") and goes
on when they are back; the host has about ten minutes before the game is given up. Hosting from a phone works, but it is an
experiment: keep the screen on and the page open.

**🗂 My games**
Click *Online*, then *My games*: the games you hosted and the games you joined, in one list. For a game you hosted you see its
code and link (with *Copy* and *Share*) and *Host again*: for a career that has an online save it is one click, and your
friends' old link and code still work (if you switch a previously listed career to private, send your friends the new
invite). For a game you joined you see whether the host is online now, and *Join again*. *Remove*
takes a game off the list. Club Legends first, until 30 December.

**🔄 Site updates**
Joining no longer breaks when we update the site. Only an update of the game engine needs your friends to reload the page; the
host gets a warning on *New version* before that happens.

**🖥 Friends on the standard PC game**
Friends who play the standard CM 01/02 (3.9.68) can join with a small Windows app, *CM01/02.app Link*. Tick *Friends on the PC
game may join* in the Online window to allow it. Honest note: **it is new, and we haven't tried it with a real 3.9.68 game
yet.** Windows may say "Windows protected your PC": click *More info*, then *Run anyway*. If you try it, tell us how it went!

**Who can do what, and when**
- Joining: everyone, now, free.
- Hosting: Club Legends now; from 28 December members host (Squad Player and higher), and everyone can still join free.
- Open games, My games and the host's reload pause: Club Legends first, until 30 December.
- Hosting from a phone: Club Legends first, until 29 December. Friends on the PC game: until 28 December.

**💬 Coming soon: a community Discord**, a place to find opponents, share careers and swap stories. We'll post the link here as soon as it opens.

Tell us: who would you call first for an online game, and which club would you take them on with? ⚽

See you on the touchline,
The CM 01/02 Web team

---

## Pictures (for the team, not in the post)

Take them from a test career, never a player's save. Two browsers (or a laptop and a phone) to host and join.

1. Online window, *Host and join*, game online: the invite with code, link, Copy and Share, and the reload line ("the game
   waits 5 minutes for you"). Laptop and iPhone 15. Shots from 16 December (before the reload line and My games) were on branch
   `claude/online-one-window-shots`, `docs/shots/online-one-window/`: `online-window-hosting-laptop.png`,
   `online-window-hosting-iphone-15.png`, `online-button-hosting-iphone-15.png` (the bar's Online button with its dot). They
   are not on main. Retake the laptop one so the reload line shows.
2. Online window, *Open games* with two or three listed games (a second test host lists a game). Not shot yet.
3. Online window, *My games* with a hosted game (code, link, Host again) and a joined one (Join again). Not shot yet; worth
   one, it is the new tab.
4. The *Resume your online game* box on the host's page after a reload. Not shot yet.
5. The start screen's *Network Play* then *Start Network Game* (so people see the first click). Not shot yet.
6. A friend's view: a second window joined and playing its own club. Not shot yet.
7. Optional: *Friends on the PC game may join* with the Link download line.

## Sources (for the team, not in the post)

All line numbers are `web/onlineui.js` on main at 8664d185.
- Host steps, invite, Copy link/code, Share: hostHtml (~172-196); web/README.md "Online play".
- Reload pause and the old rule: reloadHtml (~159-172): with the feature "If this page reloads or closes, the game waits 5
  minutes for you…" and the 5-minute online save; without it "Keep this page open while your friends play: closing it ends
  the game for them" plus a locked line. Resume box: offerResume (~651); friends' rejoin and toasts (~632-646).
  `RELOAD_HOLD_SECONDS` 300 (online.mjs); README "A host's reload is a pause"; docs/specs/2026-12-16-online-reload-pause.md.
- My games: drawMine (~427), hostedRow (~398), joinedRow (~416); Host again one click: README "My games" (online save
  gives the career's file name); docs/specs/2026-12-16-online-my-games.md.
- Join box ("Join a friend's game", 8 characters, free, no account): joinHtml (~500); the link is `?join=<code>`.
- Open games: README "Open games" (list on by default, not for a career with other human managers; 2 to 16, default 2;
  nickname, never an email; friends join up to 16).
- Passwords, Network tab join link and Test ("Lobby reachable"): onlineui.js "A game password is set in the game…"; Test
  text `testLine` in online.js (~64), loader.js ~2751. No Settings → Online tab: README "The Online panel".
- Site updates: README "A new version" (`release.js` updateAsk) and "online play version" (`playVersionOf`): a page-only
  deploy keeps games joinable; an engine deploy needs a reload and hosting again.
- Career keeps its code: README "One code for a career". A game that was in Open games and is hosted unlisted gets a new
  code (C170); the post says it simply.
- Host away (a phone switching apps): `HOST_AWAY_SECONDS` 600 in online.mjs; toast "The host has paused the game".
- Days: live `/api/me` on 2026-12-17 (signed out): online-play and online-plain-pc 2026-12-28, online-phone-host
  2026-12-29, online-reload-pause, online-open-games and online-my-games 2026-12-30. features.js has no days, the server
  gives them. "Members host after": README "Who".
- Link: the app is untested with a real 3.9.68 (onlineui.js says so).
