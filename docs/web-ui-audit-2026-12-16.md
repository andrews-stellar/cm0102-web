# Bar, dialogs and Settings: where one area is split (audit, 16 December 2026)

Report only; nothing here is changed by branch `claude/online-one-window`. From reading `web/index.html` (the bar and the
dialogs), `onlineui.js`, `settings.js`, `loader.js` and Help's text; no player flow was run for this list.

Already fixed on this branch: the bar's **Invite** button (was a second door to the Online area).

| # | What | Where | Suggestion |
|---|---|---|---|
| 1 | **Account two ways.** The bar's Account button (`account-open`, shows "Sign in" or the name) opens the `#account` dialog, which is also Settings; Settings → Account is the same panel. | bar, Settings | Fine as one dialog, but the bar button opens Settings on Account and the gear on Options: say so in the tour (one line), or make the Account button the only way to the Account tab and drop the tab when signed out. Low risk. |
| 2 | **Settings → Online tab vs the Online button.** The tab only says "Online play has its own button… Open Online". Two doors, one of them empty. | Settings (`settings-tab-online`) | Remove the tab (the owner decides: it is a visible thing). The bar's Online button is the home. |
| 3 | **Help → "Open Settings"; Help holds text about Settings and Squad Hub/Saved games.** Help is a manual that also links into Settings (language, colours, options). | Help, `help-settings`, `help-colours-go` | Keep the links; they are signposts, not second places. Make sure each says where it goes ("Settings → Options"). |
| 4 | **Data sets are in two windows.** Squad Hub "makes a data set"; Saved games → Databases lists, uses, downloads and uploads them. Help says so. | Squad Hub, Saved games | One home: Databases tab, with Squad Hub's "New data set" opening it, or a link from each to the other. |
| 5 | **Cloud state as three loose bar buttons** (`cloud-behind`, `cloud-elsewhere`, `cloud-reload`) next to Saved games, and the same facts in Saved games' own banners (`saves-elsewhere`, `saves-reload`, `saves-promo`). | bar, Saved games | The buttons are alerts about saves; merge into one "Cloud" status that opens Saved games on its banner. |
| 6 | **Membership in three places**: Account panel (plans), Help → Membership (text), `saves-promo` ("See Membership"), the Scout's gate in Squad Hub. | Account, Help, Saved games, Squad Hub | Fine as prompts; all should land on the one Account → Membership view. Check they do. |
| 7 | **Settings → Options mixes the page's options and the game's** ("This page", "The game") with Patches and Backgrounds as sibling tabs, while Help's colours and language moved here. Pinch, colours, snow are page options; Network options of the game (password, Kick) are in the game, but Online's tab tells the player to go there. | Settings, Online | The "Kick / game password" lines in Host and join could link to Settings → Options → The game, if that is where the game's options are shown; otherwise keep. |
| 8 | **"Buy me a coffee" and "Full screen"** sit between functional buttons; Update, Full screen and bar-fold appear/disappear. Not a split area, but the bar has 9 to 11 buttons on a phone. | bar | Move Coffee into Help or Account (the owner's call, it is a visible thing). |
| 9 | **Friend's join card (`#online-invite`) and the browser tip** are floating cards for the Online area; they are for a joiner who has no Online window open. | page | Fine; the friend's card could end with an "Open Online" link. Not needed now. |
| 10 | **Squad Hub's own tabs** (Players, Scout, Managers, Clubs, Create club/player) and the Scout's gate vs the Membership panel. | Squad Hub | No split found beyond #4. |

Fixed first by the owner's ask: #0 Invite. Suggested next, in order of how likely a player gets lost: #2, #5, #4.
