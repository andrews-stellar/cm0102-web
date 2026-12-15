# Online play how-to films (15 December 2026)

A player got an invite link and asked: "What do I click? Or my mate? Does he have to use Bosman? He loves his own
installs." Three short films answer it, one for each person. Made by `web/test/make-videos.mjs ... online`
(`web/README.md`, "How-to videos"), 1920x1080 H.264 with the app film's take of "Matchday Manager" under them.

| File | Who | What it shows | Length |
|---|---|---|---|
| `online-host.mp4` | the host, in the browser | Start the game; Network Play, Start Network Game, a new game (name, Next, Select League(s)); the invite card (Copy link, Share); the bar's Invite button; Settings, Online (the same link); "Friends on the PC game may join"; keep the tab open and in front (a phone: switching apps pauses the game) | 1 min 38 s |
| `online-join.mp4` | a friend in the browser | the invite link (`cm0102.app/?join=CODE`), its card, "Start the game", the game joins by itself and shows the host's screens | 32 s |
| `online-pc.mp4` | a friend on the standard PC game (CM 01/02 3.9.68, no Bosman Edition) | the download on the join page, "Windows protected your PC", More info, Run anyway, the installer, CM01/02.app Link (paste the link or the code, Join), the game's Network Play, Join Network Game, the game in the list (or the typed address), "Keep the app open" | 1 min 40 s |

## What is real, and what is not

- The page, the engine and the game files are the live site's (https://cm0102.app), recorded in Chromium with a drawn
  pointer.
- The lobby and relay are a local copy (`web/online.mjs`) and the host is a Club Legend of the film maker's own
  (`web/test/video-site.mjs`): hosting needs a member's host pass, and the film maker has no account. The game code in
  the films is the film's own game, which ended with the host's film. The invite link's address is shown as
  cm0102.app (the only change to the page's code in the recording: `onlineui.js`'s default `base()`).
- The installer pictures (SmartScreen, More info, Run anyway, Setup) are the real ones from CI (the artifact
  `link-installer-shots`, workflow run 49417547712, `desktop/ci/installer-shots.ps1`), on a Windows runner.
- CM01/02.app Link's window is the real `desktop/ui` in Chromium with its commands faked (as
  `tests/online/link_ui_check.mjs` does); its answers (game name, host, places left) are made up for the film.
- The 3.9.68 menus (the game in a window, Network Play, Join Network Game, the list) are **drawn**, marked on screen
  "Drawn for this film: not a screenshot of 3.9.68". We cannot run Windows or 3.9.68 here.
- `online-pc.mp4` says on screen, three times, that the PC route is new and not yet tried with a real 3.9.68 game
  (`desktop/README.md` says so too). `online-pc.mp4` shows the glossary's example code if it is made alone.
- No player data and no real names: the game is called Sunday, its host Host.

## Make them again

After a change to the page or to Link's window: see `web/README.md`. The files here are the delivery renders,
compressed with ffmpeg (CRF 28) to stay small; the full renders and the HyperFrames projects come from the script.

The drawn start screen uses the labels of the original's exe (review C163): "Start New Game", "Restore Saved Game",
"Network Play" (0xa80220), which opens the screen with "Join Network Game" (0x81edd0). Which 3.9.68 build the labels
come from is the exe in the Bosman Edition base; a real 3.9.68 screenshot would replace the drawing.
