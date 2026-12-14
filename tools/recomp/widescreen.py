"""Screen size constants of the original that become run-time values, for widescreen mode.

The original draws at 800x600 and writes the size as constants in some instructions. Each entry names
the address of one instruction, the constant it holds and the C expression that replaces it. The runtime
sets rt_screen_w and rt_screen_h (rt.c: 800x600 by default, main.c: from the settings file).

Only constants that do not go into the area or widget create functions are here: the runtime scales
those coordinates when it creates the area or widget (src/recomp_rt/win/display.c). The evidence for
each address is in docs/research/2026-10-14-widescreen-inventory.md.
"""

W = "rt_screen_w"
H = "rt_screen_h"
W1 = "(rt_screen_w - 1u)"
H1 = "(rt_screen_h - 1u)"

# address: (constant in the original, C expression)
PATCHES = {
    # Area init 0x402ac0: x2 and y2 are clamped to 799 and 599.
    0x402B7C: (799, W1), 0x402B84: (799, W1), 0x402B8D: (599, H1),
    # Popup placement 0x403760: the popup opens below its widget if it ends above y 600.
    0x40384B: (600, H), 0x403922: (600, H), 0x4039B5: (600, H),
    # Area scroll and drag limits 0x403a70.
    0x403B00: (799, W1), 0x403B64: (799, W1), 0x403BDC: (599, H1), 0x403C40: (599, H1),
    # Full-screen clear and flip before a progress bar 0x55f2c0.
    0x55F2CA: (599, H1), 0x55F2CF: (799, W1), 0x55F2E7: (599, H1), 0x55F2EC: (799, W1),
    # Screen draw 0x55f300: the plain background, the clear, the fade and the flip of the whole screen.
    0x55F38D: (599, H1), 0x55F392: (799, W1), 0x55F56B: (599, H1), 0x55F570: (799, W1),
    0x55F58D: (599, H1), 0x55F592: (799, W1), 0x55F5EB: (599, H1), 0x55F5F0: (799, W1),
    # Widget drag 0x561210: clamped to the screen.
    0x5612A0: (799, W1), 0x5612A8: (799, W1), 0x5612C9: (599, H1), 0x5612D1: (599, H1),
    # Display init calls 0x5e2620(800, 600, ...): start-up and the two settings changes. The network path's
    # calls (0x8aeed3..0x8aef00) are in the address lookup 0x8aee20, which net.c replaces (0.7.0 slice 2).
    0x5D79ED: (600, H), 0x5D79F2: (800, W),
    0x5D8645: (600, H), 0x5D864A: (800, W), 0x5D8685: (600, H), 0x5D868A: (800, W),
    # Outline draw 0x5e7840: the span list starts at x 800, and the lock covers the whole screen.
    0x5E78BA: (800, W), 0x5E78E2: (800, W), 0x5E78EA: (600, H),
    # Error box 0x5e8290: centred in a screen 800 wide. Its y values follow in BOX_Y.
    0x5E8309: (800, W),
    # Widget init 0x5ee150: x2 and y2 are clamped to 799 and 599.
    0x5EE1F5: (799, W1), 0x5EE20A: (599, H1),
    # Tactics input 0x89f710: the nearest position to a drop, by distance in screen pixels, starts at
    # 800 and counts only if it ends below 800.
    0x8A20F8: (800, W), 0x8A21E2: (800, W), 0x8A260F: (800, W), 0x8A26F6: (800, W),
}

# The message box 0x5e8290 keeps its classic size, and its x values are screen pixels already (the width of
# its text, centred by 0x5E8309). Its y values are classic rows: the box at 242..357 is centred on 600 rows.
# Each y constant gets (rt_screen_h - 600) / 2 more rows, so the box is centred on any screen (0.4.0 slice
# 10). In classic mode the values do not change. The constants: the save and the restore of the pixels under
# the box (0x5e3dd0, 0x5e3fd0), the box and its title bar (0x5e5df0), the title and the text (0x5e6d80), the
# Ok and the second button (0x5e5df0, 0x5e6d80, their rects at [esp+0x14] and [esp+0x1c]), the flips
# (0x5e2eb0) and the mouse tests of the two buttons.
DY = "(rt_screen_h - 600u) / 2u"
BOX_Y = {
    0x5E832C: 0x13E, 0x5E8337: 0x156,                       # the second button: y1, y2
    0x5E8374: 0x165, 0x5E837A: 0xF2,                        # save the pixels under the box
    0x5E83AD: 0x165, 0x5E83B3: 0xF2,                        # the box
    0x5E83D0: 0x108, 0x5E83D9: 0xF4,                        # the title bar
    0x5E83FD: 0x108, 0x5E8406: 0xF4,                        # the title
    0x5E842F: 0x13B, 0x5E8438: 0x10A,                       # the text
    0x5E846F: 0x156, 0x5E8475: 0x13E, 0x5E8495: 0x158, 0x5E849E: 0x140,    # Ok, pressed
    0x5E84B3: 0x156, 0x5E84B9: 0x13E, 0x5E84D7: 0x156, 0x5E84DD: 0x13E,    # Ok
    0x5E85C4: 0x165, 0x5E85CA: 0xF2,                        # flip
    0x5E85F6: 0x13E, 0x5E8605: 0x156,                       # mouse over Ok
    0x5E86D3: 0x13E, 0x5E86E2: 0x156, 0x5E86FC: 0x13E, 0x5E870B: 0x156,    # mouse down and up on Ok
    0x5E882A: 0xF2,                                         # restore the pixels under the box
    0x5E8835: 0x165, 0x5E883B: 0xF2,                        # flip
}
PATCHES.update({a: (v, f"({v:#x}u + {DY})") for a, v in BOX_Y.items()})

# Instructions whose whole translation is replaced: address: (the instruction in the original, C code).
# The circle plot 0x5e7aa0 finds the pixel of row y as y * 25 * 32 (lea, lea, shl 5): a row of 800 pixels.
# The replacement makes it y * rt_screen_w. The next instruction (add or sub) sets the flags again.
ROW = "eax = (uint32_t)((int32_t)eax / 25 * (int32_t)rt_screen_w);"
INSNS = {a: ("shl eax, 5", ROW) for a in (
    0x5E7B7D, 0x5E7BE5, 0x5E7C42, 0x5E7CB8, 0x5E7D73, 0x5E7DE2, 0x5E7E44, 0x5E7EBB)}

# Calls of the text width function 0x5e5ad0 that must get the width in screen pixels. Every other call
# (screen code that lays out widgets in classic coordinates) gets the width in classic pixels, so that
# a widget placed after a text, or sized to it, keeps its place on the text once the runtime scales
# the coordinates (src/recomp_rt/win/display.c, text_width). These calls compare the width with
# a rect on the screen, or draw:
TRUE_WIDTH = {
    0x561E60,                                   # text entry 0x5617c0: does the text fit the widget
    0x5E6F5F, 0x5E7205, 0x5E722A,               # text draw 0x5e6d80: wrap and align in the box
    0x5E82DE,                                   # error box 0x5e8290: box width (not scaled)
    0x5EE26F, 0x5EE281,                         # widget init 0x5ee150: popup width
    # comp_text 0x4aeaf0 (news text and its name buttons): left as it is for the clickable names work.
    0x4AEB54, 0x4AEDEF, 0x4AF16F, 0x4AF58B, 0x4AF66F,
}

# The attribute groups (#43) replace constants of the player profile build in the same way.
from attribute_groups import PATCHES as GROUP_PATCHES  # noqa: E402

PATCHES.update(GROUP_PATCHES)

# The season core (0.6.0 slice 11) replaces year constants in the same way.
from seasons import INSNS as SEASON_INSNS, PATCHES as SEASON_PATCHES  # noqa: E402

assert not set(SEASON_PATCHES) & set(PATCHES)
PATCHES.update(SEASON_PATCHES)

# The reserve of blank staff rows (0.6.0, every league with an Update Team database) in the same way.
from staff_reserve import PATCHES as RESERVE_PATCHES  # noqa: E402

assert not set(RESERVE_PATCHES) & set(PATCHES)
PATCHES.update(RESERVE_PATCHES)

# The knockout slot of the Champions League (0.6.0 slice 22) in the same way.
from uefa import PATCHES as UEFA_PATCHES  # noqa: E402

assert not set(UEFA_PATCHES) & set(PATCHES)
PATCHES.update(UEFA_PATCHES)

# The game list of 50 games (0.7.0 slice 4a) in the same way.
from game_list import PATCHES as GAME_LIST_PATCHES  # noqa: E402

assert not set(GAME_LIST_PATCHES) & set(PATCHES)
PATCHES.update(GAME_LIST_PATCHES)

# Bigger text (0.8.0 slice 18, text_size.py): the font engine sizes, baselines and line heights.
from text_size import PATCHES as TEXT_SIZE_PATCHES  # noqa: E402

assert not set(TEXT_SIZE_PATCHES) & set(PATCHES)
PATCHES.update(TEXT_SIZE_PATCHES)

# The squad list in three columns (0.8.0 slice 18, squad_columns.py): the edge of the second half.
from squad_columns import PATCHES as SQUAD_PATCHES  # noqa: E402

assert not set(SQUAD_PATCHES) & set(PATCHES)
PATCHES.update(SQUAD_PATCHES)

# Not a screen size: a fix for an endless loop (0.4.0 slice 12, custom data sets). euro.cfg is read by 0x9059e0
# (docs/research/2026-10-16-update-team-databases.md). When a line of it is not a "*" header (after a header
# that names an unknown nation, or a file that does not match the database), the original tests the same line
# again for ever: 0x905a45 cmp [0xde1f64], '*' / 0x905a4c jne 0x905c21 / 0x905c21 test eax, eax / jne 0x905a45.
# The fix reads the next line first (the read call 0x90cba0 of 0x905a35: file in edi, buffer 0xde1f64, cdecl)
# and goes on at 0x905c21 with its result, so the loop ends at the next header or at the end of the file.
# A file that the loop reads without this case, such as the official data, takes the same path as before.
INSNS[0x905A4C] = ("jne 0x905c21",
    "if (!cc_e(F)) { esp -= 4; W32(esp, 0xde1f64u); esp -= 4; W32(esp, edi); esp -= 4; W32(esp, 0x905a52u); "
    "SYNC(); f_0090cba0(); LOAD(); RT_AFTER_CALL(); esp += 8; goto L_905c21; }")

# The full player search option (0.5.0 slice 5, #57; docs/research/2026-10-16-crash-fixes.md, 1c). The player
# search list builder 0x7afa70 tests whether the manager knows a player: score of 0x5407e0 of 4000 or more
# (jge 0x7afcee at 0x7afc4b), a scout report, or the same region and one of 0x544520, 0x544590, 0x76d9b0.
# Changing the jge to a jmp lists every player. That skips 0x544520 and 0x544590, which write a
# cached byte of the club (0x540a50), so on and off could leave different club bytes (Q152). Here the jge and
# every call stay. Only the three places where the original rejects a player accept him when the option is on:
# no region object (je 0x7afe6b at 0x7afc8d), another region (jne 0x7afe6b at 0x7afc9d), and all four tests
# false (je 0x7afcf3 at 0x7afcdf, where ebx stays 0). Accept = go to 0x7afcee (ebx = 1). The screen keeps the
# count of the list in 16 bits, so rt_full_player_search(ebp) is 0 once the list (count at ebp+0x1f6) holds
# 32767 players. The option is read at run time (playersearch.c). esi is the player under test: the extra players
# are marked, so that the search does not run their daily fitness update (playersearch.c, 0.6.1).
_FPS = "if (%s) { if (rt_full_player_search(ebp, esi)) goto L_7afcee; goto L_7afe6b; }"
INSNS[0x7AFC8D] = ("je 0x7afe6b", _FPS % "cc_e(F)")
INSNS[0x7AFC9D] = ("jne 0x7afe6b", _FPS % "!cc_e(F)")
INSNS[0x7AFCDF] = ("je 0x7afcf3", "if (cc_e(F)) { if (rt_full_player_search(ebp, esi)) ebx = 1; goto L_7afcf3; }")
# The limit (forum report of 2026-10-21, playersearch.c). The screen counts the players it shows in 16 bits, and
# known players and scout lists still join after the extra ones stop, so a full list went above 32767 and the
# screen said "1 player found (N filtered out)". The builder's reset of the list (0x7afbb3) resets the record of
# extra rows, a known player that comes when the list is full takes the row of the last extra player (0x7afdda
# reads the row, 0x7afe5e keeps the count), a player that does not join clears the pending extra (0x7afe6b),
# and 0x7af160 passes at most 32767 players to the screen list (ebx at 0x7af467). Each one acts only with the
# option on: with it off the slot is the count, nothing is replaced and ebx stays.
INSNS[0x7AFBB3] = ("mov dword ptr [ebp + 0x1f6], esi", "W32(ebp + 0x1f6u, esi); rt_full_player_search_reset();")
INSNS[0x7AFDDA] = ("mov eax, dword ptr [ebp + 0x1f6]", "eax = rt_full_player_search_slot(ebp);")
INSNS[0x7AFE5E] = ("mov eax, dword ptr [ebp + 0x1f6]", "eax = R32(ebp + 0x1f6u) - rt_full_player_search_replaced();")
INSNS[0x7AFE6B] = ("mov ebx, dword ptr [esp + 0x14]", "rt_full_player_search_skip(); ebx = R32(esp + 0x14u);")
INSNS[0x7AF467] = ("mov eax, dword ptr [esp + 0x22c]", "ebx = rt_full_player_search_shown(ebx); eax = R32(esp + 0x22cu);")

# The season core (0.6.0 slice 11): whole instructions of the year sites (seasons.py).
assert not set(SEASON_INSNS) & set(INSNS) and not set(SEASON_PATCHES) & set(SEASON_INSNS)
INSNS.update(SEASON_INSNS)

# League sizes (0.6.0 slice 18): the club count stores of create_table (league_sizes.py).
from league_sizes import INSNS as SIZE_INSNS, PATCHES as SIZE_PATCHES  # noqa: E402

assert not set(SIZE_INSNS) & (set(INSNS) | set(PATCHES)) and not set(SIZE_PATCHES) & (set(PATCHES) | set(SIZE_INSNS))
INSNS.update(SIZE_INSNS)
PATCHES.update(SIZE_PATCHES)

# Italy at its real league sizes (0.7.2 slice 9): the fixed counts of the Italian classes (league_sizes_ita.py).
from league_sizes_ita import INSNS as ITA_SIZE_INSNS  # noqa: E402

assert not set(ITA_SIZE_INSNS) & (set(INSNS) | set(PATCHES))
INSNS.update(ITA_SIZE_INSNS)

# Load every player (0.8.0 slice 9): the trim of the staff table and the spare rows of the load (load_all.py).
from load_all import INSNS as LOAD_ALL_INSNS  # noqa: E402

assert not set(LOAD_ALL_INSNS) & (set(INSNS) | set(PATCHES))
INSNS.update(LOAD_ALL_INSNS)

# New divisions (0.6.0 slice 20): the club count of the 3. Liga in the German Regional object (new_divisions.py).
from new_divisions import INSNS as DIVISION_INSNS, PATCHES as DIVISION_PATCHES  # noqa: E402

assert not set(DIVISION_INSNS) & (set(INSNS) | set(PATCHES)) and not set(DIVISION_PATCHES) & (set(PATCHES) | set(INSNS))
INSNS.update(DIVISION_INSNS)
PATCHES.update(DIVISION_PATCHES)

# The Turkish Category B in three groups with Summer 2002: the group sizes of TurSecondB (tur_groups.py).
from tur_groups import INSNS as TUR_INSNS, PATCHES as TUR_PATCHES  # noqa: E402

assert not set(TUR_INSNS) & (set(INSNS) | set(PATCHES)) and not set(TUR_PATCHES) & (set(PATCHES) | set(INSNS))
INSNS.update(TUR_INSNS)
PATCHES.update(TUR_PATCHES)

# The constants of the Argentine Primera that follow its count (0.7.2 league sizes, slice 15; arg_prm.py).
from arg_prm import PATCHES as ARG_PATCHES  # noqa: E402

assert not set(ARG_PATCHES) & (set(PATCHES) | set(INSNS))
PATCHES.update(ARG_PATCHES)
# The Ekstraklasa in one table (pol_first.py, GitHub issue 92): the club slot counts of PolFirst.
from pol_first import PATCHES as POL_PATCHES  # noqa: E402

assert not set(POL_PATCHES) & (set(PATCHES) | set(INSNS))
PATCHES.update(POL_PATCHES)

# The fixed 25th club of the Argentine second division (0.7.2 league sizes, slice 16; arg_second.py).
from arg_second import PATCHES as ARG_SECOND_PATCHES  # noqa: E402

assert not set(ARG_SECOND_PATCHES) & (set(PATCHES) | set(INSNS))
PATCHES.update(ARG_SECOND_PATCHES)

# A fix for the error box league_stage.cpp 533 of a league load (league_load.py): a row array of 0 bytes.
from league_load import INSNS as LOAD_INSNS  # noqa: E402

assert not set(LOAD_INSNS) & (set(INSNS) | set(PATCHES))
INSNS.update(LOAD_INSNS)

# A fix for the error box discipline..cpp 1149 of a ban release (discipline_ban.py): a lost nation index entry.
from discipline_ban import INSNS as BAN_INSNS  # noqa: E402

assert not set(BAN_INSNS) & (set(INSNS) | set(PATCHES))
INSNS.update(BAN_INSNS)
# Squad numbers 1 to 99 (squad_numbers.py, GitHub issue 140).
from squad_numbers import INSNS as SQUAD_NUMBER_INSNS  # noqa: E402

assert not set(SQUAD_NUMBER_INSNS) & (set(INSNS) | set(PATCHES))
INSNS.update(SQUAD_NUMBER_INSNS)
# Squad size limit: the extra squad slots of a human's club (squad_size.py, RULE_SQUAD_LIMIT).
from squad_size import INSNS as SQUAD_SIZE_INSNS, PATCHES as SQUAD_SIZE_PATCHES  # noqa: E402

assert not set(SQUAD_SIZE_INSNS) & (set(INSNS) | set(PATCHES)) and not set(SQUAD_SIZE_PATCHES) & (set(PATCHES) | set(INSNS))
INSNS.update(SQUAD_SIZE_INSNS)
PATCHES.update(SQUAD_SIZE_PATCHES)
# The OFC Champions League at a load after Australia's move to Asia (oceania_entry.py).
from oceania_entry import INSNS as OCEANIA_INSNS  # noqa: E402

assert not set(OCEANIA_INSNS) & (set(INSNS) | set(PATCHES))
INSNS.update(OCEANIA_INSNS)

# Saves above 2 GB (0.6.0): unsigned file positions in ftell and the seek of a save part (save_size.py).
from save_size import INSNS as SAVE_SIZE_INSNS  # noqa: E402

assert not set(SAVE_SIZE_INSNS) & (set(INSNS) | set(PATCHES))
INSNS.update(SAVE_SIZE_INSNS)

# Faults of the original that long games reach (0.6.2 slice 11, original_faults.py): national managers, money above
# 2,147,483,647, the human manager's age, Olympic squads (open item 102), the Australian NSL stages (open item 128),
# the holiday settings for offers (open item 132) and the senior call-ups of players abroad (open item 143).
from original_faults import INSNS as ORIGINAL_FAULT_INSNS  # noqa: E402

assert not set(ORIGINAL_FAULT_INSNS) & (set(INSNS) | set(PATCHES))
INSNS.update(ORIGINAL_FAULT_INSNS)

# Reads of the original that depend on where memory lies (0.6.2 open item 138b, layout_reads.py): the captain's scale,
# the match players' unset fields, a local of the daily staff update, the simulated fixtures' flags, the database
# loans' morale, the place masks of a national squad, the new officials' ids, the missed-training records, the new
# slots of the contract table, a new contract, the training schedules and the fitness incident records.
from layout_reads import INSNS as LAYOUT_INSNS  # noqa: E402

assert not set(LAYOUT_INSNS) & (set(INSNS) | set(PATCHES))
INSNS.update(LAYOUT_INSNS)

# International caps above 255 (0.6.2 slice 12) in the same way.
from caps_wide import INSNS as CAPS_INSNS  # noqa: E402

assert not set(CAPS_INSNS) & (set(INSNS) | set(PATCHES))
INSNS.update(CAPS_INSNS)

# A weather postponement keeps the match day's place in its fixture list (0.6.2 item 84) in the same way.
from match_day import INSNS as MATCH_DAY_INSNS  # noqa: E402

assert not set(MATCH_DAY_INSNS) & (set(INSNS) | set(PATCHES))
INSNS.update(MATCH_DAY_INSNS)

# The test switch RECOMP_TEST_MARKET_WEEKLY (open item 193) in the same way.
from market_weekly import INSNS as MARKET_WEEKLY_INSNS  # noqa: E402

assert not set(MARKET_WEEKLY_INSNS) & (set(INSNS) | set(PATCHES))
INSNS.update(MARKET_WEEKLY_INSNS)

# Network screens in widescreen mode: classic coordinates on the network (0.7.0 item 212).
from net_scale import INSNS as NET_SCALE_INSNS  # noqa: E402

assert not set(NET_SCALE_INSNS) & (set(INSNS) | set(PATCHES))
INSNS.update(NET_SCALE_INSNS)

# The dates of a season database's player_setup.cfg in a season game (open item 229).
from player_setup import INSNS as PLAYER_SETUP_INSNS  # noqa: E402

assert not set(PLAYER_SETUP_INSNS) & (set(INSNS) | set(PATCHES))
INSNS.update(PLAYER_SETUP_INSNS)

# Referee ranges outside the officials table (referees.py): the picker takes the whole table.
from referees import INSNS as REFEREE_INSNS  # noqa: E402

assert not set(REFEREE_INSNS) & (set(INSNS) | set(PATCHES))
INSNS.update(REFEREE_INSNS)

# The search code School lists wonderkids only with the option school_wonderkids (school_search.py).
from school_search import INSNS as SCHOOL_INSNS  # noqa: E402

assert not set(SCHOOL_INSNS) & (set(INSNS) | set(PATCHES))
INSNS.update(SCHOOL_INSNS)
# A human manager's own attributes on his profile with the option manager_attributes (manager_attributes.py).
from manager_attributes import INSNS as MANAGER_ATTRIBUTE_INSNS  # noqa: E402

assert not set(MANAGER_ATTRIBUTE_INSNS) & (set(INSNS) | set(PATCHES))
INSNS.update(MANAGER_ATTRIBUTE_INSNS)
# Job Information lists every nation's jobs with the option all_jobs_together (all_jobs.py).
from all_jobs import INSNS as ALL_JOBS_INSNS  # noqa: E402

assert not set(ALL_JOBS_INSNS) & (set(INSNS) | set(PATCHES))
INSNS.update(ALL_JOBS_INSNS)
# A chairman's attributes on his profile with the option chairman_attributes (chairman_attributes.py).
from chairman_attributes import INSNS as CHAIRMAN_ATTRIBUTE_INSNS  # noqa: E402

assert not set(CHAIRMAN_ATTRIBUTE_INSNS) & (set(INSNS) | set(PATCHES))
INSNS.update(CHAIRMAN_ATTRIBUTE_INSNS)
# The board's "offer unrealistic" veto lifted with the option board_allows_any_fee (board_veto.py).
from board_veto import INSNS as BOARD_VETO_INSNS  # noqa: E402

assert not set(BOARD_VETO_INSNS) & (set(INSNS) | set(PATCHES))
INSNS.update(BOARD_VETO_INSNS)

# A 4th column of hidden attributes on the player profile with the option hidden_attributes in the browser
# (hidden_attributes.py, groups.c column_mode).
from hidden_attributes import INSNS as HIDDEN_INSNS, PATCHES as HIDDEN_PATCHES  # noqa: E402

assert not set(HIDDEN_INSNS) & (set(INSNS) | set(PATCHES))
assert not set(HIDDEN_PATCHES) & (set(INSNS) | set(PATCHES))
INSNS.update(HIDDEN_INSNS)
PATCHES.update(HIDDEN_PATCHES)

# Inflation (0.8.0 slice 13): the money constants that no wrap covers.
from inflation import INSNS as INFLATION_INSNS  # noqa: E402

assert not set(INFLATION_INSNS) & (set(INSNS) | set(PATCHES))
INSNS.update(INFLATION_INSNS)

# Prefetch in the candidate loop of the shortlist search (issue 76, shortlist_prefetch.py).
from shortlist_prefetch import INSNS as PREFETCH_INSNS  # noqa: E402

assert not set(PREFETCH_INSNS) & (set(INSNS) | set(PATCHES))
INSNS.update(PREFETCH_INSNS)
# A prefetch site found by L1D miss samples (issue 76, speed track H9, memory_prefetch.py).
from memory_prefetch import INSNS as MEMORY_PREFETCH_INSNS  # noqa: E402

assert not set(MEMORY_PREFETCH_INSNS) & (set(INSNS) | set(PATCHES))
INSNS.update(MEMORY_PREFETCH_INSNS)

# Blank name rows for real new players (0.8.0 slice 32).
from name_rows import INSNS as NAME_ROWS_INSNS  # noqa: E402

assert not set(NAME_ROWS_INSNS) & (set(INSNS) | set(PATCHES))
INSNS.update(NAME_ROWS_INSNS)
# The rule options for new players, retirements and the new game's data (0.8.0 slices 10 and 28).
from regen_rules import INSNS as REGEN_INSNS, PATCHES as REGEN_PATCHES  # noqa: E402

assert not set(REGEN_INSNS) & (set(INSNS) | set(PATCHES)) and not set(REGEN_PATCHES) & (set(PATCHES) | set(INSNS))
INSNS.update(REGEN_INSNS)
PATCHES.update(REGEN_PATCHES)

# The transfer, contract and loan rule options (0.8.0 slices 26 and 27).
from rule_transfers import INSNS as RULE_TRANSFER_INSNS  # noqa: E402

assert not set(RULE_TRANSFER_INSNS) & (set(INSNS) | set(PATCHES))
INSNS.update(RULE_TRANSFER_INSNS)
from rule_loans import INSNS as RULE_LOAN_INSNS  # noqa: E402

assert not set(RULE_LOAN_INSNS) & (set(INSNS) | set(PATCHES))
INSNS.update(RULE_LOAN_INSNS)
# The under-offer mark of a private bid (0.8.0 slice 6).
from private_bids import INSNS as PRIVATE_BIDS_INSNS  # noqa: E402

assert not set(PRIVATE_BIDS_INSNS) & (set(INSNS) | set(PATCHES))
INSNS.update(PRIVATE_BIDS_INSNS)
# The rule option for the Creativity and Marking faults of the match engine (0.8.0 slice 11).
from creativity_marking import INSNS as CREATIVITY_INSNS  # noqa: E402

assert not set(CREATIVITY_INSNS) & (set(INSNS) | set(PATCHES))
INSNS.update(CREATIVITY_INSNS)

# The rule options for fitness and goalkeepers (0.8.0 slice 29).
from fitness_keepers import INSNS as FITNESS_INSNS  # noqa: E402

assert not set(FITNESS_INSNS) & (set(INSNS) | set(PATCHES))
INSNS.update(FITNESS_INSNS)

# Clean sheets and the last scout rating (0.8.0 slice 21).
from clean_sheets import INSNS as CLEAN_SHEET_INSNS, PATCHES as CLEAN_SHEET_PATCHES  # noqa: E402

assert not set(CLEAN_SHEET_INSNS) & (set(INSNS) | set(PATCHES))
assert not set(CLEAN_SHEET_PATCHES) & (set(INSNS) | set(PATCHES))
INSNS.update(CLEAN_SHEET_INSNS)
PATCHES.update(CLEAN_SHEET_PATCHES)
from scout_rating import INSNS as SCOUT_RATING_INSNS  # noqa: E402

assert not set(SCOUT_RATING_INSNS) & (set(INSNS) | set(PATCHES))
INSNS.update(SCOUT_RATING_INSNS)

# The fixed years of the new game's player set-up 0x535a80 in a later season (state audit H6b).
from setup_years import PATCHES as SETUP_YEAR_PATCHES  # noqa: E402

assert not set(SETUP_YEAR_PATCHES) & (set(INSNS) | set(PATCHES))
PATCHES.update(SETUP_YEAR_PATCHES)
