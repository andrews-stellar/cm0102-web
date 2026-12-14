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
 * 0x7a6f73 and by database_add_staff_to_club 0x53bd10) and main contract's club are both another (a player out on
 * loan keeps his club's slot, as the original keeps him in its squad: review C132), so a reader of the original that takes a player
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
#define STAFF_PLAYER 0x61u          /* the player record of a staff, 0 for a non-player */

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

static uint32_t own_contract_club(uint32_t staff);

/* 1 when an extra slot of club may hold staff: his club link (+0x39) is the club, or his main contract is with it (a
 * player out on loan: sign_loan_contract 0x4d01e0 sets +0x39 to the borrower and keeps him in his own club's squad,
 * end_loan 0x4d07e0 sets it back at 0x4d0ad0; review C132). */
static int belongs(uint32_t club, uint32_t staff)
{
    return rt_readable(staff) && (rd32(g_mem, staff + STAFF_CLUB) == club || own_contract_club(staff) == club);
}

/* Empties the extra slots of s that hold a player of another club, and a slot that repeats an earlier one. */
static void tidy(Side *s)
{
    for (uint32_t k = 0; k < SQUAD_EXTRA; k++) {
        uint32_t at = s->slots + 4u * k, staff = rd32(g_mem, at);
        if (!staff) continue;
        int keep = belongs(s->club, staff);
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

static void pages_reset(void);

void squad_size_reset(void)
{
    pages_reset();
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

static int cmp_u32(const void *a, const void *b)
{
    uint32_t x = *(const uint32_t *)a, y = *(const uint32_t *)b;
    return x < y ? -1 : x > y;
}

/* 1 when the n values hold one twice. */
static int has_twice(uint32_t *v, uint32_t n)
{
    qsort(v, n, sizeof *v, cmp_u32);
    for (uint32_t i = 1; i < n; i++)
        if (v[i] == v[i - 1]) return 1;
    return 0;
}

/* The checks of a part: 1 whole, -1 damaged: its lengths, no club twice and no staff id twice in one club's list
 * (reviews C134, C139). */
static int check(const uint8_t *data, uint32_t size)
{
    if (size < PART_HEAD || get32(data + 4) != size || get32(data) < 1) return -1;
    uint32_t clubs = get32(data + 8), at = PART_HEAD, players = 0;
    if (clubs > (size - PART_HEAD) / 8u) return -1;
    for (uint32_t c = 0; c < clubs; c++) {
        if (size - at < 8u) return -1;
        uint32_t n = get32(data + at + 4);
        if (n > SQUAD_EXTRA || size - at - 8u < 4u * n) return -1;
        at += 8u + 4u * n;
        players += n;
    }
    /* A staff id twice within one club's list is damaged. Under two clubs it is not: a player loaned between two
     * clubs with extra slots holds one at each (review C139), as the original keeps him in both squads. */
    uint32_t *club_ids = malloc(4u * (clubs + 1u)), staff_ids[SQUAD_EXTRA + 1];
    int bad = !club_ids;
    (void)players;
    for (uint32_t c = 0, pos = PART_HEAD; !bad && c < clubs; c++) {
        uint32_t n = get32(data + pos + 4);
        club_ids[c] = get32(data + pos);
        for (uint32_t j = 0; j < n; j++) staff_ids[j] = get32(data + pos + 8u + 4u * j);
        bad = has_twice(staff_ids, n);
        pos += 8u + 4u * n;
    }
    bad = bad || has_twice(club_ids, clubs);
    free(club_ids);
    return bad ? -1 : 1;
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
    pages_reset();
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
            uint32_t staff = staff_table + sid * STAFF_SIZE, twice = 0;
            if (!belongs(club, staff)) {                             /* as tidy: only a player of the club */
                if (log_on()) fprintf(stderr, "recomp: squad size: the load leaves out staff %u of club %u: not its "
                                      "player\n", sid, id);
                continue;
            }
            for (uint32_t i = 0; i < SQUAD_SLOTS; i++) twice |= rd32(g_mem, club + CLUB_SQUAD + 4u * i) == staff;
            if (twice || rt_squad_find(club, staff)) {               /* in the 50 already (review C134) */
                if (log_on()) fprintf(stderr, "recomp: squad size: the load leaves out staff %u of club %u: in its slots "
                                      "already\n", sid, id);
                continue;
            }
            wr32(g_mem, s->slots + 4u * k++, staff);
        }
        if (log_on()) fprintf(stderr, "recomp: squad size: club %u loads %u players in extra slots\n", id, k);
    }
    free(pending);
    pending = NULL;
    pending_size = 0;
}

/* ---- The 50 slots hold the players who matter most ---- */

#define TACTICS 0xde1d08u           /* [this] of Tactics */
#define FIND_SELECTION 0x008972c0u  /* Tactics::find_selection_slot, thiscall (club, staff, team) ret 0xc: 0..19 or 0xff */
#define PLAYER_ABILITY 0x05u        /* player data: s16 current ability (teamsel.c) */

/* The weight of a slot's player: one selected for the first team or the reserves (Tactics, 0x8972c0) above every
 * other, then the current ability; -1 for an empty slot. */
static int32_t weight_of(uint32_t club, uint32_t staff)
{
    if (!staff || !rt_readable(staff)) return -1;
    uint32_t data = rd32(g_mem, staff + STAFF_PLAYER);
    int32_t w = data && rt_readable(data) ? 1000 + (int16_t)rd16(g_mem, data + PLAYER_ABILITY) : 0;
    uint32_t tactics = rd32(g_mem, TACTICS);
    for (uint32_t team = 0; tactics && data && team < 2; team++) {
        uint32_t args[3] = {club, staff, team};
        Cpu saved = cpu;
        cpu.ecx = tactics;
        uint32_t slot = rt_callback(FIND_SELECTION, 3, args) & 0xffu;
        if (rt_unwinding) return w;
        cpu = saved;
        if (slot != 0xffu) return w + (team ? 100000 : 200000);
    }
    return w;
}

/* Swaps players between the 50 slots and the extra slots until no extra slot holds a player who weighs more than
 * one of the 50 (an empty slot weighs least). Which slot holds a player means nothing else to the original (the
 * tactics keep staff ids, a list is sorted after its loop), but the readers that see only the 50 slots
 * (docs/specs/2026-12-14-squad-size-limit.md, "Not yet reached") then see the players selected for a match and the
 * best: the team pick of a match (MATCH_MAN::init 0x6db500, pick_team 0x6dbc50, whose table at [esp + 0x278] holds
 * 50), training, squad numbers, injuries. Returns the count of swaps. Never inside a loop of the original. */
static int arranged_two;            /* the 50 slots hold the second page of the screens (below) */

static int rebalance(Side *s)
{
    arranged_two = 0;
    int32_t main_w[SQUAD_SLOTS], extra_w[SQUAD_EXTRA];
    for (uint32_t i = 0; i < SQUAD_SLOTS; i++) main_w[i] = weight_of(s->club, rd32(g_mem, s->club + CLUB_SQUAD + 4u * i));
    for (uint32_t k = 0; k < SQUAD_EXTRA; k++) extra_w[k] = weight_of(s->club, rd32(g_mem, s->slots + 4u * k));
    if (rt_unwinding) return 0;
    int swaps = 0;
    for (;;) {
        uint32_t lo = 0, hi = 0;
        for (uint32_t i = 1; i < SQUAD_SLOTS; i++) if (main_w[i] < main_w[lo]) lo = i;
        for (uint32_t k = 1; k < SQUAD_EXTRA; k++) if (extra_w[k] > extra_w[hi]) hi = k;
        if (extra_w[hi] <= main_w[lo]) break;
        uint32_t a = s->club + CLUB_SQUAD + 4u * lo, b = s->slots + 4u * hi, x = rd32(g_mem, a);
        wr32(g_mem, a, rd32(g_mem, b));
        wr32(g_mem, b, x);
        int32_t t = main_w[lo];
        main_w[lo] = extra_w[hi];
        extra_w[hi] = t;
        swaps++;
    }
    return swaps;
}

static uint32_t test_star;          /* the player the test switch put into an extra slot (squad_size_pick_after) */

/* The team pick of a match (the wrap of 0x6db500 in season_records.c): before it, the club's 50 slots get the players
 * selected for the match and the best. */
void squad_size_pick_before(uint32_t club)
{
    Side *s = sides ? find(club) : NULL;
    if (!s) return;
    tidy(s);
    int swaps = rebalance(s);
    if (swaps && log_on()) fprintf(stderr, "recomp: squad size: team pick of club %u: %d players move into the 50 slots\n",
                                   rd32(g_mem, club), swaps);
}

/* After the pick, with the test switch: the first pick of the human's club moves the best player it picked (the side's
 * player table, MATCH_MAN::init's fourth argument, holds his staff pointer) into extra slot 0; each later pick says
 * whether he is in the side again (squad_size_pick_before puts him back into the 50 slots first). */
static int in_side(uint32_t players, uint32_t staff)
{
    for (uint32_t at = players; staff && at < players + 0x4000u; at += 1)
        if (rd32(g_mem, at) == staff) return 1;
    return 0;
}

void squad_size_pick_after(uint32_t club, uint32_t players)
{
    Side *s = sides ? find(club) : NULL;
    if (!log_on() || !s || !is_human_club(club) || !players || !rt_readable(players)) return;
    if (test_star) {
        uint32_t in_main = 0;
        for (uint32_t i = 0; i < SQUAD_SLOTS; i++) in_main |= rd32(g_mem, club + CLUB_SQUAD + 4u * i) == test_star;
        fprintf(stderr, "recomp: squad size: team pick of club %u: the test's player %u is %s the side (%s the 50 slots)\n",
                rd32(g_mem, club), rd32(g_mem, test_star), in_side(players, test_star) ? "in" : "not in",
                in_main ? "in" : "not in");
        return;
    }
    uint32_t best = SQUAD_SLOTS;
    int32_t best_w = -1;
    for (uint32_t i = 0; i < SQUAD_SLOTS; i++) {
        uint32_t staff = rd32(g_mem, club + CLUB_SQUAD + 4u * i), data = staff ? rd32(g_mem, staff + STAFF_PLAYER) : 0;
        if (!data || !in_side(players, staff)) continue;
        int32_t w = (int16_t)rd16(g_mem, data + PLAYER_ABILITY);
        if (w > best_w) best_w = w, best = i;
    }
    if (best == SQUAD_SLOTS) return;
    uint32_t a = club + CLUB_SQUAD + 4u * best, x = rd32(g_mem, a);
    wr32(g_mem, a, rd32(g_mem, s->slots));
    wr32(g_mem, s->slots, x);
    test_star = x;
    fprintf(stderr, "recomp: squad size test: player %u of the side (ability %d) moves into extra slot 0\n",
            rd32(g_mem, x), best_w);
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

#define SQUAD_MANAGER 0xdd7ef0u     /* [this] of SQUAD_MANAGER */
#define USES_NUMBERS 0x0085add0u    /* SQUAD_MANAGER::club_uses_squad_numbers, thiscall (club, comp or 0) ret 8 */
#define SET_NUMBER 0x0085a850u      /* SQUAD_MANAGER::set_squad_number, thiscall (person, club, signed char) ret 0xc */
#define STAFF_ROWS 0xae2d0cu        /* 79 bytes a staff: +0 the main contract, -1 for none */
#define CONTRACTS 0xae1050u         /* [this] is the table of 0x50-byte contracts: +0x3a the squad number */

static uint32_t thiscall(uint32_t self, uint32_t fn, int n, uint32_t *args)
{
    Cpu saved = cpu;
    cpu.ecx = self;
    uint32_t r = rt_callback(fn, n, args);
    if (!rt_unwinding) cpu = saved;
    return r;
}

/* A player who takes an extra slot gets no squad number: the squad numbers screen and assign_club_squad_numbers
 * 0x859fe0 see the 50 slots (0x541f90), and player_regen_sign_for_club gives one only while the club's competitions
 * use them (0x85add0 at 0x7a711f). So each player of an extra slot with no number on the contract he wears at the
 * club (number_contract: his loan contract when he is on loan to it) gets the first number from 51 to 99 that no
 * contract at the club holds (main or loan, as squad_numbers.c mark_contracts reads them), through
 * SQUAD_MANAGER::set_squad_number 0x85a850 (-99 to 99 in this fork, squad_numbers.py): positive at a human's club,
 * negative at another (0x85a639). */
/* The contract whose squad number a player wears at club, as set_squad_number 0x85a850 picks it: his main contract
 * when it is with the club (0x85a8a3..0x85a8d8), else his loan contract when that is (0x85a8ea..0x85a930); -1 for
 * none (review C140). */
static int32_t number_contract(uint32_t club, uint32_t staff, uint32_t rows, uint32_t table)
{
    int32_t id = (int32_t)rd32(g_mem, club);
    for (uint32_t k = 0; k < 2; k++) {
        int32_t c = (int32_t)rd32(g_mem, rows + rd32(g_mem, staff) * 79u + 4u * k);
        if (c >= 0 && (int32_t)rd32(g_mem, table + (uint32_t)c * 0x50u + 4u) == id) return c;
    }
    return -1;
}

static void give_numbers(Side *s)
{
    uint32_t manager = rd32(g_mem, SQUAD_MANAGER), rows = rd32(g_mem, STAFF_ROWS), table = rd32(g_mem, CONTRACTS);
    table = table ? rd32(g_mem, table) : 0;
    if (!manager || !rows || !table) return;
    int missing = 0;
    for (uint32_t k = 0; k < SQUAD_EXTRA; k++) {
        uint32_t staff = rd32(g_mem, s->slots + 4u * k);
        int32_t c = staff && rd32(g_mem, staff + STAFF_PLAYER) ? number_contract(s->club, staff, rows, table) : -1;
        missing |= c >= 0 && !g_mem[table + (uint32_t)c * 0x50u + 0x3au];
    }
    if (!missing) return;
    uint32_t q[2] = {s->club, 0};
    if (!thiscall(manager, USES_NUMBERS, 2, q) || rt_unwinding) return;
    uint8_t taken[100] = {0};
    int32_t id = (int32_t)rd32(g_mem, s->club);
    for (uint32_t st = 0, count = rd32(g_mem, STAFF_COUNT); st < count; st++)
        for (uint32_t k = 0; k < 2; k++) {
            int32_t c = (int32_t)rd32(g_mem, rows + st * 79u + k * 4u);
            if (c < 0 || (int32_t)rd32(g_mem, table + (uint32_t)c * 0x50u + 4u) != id) continue;
            int n = abs((int8_t)g_mem[table + (uint32_t)c * 0x50u + 0x3au]);
            if (n < 100) taken[n] = 1;
        }
    int sign = is_human_club(s->club) ? 1 : -1;
    for (uint32_t k = 0; k < SQUAD_EXTRA && !rt_unwinding; k++) {
        uint32_t staff = rd32(g_mem, s->slots + 4u * k);
        int32_t c = staff && rd32(g_mem, staff + STAFF_PLAYER) ? number_contract(s->club, staff, rows, table) : -1;
        if (c < 0 || g_mem[table + (uint32_t)c * 0x50u + 0x3au]) continue;
        int n = 51;
        while (n < 100 && taken[n]) n++;
        if (n == 100) return;
        taken[n] = 1;
        uint32_t a[3] = {staff, s->club, (uint32_t)(int32_t)(sign * n)};
        thiscall(manager, SET_NUMBER, 3, a);
    }
}

/* The club of a staff's main contract (staff row +0, the contract's +4: the club id), as end_loan reads it
 * (0x4d0aac..0x4d0ac8); 0 for none. */
static uint32_t own_contract_club(uint32_t staff)
{
    uint32_t rows = rd32(g_mem, STAFF_ROWS), table = rd32(g_mem, CONTRACTS);
    table = table ? rd32(g_mem, table) : 0;
    if (!rows || !table || !staff) return 0;
    int32_t c = (int32_t)rd32(g_mem, rows + rd32(g_mem, staff) * 79u);
    if (c < 0) return 0;
    uint32_t id = rd32(g_mem, table + (uint32_t)c * 0x50u + 4u), count = rd32(g_mem, CLUB_COUNT);
    return id < count ? rd32(g_mem, CLUB_TABLE) + id * CLUB_SIZE : 0;
}

/* ---- The two pages of the Training and squad numbers screens (review C141, the owner's option A) ----
 *
 * Two screens list the club's 50 slots and cannot list more:
 * - Training: the session's player groups are 50 entries of 5 bytes at the session's +0 (collect_squad_schedules
 *   0x8b3410 from TRAINING_EDIT_SESSION 0x8b0a00 at 0x8b0a69), and its ten schedules follow at +0xfa (0x8b0a2a).
 *   training_screens_draw 0x8b5a10 (the build, pushed by training_screens_open 0x8b5930 with the input 0x8b83f0) reads
 *   them all.
 * - Squad numbers: the build 0x475520 and its input 0x47a9e0 read the list of 0x541f90 (0x4758ac, 0x47aca2,
 *   0x47adfb), placed between the two strips of numbers.
 * So for a club with players in extra slots both screens get a button, "Players 51-75" / "Players 1-50". The second
 * page puts the players of the extra slots into the 50 slots, in the places of the 50's least weight that no tactic
 * selects (weight_of), before the screen reads them; the first page is the usual swap (rebalance). A schedule is the
 * player's own (his entry of the player data, 0x8b39f0) and a number his contract's (0x85a850 writes it at once,
 * 0x47a9e0), so what the human sets on a page stays when the slots change. The team pick of a match swaps the selected
 * and best back first (squad_size_pick_before), and so does the next game day. */
#define PAGE_ID 0x7d3eu             /* the button's widget id, which the original does not use (options_screen.c 0x7d3d) */
#define SCREENS 0xb74450u
#define NODE_SLOT 0x7ff010u         /* thiscall on S (slot) */
#define AREA_CREATE 0x55fba0u       /* thiscall on a Display, 11 args */
#define CELL_BUTTON 0x8040a0u       /* thiscall on S, 11 args: a button in a cell of an area */
#define DISPLAYS 0xb74c4cu          /* the Display of a channel, 0x300 bytes apart */
#define CHANNEL 0xb77c7au           /* s16 */
#define WIDGETS 0xba95eu            /* Display + this: widget 0, 0x18c bytes each; its id at +8 */
#define WIDGET_SIZE 0x18cu
#define BUTTON_COLOUR 0xae317eu
#define BUTTON_TEXT 0xae3184u
#define TEXT_BUFFER 0xde1f64u       /* the original's text buffer: a create copies the text */
#define REBUILD 0xfffffff5u         /* an input's answer: build the screen again (views.c) */
#define TRAINING 0xde1f44u          /* [this] of TRAINING_MANAGER */
#define COLLECT_SCHEDULES 0x008b3410u   /* thiscall (club, session) ret 8 */
#define APPLY_SESSION 0x008b0b40u   /* TRAINING_EDIT_SESSION::apply_changes, thiscall */
#define SESSION_CLUB 0x806u         /* the session's club (0x8b0a57) */

static uint32_t human_club(void);
static int last_day = -1;           /* the game day of the human turn's last tidy and swap */
static int c148_watch;              /* the test: the day's processing looks at the 50 (0x59b9c0) */
static int page_two;                /* the human chose "Players 51-75" */
static uint32_t second_page[SQUAD_EXTRA];   /* the players of the extra slots when the second page was made */

static uint32_t node_slot(int n)
{
    uint32_t a[1] = {(uint32_t)n};
    return thiscall(SCREENS, NODE_SLOT, 1, a);
}

static uint32_t display(void)
{
    return rd32(g_mem, DISPLAYS + (uint32_t)(int32_t)(int16_t)rd16(g_mem, CHANNEL) * 0x300u);
}

/* The second page: every player of the extra slots into the 50, each in the place of the 50's least weight that no
 * tactic selects (an empty slot first). A player who cannot move stays in his extra slot. */
static void arrange_two(Side *s)
{
    int32_t main_w[SQUAD_SLOTS];
    for (uint32_t i = 0; i < SQUAD_SLOTS; i++) main_w[i] = weight_of(s->club, rd32(g_mem, s->club + CLUB_SQUAD + 4u * i));
    for (uint32_t k = 0; k < SQUAD_EXTRA; k++) second_page[k] = rd32(g_mem, s->slots + 4u * k);
    for (uint32_t k = 0; k < SQUAD_EXTRA && !rt_unwinding; k++) {
        uint32_t staff = rd32(g_mem, s->slots + 4u * k);
        if (!staff) continue;
        uint32_t lo = SQUAD_SLOTS;
        for (uint32_t i = 0; i < SQUAD_SLOTS; i++)
            if (main_w[i] < 100000 && main_w[i] != INT32_MAX && (lo == SQUAD_SLOTS || main_w[i] < main_w[lo])) lo = i;
        if (lo == SQUAD_SLOTS) break;
        uint32_t a = s->club + CLUB_SQUAD + 4u * lo;
        wr32(g_mem, s->slots + 4u * k, rd32(g_mem, a));
        wr32(g_mem, a, staff);
        main_w[lo] = INT32_MAX;             /* a player of the second page: he stays */
    }
}

/* Before a screen reads the club's 50 slots: the page the human chose. */
static void arrange_page(uint32_t club)
{
    Side *s = sides ? find(club) : NULL;
    if (!s) return;
    if (page_two) arrange_two(s);
    else rebalance(s);
    arranged_two = page_two;
}

static void page_button(int x1, int y1, int x2, int y2)
{
    uint32_t a[11] = {(uint32_t)x1, (uint32_t)y1, (uint32_t)x2, (uint32_t)y2, 1, 0, 1, 0, 1, 0, 0xffffffffu};
    uint32_t area = (uint32_t)(int32_t)(int16_t)thiscall(display(), AREA_CREATE, 11, a);
    if (rt_unwinding) return;
    win_put_str(TEXT_BUFFER, page_two ? "Players 1-50" : "Players 51-75", 0x40);
    uint32_t b[11] = {area, 0, 0, 0x30, rd16(g_mem, BUTTON_COLOUR), 0xc, 3, rd16(g_mem, BUTTON_TEXT), TEXT_BUFFER,
                      PAGE_ID, 0};
    thiscall(SCREENS, CELL_BUTTON, 11, b);
}

static int is_page_button(int16_t w)
{
    return w >= 0 && w < 1200 && rd16(g_mem, display() + WIDGETS + 8u + (uint32_t)w * WIDGET_SIZE) == PAGE_ID;
}

static uint32_t page_presses = 0xffffffffu;

/* A held button repeats: one press, one change of page. */
static int new_press(void)
{
    if (win_press_count() == page_presses) return 0;
    page_presses = win_press_count();
    return 1;
}

static int shows_button(uint32_t club)
{
    return club && is_club(club) && find(club) && squad_size_extra_count(club) > 0;
}

/* Training: collect_squad_schedules 0x8b3410 fills the session's 50 entries from the club's 50 slots. */
void o_008b3410(void);
RT_WRAP(008b3410, collect_squad_schedules)
{
    uint32_t club = rt_arg(0);
    if (sides) arrange_page(club);
    if (rt_unwinding) return;
    o_008b3410();
    Side *s = sides ? find(club) : NULL;
    if (rt_unwinding || !s || !log_on()) return;
    int extra = 0;                                      /* players of the second page now in the 50 */
    for (uint32_t i = 0; page_two && i < SQUAD_SLOTS; i++) {
        uint32_t staff = rd32(g_mem, club + CLUB_SQUAD + 4u * i);
        for (uint32_t k = 0; staff && k < SQUAD_EXTRA; k++) extra += staff == second_page[k];
    }
    fprintf(stderr, "recomp: squad size: training list of club %u, page %d: %d players of the second page\n",
            rd32(g_mem, club), page_two + 1, extra);
}

static uint32_t training_club(void)
{
    uint32_t session = node_slot(0);
    return session && rt_readable(session) ? rd32(g_mem, session + SESSION_CLUB) : 0;
}

/* The schedules set on the other page of the open Training session: staff and schedule, until Ok or Cancel. */
#define SET_SCHEDULE 0x008b2250u    /* TRAINING_MANAGER::set_player_schedule, thiscall (staff, schedule) ret 8 */
static uint32_t pending_staff[SQUAD_SLOTS + SQUAD_EXTRA];
static uint8_t pending_schedule[SQUAD_SLOTS + SQUAD_EXTRA];
static int pending_count;

static void hold_pending(uint32_t session)
{
    for (uint32_t i = 0; i < SQUAD_SLOTS; i++) {
        uint32_t staff = rd32(g_mem, session + 5u * i);
        if (!staff) continue;
        int k = 0;
        while (k < pending_count && pending_staff[k] != staff) k++;
        if (k == pending_count) {
            if (pending_count == (int)(SQUAD_SLOTS + SQUAD_EXTRA)) continue;
            pending_staff[pending_count++] = staff;
        }
        pending_schedule[k] = g_mem[session + 5u * i + 4u];
    }
}

static void show_pending(uint32_t session)
{
    for (uint32_t i = 0; i < SQUAD_SLOTS; i++)
        for (int k = 0; k < pending_count; k++)
            if (rd32(g_mem, session + 5u * i) == pending_staff[k]) g_mem[session + 5u * i + 4u] = pending_schedule[k];
}

/* TRAINING_EDIT_SESSION 0x8b0a00, thiscall (club) ret 4: a new session (the screen opens, after a Cancel too) has
 * nothing pending. */
void o_008b0a00(void);
RT_WRAP(008b0a00, training_session_make)
{
    pending_count = 0;
    o_008b0a00();
    if (!rt_unwinding && page_two && log_on()) c148_watch = 1;     /* the test: the day after this screen */
}

/* apply_changes 0x8b0b40, thiscall: Ok (0x8b968c) and leaving the screen another way (0x8b97b5) store the session's
 * list (0x8b0ba4..0x8b0bbe, set_player_schedule 0x8b2250); the schedules that wait for players of the other page are
 * stored the same way. */
void o_008b0b40(void);
RT_WRAP(008b0b40, training_session_apply)
{
    uint32_t session = cpu.ecx;
    o_008b0b40();
    if (rt_unwinding || !pending_count) return;
    uint32_t result = cpu.eax;
    for (int k = 0; k < pending_count && !rt_unwinding; k++) {
        int listed = 0;
        for (uint32_t i = 0; i < SQUAD_SLOTS && !listed; i++) listed = rd32(g_mem, session + 5u * i) == pending_staff[k];
        if (listed) continue;
        uint32_t a[2] = {pending_staff[k], pending_schedule[k]};
        thiscall(rd32(g_mem, TRAINING), SET_SCHEDULE, 2, a);
    }
    pending_count = 0;
    if (!rt_unwinding) cpu.eax = result;
}

/* Once a paged screen is left, the first page comes back (review C148): the day's processing reads the 50 slots. */
static void first_page_back(void)
{
    if (!arranged_two) return;
    if (log_on()) fprintf(stderr, "recomp: squad size: the first page comes back\n");
    uint32_t club = human_club();
    Side *s = club ? find(club) : NULL;
    if (s) rebalance(s);
    arranged_two = 0;
}

/* 1 while Training or Squad Numbers is the screen on top: the current node of the channel (0xb74c26 + 0xc, as
 * squad_numbers.c reads it) names its build (0x8b5a10 pushed at 0x8b5954, 0x475520). */
static int paged_screen_open(void)
{
    uint32_t node = rd32(g_mem, 0xb74c32u + (uint32_t)(int32_t)(int16_t)rd16(g_mem, CHANNEL) * 0x300u);
    uint32_t build = node && rt_readable(node) ? rd32(g_mem, node) : 0;
    return build == 0x8b5a10u || build == 0x475520u;
}

/* The input poll 0x55f620 (user32.c), which runs while any screen waits and while the days run: once neither paged
 * screen is on top, the first page comes back (review C148). Ok and Cancel of Training end the screen themselves
 * (0x8b968c..0x8b96a9) and never reach its leave 0x8b97a0, so the poll is where the screen's end is seen. */
void squad_size_poll(void)
{
    if (!arranged_two || !sides || paged_screen_open()) return;
    Cpu saved = cpu;
    first_page_back();
    if (!rt_unwinding) cpu = saved;
}

static void pages_reset(void)
{
    last_day = -1;
    page_two = 0;
    arranged_two = 0;
    pending_count = 0;
}

void o_008b5a10(void);
RT_WRAP(008b5a10, training_build)
{
    o_008b5a10();
    if (rt_unwinding || !sides) return;
    Cpu saved = cpu;
    if (shows_button(training_club())) page_button(365, 125, 525, 145);     /* between View and Coaches */
    if (!rt_unwinding) cpu = saved;
}

void o_008b83f0(void);
RT_WRAP(008b83f0, training_input)
{
    int16_t w = (int16_t)rt_arg(0);
    if (!sides || !is_page_button(w)) {
        o_008b83f0();
        return;
    }
    if (new_press()) {
        uint32_t session = node_slot(0), club = training_club();
        Cpu saved = cpu;
        /* The schedules set on this page wait (pending) until Ok applies the session, and Cancel drops them with it;
         * the list is made again for the other page and shows what waits for its players. */
        hold_pending(session);
        page_two = !page_two;
        uint32_t a[2] = {club, session};
        thiscall(rd32(g_mem, TRAINING), COLLECT_SCHEDULES, 2, a);
        if (rt_unwinding) return;
        show_pending(session);
        cpu = saved;
        if (log_on()) fprintf(stderr, "recomp: squad size: training screen of club %u shows page %d\n",
                              rd32(g_mem, club), page_two + 1);
    }
    rt_ret_cdecl(REBUILD);
}

/* Squad numbers: the build 0x475520 reads the human's club through 0x541f90, and so does its input. */
void o_00475520(void);
RT_WRAP(00475520, squad_numbers_build)
{
    uint32_t club = sides ? human_club() : 0;
    if (club) arrange_page(club);
    if (rt_unwinding) return;
    o_00475520();
    if (rt_unwinding || !club) return;
    Cpu saved = cpu;
    if (shows_button(club)) page_button(365, 145, 525, 165);                /* between Sort By and Auto */
    if (!rt_unwinding) cpu = saved;
}

void o_0047a9e0(void);
RT_WRAP(0047a9e0, squad_numbers_input)
{
    int16_t w = (int16_t)rt_arg(0);
    if (!sides || !is_page_button(w)) {
        o_0047a9e0();
        return;
    }
    if (new_press()) {
        page_two = !page_two;
        if (log_on()) fprintf(stderr, "recomp: squad size: squad numbers screen shows page %d\n", page_two + 1);
    }
    rt_ret_cdecl(REBUILD);
}

/* assign_club_squad_numbers 0x859fe0, thiscall (club, keep) ret 8 (the screen's Auto, and the original's own
 * numbering): it numbers the 50 slots. On the second page it numbers the first page's 50 instead, so a player of the
 * other page never gets a number that one of this page holds; the second page comes back after it. */
void o_00859fe0(void);
RT_WRAP(00859fe0, assign_club_squad_numbers)
{
    uint32_t club = rt_arg(0);
    Side *s = sides ? find(club) : NULL;
    int two = s && arranged_two;
    if (two) rebalance(s);
    if (rt_unwinding) return;
    o_00859fe0();
    if (!rt_unwinding && two) {
        Cpu saved = cpu;
        arrange_two(s);
        arranged_two = 1;
        if (!rt_unwinding) cpu = saved;
    }
}

/* The test of review C141 (RECOMP_TEST_SQUAD_SIZE, once, at a human turn when the human's club has extra slots): the
 * youngest player of the extra slots is set up on the second page as the two screens do it. A Training session
 * (TRAINING_EDIT_SESSION 0x8b0a00, as training_screens_open 0x8b598f makes it) lists him; his entry's schedule (+4)
 * changes and apply_changes 0x8b0b40 stores it (the screen's Ok, 0x8b968c). Then set_squad_number 0x85a850 gives him
 * 77, as the squad numbers input does (0x47a9e0). Back on the first page he is in an extra slot again and keeps both;
 * the second page stays chosen, so the next team pick must still follow the tactics (squad_size_pick_before). */
#define SESSION_SIZE 0x819u         /* the allocation of training_screens_open (0x8b596b) */
#define SESSION_MAKE 0x008b0a00u    /* thiscall (club) ret 4 */
#define TRAINING_ENTRIES 0x651du    /* [TRAINING + this]: 6 bytes for each player data id, +0 the schedule (0x8b358d) */
#define STAFF_AGE 0x18u             /* the age byte (0x8cf9a8) */

static int session_schedule(uint32_t session, uint32_t staff)
{
    for (uint32_t i = 0; i < SQUAD_SLOTS; i++)
        if (rd32(g_mem, session + 5u * i) == staff) return g_mem[session + 5u * i + 4u];
    return -1;
}

static int own_schedule(uint32_t staff)
{
    uint32_t data = rd32(g_mem, staff + STAFF_PLAYER), entries = rd32(g_mem, rd32(g_mem, TRAINING) + TRAINING_ENTRIES);
    return data && entries ? g_mem[entries + rd32(g_mem, data) * 6u] : -1;
}

/* Review C148: with the second page left in the 50 (above), the day's processing must find the selected and best in
 * the 50 again. FinanceTable::daily_update 0x59b9c0 runs early in each day's processing (game_main_day_loop); the
 * test says at its first call after the page test whether an extra slot holds a player who weighs more than one of
 * the 50 (the swap's own rule). */

void o_0059b9c0(void);
RT_WRAP(0059b9c0, finance_daily_update)
{
    /* The day's processing starts (the daily finance pass, once a day from the day loop): the first page in the 50,
     * even when Continue was pressed with a paged screen on top (the reviewer's note on C148). Before the test's look. */
    if (arranged_two && sides) {
        Cpu saved = cpu;
        if (log_on()) fprintf(stderr, "recomp: squad size: the day's processing starts: the first page back\n");
        first_page_back();
        if (rt_unwinding) return;
        cpu = saved;
    }
    if (c148_watch && log_on()) {
        c148_watch = 0;
        Cpu saved = cpu;
        uint32_t club = human_club();
        Side *s = club ? find(club) : NULL;
        int best = 1;
        if (s) {
            int32_t lo = INT32_MAX, hi = -1;
            for (uint32_t i = 0; i < SQUAD_SLOTS; i++) {
                int32_t w = weight_of(club, rd32(g_mem, club + CLUB_SQUAD + 4u * i));
                if (w < lo) lo = w;
            }
            for (uint32_t k = 0; k < SQUAD_EXTRA; k++) {
                int32_t w = weight_of(club, rd32(g_mem, s->slots + 4u * k));
                if (w > hi) hi = w;
            }
            best = hi <= lo;
        }
        if (rt_unwinding) return;
        cpu = saved;
        fprintf(stderr, "recomp: squad size test: the day's processing starts with the 50 holding the selected and "
                "best %d\n", best);
    }
    o_0059b9c0();
}

static void page_test_turn(void)
{
    static int done;
    uint32_t club = log_on() && !done && sides ? human_club() : 0;
    Side *s = club ? find(club) : NULL;
    if (!s || squad_size_extra_count(club) < 2) return;
    done = 1;
    uint32_t young = 0;
    for (uint32_t k = 0; k < SQUAD_EXTRA; k++) {
        uint32_t p = rd32(g_mem, s->slots + 4u * k);
        if (p && rd32(g_mem, p + STAFF_PLAYER) && rd32(g_mem, p + STAFF_CLUB) == club &&
            (!young || g_mem[p + STAFF_AGE] < g_mem[young + STAFF_AGE])) young = p;
    }
    if (!young) return;
    Cpu saved = cpu;
    uint32_t make[1] = {club};
    page_two = 0;
    uint32_t first = rt_alloc(SESSION_SIZE);
    thiscall(first, SESSION_MAKE, 1, make);
    if (rt_unwinding) return;
    int on_first = session_schedule(first, young) >= 0;
    page_two = 1;
    uint32_t second = rt_alloc(SESSION_SIZE);
    thiscall(second, SESSION_MAKE, 1, make);
    if (rt_unwinding) return;
    int was = session_schedule(second, young), want = was == 2 ? 3 : 2;
    for (uint32_t i = 0; was >= 0 && i < SQUAD_SLOTS; i++)
        if (rd32(g_mem, second + 5u * i) == young) g_mem[second + 5u * i + 4u] = (uint8_t)want;
    thiscall(second, APPLY_SESSION, 0, NULL);
    uint32_t number[3] = {young, club, 77};
    if (!rt_unwinding) thiscall(rd32(g_mem, SQUAD_MANAGER), SET_NUMBER, 3, number);
    if (rt_unwinding) return;
    page_two = 0;
    rebalance(s);                                       /* the first page, as the next game day makes it */
    if (rt_unwinding) return;
    page_two = 1;                                       /* left chosen, as a human may leave it */
    cpu = saved;
    uint32_t rows = rd32(g_mem, STAFF_ROWS), table = rd32(g_mem, rd32(g_mem, CONTRACTS));
    int32_t c = number_contract(club, young, rows, table);
    fprintf(stderr, "recomp: squad size test: pages: staff %u (age %u) on the first page %d, on the second %d; schedule "
            "%d set to %d, now %d; number now %d; back in an extra slot %u\n", rd32(g_mem, young),
            g_mem[young + STAFF_AGE], on_first, was >= 0, was, want, own_schedule(young),
            c >= 0 ? abs((int8_t)g_mem[table + (uint32_t)c * 0x50u + 0x3au]) : 0, rt_squad_find(club, young) ? 1u : 0u);
    /* Cancel and Ok across a page turn (review C148): a schedule set on the second page waits while the session
     * shows the first page; Cancel (a new session, 0x8b0a00) stores nothing, Ok (apply_changes) stores it. */
    int results[2];
    for (int ok = 0; ok < 2 && !rt_unwinding; ok++) {
        int before = own_schedule(young), next = before == 4 ? 5 : 4;
        page_two = 1;
        uint32_t session = rt_alloc(SESSION_SIZE);
        thiscall(session, SESSION_MAKE, 1, make);
        for (uint32_t i = 0; !rt_unwinding && i < SQUAD_SLOTS; i++)
            if (rd32(g_mem, session + 5u * i) == young) g_mem[session + 5u * i + 4u] = (uint8_t)next;
        hold_pending(session);                          /* the page turn, as training_input does it */
        page_two = 0;
        uint32_t refill[2] = {club, session};
        if (!rt_unwinding) thiscall(rd32(g_mem, TRAINING), COLLECT_SCHEDULES, 2, refill);
        if (rt_unwinding) return;
        show_pending(session);
        if (ok) thiscall(session, APPLY_SESSION, 0, NULL);
        else thiscall(rt_alloc(SESSION_SIZE), SESSION_MAKE, 1, make);   /* Cancel: the next session drops it */
        if (rt_unwinding) return;
        results[ok] = own_schedule(young) == (ok ? next : before);
    }
    if (rt_unwinding) return;
    page_two = 1;
    fprintf(stderr, "recomp: squad size test: pages: Cancel across a page turn stores nothing %d, Ok stores it %d\n",
            results[0], results[1]);
    arrange_page(club);                                 /* the second page left in the 50, as an open screen has it */
    if (!rt_unwinding) cpu = saved;
    c148_watch = 1;
}

/* ---- The human turn (testrun.c) ---- */

#define REGEN_SIGN 0x007a6f10u      /* player_regen_sign_for_club, stdcall (staff, club), ret 8: a slot, a contract */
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

/* The loan of a player of an extra slot (review C132). The original keeps a player loaned out in his own club's squad
 * while his club link +0x39 names the borrower: sign_loan_contract 0x4d01e0 adds him to the borrower (0x4d041f) and
 * takes him out of no squad, and end_loan 0x4d07e0 sets +0x39 back (0x4d0ad0) and looks for him in the parent's squad
 * only (0x4d0b19). So his extra slot must stay his. When no player of the extra slots is out on loan, the test loans
 * one (as original_faults.c rt_squad_loan_test: STAFF_CONTRACT 0x85e590, a year, sign_loan_contract) to a club of the
 * same nation with room, tidies as a human turn does and says where he is. When one is out on loan (a later run that
 * loads that save), it ends the loan through end_loan and says where he is. */
#define LOAN_CONTRACT 0x0085e590u   /* STAFF_CONTRACT, thiscall (staff, club, date, 0, 1, 1) */
#define SIGN_LOAN 0x004d01e0u       /* CONTRACT_MANAGER::sign_loan_contract, thiscall (contract) ret 4 */
#define END_LOAN 0x004d07e0u        /* CONTRACT_MANAGER::end_loan, thiscall (staff) ret 4 */
#define CLUB_NATION 0x53u

static void loan_test(uint32_t club)
{
    Side *s = find(club);
    uint32_t manager = rd32(g_mem, CONTRACTS);
    if (!s || !manager) return;
    for (uint32_t k = 0; k < SQUAD_EXTRA; k++) {
        uint32_t p = rd32(g_mem, s->slots + 4u * k);
        if (!p || rd32(g_mem, p + STAFF_CLUB) == club) continue;
        uint32_t a[1] = {p};
        thiscall(manager, END_LOAN, 1, a);
        if (rt_unwinding) return;
        fprintf(stderr, "recomp: squad size test: loan of staff %u ends: in his extra slot %u, club link back %u\n",
                rd32(g_mem, p), rt_squad_find(club, p) ? 1u : 0u, rd32(g_mem, p + STAFF_CLUB) == club);
        return;
    }
    uint32_t table = rd32(g_mem, CLUB_TABLE), count = rd32(g_mem, CLUB_COUNT), to = 0;
    for (uint32_t c = 0; c < count && !to; c++) {
        uint32_t other = table + c * CLUB_SIZE;
        if (other == club || is_national(other) || is_human_club(other) ||
            rd32(g_mem, other + CLUB_NATION) != rd32(g_mem, club + CLUB_NATION) || squad_count(other) > 40) continue;
        to = other;
    }
    uint32_t p = 0;
    for (uint32_t k = 0; k < SQUAD_EXTRA && !p; k++) {
        uint32_t q = rd32(g_mem, s->slots + 4u * k);
        if (q && rd32(g_mem, q + STAFF_PLAYER) && own_contract_club(q) == club) p = q;
    }
    if (!to || !p) return;
    uint32_t contract = rt_alloc(0x50);
    uint32_t make[6] = {p, to, GAME_DATE, 0, 1, 1};
    thiscall(contract, LOAN_CONTRACT, 6, make);
    if (rt_unwinding) return;
    memcpy(g_mem + contract + 0x2du, g_mem + GAME_DATE, 5);
    wr16(g_mem, contract + 0x2fu, (uint16_t)(rd16(g_mem, GAME_DATE + 2u) + 1u));    /* the loan ends in a year */
    uint32_t sign[1] = {contract};
    thiscall(manager, SIGN_LOAN, 1, sign);
    if (rt_unwinding) return;
    uint32_t borrower = 0;
    for (uint32_t i = 0; i < SQUAD_SLOTS; i++) borrower |= rd32(g_mem, to + CLUB_SQUAD + 4u * i) == p;
    tidy(s);
    fprintf(stderr, "recomp: squad size test: loan of staff %u to club %u: in the borrower's squad %u, club link to the "
            "borrower %u, after a tidy in his extra slot %u\n", rd32(g_mem, p), rd32(g_mem, to), borrower,
            rd32(g_mem, p + STAFF_CLUB) == to, rt_squad_find(club, p) ? 1u : 0u);
}

/* A player of another club with a squad number comes on loan to the club, whose 50 slots are full (review C140): he
 * takes an extra slot (sign_loan_contract 0x4d01e0 adds him at 0x4d041f), and give_numbers must give him a number on
 * his loan contract (staff row +4), which set_squad_number 0x85a850 writes for a club that is not his main contract's
 * (0x85a8ea..0x85a930). Once in each run. */
static void loan_in_test(uint32_t club)
{
    static int done;
    Side *s = find(club);
    uint32_t manager = rd32(g_mem, CONTRACTS), rows = rd32(g_mem, STAFF_ROWS);
    uint32_t table = manager ? rd32(g_mem, manager) : 0;
    if (done || !s || !table || !rows) return;
    done = 1;
    uint32_t clubs = rd32(g_mem, CLUB_TABLE), count = rd32(g_mem, CLUB_COUNT), p = 0;
    for (uint32_t c = 0; c < count && !p; c++) {
        uint32_t from = clubs + c * CLUB_SIZE;
        if (from == club || is_national(from) || is_human_club(from) ||
            rd32(g_mem, from + CLUB_NATION) != rd32(g_mem, club + CLUB_NATION)) continue;
        for (uint32_t i = 0; i < SQUAD_SLOTS && !p; i++) {
            uint32_t q = rd32(g_mem, from + CLUB_SQUAD + 4u * i);
            if (!q || !rd32(g_mem, q + STAFF_PLAYER) || rd32(g_mem, q + STAFF_CLUB) != from) continue;
            int32_t main_c = (int32_t)rd32(g_mem, rows + rd32(g_mem, q) * 79u);
            int32_t loan_c = (int32_t)rd32(g_mem, rows + rd32(g_mem, q) * 79u + 4u);
            if (main_c >= 0 && loan_c < 0 && g_mem[table + (uint32_t)main_c * 0x50u + 0x3au] &&
                own_contract_club(q) == from) p = q;
        }
    }
    if (!p) return;
    uint32_t contract = rt_alloc(0x50);
    uint32_t make[6] = {p, club, GAME_DATE, 0, 1, 1};
    thiscall(contract, LOAN_CONTRACT, 6, make);
    if (rt_unwinding) return;
    memcpy(g_mem + contract + 0x2du, g_mem + GAME_DATE, 5);
    wr16(g_mem, contract + 0x2fu, (uint16_t)(rd16(g_mem, GAME_DATE + 2u) + 1u));
    uint32_t sign[1] = {contract};
    thiscall(manager, SIGN_LOAN, 1, sign);
    if (rt_unwinding) return;
    /* The loan cleared the virtual players of the club's 50 (VIRTUAL_STAFF::remove_virtual_players 0x90d860 at
     * 0x4d03e5), so he may have taken one of the 50: then he changes places with the player of extra slot 1, as the
     * swap does with a fringe player (his parent's number stays on his main contract). */
    for (uint32_t i = 0; i < SQUAD_SLOTS; i++) {
        uint32_t at = club + CLUB_SQUAD + 4u * i;
        if (rd32(g_mem, at) != p) continue;
        wr32(g_mem, at, rd32(g_mem, s->slots + 4u));
        wr32(g_mem, s->slots + 4u, p);
    }
    give_numbers(s);
    if (rt_unwinding) return;
    int32_t loan_c = (int32_t)rd32(g_mem, rows + rd32(g_mem, p) * 79u + 4u);
    int n = loan_c >= 0 ? abs((int8_t)g_mem[table + (uint32_t)loan_c * 0x50u + 0x3au]) : 0;
    uint32_t in_main = 0;
    for (uint32_t i = 0; i < SQUAD_SLOTS; i++) in_main |= rd32(g_mem, club + CLUB_SQUAD + 4u * i) == p;
    fprintf(stderr, "recomp: squad size test: loan in of staff %u: in an extra slot %u, number at the club %d (in the 50 "
            "%u, club link %u, %d players)\n", rd32(g_mem, p), rt_squad_find(club, p) ? 1u : 0u, n, in_main,
            rd32(g_mem, p + STAFF_CLUB) == club, squad_count(club));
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
    /* Squad numbers: the number of each player's main contract (staff row [0xae2d0c] + id * 79, +0 the contract;
     * contracts [[0xae1050]] + index * 0x50, +0x3a the signed byte number), as squad_numbers.c reads them. */
    Side *mine = find(club);
    if (mine) give_numbers(mine);
    if (rt_unwinding) return;
    int numbered = 0, extra = 0, low = 100, high = 0, twice = 0;
    uint8_t seen[128] = {0};
    uint32_t rows = rd32(g_mem, 0xae2d0cu), contracts = rd32(g_mem, 0xae1050u);
    contracts = contracts ? rd32(g_mem, contracts) : 0;
    for (uint32_t k = 0; mine && rows && contracts && k < SQUAD_EXTRA; k++) {
        uint32_t staff = rd32(g_mem, mine->slots + 4u * k);
        if (!staff) continue;
        extra++;
        int32_t c = (int32_t)rd32(g_mem, rows + rd32(g_mem, staff) * 79u);
        int n = c >= 0 ? abs((int8_t)g_mem[contracts + (uint32_t)c * 0x50u + 0x3au]) : 0;
        if (!n) continue;
        numbered++;
        if (n < low) low = n;
        if (n > high) high = n;
        twice += seen[n]++ != 0;
    }
    /* A number of an extra slot that one of the 50 holds too counts as twice as well. */
    for (uint32_t i = 0; numbered && rows && contracts && i < SQUAD_SLOTS; i++) {
        uint32_t staff = rd32(g_mem, club + CLUB_SQUAD + 4u * i);
        int32_t c = staff ? (int32_t)rd32(g_mem, rows + rd32(g_mem, staff) * 79u) : -1;
        int n = c >= 0 ? abs((int8_t)g_mem[contracts + (uint32_t)c * 0x50u + 0x3au]) : 0;
        if (n && seen[n]) twice++;
    }
    fprintf(stderr, "recomp: squad size test: %d of the %d players in extra slots have a squad number (%d to %d, %d "
            "taken twice)\n", numbered, extra, numbered ? low : 0, high, twice);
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
    loan_test(club);
    if (rt_unwinding) return;
    loan_in_test(club);
}

/* The human turn runs many times in a game day (testrun.c, as checks.c counts its day): the tidy, the swap and the
 * numbers run once a day, so a page of the screens below stays while the human works on it. */
void squad_size_turn(void)
{
    int day = (int16_t)rd16(g_mem, GAME_DATE + 2u) * 366 + (int16_t)rd16(g_mem, GAME_DATE);
    if (day != last_day) {
        last_day = day;
        squad_size_tidy();
        for (int i = 0; i < sides && !rt_unwinding; i++) rebalance(&side[i]);
    }
    /* The day's processing runs inside the human turn (a holiday's days, Continue): the second page stays only while
     * its screen is on top (review C148). */
    if (arranged_two && !paged_screen_open()) first_page_back();
    test_fill();
    for (int i = 0; i < sides && !rt_unwinding; i++) give_numbers(&side[i]);
    page_test_turn();
}
