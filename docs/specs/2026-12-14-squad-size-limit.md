# Squad size limit (rule option `squad_size_limit`)

The owner's request of 14 December 2026: "add ability to increase squad size limit in options". The owner's answers to
the research report (same day):

1. A new rule option, a choice of limits: 50 (the default, the original's), 60, 75.
2. Only for clubs that a human manages.
3. When a human leaves a club that has more than 50 players, the club keeps them. It signs no one until it is back
   under its limit (50 for a computer club).

Early access: `web/features.js` key `squad-size-limit`, Club Legends first. Branch `claude/squad-size-limit`.

## Where the 50 lives in the original

Read in `cm0102.exe` (3.9.68). The names are from `docs/research/function-map`, and each one was checked against the code.

- **The club record (0x245 bytes) holds the squad as 50 staff pointers at +0xd7..+0x19e.** The save holds those
  records unchanged (the part `club.dat`; `tools/save/edit_money.py`, `web/dataset.js`), so the 50 slots cannot grow.
  National sides use the same record.
- Taking a player: `database_add_staff_to_club` 0x53bd10 puts him in the first free slot of the 50 (0x53bfcf..0x53bfe1,
  written at 0x53bff7), and returns 0 when there is none. `player_regen_sign_for_club` 0x7a6f10 does the same for the
  youth intake and the real new players (0x7a6f32..0x7a6f43, written at 0x7a6f6a).
- The transfer check: `transfer_manager_check_squad_limits` 0x8cd450 counts the deal's players, the club's 50 slots
  (0x8cd7a2..0x8cd7bf) and its linked B team's 50 (0x8cd7c9..0x8cd7e4, via `club_get_linked_b_team` 0x540a50), less the
  queued free transfers (0x8c1780 at 0x8cd806). It allows the deal while the count is at most 50 (`cmp bl, 0x32` at
  0x8cd7e6 and 0x8cd813). Above that, a human club is refused (0x600a50 at 0x8cd83b), and a computer club releases
  its cheapest player (0x8cd856..0x8cd99d). The count is a signed byte, at most 127.
- About 186 functions address club +0xd7, and 116 of them also hold the constant 50 (the list: the research report
  to the orchestrator, 14 December 2026).

## Design

- `src/recomp_rt/win/squad_size.c`: a club that a human manages gets up to 25 **extra slots**. These are one block of
  25 u32 per club in the runtime's static block (`win_static_alloc`, outside the game's heap, so the game's blocks keep
  their addresses). There are at most 64 such clubs in a game. A club counts as human-managed when its manager (+0xcf)
  is one of the last 16 staff rows, as `human_manager_is_human_club` 0x600a50 reads it at 0x600a83..0x600aa5. It
  never counts for a national side (`club_is_national_team` 0x5409b0).
- **The rule:** `rules_list.h` `SQUAD_LIMIT`, id 42, heading "Players and regens", `squad_size_limit = off|60|75`
  (off = 50; the Rules tab shows "50"). It is fixed for each game and kept in `bosman_rules.dat`, like every rule
  option. In a network game it is the host's.
- **The save part** `bosman_squads.dat` (version 1): for each club with players in extra slots, the club id and their
  staff ids. It is written only when such a player exists. A part that names a club twice, or a staff id twice in one
  club's list, is damaged (reviews C134, C139). A player loaned between two clubs with extra slots is listed under
  both, as the original keeps him in both squads. The load skips a player who is already in the club's 50 slots. A save without the part loads with no extra slots. A
  damaged part refuses the load, like the other parts (`season.c`).
- **A slot holds only a player of its club.** `squad_size_tidy` empties an extra slot when both the staff's club link
  (+0x39) and his main contract's club name another club, and a slot that repeats another. A player out on loan keeps
  his slot (review C132): the original keeps him in his own club's squad while +0x39 names the borrower
  (`sign_loan_contract` 0x4d01e0, `end_loan` 0x4d07e0 at 0x4d0ad0 and 0x4d0b19). It runs at each human turn and before each save, never inside a loop of
  the original. A transfer sets the player's club after his slots (0x8c9720).
- **At 50 nothing changes (Q152).** No club has extra slots, so every hook returns 0 and the original's own path
  runs. The same-save runs `squad-limit-off` and `squad-limit-75` check this (below).

## The patches (`tools/recomp/squad_size.py`)

Two kinds:

1. **Searches by index.** When the search of the 50 slots ends with nothing found, the runtime gives an extra slot
   (`rt_squad_free_extra`) or the player's own one (`rt_squad_find`). The original's write then goes through
   `rt_squad_slot` (slots 0 to 49 are the original's, 50 to 74 the extra ones).
   - `database_add_staff_to_club` 0x53bd10: player 0x53bfe1, player-manager 0x53c06b, player-coach 0x53c0a0, player
     and staff 0x53c10a; the write at 0x53bff7.
   - `database_remove_staff_from_club` 0x53c190: 0x53c421, 0x53c455, 0x53c489, 0x53c4e8; the write at 0x53c500.
   - `database_club_has_room_for_job` 0x53b9a0: 0x53bb6a, 0x53bba2, 0x53bbda, 0x53bc37 (`rt_squad_room`).
   - `player_regen_sign_for_club` 0x7a6f10: 0x7a6f48, the write at 0x7a6f6a.
   - `transfer_manager_check_squad_limits` 0x8cd450: each count of a player (0x8cd7b9, 0x8cd7de) stops at 127, so the
     signed byte cannot wrap with 75 players and a B team of 50 (review C133). The limit at 0x8cd7e6 and 0x8cd813 is the club's
     (`rt_squad_limit`). At 0x8cd816, a club above its limit that holds players in extra slots is refused (the
     owner's point 3) and releases no one.
   - `CONTRACT_MANAGER::daily_update` 0x4c7ac0: a player-manager, player-coach or player and staff whose playing ends
     leaves his extra slot too (0x4c8750, 0x4c87b7, 0x4c8820).
   - The wraps `MANAGER_MANAGER::remove_player_from_squad` 0x690730 and `PLAYER_REGEN::retire_from_playing_staff`
     0x7aace0: the player leaves his extra slot after the original's own clear.
2. **Loops by pointer that only read** (`WALKS`). When the 50 steps end, the loop's pointer is club + 0x19f, and the
   loop runs on over the club's extra slots (`rt_squad_more`). Each loop was read: it reads the slots, writes no table
   indexed by the slot, and adds 4 to the pointer at each step.
   - The squad screens' list `build_filtered_sorted_squad_list` 0x4841d0 (0x48456e). Its stack table at [esp + 0x24]
     can hold 75: on this path nothing in the frame lies after its 50 words.
   - Wages and money: `Finance::update_wage_bill` 0x598370 (0x598446), `get_transfer_budget` 0x598800 (0x59888b),
     `FinanceTable::daily_update` 0x59b9c0 (0x59c3ce), `Fine::fine_player` 0x5a5980 (0x5a5b2b).
   - Contracts: `trigger_non_promotion_clauses` 0x4cced0 (0x4cd000), `trigger_relegation_clauses` 0x4cd030
     (0x4cd0f7), `reset_division_clauses` 0x4cd120 (0x4cd16c), `end_loan` 0x4d07e0 (0x4d0b24),
     `TRANSFER_MANAGER::move_player_to_club` 0x8c9720 (0x8c9ed3).
   - The squad counts: `database_count_club_squad` 0x53c590 (0x53c6c3, 0x53c75f, 0x53c81d, 0x53c8b3),
     `club_count_squad_with_position_mask` 0x548150 (0x548189), `database_merge_b_team_staff` 0x544970 (0x5449e2,
     0x544a31), and the computer's squad tests 0x549100..0x549940 (0x5491ec, 0x5492aa, 0x5493ac, 0x549455, 0x549597,
     0x549677, 0x549757, 0x549837, 0x54992d, 0x549a1d).
   - The nation rules `ENGLAND_RULES::get_loan_period` 0x579c70 (0x579f0f) and `ITALY_RULES::can_make_offer` 0x661630
     (0x66189c).
   - The club screens 0x453d60 (0x454271) and 0x4542f0 (0x454873), and the club records 0x444930 (0x4473c0),
     0x452a90 (0x452c8e) and 0x452da0 (0x452f86).
   - The day loop `game_main_day_loop` 0x5cccd0: its count of each club's players with a contract to settle (0x5cd976).
   - Morale and the manager: 0x5ce0b0 (0x5ce17a), 0x694c80 (0x69517d), 0x69b350 (0x69b3ee), 0x69b790 (0x69ba32),
     `appoint_manager_to_club` 0x69ebc0 (0x69f746), 0x6a9e60 (0x6aa2ad).
   - Media 0x736c00 (0x737c82), 0x741020 (0x74156c), 0x758200 (0x758657); `PlayerStats::end_season_for_key_nation`
     0x7c1350 (0x7c1472); `Shortlist_Manager::rebuild_club_shortlist` 0x84abe0 (0x84ae3f, 0x84ae7d).

## Round 2: the 50 slots hold the players who matter (14 December 2026)

Many readers of the 50 slots fill tables of exactly 50 on their stack. `MATCH_MAN::pick_team` 0x6dbc50 is one: its
candidates go to [esp + 0x278] (0x6dc871, 0x6dcd22), and [esp + 0x340] follows 50 words later (0x6dd4aa). So do
the 21 callers of `database_collect_club_squad` 0x541f90. Widening each would mean moving each table. Instead the
runtime decides which players sit in the 50 slots. Which slot holds a player means nothing else to the original: the
tactics keep staff ids (`Tactics::find_selection_slot` 0x8972c0), and the lists are sorted after their loops.

- **The swap** (`squad_size.c` `rebalance`) moves players between the 50 slots and the extra slots until no extra
  slot holds a player who weighs more than one of the 50. An empty slot weighs least. A player selected for the first
  team or the reserves (0x8972c0) weighs most. After that, the higher current ability (player data +0x05) weighs more.
  The swap runs at each human turn, and before each team pick of a match (the wrap of `MATCH_MAN::init` 0x6db500 in
  `season_records.c`). So the match pick, the assistant's pick, the European registration
  (`select_euro_registered_players` 0x85aae0) and every other reader of the 50 see the selected and the best players.
  The extra slots hold the fringe.
- **The fork's own pickers** read the extra slots too: the Assistant's pick and Best XI (`picker.c`, tables of 75) and
  the star players (`star_players.c`).
- **Squad numbers.** A player in an extra slot with no number on the contract he wears at the club (his loan contract
  when he is on loan to it, as `set_squad_number` picks it, review C140) gets the first number from 51 to 99 that no contract
  at the club holds, through `SQUAD_MANAGER::set_squad_number` 0x85a850, at each human turn, when
  `club_uses_squad_numbers` 0x85add0 allows it. It is positive at a human's club and negative at another (0x85a639).
  `allocate_squad_number` 0x85a470 also gives 51 to 99 at such a club with `squad_numbers_99` off
  (`squad_numbers.c` `rt_squad_allocate_high`).
- **Foreign player caps.** `TRANSFER_RULES::can_sign_player` 0x8e8560 (0x8e8681, 0x8e8782) and `can_make_offer`
  0x8e8800 (0x8e89cf) count the extra slots too. Their early stop "others above 50 less the cap" (0x8e8669, 0x8e876a,
  0x8e89b2) uses the club's count of slots, so a foreign player in an extra slot counts against the cap.
- **Training** is kept per player: the 6-byte entry of every player record (`init_player_entries` 0x8b3c50,
  `get_player_schedule` 0x8b39f0, `update_player_training` 0x8b1750). A player in an extra slot trains on his
  schedule. The Training screen's list (`collect_squad_schedules` 0x8b3410, 50 entries) shows him on its second
  page (below).
- **Injuries.** `Injury::init_squad_fitness` 0x62a920 runs only at a new game (from `game_run_to_start_date`
  0x5cc850), before any extra slot exists. `Injury::add_injury` 0x62d250 looks for a player of a match in the two
  clubs' 50 slots (0x62d583, 0x62d593), and a player of a match is in the 50 after the swap before the pick.
- **Relationships and unrest** (`game_update_squad_relationships` 0x5d6d10, `game_check_club_dressing_room_unrest`
  0x5d7190) pair players by slot index (0x5d6d41, 0x5d7215) and read the 50: the fringe in the extra slots takes no
  part in them.

## The pages of the Training and squad numbers screens (review C141, the owner's option A)

Neither screen can list more than 50 players:
- The Training session keeps its 50 entries of 5 bytes at its +0, filled by `collect_squad_schedules` 0x8b3410 from
  `TRAINING_EDIT_SESSION` 0x8b0a00 (0x8b0a69). Its schedules follow at +0xfa (0x8b0a2a), and
  `training_screens_draw` 0x8b5a10 (about 15 KB) reads them all.
- The squad numbers screen (build 0x475520, input 0x47a9e0) lists 0x541f90's 50 between its strips of numbers.

So for a club with players in extra slots, both screens get a button drawn by the runtime: on Training between View
and Coaches (365, 125)-(525, 145), on Squad Numbers between Sort By and Auto (365, 145)-(525, 165). The button reads
"Players 51-75", or "Players 1-50" on the second page. It is game-screen text in English, as the fork's other texts on
the game's screens are; the strips themselves are numbers.
- **The second page** puts every player of the extra slots into the 50, each in the place of the 50's lowest weight
  that no tactic selects. The first page is the usual swap.
- **When it is arranged.** Before 0x8b3410 fills the Training session, and before the squad numbers build. On
  Training, a click keeps the schedules set on this page pending, fills the list again for the other page, and shows
  what is pending for its players. Both inputs then answer REBUILD.
- **Ok and Cancel across pages** (review C148). Ok (`apply_changes` 0x8b0b40) stores the list as the original does,
  then the pending schedules of the other page (`set_player_schedule` 0x8b2250). A new session (0x8b0a00: Cancel, or
  the screen opened again) drops what is pending, so Cancel undoes both pages.
- **The first page comes back** (review C148) at the input poll (0x55f620, user32.c) once neither paged screen is on
  top. The poll runs while any screen waits and while the days run. Ok and Cancel end Training themselves
  (0x8b968c..0x8b96a9) and never reach its leave 0x8b97a0. The day, the chosen page and what is pending reset at a
  new game and at a load.
- **What the human sets stays.** A schedule is the player's own (his entry in the training manager's table, 0x8b39f0)
  and a number is his contract's (`set_squad_number` 0x85a850 writes it at once from 0x47a9e0). So both stay when the
  slots change.
- **Auto on the second page.** The screen's Auto (`assign_club_squad_numbers` 0x859fe0) numbers the first page's
  50, and the second page comes back after it. This way a player of one page never gets a number that a player of the
  other page holds.
- **Squad numbers above 50.** The screen of such a club has the strips of 51 to 99 even with `squad_numbers_99` off
  (`squad_numbers.c` `strips_high`).
- **The match pick still follows the tactics.** `squad_size_pick_before` swaps the selected and best back into the
  50 before each team pick, and the day's swap does too. The swap of the human turn runs once a game day, so a page
  stays while the human works on it.

## What still reads the 50 only

Each of these sees the 50 slots, which after the swap hold the selected and the best players. None can write past a
table: they never reach the extra slots.

- The callers of `database_collect_club_squad` 0x541f90 (tables of 50 or 100): the squad numbers screen 0x475520 and
  0x47a9e0 (its second page, above), `comp_util_get_club_strength_score` 0x4c0720 (and 0x487840),
  `database_trim_senior_and_b_team_squads` 0x541e60, `FinanceTable::process_club_finance_events` 0x59ed70,
  `match_events_format_player_name` 0x6db2d0, `Media::apply_squad_reaction_to_player_story` 0x755340, 0x7b0e40,
  `Shortlist_Manager::assess_club_squad` 0x83cb40, `assign_league_squad_numbers` 0x859e20,
  `allocate_squad_number` 0x85a470, `select_euro_registered_players` 0x85aae0, 0x85b020, `reassign_squad_schedules`
  0x8b2470 (a manager's arrival), the Training screen's list 0x8b3410 (its second page, above), `update_appearance_clauses_after_match` 0x8c39f0, 0x8c4950 and 0x8c8860.
- `SQUAD_MANAGER::assign_club_squad_numbers` 0x859fe0 (int[50] on its stack).
- `CONTRACT_MANAGER::update_after_match` 0x4ca6d0, `RulingBody::process_match` 0x7e7ff0, the opponent line-up of the
  tactics screen 0x8abe30, and media and records (0x758010, 0x6b79a0, 0x868c50..0x86a800): all about players who
  play, and those are in the 50.
- Not needed: the database load and save (0x528540, 0x52dad0, 0x5315a0, 0x533710; the extra slots have their own
  part), national sides (0x76c060..0x7798c0), and the virtual players of a squad below 15 (0x90d2f0..0x90e9a0).

## Checks

- `tests/smoke/squad_size_run.py`: a new game at 75 fills the human's club to 70 (test switch
  `RECOMP_TEST_SQUAD_SIZE`, through 0x7a6f10). At 50 the same signings stop at 50. The save of 75 holds
  `bosman_squads.dat`, and its load puts the 20 players back. The squad screen (Filter: Include Reserves; the default
  filter shows the first team only, as in the original) lists all 70 (picture `squad.bmp`). Then 14 days on holiday
  with 70 players, saved again with the part. The same switch then adds one more player through
  `database_add_staff_to_club` 0x53bd10 (he takes extra slot 20) and takes him out through
  `database_remove_staff_from_club` 0x53c190 (the slot is empty again); at 50 the add finds no slot. The switch signs players with no club, and the original takes two of them
  out of the 50 slots at the next load, at 50 as at 75 (48 left of 50). The switch then signs two more.
  The test also checks the numbers: each of the 20 gets a free number from 51 to 99, and none is held twice. In the
  14 days, after the first match the switch moves the best player of the club's side into extra slot 0. The next
  match picks him again (the log of `MATCH_MAN::init`: his staff pointer in the side's player table).
- `tests/smoke/smoke_run.py --same-save` (a new game, and `--save start.sav`), with `--ref-build` the build of main:
  `squad-limit-off` and `locks` equal `normal`, and `normal` equals main's build. `squad-limit-75` differs only by
  `bosman_rules.dat` in a new game (no squad passes 50 in those 14 days), and is equal from a saved game (it keeps its
  own rule). The match check (`--match`) needs `prematch.sav`, which was not at hand: not run.
- Page: `web/test/settings-check.mjs` finds the Patches row "Squad size limit". The early-access states are the
  generic ones of that check.
