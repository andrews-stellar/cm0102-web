"""Squad size limit (RULE_SQUAD_LIMIT; src/recomp_rt/win/squad_size.c; docs/specs/2026-12-14-squad-size-limit.md).

A club's squad is 50 staff pointers at club +0xd7. With the rule at 60 or 75 a club that a human manages has up to 25
extra slots in the runtime (squad_size.c). The patches below let the original's code put a player into an extra slot,
take him out again, count him and see him. With the rule at 50 no club has extra slots: every hook returns 0 and the
original's own path runs (Q152).

Two kinds of patch:
- A search of the 50 slots by index (a free slot, or a given player) that ends with nothing found asks the runtime for
  an extra slot (rt_squad_free_extra, rt_squad_find, rt_squad_room) and goes on to the original's write, which writes
  slot i through rt_squad_slot (0 to 49 the original's, 50 to 74 an extra slot).
- A loop over the 50 slots by pointer that only reads (WALKS below) runs on into the club's extra slots when its 50 steps
  end: its pointer is then club + 0x19f, and rt_squad_more gives the extra slots of that club, or 0.
"""

INSNS = {}


def put(a, text, code):
    assert a not in INSNS, hex(a)
    INSNS[a] = (text, code)


def exhausted_free(a, text, top, club, slot_label, idx="eax", cond="cc_l"):
    """The search for a free slot ends at a, a jump back to top while the index is below 50: when it ends with no free
    slot, an extra slot within the club's limit, if any, goes to the write at slot_label."""
    put(a, text, f"if ({cond}(F)) goto L_{top:x}; "
                 f"{{ uint32_t k_ = rt_squad_free_extra({club}); if (k_) {{ {idx} = k_; goto L_{slot_label:x}; }} }}")


def exhausted_find(a, text, top, club, staff, slot_label, idx="eax"):
    """The search for a player ends at a with nothing found: his extra slot, if he has one, goes to slot_label."""
    put(a, text, f"if (cc_l(F)) goto L_{top:x}; "
                 f"{{ uint32_t k_ = rt_squad_find({club}, {staff}); if (k_) {{ {idx} = k_; goto L_{slot_label:x}; }} }}")


def slot_write(a, text, club, idx, value):
    """mov dword ptr [club + idx*4 + 0xd7], value: slot idx, an extra slot from 50."""
    put(a, text, f"W32(rt_squad_slot({club}, {idx}), {value});")


# ---- database_add_staff_to_club 0x53bd10 ----
# A player (job 11 to 15): the first free slot of the 50 (0x53bfcf..0x53bfe1, found: 0x53bfee), written at 0x53bff7.
# With none free the original returns 0 at 0x53bfe3.
exhausted_free(0x53BFE1, "jl 0x53bfd5", 0x53BFD5, "esi", 0x53BFF7)
slot_write(0x53BFF7, "mov dword ptr [esi + eax*4 + 0xd7], edi", "esi", "eax", "edi")
# A player-manager: the manager slot +0xcf, then a free slot of the 50 (0x53c059..0x53c06b, found: 0x53bfee).
exhausted_free(0x53C06B, "jl 0x53c05f", 0x53C05F, "esi", 0x53BFF7)
# A player-coach: the coach slot +0xd3, then a free slot of the 50 (0x53c08e..0x53c0a0, found: 0x53c0af, 0x53bff7);
# with none the job becomes coach (6) at 0x53c0a2.
exhausted_free(0x53C0A0, "jl 0x53c094", 0x53C094, "esi", 0x53BFF7)
# A player and staff in the five staff slots +0x19f, then a free slot of the 50 (0x53c0f8..0x53c10a, found: 0x53c119);
# with none the job becomes 8 at 0x53c10c.
exhausted_free(0x53C10A, "jl 0x53c0fe", 0x53C0FE, "esi", 0x53BFF7)

# ---- database_remove_staff_from_club 0x53c190 ----
# Four searches of the 50 slots for the staff edi (0x53c410, 0x53c444, 0x53c478, 0x53c4d7; found: 0x53c498 or
# 0x53c4f7, then 0x53c500 writes ebx = 0 to the slot). With nothing found the original returns 0.
exhausted_find(0x53C421, "jl 0x53c416", 0x53C416, "esi", "edi", 0x53C500)
exhausted_find(0x53C455, "jl 0x53c44a", 0x53C44A, "esi", "edi", 0x53C500)
exhausted_find(0x53C489, "jl 0x53c47e", 0x53C47E, "esi", "edi", 0x53C500)
exhausted_find(0x53C4E8, "jl 0x53c4dd", 0x53C4DD, "esi", "edi", 0x53C500)
slot_write(0x53C500, "mov dword ptr [esi + eax*4 + 0xd7], ebx", "esi", "eax", "ebx")

# ---- database_club_has_room_for_job 0x53b9a0 ----
# Four searches of the 50 slots for a free slot or the staff edi (0x53bb4b, 0x53bb8b, 0x53bbc3, 0x53bc20); with
# nothing found the original returns 0, and 0x53bc49 returns 1. edx is club + 0x19f when a search ends.
for a, top in ((0x53BB6A, 0x53BB51), (0x53BBA2, 0x53BB91), (0x53BBDA, 0x53BBC9), (0x53BC37, 0x53BC26)):
    put(a, f"jl {top:#x}", f"if (cc_l(F)) goto L_{top:x}; if (rt_squad_room(edx - 0x19fu, edi)) goto L_53bc49;")

# ---- player_regen_sign_for_club 0x7a6f10 (the youth intake and the real new players) ----
# The first free slot of the 50 (0x7a6f32..0x7a6f43); 50 (none) returns 0 at 0x7a6f4a; the write at 0x7a6f6a.
put(0x7A6F48, "jne 0x7a6f5f",
    "if (!cc_e(F)) goto L_7a6f5f; { uint32_t k_ = rt_squad_free_extra(edi); if (k_) { eax = k_; goto L_7a6f5f; } }")
slot_write(0x7A6F6A, "mov dword ptr [edi + eax*4 + 0xd7], esi", "edi", "eax", "esi")

# ---- transfer_manager_check_squad_limits 0x8cd450 ----
# bl counts the deal's players in, then the players of the club's 50 slots (0x8cd7a2..0x8cd7bf) and of its linked
# B team's (0x8cd7c9..0x8cd7e4), less the queued free transfers (0x8cd806). The deal passes while bl is at most 50
# (0x8cd7e6, 0x8cd813), else a human club is refused (0x600a50 at 0x8cd83b) and a computer club releases its cheapest
# player (0x8cd856..0x8cd99d). The loops run on into the extra slots; the limit is the club's (esi = club + 0xd7 from
# 0x8cd79c). A club that holds players in extra slots and is above its limit (a club a human left) is refused, as the
# owner decided (14 December 2026): it keeps its players and signs no one until it is back under 50.
put(0x8CD7BF, "jne 0x8cd7af",
    "if (!cc_e(F)) goto L_8cd7af; { uint32_t s_ = rt_squad_more(ecx); if (s_) { ecx = s_; edx = 25u; goto L_8cd7af; } }")
put(0x8CD7E4, "jne 0x8cd7d4",
    "if (!cc_e(F)) goto L_8cd7d4; { uint32_t s_ = rt_squad_more(ecx); if (s_) { ecx = s_; edx = 25u; goto L_8cd7d4; } }")
PATCHES = {
    0x8CD7E6: (0x32, "rt_squad_limit(esi - 0xd7u)"),
    0x8CD813: (0x32, "rt_squad_limit(esi - 0xd7u)"),
}
put(0x8CD816, "jle 0x8cda24", "if (cc_le(F)) goto L_8cda24; if (rt_squad_has_extra(esi - 0xd7u)) goto L_8cd9e7;")


def walk(back, text, ptr, ptr_store, counter, counter_store):
    """The loop's jump back at back (text): when its 50 steps end, the loop runs on over the club's extra slots. ptr is
    the register that holds the slot pointer (club + 0x19f at the end) and ptr_store the stack word that holds it
    too, if any; counter and counter_store the same for the count of steps left."""
    top = int(text.split()[-1], 16)
    sets = [f"{ptr} = s_;"]
    if ptr_store:
        sets.append(f"W32({ptr_store.replace(' ', '')}u, s_);")
    sets.append(f"{counter} = 25u;")
    if counter_store:
        sets.append(f"W32({counter_store.replace(' ', '')}u, 25u);")
    put(back, text, f"if (!cc_e(F)) goto L_{top:x}; "
                    f"{{ uint32_t s_ = rt_squad_more({ptr}); if (s_) {{ {' '.join(sets)} goto L_{top:x}; }} }}")


# The loops over the 50 slots by pointer that run on into the extra slots: (the jump back, its text, the pointer, its
# stack word, the counter, its stack word). Each was read: it reads the slots, writes no table indexed by the slot, and
# each of its steps adds 4 to the pointer, so the pointer is club + 0x19f when the 50 steps end. The function names are
# those of docs/research/function-map; the spec lists what each loop does with a player.
WALKS = [
    # Club_Records 0x444930 (update_records_for_match), 0x452a90, 0x452da0 (fans' player of the year)
    (0x4473C0, "jne 0x44737d", "edi", None, "eax", "esp + 0x5c"),
    (0x452C8E, "jne 0x452b77", "ecx", "esp + 0x10", "eax", "esp + 0x14"),
    (0x452F86, "jne 0x452e54", "ebx", None, "eax", "esp + 0x14"),
    # the club screen 0x453d60 (best three players) and the manager's club screen 0x4542f0
    (0x454271, "jne 0x4541d0", "ecx", "esp + 0x14", "eax", "esp + 0x18"),
    (0x454873, "jne 0x4547d4", "ecx", "esp + 0x20", "eax", "esp + 0x30"),
    # CONTRACT_MANAGER: non-promotion and relegation clauses 0x4cced0, 0x4cd030, reset of division clauses 0x4cd120,
    # end_loan 0x4d07e0 (the club link of a player back in its squad)
    (0x4CD000, "jne 0x4ccf3a", "ebp", None, "eax", "esp + 0x38"),
    (0x4CD0F7, "jne 0x4cd092", "esi", None, "ebp", None),
    (0x4CD16C, "jne 0x4cd148", "esi", None, "edi", None),
    (0x4D0B24, "jne 0x4d0b19", "eax", None, "ecx", None),
    # database_count_club_squad 0x53c590: its four counts
    (0x53C6C3, "jne 0x53c64d", "edi", None, "ebp", None),
    (0x53C75F, "jne 0x53c6ea", "edi", None, "ebp", None),
    (0x53C81D, "jne 0x53c796", "edi", None, "eax", "esp + 0x14"),
    (0x53C8B3, "jne 0x53c83d", "edi", None, "ebp", None),
    # database_merge_b_team_staff 0x544970: the count, and the players moved
    (0x5449E2, "jne 0x5449d3", "ecx", None, "edx", None),
    (0x544A31, "jne 0x544a01", "esi", None, "edi", None),
    # club_count_squad_with_position_mask 0x548150 and the squad tests of the AI 0x549100..0x549940
    (0x548189, "jne 0x548169", "esi", None, "edi", None),
    (0x5491EC, "jne 0x5491ad", "edi", None, "ebx", None),
    (0x5492AA, "jne 0x54925a", "edi", None, "eax", "esp + 0x18"),
    (0x5493AC, "jne 0x54936d", "edi", None, "ebx", None),
    (0x549455, "jne 0x549415", "ebp", None, "ebx", None),
    (0x549597, "jne 0x549546", "edi", None, "eax", "esp + 0x18"),
    (0x549677, "jne 0x549626", "edi", None, "eax", "esp + 0x18"),
    (0x549757, "jne 0x549706", "edi", None, "eax", "esp + 0x18"),
    (0x549837, "jne 0x5497e6", "edi", None, "eax", "esp + 0x18"),
    (0x54992D, "jne 0x5498c6", "edi", None, "eax", "esp + 0x18"),
    (0x549A1D, "jne 0x5499b6", "edi", None, "eax", "esp + 0x18"),
    # ENGLAND_RULES::get_loan_period 0x579c70, ITALY_RULES::can_make_offer 0x661630: counts of the squad
    (0x579F0F, "jne 0x579ea8", "edi", None, "ebx", None),
    (0x66189C, "jne 0x661840", "edi", None, "ebx", None),
    # Finance::update_wage_bill 0x598370 (the wages), get_transfer_budget 0x598800 (the squad's value),
    # FinanceTable::daily_update 0x59b9c0
    (0x598446, "jne 0x5983ae", "ebx", None, "eax", "esp + 0x18"),
    (0x59888B, "jne 0x598857", "edi", None, "ebp", None),
    (0x59C3CE, "jne 0x59c263", "ecx", "esp + 0x10", "eax", "esp + 0x38"),
    # Fine::fine_player 0x5a5980, game_spread_squad_morale_by_leadership 0x5ce0b0
    (0x5A5B2B, "jne 0x5a5ad8", "ebp", None, "eax", "esp + 0x30"),
    (0x5CE17A, "jne 0x5ce11e", "ebx", None, "eax", "esp + 0x1c"),
    # MANAGER_MANAGER: reset_board_for_new_manager 0x694c80, get_departure_reason 0x69b350, remove_club_manager
    # 0x69b790, appoint_manager_to_club 0x69ebc0, handle_fa_request 0x6a9e60
    (0x69517D, "jne 0x69515a", "esi", None, "eax", "esp + 0x1c"),
    (0x69B3EE, "jne 0x69b3bf", "edi", None, "ebx", None),
    (0x69BA32, "jne 0x69b923", "edi", None, "eax", "esp + 0x20"),
    (0x69F746, "jne 0x69f695", "edi", None, "ebp", None),
    (0x6AA2AD, "jne 0x6aa27a", "esi", None, "eax", "esp + 0x24"),
    # Media 0x736c00, 0x741020, 0x758200
    (0x737C82, "jne 0x737c65", "edi", None, "ebx", None),
    (0x74156C, "jne 0x741517", "edi", None, "ebp", None),
    (0x758657, "jne 0x75840f", "eax", "esp + 0x18", "ecx", "esp + 0x20"),
    # PlayerStats::end_season_for_key_nation 0x7c1350
    (0x7C1472, "jne 0x7c142d", "edi", None, "ebp", None),
    # Shortlist_Manager::rebuild_club_shortlist 0x84abe0: the values and wages of the squad
    (0x84AE3F, "jne 0x84adbe", "ebp", None, "eax", "esp + 0x30"),
    (0x84AE7D, "jne 0x84ae52", "edi", None, "ebp", None),
    # TRANSFER_MANAGER::move_player_to_club 0x8c9720: the club link of a player in the new club's squad
    (0x8C9ED3, "jne 0x8c9ec8", "eax", None, "ecx", None),
    # game_main_day_loop 0x5cccd0: the day's count of the squad's players with a contract to settle, a byte per club
    # ([0xae2d14] + esi + 5, set before the loop at 0x5cd776 and counted at 0x5cd82e), not per slot
    (0x5CD976, "jne 0x5cd77b", "ecx", "esp + 0x28", "eax", "esp + 0x14"),
]
for row in WALKS:
    walk(*row)

# ---- CONTRACT_MANAGER::daily_update 0x4c7ac0 ----
# A player-manager, player-coach or player and staff whose playing ends: the original clears his slot of the 50 at his
# club (+0x39) by byte offset (0x4c872a..0x4c8750, 0x4c8791..0x4c87b7, 0x4c87fa..0x4c8820) and makes the job a staff
# job; his extra slot is cleared too.
for a, top in ((0x4C8750, 0x4C8731), (0x4C87B7, 0x4C8798), (0x4C8820, 0x4C8801)):
    put(a, f"jne {top:#x}", f"if (!cc_e(F)) goto L_{top:x}; rt_squad_drop(R32(ebx + 0x39u), ebx);")

# ---- build_filtered_sorted_squad_list 0x4841d0 (the squad screens' lists) ----
# The loop over the 50 slots (or a list the caller gives, [esp + 0x318]) keeps its pointer at [esp + 0x14] and its
# count at [esp + 0x18] (0x484239, 0x48423d) and puts each player it keeps into the stack table at [esp + 0x24], by the
# signed byte count at [esp + 0x13] (0x484552). The table may hold 75: the frame of 0x2dc bytes has nothing after its
# 50 words on this path (the words at [esp + 0xe4] and [esp + 0x1e4] are the error text of the path at 0x484909,
# with no club).
walk(0x48456E, "jne 0x484245", "ecx", "esp + 0x14", "eax", "esp + 0x18")

# ---- The foreign player caps: TRANSFER_RULES::can_sign_player 0x8e8560 and can_make_offer 0x8e8800 ----
# Each counts the club's foreign and other players over the 50 slots (0x8e8621..0x8e8681, 0x8e8711..0x8e8782, the
# club at [esp + 0x1c]; 0x8e897c..0x8e89cf, the club in esi) by a byte index, and stops early once the others are
# more than 50 less the cap (0x8e8669, 0x8e876a, 0x8e89b2): then the cap cannot be reached. The loops run on into the
# extra slots, and the 50 there is the club's count of slots (75 with extra slots), so a foreign player in an extra
# slot counts against the cap.
for a, top in ((0x8E8681, 0x8E8627), (0x8E8782, 0x8E8717)):
    put(a, f"jl {top:#x}", f"if (cc_l(F)) goto L_{top:x}; {{ uint32_t s_ = rt_squad_more(esi); "
                           f"if (s_) {{ esi = s_; ebx = (ebx & 0xffffff00u) | 25u; goto L_{top:x}; }} }}")
put(0x8E89CF, "jl 0x8e8982", "if (cc_l(F)) goto L_8e8982; { uint32_t s_ = rt_squad_more(edi); "
                             "if (s_) { edi = s_; W8(esp + 0x20u, 25u); eax = (eax & 0xffffff00u) | 25u; goto L_8e8982; } }")
PATCHES.update({
    0x8E8669: (0x32, "rt_squad_slots(R32(esp + 0x1cu))"),
    0x8E876A: (0x32, "rt_squad_slots(R32(esp + 0x1cu))"),
    0x8E89B2: (0x32, "rt_squad_slots(esi)"),
})

# Review C133: the count bl of transfer_manager_check_squad_limits is a signed byte. The club's 75 and its B team's 50
# with a deal of 3 reach 128 and wrap to -128, which passes the limit. Each count of a player (0x8cd7b9, 0x8cd7de)
# stops at 127, above any limit. The flags of inc are not read: the add at 0x8cd7bb and 0x8cd7e0 sets them again.
for a in (0x8CD7B9, 0x8CD7DE):
    put(a, "inc bl", "if ((ebx & 0xffu) != 0x7fu) ebx = (ebx & 0xffffff00u) | ((ebx + 1u) & 0xffu);")
