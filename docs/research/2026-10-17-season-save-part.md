# The season part of a save (0.6.0 slice 11)

Date 2026-10-17. Original: `clean-3968/cm0102.exe` 3.9.68, virtual addresses. Code: `src/recomp_rt/win/season.c`.

## Result

- A save keeps the start year and `changing_rules` of its game in a new part, `bosman_season.dat`, in the save container.
- The runtime writes the part **only** when the start year is not 2001 or `changing_rules` is on. A base game save (2001/02, changing rules off) has no part, so it is byte for byte the save of 0.5.0.
- A save without the part loads as 2001 with changing rules off. This covers every save of 0.5.0 and earlier.
- A damaged part stops the load with a message box. A save whose part cannot be written makes the save fail with a message box (section 3).
- The original never reads the part (section 2). The runtime adds it on the host side after the original's save returns, and reads it on the host side before the original's load runs (section 3). Neither step touches the game's memory.

## 1. The container

Source file zip.cpp of the original. `tools/save/savfile.py` reads and writes the same format.

| Item | Evidence |
|---|---|
| Header of 0x416ec bytes: word version, word archive id, word count, then 1000 rows of 0x10c bytes (word offset, word size, name of 260 bytes) | read at 0x932816..0x9328f3 (12 bytes, then count rows), written whole by `zclose` 0x932b00 |
| Version 1 and 3 store a part as it is. Version 2 and 4 store it with the byte run code. The reader maps 1 to 3 and 2 to 4 in memory | 0x93282f..0x93284a |
| The byte run code: a byte below 0x81 is one byte, a byte b of 0x81 or more repeats the next byte b - 0x80 times | `zread` 0x932c30, `zwrite` 0x932e10 |
| The size in a row is the size before the code | `zread` stops at the size; `savfile.py` |

## 2. The original skips a part that it does not know

### 2.1 A part opens by its exact name

`zopen` 0x9326e0 (archive path, part name, write flag, archive id, archive type):

- Read mode: it reads the header (0x9328a3..0x9328f8), then compares the name with the name of each row from 0 to count - 1, byte by byte with case (0x93293b..0x932981). With a match it seeks to the row's offset (0x9329b6..0x9329c4). Without one it prints "zopen(): File %s not found" (0x9329e8) and returns 0.
- So each read of the load gets the part it names and never looks at another part.

### 2.2 The load reads named parts and the `*.tmp` parts only

`load_game_data` 0x82a9c0 (cdecl, path of the save; callers 0x81bee7, 0x81c53a, 0x81f360):

- 0x82ac50: `zget_matching_size` 0x933860 with `*.tmp` (string 0xa813ac): the size of the temporary tables, for the free disk check. It counts only the rows whose name matches (0x9339b7 calls the matcher 0x933a00).
- 0x82acbc: `zextract_matching_files` 0x933320 with `*.tmp`: it copies the names of rows 0 to count - 1 (0x93345d..0x9334a5, an empty name for the other rows) and extracts a part only when the matcher 0x933a00 says yes (0x9334c6, 0x9334ce).
- 0x82ad15 and later: `zopen` of named parts, for example `general.dat` (string 0x9c7b84).

The matcher 0x933a00 (pattern, name): an equal string matches (0x933a53..0x933a82). For a pattern `*.` it moves the name pointer to the last `.` of the name (0x933a9b..0x933ac4, `strchr` 0x946540 for a later `.`), then compares the rest of the pattern with the rest of the name, one character at a time, through `toupper` 0x90c2f0 (0x933aca..0x933ae8). A difference returns 0 (0x933a47). So `*.tmp` matches only names that end in `.tmp`. `bosman_season.dat` ends in `.dat`: the load never extracts it and never counts it.

### 2.3 Other readers of a save

- `check_saved_game_file` 0x838e10 calls `zget_archive_id` 0x9331c0 (0x838e8d) and tests the archive id 0x16 (0x838e97). It reads the header only. The new part does not change the archive id.
- The original itself added a part in a later version: `save_fifa_transfer_rules` 0x8395b0 adds a part (name at 0xa82518) with `zopen` in write mode (0x8395fd), and `load_fifa_transfer_rules` 0x839760 reads it by name. An older save without that part loads. This is the same pattern.

### 2.4 A run with the 0.5.0 build

The 0.5.0 build (`wt-ref-0.5.0/build/cm0102_recomp`) loaded a save of a 2010/11 game with the part (made by `tests/seasons/season_core_run.py --keep`). It showed the first news screen on day 204 of 2010, played 3 days on holiday and saved (result 1, exit code 0). Its new save has no part: 0.5.0 does not write it, so that save later loads in 0.6.0 as a 2001/02 game with 2010 dates. The game date comes from the save, so the 0.5.0 build plays the 2010 calendar with the year sites at 2001. The original (the Windows program) was not run; for it the result follows from 2.1 to 2.3.

## 3. The writer and the reader in the runtime

### 3.1 Which writer

`save_game` 0x82e430 (cdecl: path, flags; callers 0x7617d8 Auto Save, 0x76276a, 0x827b71; the test saves of `testrun.c` call it too):

- With the option bit 0x20000000 of the game options (`[0xae3138] + 4`, tests at 0x82e586 and 0x82f5bd) the save writes `temp_save_file` with the path's folder and ending (string 0xa81cf4, made at 0x82e5cb..0x82e5de). Without the bit it writes the path itself (0x82e5e8..0x82e60e).
- It deletes an old file of that name first (0x82e61c, 0x82e62d), so each save makes a new container.
- It adds the parts with `zopen` in write mode (for example `general.dat` at 0x82e77e) and `zadd_matching_files` 0x933610 (0x82f56d). The last part is the transfer rules part of 0x8395b0 (0x82f5b0).
- With the bit, it deletes the old save (0x82f5e3) and renames the temporary file to the path (0x82f684, `rename` 0x945ba4).
- It returns 1 at 0x82f6af. Every failure returns 0 (for example 0x82e579, 0x82f703).

The rename in `files.c` (MoveFileA) happens only with the bit, so a hook there would miss the saves without it. The runtime therefore wraps 0x82e430 (`RT_WRAP` in `season.c`). When the original returns 1, the file at the path is whole. The wrap then:

1. opens the file on the host (`win_existing_file` in `files.c`: the user folder or the save folder, as the game's own write),
2. checks the header: version 1 to 4, a count below 999 for a new row (the limit of `zopen`, 0x932a3e),
3. writes the part at the end of the file (with the byte run code for version 2 and 4),
4. writes the row (offset, size 16, name, the other bytes 0): a new row at row `count`, or the row of the part when the file has one already (then the row points to the new bytes),
5. for a new row, writes count + 1.

The order keeps the file whole: if a write stops before step 5, the file is the old save without the part. These steps do not change the game's memory, heap or stack.

**Since 0.6.1 (item 10) the part goes in before the delete and the rename.** In 0.6.0 the wrap added the part after the original returned, so after the old save was deleted (0x82f5e3) and the temporary file had its name (0x82f684). A program that stopped in that step (on Linux the 4-byte overrun of items 4 and 10 made glibc stop it in `free()`) left only a save of renamed records without its part, and its load stopped at the box "index.cpp 5809". The player's autosave of July 2002 is such a file: 154 parts, the last part `fifa_transfer_rules.zip` ends at the last byte, no row of the part. Now the runtime also wraps `save_fifa_transfer_rules` 0x8395b0 (one caller, 0x82f5b0). Its argument is the archive, whose start is the name of its file (the name that the rename at 0x82f684 moves). After that last part is written, the wrap adds the season part to that file with the steps above: with the bit it is `temp_save_file.sav`, before the old save is deleted; without the bit it is the save itself. The wrap of 0x82e430 then adds the part only when this did not happen. A program that stops while the part goes in now leaves the old save whole. `tests/seasons/save_crash_run.py` proves it with the test switch `RECOMP_TEST_PART_CRASH`, which stops the program in `add_part`.

A save of renamed records without its part (a file that 0.6.0 left) is refused at the load before the original runs, with the box "This save is incomplete. Load an earlier save." The check (`season_load_check.c`) reads `club_comp.dat` and `nation_comp.dat` and counts the competition key ids that `set_key_ids` 0x601a40 would report (`cmp [id], edi` at 0x6043ac..0x60ba80, the `report` column of `key_ids_table.c`) with no record of their names. It acts only when the names are English: a save keeps the language of its names as the last 4 bytes of `index.dat` (0x531488, read at 0x52894b), and in another language `set_key_ids` matches the names of `eng.lng`.

**Since 15 December 2026 the refusal needs a mark of the Bosman Edition.** A save of CM 01/02 3.9.68 without the Bosman Edition never has the part, and a database of other names (an update patch or an edited database: "FA Premier League" for "English Premier Division") lacks key names too. Such a save was refused as incomplete, though it is whole (a player's upload, 15 December 2026). Now the load refuses a save without the part that lacks a key name only when the save shows that the Bosman Edition wrote it (`season_save_bosman_marked`, `season_load_check.c`):

1. The file is `temp_save_file.sav`: the save renames it to the save's name only at its end (0x82f684), so the file is a save that did not end. Since 0.6.1 a crash while the part goes in leaves exactly this file.
2. A part that only the Bosman Edition writes: `bosman_*.dat`, or a merged part `*.parts` (0.6.2 slice 13).
3. A part named after a missing key name, `<name>_<record id>.tmp`. Each save writes every competition's file under the long name its record has then (Cup 0x5210fe..0x521162, League 0x6891ce..0x68923a). Nothing deletes one during a game, and a new game (0x90cd50, its step 1) and a load (0x82ac45) first delete every `*.tmp` of CM3_TEMP. So such a part is the file of a record that had the key name earlier in this game and lost it. Only `season_change_rename` renames a record in a game. That the original never renames one is an inference: no rename is known, but the original's code was not searched for every write to record +4. The 0.6.0 autosave of July 2002 was a 2001 game, renamed at the season change after earlier saves, so it has those files.

A save with none of the marks loads: the runtime reads it as a 2001 game with changing rules off, as any save without the part. A key id at -1 would stop that load later: with the English Premier Division renamed "FA Premier League", the original shows "index.cpp 5809" for each missing name and then, while the load builds the English league, "eng_prm..cpp 84" (0x573574), and the load does not end (a plain save made from start.sav, `tests/seasons/plain_renamed_run.py`). So each missing key name goes to the save's record that has the record id (+0) of that name's record in the game folder's 3.9.68 data (`Data/club_comp.dat`, `Data/nation_comp.dat`, the same file), as a name in the data (`season_key_comps_map`, `season_change_keep_data_name`). The key match, the wrap of `match_club_comp_key_id` 0x60efd0, then sees the key name for that record, as it does for a record that the season code renamed. The record keeps its own name on every screen, and the next save writes the season part with that name, so later loads find it. A key name with no such record, or whose record has a key name of its own, keeps the original's box. The run: no box, 40 days through the first rounds of the renamed league to a save that keeps "FA Premier League", and that save loads again with no box. A 0.6.0 save that was renamed at its new game and cut at its first save, with no earlier save, has no mark and loads like that too: that case cannot be told apart from a save of another database. Tests: `season_load_marks` (ctest, no cm0102.exe), `tests/seasons/save_crash_run.py` steps 5 and 6, `tests/seasons/plain_renamed_run.py`.

A player's save of 15 December 2026 (sent from Help, read in a scratch folder and deleted the same day) was of a modern updated database: game date 2039, 580 competition records against the 452 of the 3.9.68 data, nation_comp.dat of 146 records against 19, 372 changed competition names. Its club comps keep the 3.9.68 record ids, but its nation comps are renumbered (record id 450, Copa America in the data, is its UEFA European Championship), so a record takes a key name only with the same continent (+0x59) and nation (+0x5d) too (review C165). On it the map gives 186 key names and leaves 6 key ids of nation tournaments. The save also lacks key names of the other key tables of `set_key_ids` (clubs, `match_club_key_id` 0x616e73, and the like): the load shows 127 boxes "index.cpp 5809" and then the fatal box "discipline..cpp 296" (0x555c66). The original's own load (`RECOMP_SEASON_CODE=off`) of it shows 171 such boxes and then the fatal box "index.cpp 2505" (0x6076e9). So the 3.9.68 program with its own Data does not load that save at all: it needs the changed program its database was made for.

**A save of a database too different from this game's is refused with one message (the owner's decisions of 15 December 2026, review C166).** For a save with no season part and no mark, after the map of the competitions, `key_comps_check` (season.c) reads the names (+4) of `colour.dat` (0x3a a record), `nation.dat` (0x122), `continent.dat` (0xc6, 26 bytes of name), `staff_comp.dat` (0x65) and `club.dat` (0x245), and `season_key_ids_missing` counts the reported key ids of every chain of `set_key_ids` (colours, nations, competitions, continents, staff comps, clubs: `key_ids_table.c`) that no record sets. With 20 or more (`season_key_refuse`), the load shows "This save's database is too different from this game's to load it." and fails before any code of the original runs, so no box "index.cpp 5809" comes. The page then says "Its database is too different from this game's: load it in the program it was made with." (`loader.js`, `endtext.js`; `web/test/end-check.mjs`). With 1 to 19 the load goes on as on main: the original's box for each, then the game. A marked save is not checked this way: it loads as before.

The threshold, from the databases players use with this game: all 13 data updates of the site's library that were measured (October 2003 Sawczuk, September 2005 Helvete, November 2007, September 2010 ODB, September 2012, October 2015, October 2018, November 2020, October 2023, Winter 2025, October 2026, and the originals 3.9.60 and 3.9.68) lack 0 key ids of the 3.9.68 program, before and after the map: the forum's updates keep every key name the program needs. A hand edit in the editor renames one or a few. The player's save of 15 December 2026 (a 23/24 database whose names a patcher, Nick's Patcher, changed in the program as well) lacks 127 after the map. 20 is well above a hand edit and well below that. Tests: `season_load_marks` (the threshold cases), `tests/seasons/plain_renamed_run.py --clubs 19` (19 key clubs renamed: 19 boxes, then the game plays as on main) and `--clubs 20` (refused with the one message, no box 5809).

**The check runs once per revision of a save (the owner's request, 15 December 2026).** It reads five tables (club.dat about 8 MB) besides the competitions. `save_last.c` asks at each build of Restore Last Saved Game (a pure read of the newest save), again at the click, and `load_game` asks at the load. So `key_comps_check` keeps the result of `key_check_compute` per revision of the file (`season_key_cache_find` and `_put`, season_load_check.c: the path, the size, the time of the last change in seconds and nanoseconds, and the inode; 32 entries, the one used longest ago goes). A file written again (a save, or the browser's store writing it back) is a new revision and is read again. The entry keeps the verdict, the counts (key competition ids missing before the map, key ids of every table still missing after it) and the map. Giving the map's names to the game (`season_change_keep_data_name`) is the load's own step, done at each load from the kept map, never kept itself. The log says `recomp: key check of <save>: its tables are read` at each real read. Tests: `season_load_marks` (the cache cases), `plain_renamed_run.py` (the tables of plain.sav are read once in a run: the start screen's builds and the load).

When a step fails, the file stays a whole save without the part, which would load as a 2001/02 game. The wrap then shows a message box of the game (0x5e8290, texts in runtime memory) with plain words ("The game could not write its season ... Do not use this save ...") and returns 0, the result of a failed save. The box is the only change to the game in this case.

### 3.2 The reader

The runtime wraps `load_game_data` 0x82a9c0. Before the original runs, it reads the header and the rows of the file on the host side, finds the row named `bosman_season.dat`, decodes the part and sets the start year and changing rules. Without the row it sets 2001 and off. The load needs the start year at once: it builds the league table from the game year at 0x82b845 (`key_nation_build_table` 0x667150), and the year sites of `tools/recomp/seasons.py` read the start year. Rules of the reader:

- A file that is not a container (a bad header, rows that cannot be read) has no part for the runtime: the original's load then reports the file itself.
- A part of any version from 1 on is read when its length is at least 16 and not larger than its size. A later version keeps the first four fields (section 4), so this version reads the year and changing rules of a later save.
- A part is damaged when: its size is below 16 or above 64 MiB (1 MiB up to 0.6.1; a limit that only stops a damaged row from asking for gigabytes; version 1 has 16 bytes), its bytes end early or do not decode, its version is 0, its length is below 16 or larger than its size, the year is outside 2001 to 32767 (2001 to 2099 up to 0.6.1; 0.6.2 has no year limit, 32767 is the largest year of the game date), or changing rules is not 0 or 1.
- A damaged part stops the load before the original runs. The wrap shows a message box of the game: "This saved game cannot be loaded. Its season data is damaged, or it comes from a newer version of the Bosman Edition." Then it returns 0. The original's callers treat 0 as a failed load: the load list call at 0x81c53a shows its own box "Setup..cpp 1044" (from 0x81c668) and the game ends, as for any failed load in the original. A test run showed both boxes and the end (code 255).
- A load that fails in the original sets the values of a new game again.

### 3.3 New game and end of game

- `create_game` 0x828110 (callers 0x81e712, 0x81ebf4, 0x82790b): the wrap sets the values of the new game: the start year of the last `season_set_new_game` (2001 before any call, or `RECOMP_START_SEASON`) and changing rules from that call or from the option `changing_rules`.
- `free_game_data` 0x82ff40: the wrap sets the start year of the next new game and changing rules off before the original runs. The original then sets the game date to 1 January of that year (0x8304ef..0x8304fe, the year constant at 0x8304f1 is a year site). The start screen sets the same date at 0x81b938 (year constant at 0x81b93c).
- `season_set_new_game` on the start screen also sets the game date to 1 January of the new year through `Date::set` 0x54a130, because the league table of the new game takes its season from that year (0x81cf37 in `setup_start_new_game` 0x81ce00). It calls the original only when the year changes, so a base game start never calls it.

## 4. Format, version 1

Little endian, 16 bytes, stored in the container like any part.

| Offset | Size | Field |
|---|---|---|
| +0 | 4 | format version: 1 |
| +4 | 4 | length of the part in bytes: 16 |
| +8 | 4 | start year, 2001 to 32767 (a new game starts by 2099, a date jump by 2300) |
| +12 | 4 | changing rules: 0 off, 1 on |

Rules for later slices:

- A new field goes after the last field. The length grows. The version grows by 1. No field changes its meaning or its place.
- A reader reads the fields it knows that lie inside the length. A field outside the length takes its old meaning (the value of a game before that field). It ignores bytes after the fields it knows. A newer version is not a reason to refuse a part.
- A later field must not need more than 1 MiB, or the reader limit must grow with it.
- The part is written only when the game is not the base game. A field that a base game needs must not force the part into a base game save.

## 5. Checks

- `tests/seasons/season_core_run.py`: a base game save has no part; with changing rules on the part holds 2001 and 1; a 2010 game's part holds 2010 and 1, or 2010 and 0 with changing rules off; each 2010 save loads in a new folder with the year 2010 and saves the same part again; a part of version 2 with 24 bytes loads; a part with the year 1999 is refused with the box.
- `tests/smoke/smoke_run.py --same-save` against the 0.5.0 build: equal saves for start.sav, prematch.sav, Yeovil and a new base game. The run `rules-on` of a new game must have this part and differs only in it.
- The failure path of the writer (3.1) has no automatic test: a test cannot make the write fail without a test switch.

## 6. Unknowns

- What the option bit 0x20000000 is called in the game's options screen, and its default. It does not change this design.
- How the year sites at 2001 change a 2010 game that the 0.5.0 build plays on for a long time (2.4).
