# Buy Me a Coffee post, Tuesday 15 December 2026

What's new since the 8 December post. Paste the title and the text into a new post. Visibility: public. No pictures
this time: online play needs two people and nothing from a player's save may go in a post. The days when everyone gets
each thing are the live site's early access days of 15 December (/api/me); if one moves on the admin page, change it
here before posting. The legend post of the day (2026-12-15-kennedy-bakircioglu) is separate.

---

**Title:** What's new: play online in your browser, bigger squads, rules you can change mid-game

Hi everyone,

A big week, and one you've been asking about for a long time. Thank you for every idea, report and kind word. 💚

**🌐 Online play, in your browser** (Club Legends host first, joining is free for everyone)
Network games are here. One of you hosts, friends join, everyone plays their own club.
- **To host:** on the start screen click *Network Play*, then *Start Network Game*. Got a saved career? Click *Restore
  Network Game* instead.
- **The invite:** open Settings, then *Online*. When your game is open online, your invite link and code show there.
  Send them to your friends. Joining is free, with or without an account.
- **Keep the page open** while your friends play: closing it ends the game for them.
- **Who can host:** Club Legends first, until about 28 December. After that, members host, and everyone can still join
  for free.

**📱 Hosting from a phone** (an experiment, Club Legends first)
You can host from an iPhone, iPad or Android phone too. It is marked *Experimental* for a reason: a phone that
switches apps pauses the game for your friends, so keep the page open and the screen on. We've only tried it with
emulated phones so far, not real ones, so please tell us how it goes. 🙏

**🖥 Friends on the standard PC game** (CM01/02.app Link, Windows)
Friends who play the standard CM 01/02 (3.9.68, no Bosman Edition) can join your online game with a small Windows app,
*CM01/02.app Link* (version 0.1.0, on our GitHub releases page). You switch on *Friends on the PC game may join* in
Settings, Online. Fair warning: **we haven't tried it with a real 3.9.68 game yet.** The app says so too. It isn't
signed yet either, so Windows shows "Windows protected your PC": click *More info*, then *Run anyway*. If you're the
first to try it, we'd love to hear how it went!

**👥 Bigger squads**
New rule option *Squad size limit*: 50 (as the original), 60 or 75 players for clubs a human manages. You pick it for a
new game in Settings, Patches. Computer clubs stay at 50. With more than 50 players, the Training and Squad Numbers
screens get a *Players 51-75* button (and *Players 1-50* to go back), so you can reach everyone.

**🔧 Change the rules of a game you're playing**
Six rules used to be fixed the moment you started a game. Now you can change them on a loaded save, in the game's
Options box, Rules tab: No complaints about a new position, Easier jobs abroad, Manage any team, Creativity and
marking fixes, More real fitness, and Handling and reflexes less linked. Not in a network game.

**💾 A copy of your save for the standard PC game** (Club Legends first)
In Saved games, a save's ⋯ menu now has *Download for the PC game (without the Bosman Edition)*. The copy loads in
CM 01/02 3.9.68 with its fixtures, results and Last Match, which came up empty there before. Your save here stays as
it is.

**🔧 Also fixed**
- Older copies of a save: only *Delete* in Saved games now leaves a note for your other browsers to tidy up their older
  copies. *Remove from the cloud* keeps them.
- iPhone: if the game's memory is refused at the start, the page now reloads once by itself before showing the
  out-of-memory box. It often starts after that.

**Who has what, and when**
- Everyone, now: the two fixes above.
- Club Legends now, everyone from these days:
  - 28 December: Squad size limit, rules of a game in play, the PC download
  - 28 December: online play (hosting for members after that, joining free for all)
  - 29 December: hosting from a phone

Club Legends try things first and tell us what's broken. Everything reaches everyone a week or two later.

Have you ever had a CM 01/02 night with a friend on the next sofa? Tell us who you'd call first for an online game. ⚽

See you on the touchline,
The CM 01/02 Web team

---

Sources (for the team, not for the post):

- Days: live /api/me on 2026-12-15: plain-pc-download, squad-size-limit, rules-this-game, online-play, online-plain-pc
  2026-12-28; online-phone-host 2026-12-29. Online "hosting for members after": web/README.md "Online play" (Who).
- Hosting steps: web/onlineui.js ("In the game, click Network Play, then Start Network Game"); Restore Network Game is a
  button of the Network Play screen 0x81edd0 (docs/research/2026-10-27-network-code-reading.md line 697;
  docs/research/2026-12-14-browser-online-play.md line 124; src/recomp_rt/win/options_screen.c line 1172). The Network
  Play button is on the start screen (network-code-reading.md line 277: 0x81bab0 pushes 0x81edd0).
- Phone host: web/README.md "Hosting from a phone" (untested on real phones; emulated iPhone and Android in
  test/phonehost-check.mjs); features.js `online-phone-host`.
- CM01/02.app Link: GitHub release link-v0.1.0 (published 2026-12-15, CM0102.app.Link_0.1.0_x64-setup.exe, unsigned,
  "Not yet tried with a real 3.9.68 game"); desktop/README.md. No link in the post: `releases/latest` may point to
  another release, so add the right release page by hand if wanted.
- Squad size limit: docs/specs/2026-12-14-squad-size-limit.md; web/README.md (Patches, group Transfers); the button text
  from src/recomp_rt/win/squad_size.c line 785.
- Rules of the game in play: docs/research/2026-12-14-rules-this-game.md (six rules, the table), web/README.md "Rules of
  the game in play"; not offered in a network game.
- PC download: web/README.md lines 156-167 (pcsave.js, `<save> PC.sav`); features.js `plain-pc-download`.
- Save copies: web/README.md lines 360-372 (Delete leaves the marker, "Remove from the cloud" does not; commit 6424eff).
- iPhone reload: web/README.md line 413 (memreload.js, commit 0826134).
- Left out on purpose (not on main when asked, or not player-visible): the invite card for a friend's link, the
  /download/link-windows page, the hosting messages fix, the Windows SmartScreen card; the wake-lock and save-on-leave
  fixes (inside phone hosting); the Settings, Online "Join a friend's game" box (code is on main, left out with the
  invite card pending; add a line if the owner wants it).
