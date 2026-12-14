/* Star players (0.8.0 slice 15, issue 123; docs/research/2026-12-02-colours-stars-0.8.0.md).
 *
 * A small star at the right end of the name of each of the three best players in the squad list. The
 * list is the original's squad screen 0x456900 (club_screen_draw_squad_tab); a name is a cell button
 * 0x8040a0 made at 0x45ba84 (the site of foreign.c), with the staff record in its data. Option
 * star_players, on by default.
 *
 * The three best players: the best XI rating of the picker (picker_ratings, picker.c; pick_score.h): a
 * player's rating is his best value over the 11 slots of the manager's current tactic, from the key
 * attributes that the viewer's screens show (a hidden attribute counts for nothing, Q111). Injured and
 * suspended players count: the star shows the key players of the squad, not the eleven of the next
 * match. The rating only reads player records and the attribute getters: no fixture search and no
 * availability test, which allocate on the game's heap. star_rank.h takes the three with the highest
 * rating, a tie to the lower staff address.
 *
 * Display only: the runtime changes no game record and no text of the list. It draws the star on the
 * game's draw surface after the game draws the name widget (views_widget_drawn, as the stars of Best XI).
 * The ranking runs once for each build of the list, at its first name. A mark is the display, the widget
 * number and the staff record of a name (star_rank.h). The display reset 0x55f7c0 (names.c) forgets the
 * marks of that display and the ranking, and a mark counts only while the top screen is the squad screen
 * node 0x454900 with tab 1 (0x456900 is a callee of it, called at 0x455266). The squad list puts two names in one row (0x45c013), so the marks do not depend on rows.
 * Nothing is measured with the game's text engine (names.c: that moves the game's memory). The star is
 * drawn before names.c takes the hash of the widget, so covered() (clickable names) counts it as drawn text.
 */
#include "win.h"
#include "squad_size.h"
#include "draw.h"
#include "options.h"
#include "views.h"
#include "star_rank.h"

#include <stdio.h>
#include <stdlib.h>
#include <string.h>

extern const uint32_t rt_site_squad_name;

#define SCREENS 0xb74450u           /* the screen stack: this of 0x7ff010 */
#define NODE_SLOT 0x7ff010u         /* thiscall (slot) */
#define DISPLAYS 0xb74c4cu          /* the Display of a player slot, 0x300 bytes apart */
#define PLAYER_SLOT 0xb77c7au       /* s16: the player slot that has the turn */
#define PLAYER_MANAGER 0xb74c26u    /* per player slot, 0x300 bytes apart: the manager */
#define WIDGETS 0xba95eu            /* Display + this: widget 0; 0x18c bytes each */
#define WIDGET_SIZE 0x18cu
#define WIDGET_ID 8u                /* in a widget: s16 id */
#define WIDGET_DATA 0x48u           /* in a widget: the data (assistant.c: id + 0x40) */
#define NO_DRAW 0xaebe0cu           /* not 0: the draw functions of the original draw nothing */
#define DRAW_SURFACE 0xaebde4u      /* the surface that the draw functions of the original draw on */
#define YELLOW 0xaebdecu            /* u16: the yellow of the original's texts */
#define CLUBS 0xae23b4u             /* pointer to the club records */
#define CLUB_SIZE 0x245u
#define PROFILE_ID 0x7d7u           /* a name button: a staff profile (foreign.c) */
#define PROFILE_ID_2 0x7dcu
#define SQUAD_BUILD 0x454900u       /* the build of the club screen node (pushed at 0x453e2c, 0x454444): [top node] */
#define SQUAD_TAB 1                 /* node slot 4: tab 1 is the squad list (assistant.c) */
#define TOP_NODE (SCREENS + 0x7d4u + 0x0eu)

static uint32_t call_this(uint32_t fn, uint32_t self, int n, const uint32_t *args)
{
    Cpu saved = cpu;
    cpu.ecx = self;
    uint32_t r = rt_callback(fn, n, args);
    cpu = saved;
    return r;
}

static uint32_t node_slot(int n)
{
    uint32_t a[1] = {(uint32_t)n};
    return call_this(NODE_SLOT, SCREENS, 1, a);
}

static uint32_t player_slot_offset(void) { return (uint32_t)(int32_t)(int16_t)rd16(g_mem, PLAYER_SLOT) * 0x300u; }

/* The club at address a, or 0 when a is not a club record. */
static uint32_t club_at(uint32_t a)
{
    uint32_t base = rd32(g_mem, CLUBS);
    if (!base || a < base || (a - base) % CLUB_SIZE) return 0;
    return rd32(g_mem, a) == (a - base) / CLUB_SIZE ? a : 0;
}

static struct {
    uint32_t club;
    uint32_t star[STAR_COUNT];
    int valid;
} cache;

static StarMarks marks;

/* The three best players of the club's squad for the manager who has the turn: 0 where none. */
static void rank(uint32_t club, uint32_t out[STAR_COUNT])
{
    Tactic current;
    for (int i = 0; i < STAR_COUNT; i++) out[i] = 0;
    uint32_t manager = rd32(g_mem, PLAYER_MANAGER + player_slot_offset());
    if (tactics_list(manager, &current, 1) < 1) return;
    uint32_t ids[SQUAD_SLOTS + SQUAD_EXTRA];         /* the extra slots too (squad_size.c) */
    int rating[SQUAD_SLOTS + SQUAD_EXTRA];
    int n = picker_ratings(club, current.masks, manager, ids, rating, SQUAD_SLOTS + SQUAD_EXTRA);
    star_rank(ids, rating, n, out);
}

static int is_star(uint32_t person)
{
    for (int i = 0; i < STAR_COUNT; i++)
        if (cache.star[i] && cache.star[i] == person) return 1;
    return 0;
}

/* The display reset 0x55f7c0 on display d (names.c): the screen is built again. */
void star_players_forget(uint32_t display)
{
    star_marks_forget(&marks, display);
    cache.valid = 0;
}

/* Called by the cell button wrap (assistant.c) before the original: (area, column, row, style, colour,
 * text_flags, font, text_colour, text, id, data). Returns the staff record of a name that gets a star, else
 * 0. The squad's club is the caller's [esp + 0x14] (0x45ba24), 11 arguments above it (foreign.c). */
uint32_t star_players_before(void)
{
    if (rd32(g_mem, cpu.esp) != rt_site_squad_name || !options_bool(OPT_STAR_PLAYERS)) return 0;
    uint32_t id = rt_arg(9), person = rt_arg(10);
    if ((id != PROFILE_ID && id != PROFILE_ID_2) || !person) return 0;
    uint32_t club = club_at(rd32(g_mem, cpu.esp + 4 + 11 * 4 + 0x14));
    if (!club) return 0;
    if (!cache.valid || cache.club != club) {
        rank(club, cache.star);
        cache.club = club, cache.valid = 1;
        if (getenv("RECOMP_STAR_LOG"))
            fprintf(stderr, "recomp: star players club %u staff %u %u %u\n", rd32(g_mem, club),
                    cache.star[0] ? rd32(g_mem, cache.star[0]) : 0, cache.star[1] ? rd32(g_mem, cache.star[1]) : 0,
                    cache.star[2] ? rd32(g_mem, cache.star[2]) : 0);
    }
    return is_star(person) ? person : 0;
}

/* After the original: widget is the number of the name widget that star_players_before marked. */
void star_players_made(int widget, uint32_t person)
{
    if (!person || widget < 0) return;
    star_marks_add(&marks, rd32(g_mem, DISPLAYS + player_slot_offset()), widget, person);
}

/* Before the hash of widget w (names.c, after the game draws it): the star of a marked name. */
void star_players_widget_drawn(uint32_t w)
{
    if (!marks.n || rd32(g_mem, NO_DRAW) || !options_bool(OPT_STAR_PLAYERS)) return;
    uint32_t node = rd32(g_mem, TOP_NODE);
    if (!node || rd32(g_mem, node) != SQUAD_BUILD || node_slot(4) != SQUAD_TAB) return;
    int mark = 0;
    for (int i = 0; i < marks.n && !mark; i++) {
        uint32_t first = marks.m[i].display + WIDGETS;
        if (w < first || (w - first) % WIDGET_SIZE || (int)((w - first) / WIDGET_SIZE) != marks.m[i].widget) continue;
        int id = (int16_t)rd16(g_mem, w + WIDGET_ID);
        mark = (id == (int)PROFILE_ID || id == (int)PROFILE_ID_2) &&
               star_marks_has(&marks, marks.m[i].display, marks.m[i].widget, rd32(g_mem, w + WIDGET_DATA));
    }
    if (!mark) return;
    uint32_t surface = rd32(g_mem, DRAW_SURFACE);
    if (!surface) return;
    DrawTarget t = {g_mem + rd32(g_mem, surface + 0x14), rd32(g_mem, surface + 0x10), (int)rd32(g_mem, surface + 8),
                    (int)rd32(g_mem, surface + 0xc)};
    int x1 = (int32_t)rd32(g_mem, w + 0x10), y1 = (int32_t)rd32(g_mem, w + 0x14);
    int x2 = (int32_t)rd32(g_mem, w + 0x18), y2 = (int32_t)rd32(g_mem, w + 0x1c);
    int h = y2 - y1 + 1, r = (h - 2) / 2;
    if (r < 3 || x2 - x1 < 4 * r) return;
    draw_star(&t, x2 - r - 2, y1 + h / 2, r, 2, rd16(g_mem, YELLOW), rd16(g_mem, YELLOW));
}
