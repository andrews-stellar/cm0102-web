# Rules of the game in play (14 December 2026)

The owner's decision: a player can change some rule options for the game already loaded. Until now every rule option
was fixed per game (docs/specs/2026-11-12-features-0.8.0-spec.md, lines 29 and 49; GLOSSARY.md, Rule option). Early
access key: `rules-this-game` (web/features.js).

## Where a game's values live

- `rule_game_word` (src/recomp_rt/win/rules.c) reads the game's own byte, `now.value[id]`; the grey column of the Rules
  tab shows it (options_screen.c `rules_list`). The On/Off buttons of the tab write settings.txt (`set_rule`,
  `options_set`): the next new game's values, copied in by `rules_new_game` at the creation (season.c, wrap of
  create_game 0x828110).
- The save part `bosman_rules.dat` is written only when a byte is not 0 (`rules_part_needed`, `rules_write`; season.c
  `parts_needed`, `add_parts`). A load with no part takes every rule off (season.c, wrap of the load 0x82a9c0:
  `rules_reset` when no part is found).
- The new setter `rules_set_game_word` changes the byte in `now`. The next save writes the part when any byte is not 0,
  so a save that had no part gets one, and a game whose last rule is switched off is saved with no part again
  (tests/rules/test_rules.c, `this_game`).

## The six rules that can change, and why

Each reads its byte at the moment it acts (`rule_on`, rules.c, no value kept across days):

| Rule | Code | Original's site |
|---|---|---|
| No complaints about a new position | regen_rules.c `rt_no_position_complaints` | branch 0x8b20b7 of `TRAINING_MANAGER::update_player_training` 0x8b1750 |
| Easier jobs abroad | manager_options.c (the vacancy wrap, the job sites) | `score_staff_for_job` 0x69d1b0 |
| Manage any team | manager_options.c | `club_can_be_managed` 0x544820 |
| Creativity and marking fixes | creativity_marking.c | `MATCH_PLAYER::calc_match_attributes` 0x6ec010 at 0x6eda39, `MATCH_PLAYER::calc_ratings` 0x6eecb0 at 0x6ef644 and 0x6ef6d8 |
| More real fitness | fitness_keepers.c `rt_fitness_fix` | `Injury::update_player_fitness` 0x62c680 at 0x62c9ab, `Injury::init_squad_fitness` 0x62a920 at 0x62a9a1 |
| Handling and reflexes less linked | fitness_keepers.c `rt_keepers_fix` | `staff_normalise_player_attributes` 0x538bc0 at 0x538e7b, 0x538ec0 at 0x539417 |

Manage any team changes only from off to on (review C126, `rule_game_can_turn`). With it on, a human may take a club of
a nation that was not loaded; only the rule's wrap of `club_can_be_managed` 0x544820 then answers yes for that club,
at `fix_missing_jobs` 0x69d09b (the vacancy when its manager goes), at the board's reactions in
`update_board_after_match` 0x695f1b and at `is_club_in_financial_trouble` 0x69eb5d. Switched off, such a club would
get no vacancy for the rest of the game, a state neither setting gives. Once on, its button is gone and the cell is
grey.

Handling and reflexes less linked acts when the original normalises a player's attributes (new players, converted
attributes); switched mid-game it applies to those made from that day, and players made before keep theirs.

The others stay fixed: those read at the load of the database or the creation of the game (Load every player, Real new
players, More regens and the other new-game counts), and those whose effect is built over seasons from the start
(Manager potential grows, First-season ticket money, Inflation).

## "Unhappy with training" after No complaints is switched on

The complaint sets the player's contract flag 0x8000 "Unhappy with training" at 0x8b20f3 in
`update_player_training` 0x8b1750 (docs/research/2026-11-26-condition-retirement-fields.md, the flag table), with
morale less 5 and a news item (0x5885c0). The rule only takes the branch at 0x8b20b7 to 0x8b2165
(tools/recomp/regen_rules.py), past that code. So switching it on stops new complaints; it does not clear a flag that is
already set, and no rule code touches the flag. Whether the original clears 0x8000 later on its own (a contract talk,
a new week of training) was not traced here: the original's code was not in the container of this change. Open
question for a later trace.

## Network games

Not offered in a network game, hosted or joined (`this_game_open`, options_screen.c: `net_session_hosting`,
`net_session_joined`). A joiner's program runs no game (rules.h), and a host changing rules under the other managers
would change their game without their say. A saved network game loaded alone is a single-player game and gets the
buttons.

## Same game (Q152)

No click, no change: the buttons and the confirm's text blocks are made only when the Rules tab is open in a game, and
the blocks at the first click (as Kick's). `rule_value` keys its cache by the byte, so a changed byte gives the new
answer at once. Runs that need the original game files: smoke_run.py --same-save (start.sav, prematch.sav, new game)
and --match, unchanged; tests/smoke/rules_this_game_run.py for the tab and the save part.
