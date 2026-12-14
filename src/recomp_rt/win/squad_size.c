/* Squad size limit (RULE_SQUAD_LIMIT; docs/specs/2026-12-14-squad-size-limit.md). The patches of the original are in
 * tools/recomp/squad_size.py.
 *
 * A club record (0x245 bytes) holds its squad in 50 staff pointers at +0xd7..+0x19e, and the save holds those records
 * as they are, so the 50 slots cannot grow. With the rule at 60 or 75, a club that a human manages gets up to 25 more
 * slots here: one block of 25 u32 in the runtime's static block (kernel32.c win_static_alloc), outside the heap, so
 * the game's own blocks keep their addresses. A slot holds a staff pointer or 0, as the original's own slots do.
 *
 * Who may fill them (the owner's decisions of 14 December 2026):
 * - only a club that a human manages (the last 16 staff rows are the human managers, 0x7a6e73; a club's manager is
 *   +0xcf, as human_manager_is_human_club 0x600a50 reads at 0x600a83..0x600aa5), never a national side
 *   (club_is_national_team 0x5409b0: id at or above [0xae235c] - 2 x [0xae2350]);
 * - a club that has players in its extra slots and no human manager (the human left) keeps them, and signs no one
 *   while it holds more than 50 (transfer_manager_check_squad_limits 0x8cd450, squad_size.py).
 *
 * How the original reaches the extra slots: each loop of the original over the 50 slots that must see the whole
 * squad runs on into the club's extra slots (rt_squad_more: the loop's pointer is club + 0x19f when its 50 steps
 * end), and each read or write of slot i by index goes through rt_squad_slot. With the rule at 50 no club has extra
 * slots, so rt_squad_more returns 0, rt_squad_slot gives the original's own slot, and the game is the original's
 * (Q152).
 *
 * A slot can only hold a player of its club: squad_size_tidy empties an extra slot whose staff's club (+0x39, set at
 * 0x7a6f73 and by database_add_staff_to_club 0x53bd10) is another, so a reader of the original that takes a player
 * out of the 50 slots only (and not out of these) leaves no stale pointer behind. It runs at each game day, before a
 * save and before a player takes an extra slot, never inside a loop of the original (a transfer sets the club of a
 * player after his slots, 0x8c9720).
 *
 * The save part bosman_squads.dat, version 1, little endian, only when a club has a player in an extra slot:
 *   +0  u32 format version (1)
 *   +4  u32 length of the part in bytes
 *   +8  u32 count of clubs
 *   then per club: u32 club id, u32 count of players, that many u32 staff ids
 * A later version only adds fields after these; this version reads what it knows.
 *
 * Test switch RECOMP_TEST_SQUAD_SIZE=n: at the first human turn, the human's club signs free players (no club) until it
 * holds n players, through database_add_staff_to_club, and the log names each extra slot. */
#include "win.h"
#include "rules.h"
#include "save_part.h"
#include "squad_size.h"
#include "../rt.h"

#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#define CLUB_TABLE 0xae23b4u        /* 0x245 bytes a club */
#define CLUB_COUNT 0xae235cu
#define CLUB_SIZE 0x245u
#define NATION_COUNT 0xae2350u
#define STAFF_TABLE 0xae23bcu       /* 0x6e bytes a staff */
#define STAFF_COUNT 0xae2364u
#define STAFF_SIZE 0x6eu
#define MANAGER_ROWS 16u            /* the last staff rows are the human managers (0x7a6e73) */
#define CLUB_MANAGER 0xcfu
#define CLUB_SQUAD 0xd7u
#define SQUAD_END (CLUB_SQUAD + 4u * SQUAD_SLOTS)    /* 0x19f */
#define STAFF_CLUB 0x39u

#define RECORDS 64                  /* clubs with extra slots in one game: human clubs, and those they left */

#define PART_NAME "bosman_squads.dat"
#define PART_VERSION 1u
#define PART_HEAD 12u
#define PART_MAX (1u << 20)

typedef struct {
    uint32_t club;                  /* the club record's address */
    uint32_t slots;                 /* the guest address of SQUAD_EXTRA u32 */
} Side;

static Side side[RECORDS];
static int sides;
static uint32_t pool;               /* RECORDS x SQUAD_EXTRA u32 in the static block, made at the first need */

/* A part that was read before the original loaded the save: the staff pointers exist only after its load. */
static uint8_t *pending;
static uint32_t pending_size;

static int test_log = -1;

static int log_on(void)
{
    if (test_log < 0) test_log = getenv("RECOMP_TEST_SQUAD_SIZE") != NULL;
    return test_log;
}

/* ---- Clubs ---- */

static int is_club(uint32_t club)
{
    uint32_t table = rd32(g_mem, CLUB_TABLE), count = rd32(g_mem, CLUB_COUNT);
    if (!table || club < table || club >= table + count * CLUB_SIZE) return 0;
    return (club - table) % CLUB_SIZE == 0;
}

static int is_national(uint32_t club)
{
    int32_t id = (int32_t)rd32(g_mem, club);
    return id >= (int32_t)(rd32(g_mem, CLUB_COUNT) - 2u * rd32(g_mem, NATION_COUNT));
}

static int is_human_club(uint32_t club)
{
    uint32_t manager = rd32(g_mem, club + CLUB_MANAGER);
    if (!manager || !rt_readable(manager)) return 0;
    uint32_t id = rd32(g_mem, manager), count = rd32(g_mem, STAFF_COUNT);
    return count >= MANAGER_ROWS && id >= count - MANAGER_ROWS && id < count;
}

int squad_size_rule(void)
{
    switch (rule_value(RULE_SQUAD_LIMIT)) {
    case 1: return 60;
    case 2: return 75;
    default: return SQUAD_SLOTS;
    }
}

int squad_size_limit(uint32_t club)
{
    int rule = squad_size_rule();
    if (rule == SQUAD_SLOTS || !is_club(club) || is_national(club) || !is_human_club(club)) return SQUAD_SLOTS;
    return rule;
}

static Side *find(uint32_t club)
{
    for (int i = 0; i < sides; i++)
        if (side[i].club == club) return &side[i];
    return NULL;
}

static Side *make(uint32_t club)
{
    Side *s = find(club);
    if (s) return s;
    if (sides == RECORDS) {
        /* Reuse the block of a club whose extra slots are all empty. */
        for (int i = 0; i < sides; i++) {
            int used = 0;
            for (uint32_t k = 0; k < SQUAD_EXTRA; k++) used |= rd32(g_mem, side[i].slots + 4u * k) != 0;
            if (!used) {
                side[i].club = club;
                return &side[i];
            }
        }
        return NULL;
    }
    if (!pool) pool = win_static_alloc(RECORDS * SQUAD_EXTRA * 4u);
    s = &side[sides];
    s->club = club;
    s->slots = pool + (uint32_t)sides * SQUAD_EXTRA * 4u;
    memset(g_mem + s->slots, 0, SQUAD_EXTRA * 4u);
    sides++;
    return s;
}

/* Empties the extra slots of s that hold a player of another club, and a slot that repeats an earlier one. */
static void tidy(Side *s)
{
    for (uint32_t k = 0; k < SQUAD_EXTRA; k++) {
        uint32_t at = s->slots + 4u * k, staff = rd32(g_mem, at);
        if (!staff) continue;
        int keep = rt_readable(staff) && rd32(g_mem, staff + STAFF_CLUB) == s->club;
        for (uint32_t j = 0; keep && j < SQUAD_SLOTS; j++) keep = rd32(g_mem, s->club + CLUB_SQUAD + 4u * j) != staff;
        for (uint32_t j = 0; keep && j < k; j++) keep = rd32(g_mem, s->slots + 4u * j) != staff;
        if (!keep) {
            if (log_on()) fprintf(stderr, "recomp: squad size: extra slot %u of club %u emptied (staff %u)\n", k,
                                  rd32(g_mem, s->club), rt_readable(staff) ? rd32(g_mem, staff) : 0u);
            wr32(g_mem, at, 0);
        }
    }
}

void squad_size_tidy(void)
{
    for (int i = 0; i < sides; i++) tidy(&side[i]);
}

uint32_t squad_size_extra_slots(uint32_t club)
{
    Side *s = sides ? find(club) : NULL;
    return s ? s->slots : 0;
}

int squad_size_extra_count(uint32_t club)
{
    Side *s = sides ? find(club) : NULL;
    if (!s) return 0;
    int n = 0;
    for (uint32_t k = 0; k < SQUAD_EXTRA; k++) n += rd32(g_mem, s->slots + 4u * k) != 0;
    return n;
}

/* ---- The hooks of squad_size.py ---- */

/* The end of a loop over the 50 slots: its pointer is club + 0x19f. The extra slots of the club to run on into, or 0. */
uint32_t rt_squad_more(uint32_t end)
{
    if (!sides) return 0;
    Side *s = find(end - SQUAD_END);
    return s ? s->slots : 0;
}

/* The address of slot i of the club: 0 to 49 the original's, 50 to 74 the extra slots (0 when the club has none). */
uint32_t rt_squad_slot(uint32_t club, uint32_t i)
{
    if (i < SQUAD_SLOTS) return club + CLUB_SQUAD + 4u * i;
    Side *s = sides ? find(club) : NULL;
    return s && i < SQUAD_SLOTS + SQUAD_EXTRA ? s->slots + 4u * (i - SQUAD_SLOTS) : 0;
}

/* The extra slot (50 to 74) that holds staff at the club, or 0. */
uint32_t rt_squad_find(uint32_t club, uint32_t staff)
{
    Side *s = sides && staff ? find(club) : NULL;
    for (uint32_t k = 0; s && k < SQUAD_EXTRA; k++)
        if (rd32(g_mem, s->slots + 4u * k) == staff) return SQUAD_SLOTS + k;
    return 0;
}

/* The staff leaves the extra slots of the club (any club for 0). */
void rt_squad_drop(uint32_t club, uint32_t staff)
{
    for (int i = 0; staff && i < sides; i++) {
        if (club && side[i].club != club) continue;
        for (uint32_t k = 0; k < SQUAD_EXTRA; k++)
            if (rd32(g_mem, side[i].slots + 4u * k) == staff) wr32(g_mem, side[i].slots + 4u * k, 0);
    }
}

/* 1 when the club holds players in extra slots (it then signs no one while above its limit, 0x8cd816). */
uint32_t rt_squad_has_extra(uint32_t club)
{
    return squad_size_extra_count(club) > 0;
}

/* The count of slots of the club for a loop by index: 50, or 75 when it has extra slots. */
uint32_t rt_squad_slots(uint32_t club)
{
    return sides && find(club) ? SQUAD_SLOTS + SQUAD_EXTRA : SQUAD_SLOTS;
}

/* The 50 slots are full: the index (50 to 74) of a free extra slot within the club's limit, made when needed, or 0. */
uint32_t rt_squad_free_extra(uint32_t club)
{
    int limit = squad_size_limit(club);
    if (limit <= SQUAD_SLOTS) return 0;
    Side *s = make(club);
    if (!s) return 0;
    tidy(s);
    uint32_t used = 0, free_at = SQUAD_EXTRA;
    for (uint32_t k = 0; k < SQUAD_EXTRA; k++) {
        if (rd32(g_mem, s->slots + 4u * k)) used++;
        else if (free_at == SQUAD_EXTRA) free_at = k;
    }
    if (free_at == SQUAD_EXTRA || SQUAD_SLOTS + used >= (uint32_t)limit) return 0;
    if (log_on()) fprintf(stderr, "recomp: squad size: club %u takes extra slot %u (limit %d)\n", rd32(g_mem, club),
                          free_at, limit);
    return SQUAD_SLOTS + free_at;
}

/* database_club_has_room_for_job 0x53b9a0: 1 when the 50 slots are full but staff is in an extra slot of the club, or
 * the club may give him one. Makes nothing. */
uint32_t rt_squad_room(uint32_t club, uint32_t staff)
{
    if (rt_squad_find(club, staff)) return 1;
    int limit = squad_size_limit(club);
    if (limit <= (int)SQUAD_SLOTS) return 0;
    Side *s = find(club);
    if (!s) return sides < RECORDS;
    return SQUAD_SLOTS + (uint32_t)squad_size_extra_count(club) < (uint32_t)limit;
}

/* transfer_manager_check_squad_limits 0x8cd450: the most players the club may hold after the deal. */
uint32_t rt_squad_limit(uint32_t club)
{
    return (uint32_t)squad_size_limit(club);
}

/* ---- The game's life ---- */

void squad_size_reset(void)
{
    for (int i = 0; i < sides; i++) memset(g_mem + side[i].slots, 0, SQUAD_EXTRA * 4u);
    sides = 0;
    free(pending);
    pending = NULL;
    pending_size = 0;
}

int squad_size_part_needed(void)
{
    for (int i = 0; i < sides; i++)
        for (uint32_t k = 0; k < SQUAD_EXTRA; k++)
            if (rd32(g_mem, side[i].slots + 4u * k)) return 1;
    return 0;
}

static void put32(uint8_t *p, uint32_t v) { memcpy(p, &v, 4); }
static uint32_t get32(const uint8_t *p) { uint32_t v; memcpy(&v, p, 4); return v; }

int squad_size_write(const char *host)
{
    uint32_t size = PART_HEAD, clubs = 0;
    for (int i = 0; i < sides; i++) {
        tidy(&side[i]);
        int n = squad_size_extra_count(side[i].club);
        if (n) size += 8u + 4u * (uint32_t)n, clubs++;
    }
    uint8_t *data = calloc(1, size), *p = data + PART_HEAD;
    if (!data) return 1;
    put32(data, PART_VERSION);
    put32(data + 4, size);
    put32(data + 8, clubs);
    for (int i = 0; i < sides; i++) {
        int n = squad_size_extra_count(side[i].club);
        if (!n) continue;
        put32(p, rd32(g_mem, side[i].club));
        put32(p + 4, (uint32_t)n);
        p += 8;
        for (uint32_t k = 0; k < SQUAD_EXTRA; k++) {
            uint32_t staff = rd32(g_mem, side[i].slots + 4u * k);
            if (staff) put32(p, rd32(g_mem, staff)), p += 4;
        }
    }
    int bad = save_part_add(host, PART_NAME, data, size);
    free(data);
    return bad;
}

/* The checks of a part: 1 whole, -1 damaged. */
static int check(const uint8_t *data, uint32_t size)
{
    if (size < PART_HEAD || get32(data + 4) != size || get32(data) < 1) return -1;
    uint32_t clubs = get32(data + 8), at = PART_HEAD;
    for (uint32_t c = 0; c < clubs; c++) {
        if (size - at < 8u) return -1;
        uint32_t n = get32(data + at + 4);
        if (n > SQUAD_EXTRA || size - at - 8u < 4u * n) return -1;
        at += 8u + 4u * n;
    }
    return 1;
}

int squad_size_damaged(const char *host)
{
    uint8_t *data = NULL;
    uint32_t size = 0;
    int r = save_part_read(host, PART_NAME, PART_HEAD, PART_MAX, &data, &size);
    int bad = r < 0 || (r > 0 && check(data, size) < 0);
    free(data);
    return bad;
}

int squad_size_read(const char *host)
{
    free(pending);
    pending = NULL;
    pending_size = 0;
    uint8_t *data = NULL;
    uint32_t size = 0;
    int r = save_part_read(host, PART_NAME, PART_HEAD, PART_MAX, &data, &size);
    if (r <= 0) return r;
    if (check(data, size) < 0) {
        free(data);
        return -1;
    }
    pending = data;
    pending_size = size;
    return 1;
}

/* After the original loaded the save: the players go back into the extra slots of their clubs. */
void squad_size_loaded(void)
{
    for (int i = 0; i < sides; i++) memset(g_mem + side[i].slots, 0, SQUAD_EXTRA * 4u);
    sides = 0;
    if (!pending) return;
    uint32_t clubs = get32(pending + 8), at = PART_HEAD;
    uint32_t table = rd32(g_mem, CLUB_TABLE), count = rd32(g_mem, CLUB_COUNT);
    uint32_t staff_table = rd32(g_mem, STAFF_TABLE), staff_count = rd32(g_mem, STAFF_COUNT);
    for (uint32_t c = 0; c < clubs; c++) {
        uint32_t id = get32(pending + at), n = get32(pending + at + 4);
        const uint8_t *ids = pending + at + 8;
        at += 8u + 4u * n;
        if (id >= count) continue;
        uint32_t club = table + id * CLUB_SIZE;
        Side *s = make(club);
        if (!s) break;
        uint32_t k = 0;
        for (uint32_t j = 0; j < n; j++) {
            uint32_t sid = get32(ids + 4u * j);
            if (sid >= staff_count) continue;
            uint32_t staff = staff_table + sid * STAFF_SIZE;
            if (rd32(g_mem, staff + STAFF_CLUB) != club) continue;    /* as tidy: only a player of the club */
            wr32(g_mem, s->slots + 4u * k++, staff);
        }
        if (log_on()) fprintf(stderr, "recomp: squad size: club %u loads %u players in extra slots\n", id, k);
    }
    free(pending);
    pending = NULL;
    pending_size = 0;
}

/* ---- Wraps of the original: a player out of a squad ---- */

/* MANAGER_MANAGER::remove_player_from_squad 0x690730, thiscall (player, club) ret 8: the original clears his slot of
 * the 50 (0x6907c2, 0x690843) and his tactics places; his extra slot is cleared here. */
void o_00690730(void);
RT_WRAP(00690730, remove_player_from_squad)
{
    uint32_t player = rt_arg(0), club = rt_arg(1);
    o_00690730();
    if (!rt_unwinding && sides) rt_squad_drop(club, player);
}

/* PLAYER_REGEN::retire_from_playing_staff 0x7aace0, stdcall (staff) ret 4: the original clears his slot of the 50 at
 * his club and his nation (0x7aad1c..0x7aad7e) and makes his job a staff job; his extra slot is cleared here. */
void o_007aace0(void);
RT_WRAP(007aace0, retire_from_playing_staff)
{
    uint32_t staff = rt_arg(0);
    o_007aace0();
    if (!rt_unwinding && sides) rt_squad_drop(0, staff);
}

/* build_filtered_sorted_squad_list 0x4841d0, cdecl (club, reserves, sort, name style, 3 flags, filter, list, ...): the
 * list of a squad screen. With RECOMP_TEST_SQUAD_SIZE, the count of its list (its nodes from +2, next at +6) for a
 * club with extra slots, so a check sees that the screen lists the players above 50. Only the log changes. */
void o_004841d0(void);
RT_WRAP(004841d0, squad_list)
{
    uint32_t club = rt_arg(0), list = rt_arg(8), esp_in = cpu.esp;
    o_004841d0();
    if (rt_unwinding || !log_on() || !sides || !club || !list || !find(club)) return;
    uint32_t n = 0;                                  /* LLIST: the first node at +2, a node's next at +6 (0x68d080) */
    for (uint32_t node = rd32(g_mem, list + 2); node && rt_readable(node) && n < 1000; node = rd32(g_mem, node + 6)) n++;
    fprintf(stderr, "recomp: squad size: squad list of club %u: %u players (%d in extra slots), reserves %u, filter %#x, "
            "top %d\n", rd32(g_mem, club), n, squad_size_extra_count(club), rd32(g_mem, esp_in + 8),
            rd32(g_mem, esp_in + 32), (int32_t)rd32(g_mem, esp_in + 48));
}

/* ---- The human turn (testrun.c) ---- */

#define REGEN_SIGN 0x007a6f10u      /* player_regen_sign_for_club, stdcall (staff, club), ret 8: a slot, a contract */
#define STAFF_PLAYER 0x61u          /* the player record of a staff, 0 for a non-player */
#define ADD_STAFF 0x0053bd10u       /* database_add_staff_to_club, cdecl */
#define REMOVE_STAFF 0x0053c190u    /* database_remove_staff_from_club, cdecl */
#define GAME_DATE 0xae2c90u         /* the game's date (s16 day, u16 year) */

static uint32_t human_club(void)
{
    uint32_t table = rd32(g_mem, CLUB_TABLE), count = rd32(g_mem, CLUB_COUNT);
    for (uint32_t c = 0; c < count; c++)
        if (is_human_club(table + c * CLUB_SIZE) && !is_national(table + c * CLUB_SIZE)) return table + c * CLUB_SIZE;
    return 0;
}

static int squad_count(uint32_t club)
{
    int n = 0;
    for (uint32_t i = 0; i < SQUAD_SLOTS; i++) n += rd32(g_mem, club + CLUB_SQUAD + 4u * i) != 0;
    return n + squad_size_extra_count(club);
}

/* RECOMP_TEST_SQUAD_SIZE=n: the human's club signs free players (no club, not a human manager) through
 * player_regen_sign_for_club 0x7a6f10, which takes a slot through the patches of squad_size.py, until it holds n or
 * the club's limit stops it. Once, at the first human turn of the game. */
static void test_fill(void)
{
    static int done;
    const char *v = getenv("RECOMP_TEST_SQUAD_SIZE");
    if (done || !v || !*v) return;
    done = 1;
    int want = atoi(v);
    uint32_t club = human_club();
    if (!club) {
        fprintf(stderr, "recomp: squad size test: no human club\n");
        return;
    }
    uint32_t staff_table = rd32(g_mem, STAFF_TABLE), staff_count = rd32(g_mem, STAFF_COUNT);
    int before = squad_count(club), signed_ = 0, refused = 0;
    for (uint32_t s = 0; s + MANAGER_ROWS < staff_count && squad_count(club) < want; s++) {
        uint32_t staff = staff_table + s * STAFF_SIZE;
        if (rd32(g_mem, staff + STAFF_CLUB) || !rd32(g_mem, staff + STAFF_PLAYER)) continue;
        uint32_t args[2] = {staff, club};
        Cpu saved = cpu;
        uint32_t ok = rt_callback(REGEN_SIGN, 2, args) & 0xffu;
        if (rt_unwinding) return;
        cpu = saved;
        if (ok) signed_++;
        else if (++refused >= 3) break;
    }
    fprintf(stderr, "recomp: squad size test: club %u, limit %d, %d players before, %d signed, %d now (%d in extra "
            "slots)\n", rd32(g_mem, club), squad_size_limit(club), before, signed_, squad_count(club),
            squad_size_extra_count(club));
    /* The path of a transfer: database_add_staff_to_club 0x53bd10 (club, staff, job 11, date, link, as player) and
     * database_remove_staff_from_club 0x53c190 (club, staff, date, unlink, as player) with one more free player. */
    for (uint32_t s = 0; s + MANAGER_ROWS < staff_count; s++) {
        uint32_t staff = staff_table + s * STAFF_SIZE;
        if (rd32(g_mem, staff + STAFF_CLUB) || !rd32(g_mem, staff + STAFF_PLAYER)) continue;
        uint32_t add[6] = {club, staff, 11, GAME_DATE, 1, 1}, del[5] = {club, staff, GAME_DATE, 1, 1};
        Cpu saved = cpu;
        uint32_t added = rt_callback(ADD_STAFF, 6, add);
        if (rt_unwinding) return;
        uint32_t slot = rt_squad_find(club, staff), linked = rd32(g_mem, staff + STAFF_CLUB) == club;
        uint32_t removed = added ? rt_callback(REMOVE_STAFF, 5, del) : 0;
        if (rt_unwinding) return;
        cpu = saved;
        fprintf(stderr, "recomp: squad size test: add %u (extra slot %u, club link %u), remove %u (extra slot after "
                "%u, club link after %u)\n", added & 0xffu, slot ? slot - SQUAD_SLOTS : 99u, linked, removed & 0xffu,
                rt_squad_find(club, staff) ? 1u : 0u, rd32(g_mem, staff + STAFF_CLUB) ? 1u : 0u);
        break;
    }
}

void squad_size_turn(void)
{
    squad_size_tidy();
    test_fill();
}
