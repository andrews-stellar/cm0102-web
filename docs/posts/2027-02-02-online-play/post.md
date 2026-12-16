# Buy Me a Coffee post, Tuesday 2 February 2027 (date is a placeholder: see "Date" below)

> **Publish after the online version fix (claude/online-version-match) is live.** Until then, joining breaks after
> every site deploy (host and friend run different releases).

Paste the title and the text into a new post. Visibility: public. Pictures: see the list at the end.

**Date.** 2 February 2027 is the next Tuesday after 16 December 2026 that has no post in docs/posts (22 Dec to 26 Jan
are taken by the legend posts). The owner may rather swap it with a legend post and send it earlier: rename the folder.
The early-access days below are the live site's (`/api/me`, 16 December 2026); if the post goes out after one of them,
change the sentence.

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
3. Send it to your friends. Keep the page open while they play: closing it ends the game for them.

**🤝 To join**
Open the link, or click *Online*, type the code in *Join a friend's game* and click *Join*. Joining is free for everyone, signed in or
not, no account needed.

**🔎 No friends online? Open games**
Click *Online*, then *Open games* to see games other players have listed, and join one. When you host, your game is listed by
default (tick it off if you'd rather keep it to friends; a career with several human managers is not listed unless
you tick it). You choose how many players can come from the list, 2 to 16 (2 means one against one), and an optional nickname, never your email. Friends
with your link or code can always join, up to 16. Open games is for Club Legends first, until 30 December.

**🔒 Passwords and your career**
Set a game password in the game (Bosman Edition Options, Network tab) and only people who know it get in. Your career keeps
its code: host it again and your friends' old link and code still work, so next time you play the same way.

**⏸ If the host steps away**
If the host leaves the page or switches apps, the game pauses for your friends ("The host has paused the game") and goes on
when they are back. The host has about ten minutes before the game is given up. Hosting from a phone works, but it is an
experiment: keep the screen on and the page open.

**🖥 Friends on the standard PC game**
Friends who play the standard CM 01/02 (3.9.68) can join with a small Windows app, *CM01/02.app Link*. Tick *Friends on the PC
game may join* in the Online window to allow it. Honest note: **it is new, and we haven't tried it with a real 3.9.68 game
yet.** Windows may say "Windows protected your PC": click *More info*, then *Run anyway*. If you try it, tell us how it went!

**Who can do what, and when**
- Joining: everyone, now, free.
- Hosting: Club Legends now; from 28 December members host (Squad Player and higher), and everyone can still join free.
- Open games: Club Legends first, until 30 December.
- Hosting from a phone: Club Legends first, until 29 December. Friends on the PC game: until 28 December.

**💬 Coming soon: a community Discord**, a place to find opponents, share careers and swap stories. We'll post the link here as soon as it opens.

Tell us: who would you call first for an online game, and which club would you take them on with? ⚽

See you on the touchline,
The CM 01/02 Web team

---

## Pictures (for the team, not in the post)

Take them from a test career, never a player's save. Two browsers (or a laptop and a phone) to host and join.

1. Online window, *Host and join*, game online: the invite with code, link, Copy and Share. Laptop and iPhone 15. Already
   shot on branch `claude/online-one-window-shots`: `docs/shots/online-one-window/online-window-hosting-laptop.png`,
   `online-window-hosting-iphone-15.png`, `online-button-hosting-iphone-15.png` (the bar's Online button with its dot).
   They were made on 16 December from the merged one-window code: retake if the window's look has changed on the live site.
2. Online window, *Open games* with two or three listed games (a second test host lists a game). Not shot yet
   (`claude/online-button-open-games-shots` has no pictures of it).
3. The start screen's *Network Play* then *Start Network Game* (so people see the first click). Not shot yet.
4. A friend's view: a second window joined and playing its own club. Not shot yet.
5. Optional: *Friends on the PC game may join* with the Link download line.

## Sources (for the team, not in the post)

- Host steps, invite, Copy link/code, Share, keep the page open: `web/onlineui.js` lines ~151-170; web/README.md "Online
  play" ("The host's invite", "Starting to host").
- Join box ("Join a friend's game", 8 characters, free, no account): `web/onlineui.js` joinHtml (~326); the link is `?join=<code>`.
- Open games: README "Open games" (list on by default, not for a career with other human managers; 2 to 16, default 2;
  nickname, never an email; friends join up to 16).
- Passwords: onlineui.js "A game password is set in the game: Bosman Edition Options, Network tab."
- Career keeps its code: README "One code for a career" (`cm0102-online-codes`). Caveat: the code stays only for a game
  with the same game name and database; a game that was ever in Open games and is hosted unlisted gets a new code (C170).
  The post says it simply.
- Host away: `HOST_AWAY_SECONDS` 600 in online.mjs (skill online-play); toast "The host has paused the game".
- Days: live `/api/me` on 2026-12-16 (signed out): online-play and online-plain-pc 2026-12-28, online-phone-host
  2026-12-29, online-open-games 2026-12-30. "Members host after": README "Who". Open games after its early days: every
  host gets the list pass (README "The lobby"), so it is for whoever can host.
- Link: README "CM01/02.app Link's download"; the app is untested with a real 3.9.68 (onlineui.js says so).
