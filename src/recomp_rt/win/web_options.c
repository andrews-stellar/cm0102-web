/* The game's options from the page's Settings (docs/superpowers/specs/2026-12-01-settings-screen-design.md).
 *
 * rt_web_options gives every option as lines "name=value" (a held value in place of the running one), for the rows
 * of the page. rt_web_option(name, value) checks the value as options_set would take it and holds it; the change is
 * made the next time the game waits for the player (user32.c idle_rest: the game polls its input and nothing is
 * pressed or queued), through options_screen_apply, the same change as a click in the game's options box: the
 * running game, settings.txt through its temporary file, and what follows at once (Sharp picture). So a change
 * from the page never lands while a day is processed or a match plays: options such as squad_numbers_99,
 * full_player_search and faster_days are read in the middle of that work.
 *
 * Early access: rt_web_option_lock(name, locked) is the page's word on a new option that is still for Club Legends
 * only (web/features.js, the option's key on its row in settings.js): locked, the option runs at its default, the
 * page's change and a click in the options box cannot set it, and the box leaves its row out (options_lock). An option
 * locked in part (pause_minor_injury: its first values were open to everyone before) keeps those values open, and only
 * the new ones wait (options_lock_open).
 *
 * rt_web_rules_this_game(open) is the page's word on the rules of the game in play (web/features.js 'rules-this-game',
 * rules.h): open, the Rules tab of the options box lets the player change six of them for the game in play. It only
 * opens or shuts a button of the box, so it takes effect at once.
 *
 * Test switches: RECOMP_TEST_WEB_OPTION=name=value holds that change at the start, as a call of the page would;
 * RECOMP_TEST_OPTION_LOCK=name,name locks those options at the start; RECOMP_TEST_RULES_THIS_GAME=0 or 1 shuts or
 * opens the rules of the game in play at the start; RECOMP_TEST_RULE_GAME=key=word sets one of them for the game in
 * play at the first wait of a running game, as Yes in the box's confirm would (only while they are open). */
#include "win.h"
#include "options.h"
#include "rules.h"
#include "season.h"
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#define WORD_MAX 64

static char held[OPT_COUNT][WORD_MAX];
static int is_held[OPT_COUNT];
static int any_held, test_read;
static int lock_held[OPT_COUNT];
static char rule_game_test[96];                  /* RECOMP_TEST_RULE_GAME, until a game runs */                 /* 1: lock, 2: unlock, when the game next waits */

/* The lock is held as a change is (it lands when the game waits for the player), so an option never changes in the
 * middle of a day or a match. */
int web_option_lock(const char *name, int locked)
{
    int id = options_find(name);
    if (id < 0) {
        fprintf(stderr, "recomp: settings: no option %s to lock\n", name ? name : "(none)");
        return 0;
    }
    lock_held[id] = locked ? 1 : 2;
    any_held = 1;
    return 1;
}

static void apply_locks(void)
{
    for (int id = 0; id < OPT_COUNT; id++) {
        if (!lock_held[id]) continue;
        int locked = lock_held[id] == 1;
        lock_held[id] = 0;
        int part = options_open_values((OptionId)id);
        if (locked && !part) is_held[id] = 0;             /* a change held before the lock is not taken */
        if (options_lock((OptionId)id, locked))
            fprintf(stderr, "recomp: settings: %s %s (early access)\n", options_name((OptionId)id),
                    !locked ? "unlocked" : part ? "locked in part, its first values open" : "locked, at its default");
    }
}

int web_option_hold(const char *name, const char *value)
{
    int id = options_find(name);
    int part = id >= 0 ? options_open_values((OptionId)id) : 0;
    if (id >= 0 && (options_locked((OptionId)id) || (lock_held[id] == 1 && !part))) {
        fprintf(stderr, "recomp: settings: %s is locked (early access): %s not taken\n", name, value ? value : "(none)");
        return 0;
    }
    if (id < 0 || !value || strlen(value) >= WORD_MAX || !options_check((OptionId)id, value) ||
        (lock_held[id] == 1 && !options_open_value((OptionId)id, value))) {
        fprintf(stderr, "recomp: settings: %s = %s not taken\n", name ? name : "(none)", value ? value : "(none)");
        return 0;
    }
    snprintf(held[id], WORD_MAX, "%s", value);
    is_held[id] = 1;
    any_held = 1;
    fprintf(stderr, "recomp: settings: %s = %s held until the game waits for the player\n", name, value);
    return 1;
}

void web_options_idle(void)
{
    if (!test_read) {
        test_read = 1;
        const char *locks = getenv("RECOMP_TEST_OPTION_LOCK");
        if (locks) {
            char list[512], *save = NULL;
            snprintf(list, sizeof list, "%s", locks);
            for (char *n = strtok_r(list, ",", &save); n; n = strtok_r(NULL, ",", &save)) web_option_lock(n, 1);
        }
        const char *g = getenv("RECOMP_TEST_RULES_THIS_GAME");
        if (g && (*g == '0' || *g == '1')) rules_this_game_open(*g == '1');
        const char *rg = getenv("RECOMP_TEST_RULE_GAME");
        if (rg && strchr(rg, '=')) snprintf(rule_game_test, sizeof rule_game_test, "%s", rg);
        const char *t = getenv("RECOMP_TEST_WEB_OPTION");
        if (t && strchr(t, '=')) {
            char name[WORD_MAX];
            snprintf(name, sizeof name, "%.*s", (int)(strchr(t, '=') - t), t);
            web_option_hold(name, strchr(t, '=') + 1);
        }
    }
    if (rule_game_test[0] && season_game_on()) {
        char *eq = strchr(rule_game_test, '=');
        *eq = 0;
        int done = rules_this_game_is_open() && rules_set_game_key(rule_game_test, eq + 1);
        fprintf(stderr, "recomp: settings: test rule %s = %s for this game %s\n", rule_game_test, eq + 1,
                done ? "taken" : "not taken");
        rule_game_test[0] = 0;
    }
    if (!any_held || !options_loaded()) return;
    any_held = 0;
    apply_locks();
    for (int id = 0; id < OPT_COUNT; id++) {
        if (!is_held[id]) continue;
        is_held[id] = 0;
        options_screen_apply((OptionId)id, held[id]);
    }
}

#ifdef __EMSCRIPTEN__
#include <emscripten.h>

EMSCRIPTEN_KEEPALIVE const char *rt_web_options(void)
{
    static char out[OPT_COUNT * 1200];
    size_t n = 0;
    out[0] = 0;
    for (int id = 0; id < OPT_COUNT && n < sizeof out; id++) {
        const char *v = is_held[id] ? held[id] : options_string((OptionId)id);
        n += (size_t)snprintf(out + n, sizeof out - n, "%s=%s\n", options_name((OptionId)id), v ? v : "");
    }
    return out;
}

EMSCRIPTEN_KEEPALIVE int rt_web_option(const char *name, const char *value) { return web_option_hold(name, value); }

/* The page: a new option still in early access for this player (1) or not (0). 1 when the name is an option. */
EMSCRIPTEN_KEEPALIVE int rt_web_option_lock(const char *name, int locked) { return web_option_lock(name, locked); }

/* The page: the rules of the game in play can change for this player (1) or not yet (0, early access). Returns 1. */
EMSCRIPTEN_KEEPALIVE int rt_web_rules_this_game(int open)
{
    if (open != rules_this_game_is_open())
        fprintf(stderr, "recomp: settings: rules of this game %s (early access)\n", open ? "open" : "locked");
    rules_this_game_open(open);
    return 1;
}
#endif
