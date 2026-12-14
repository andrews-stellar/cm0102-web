# A save of the browser for the PC game without the Bosman Edition

Date 2026-12-14. Original: `cm0102.exe` 3.9.68, virtual addresses. Code: `web/pcsave.js` (Saved games, a save's ⋯
menu, "Download for the PC game (without the Bosman Edition)"; features.js `plain-pc-download`).

**Where the addresses come from.** This container has no `cm0102.exe` and no build of the original's code, so the
function bodies were not disassembled again for this note. Every address below is one that an earlier read of the
code recorded with its instruction addresses: `src/recomp_rt/win/save_parts.c` (0.6.2 slice 13, which wraps these
functions), `src/recomp_rt/win/history_trim.c` (open item 192, the trace of 9 November 2026),
`docs/research/2026-10-17-season-save-part.md` (section 2, the original's reader), `tools/save/savfile.py`. A reviewer
with the original can check each one against its instructions.

## The report

A player downloaded a save from the browser (Bosman Edition 0.8.1) and gave it to someone who loaded it in CM 01/02
3.9.68 without the Bosman patch. Everything worked except the fixtures, the results and Last Match: "No recent matches
have been played".

## 1. The container

| Item | Evidence |
|---|---|
| A header of 0x416ec bytes: version, archive id, count, then 1000 rows of 0x10c bytes (offset, size before the code, name of 260 bytes); the parts after it | `zopen` 0x9326e0 reads it (0x932816..0x9328f3); `zclose` 0x932b00 writes it whole (2026-10-17, section 1) |
| Version 1 and 3 store a part as it is; 2 and 4 code it with the byte run code | 0x93282f..0x93284a; `zread` 0x932c30 decodes, `zwrite` 0x932e10 codes |
| At most 999 parts: a new part is refused when the count is 999 | `cmp edi, 0x3e7` at 0x932a3e (save_parts.c, save_part.c `MAX_PARTS`) |
| `check_saved_game_file` 0x838e10 reads the header only and tests the archive id 0x16 (0x838e97) | 2026-10-17, 2.3 |

## 2. What the Bosman Edition writes that the original does not read

**Merged parts.** Since 0.6.2 `zadd_matching_files` 0x933610 (called with `"*.tmp"` at 0x82f538 and 0x82f56d) is
wrapped: the temporary files of one type (the name with each run of digits as `#`) go into one part named after the
type with `.parts` when the type has two files or more (`fixtures_#.tmp.parts`, `transfers_#.tmp.parts`, `# CONCACAF
Gold Cup_#.tmp.parts`). The part holds `BEPARTS1`, the count (u32), and for each file in name order its name length
(u32), name, size (u32) and bytes (save_parts.c `write_merged`).

**The original's load skips them.** `load_game_data` 0x82a9c0 extracts the temporary files with
`zextract_matching_files` 0x933320 and the pattern `*.tmp` (0x82acbc). Its name test 0x933a00 compares the text after
`*.` with the text after the last dot of the name (0x933a9b..0x933ae8), so `fixtures_#.tmp.parts` (after the last dot:
`parts`) is not extracted. No `fixtures_<year>.tmp` reaches the temp folder.

**And the fixtures are then empty, with no message.** FIXTURE_MANAGER keeps one year in memory and the others in
`CM3_TEMP\fixtures_<year>.tmp`; `set_year` 0x5aa2d0 loads a year with `load_fixtures` 0x5ac3b0, which returns an empty
list when the file is missing (its `fopen` fails and it returns; history_trim.c, part 2). So the results and Last
Match show nothing, and the rest of the game goes on: the report.

**A competition's files.** The files of a named edition of a competition (`2023 CONCACAF Gold Cup_437.tmp`) merge the
same way. A build that does not know merged parts stops its load at the box "Cup..cpp 5246" because those files are
missing (save_parts.c, head comment). The copy splits every merged part, whatever its type, so this is covered too.

**The Bosman Edition's own parts** (`bosman_season.dat`, `bosman_rules.dat`, ...): `zopen` 0x9326e0 opens a part by
its exact name, comparing it with each row (0x93293b..0x932981), and the load extracts only `*.tmp`; so the original
never reads a part whose name it does not ask for (2026-10-17, 2.1 and 2.2; the original itself added a part this
way in a later version, `save_fifa_transfer_rules` 0x8395b0). They are left in the copy: the plain game ignores them,
and the copy still loads in the Bosman Edition with its season and rules.

## 3. The copy

`pcsave.js` `plainSave` on the save's Blob, at download time (the save here is not changed, the game code is not
involved):

1. Read the header (savedit.js `SaveFile.open`: only the header is read; each part is a slice of the stored file).
2. For each part whose name ends in `.parts`: read and decode it, and take its files, checked as the Bosman Edition's
   own load checks them (save_parts.c `extract`): the mark, a name of the part's own type ending in `.tmp` with no
   folder in it, sizes inside the part, no bytes after the last file. A name that is also a part of its own is a
   damaged save. Any failure: no copy, and the reason in Saved games.
3. Write a new header: the same version and archive id, the new count, each row as it was, except that a merged part's
   row becomes one row per file (offset, size, name, the other bytes 0, as `zopen` writes a new row), in its place.
   More than 999 rows: refused (the original never writes such a save).
4. The parts in the file's order, a merged part's files in its place, each coded with the byte run code of 0x932e10
   when the container is version 2 or 4; every other part goes as its stored bytes.

A save with no merged part (a game of one season, a save of 0.6.1 or before) comes back as it is.

## 4. Proofs

- `web/test/pcsave.test.js`: a save written both ways from the same files (merged, and one part a file as
  `RECOMP_SAVE_PARTS=keep` writes it), stored and coded: the copy has the same parts with the same bytes, no merged
  part, the other parts' stored bytes unchanged, the rows in place; `tools/save/savfile.py` reads the copy and the
  keep save the same; damaged parts and 999+ parts refused.
- The same test with real saves (`CM_SAVE_MERGED`, `CM_SAVE_KEEP`: one game saved twice with the same clicks, the
  second with `RECOMP_SAVE_PARTS=keep`; the commands are at the head of the test): every `.tmp` file of the keep save,
  every `fixtures_<year>.tmp` among them, byte for byte in the copy. **Not run here**: this container has no game
  files and no native build. It is for a machine with the test fixtures.
- The original 3.9.68 cannot run in this container (no `cm0102.exe`, no Windows, no Wine set up; the engine tests and
  same-save runs need the native build and the game folder). So no load of the copy in the plain game was made here.
  The load in the plain game is the check for the owner or a tester: load `<save> PC.sav` in 3.9.68, open the club's
  fixtures and Last Match.
- `web/test/review-check.mjs`: the ⋯ item, its copy (a fixtures part a year, no merged part), Download unchanged byte
  for byte, the early-access states.
