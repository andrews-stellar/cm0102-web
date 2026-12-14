/* Test of the rule options and their save part (src/recomp_rt/win/rules.c, save_part.c).
 * Usage: rules_test   (it makes and removes its own temporary folder) */
#include "rules.h"
#include "save_part.h"
#include "../../src/recomp_rt/host.h"

#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <unistd.h>

static int failures;
static char dir[1024], save[1100], other[1100], settings[1100];
static int season_code = 1;
int season_code_on(void) { return season_code; }
static int game_on;
int season_game_on(void) { return game_on; }

#define CHECK(cond) do { if (!(cond)) { printf("FAIL line %d: %s\n", __LINE__, #cond); failures++; } } while (0)
#define PART "bosman_rules.dat"
#define HEADER (12 + 1000 * 0x10c)

/* An empty container with no parts. */
static void container(const char *path, uint32_t version)
{
    FILE *f = host_fopen(path, "wb");
    uint32_t head[3] = {version, 22, 0};
    if (!f) exit(2);
    fwrite(head, 1, 12, f);
    for (int i = 12; i < HEADER; i++) fputc(0, f);
    fclose(f);
}

static long size_of(const char *path)
{
    FILE *f = host_fopen(path, "rb");
    if (!f) return -1;
    fseek(f, 0, SEEK_END);
    long n = ftell(f);
    fclose(f);
    return n;
}

static void patch(const char *path, long at, const void *data, size_t n)
{
    FILE *f = host_fopen(path, "r+b");
    if (!f) exit(2);
    fseek(f, at, SEEK_SET);
    fwrite(data, 1, n, f);
    fclose(f);
}

/* A container whose part holds these bytes. */
static void with_part(uint32_t version, const uint8_t *data, uint32_t n)
{
    container(save, version);
    CHECK(save_part_add(save, PART, data, n) == 0);
}

static void head(uint8_t *d, uint32_t version, uint32_t length)
{
    memset(d, 0, 400);
    memcpy(d, &version, 4);
    memcpy(d + 4, &length, 4);
}

static void ids(void)
{
    int seen[RULE_IDS] = {0};
    CHECK(rule_row_count == 38);
    for (int i = 0; i < rule_row_count; i++) {
        const RuleRow *r = &rule_rows[i];
        CHECK(r->id > 0 && r->id < RULE_IDS && !seen[r->id]);
        CHECK(r->heading >= 0 && r->heading < RULE_HEADINGS && (!i || r->heading >= rule_rows[i - 1].heading));
        CHECK(!strcmp(r->key, options_name(r->option)));
        CHECK(rule_words(r) >= 2 && rule_words(r) <= 16);
        CHECK(r->first >= 1 && r->first + rule_words(r) - 2 < 256);
        seen[r->id] = 1;
        for (int k = 0; k < i; k++) CHECK(strcmp(r->key, rule_rows[k].key));
    }
    /* The ids of the save: fixed for ever. */
    CHECK(RULE_NO_UNPROTECTED == 1 && RULE_HIDE_BIDS == 2 && RULE_NO_FOREIGN_LIMITS == 3 && RULE_NO_WORK_PERMITS == 4 &&
          RULE_YOUNG_ACCEPT == 5 && RULE_FEWER_REJECTIONS == 6 && RULE_WAGE_ASKED == 7 && RULE_HALF_SIGNING_FEES == 8 &&
          RULE_NO_NATION_BIAS == 9 && RULE_FAR_FUTURE_TRANSFERS == 10 && RULE_JANUARY_CL == 11 &&
          RULE_SHORT_FA_APPEAL == 12);
    CHECK(RULE_NON_EU_LOANS == 20 && RULE_NO_EU_LOAN_RULE == 21 && RULE_MORE_LOANS == 22 && RULE_NO_LOAN_4_MONTHS == 23 &&
          RULE_LOANS_IN_EUROPE == 25);
    CHECK(RULE_LOAD_ALL_PLAYERS == 30 && RULE_REGEN_FIXES == 31 && RULE_NO_MASKING == 32 && RULE_ANY_AGE == 33 &&
          RULE_RETIREMENTS == 34 && RULE_MANAGERS_RETIRE_LATER == 35 && RULE_REGEN_STRONG_NATIONS == 36 &&
          RULE_MORE_REGENS == 37 && RULE_BRAZIL_COMMON_NAMES == 38 && RULE_B_TEAM_50 == 39 &&
          RULE_NO_POSITION_COMPLAINTS == 40 && RULE_REAL_PLAYERS == 41 && RULE_SQUAD_LIMIT == 42);
    CHECK(RULE_JOBS_ABROAD == 50 && RULE_POTENTIAL_GROWS == 51 && RULE_MANAGE_ANY_TEAM == 52 &&
          RULE_CREATIVITY_MARKING == 60 && RULE_FITNESS == 61 && RULE_KEEPERS == 62 && RULE_INFLATION == 70 &&
          RULE_FIRST_SEASON_TICKETS == 71);
    CHECK(!seen[24]);                           /* reserved */
    CHECK(!strcmp(rule_rows[37].key, "first_season_tickets") && rule_rows[37].heading == rule_rows[36].heading);
}

static void new_games(void)
{
    /* Off by default, and off with no game. */
    rules_new_game(0);
    CHECK(!rules_part_needed());
    for (int id = -1; id <= RULE_IDS; id++) CHECK(rule_value(id) == 0 && rule_on(id) == 0 && rule_data_value(id) == 0);
    rules_reset();
    CHECK(options_set(OPT_RULE_MORE_LOANS, "9") == 1 && options_set(OPT_RULE_RETIREMENTS, "none") == 1 &&
          options_set(OPT_RULE_MORE_REGENS, "1.9") == 1 && options_set(OPT_RULE_INFLATION, "yes") == 1);
    CHECK(!strcmp(options_string(OPT_RULE_INFLATION), "on"));
    CHECK(options_set(OPT_RULE_MORE_LOANS, "10") == 0 && options_set(OPT_RULE_MORE_LOANS, "1") == 0);
    CHECK(rule_value(RULE_MORE_LOANS) == 0 && rule_data_value(RULE_MORE_LOANS) == 9);   /* no game yet */
    season_code = 0;
    CHECK(rule_data_value(RULE_MORE_LOANS) == 0);
    season_code = 1;
    rules_new_game(0);
    CHECK(rule_value(RULE_MORE_LOANS) == 9 && rule_value(RULE_RETIREMENTS) == 2 && rule_value(RULE_MORE_REGENS) == 3 &&
          rule_value(RULE_INFLATION) == 1 && rule_on(RULE_INFLATION) && !rule_on(RULE_FITNESS));
    /* The option of the next game does not change the game that runs. */
    CHECK(options_set(OPT_RULE_MORE_LOANS, "2") == 1 && options_set(OPT_RULE_FITNESS, "on") == 1);
    CHECK(rule_value(RULE_MORE_LOANS) == 9 && !rule_on(RULE_FITNESS) && rule_data_value(RULE_MORE_LOANS) == 9);
    rules_reset();
    CHECK(rule_value(RULE_MORE_LOANS) == 0 && rule_data_value(RULE_MORE_LOANS) == 2 && !rules_part_needed());
    /* Data rule options: a change after the load of the data makes it stale. */
    rules_data_loaded();
    CHECK(!rules_data_stale());
    options_set(OPT_RULE_FITNESS, "off");
    CHECK(!rules_data_stale());
    options_set(OPT_RULE_LOAD_ALL_PLAYERS, "on");
    CHECK(rules_data_stale());
    /* Changed after the load of the data: the game takes the value of the load, the next load the new one. */
    rules_new_game(1);
    CHECK(!rule_on(RULE_LOAD_ALL_PLAYERS) && !rules_data_stale());
    rules_reset();
    CHECK(rules_data_stale());
    rules_new_game(0);                  /* no data in memory: the game loads it with its own value */
    CHECK(rule_on(RULE_LOAD_ALL_PLAYERS));
    rules_data_loaded();
    rules_reset();
    options_set(OPT_RULE_LOAD_ALL_PLAYERS, "off");
    CHECK(rules_data_stale());
    rules_new_game(1);
    CHECK(rule_on(RULE_LOAD_ALL_PLAYERS));
    rules_reset();
    rules_take(&(RuleSet){0});          /* a load of a save that fails early: the tables and their values stay */
    rules_reset();
    rules_new_game(1);
    CHECK(rule_on(RULE_LOAD_ALL_PLAYERS));
    rules_reset();
    rules_data_forget();                /* the tables are freed and a save loads: its data has no room for the option */
    rules_new_game(1);
    CHECK(!rule_on(RULE_LOAD_ALL_PLAYERS));
    rules_reset();
    rules_data_loaded();
    CHECK(!rules_data_stale());
}

static void saves(uint32_t version)
{
    RuleSet set;
    container(save, version);
    CHECK(rules_read(save, &set) == 0 && set.value[22] == 0);          /* an old save: no part */
    snprintf(other, sizeof other, "%s/none.sav", dir);
    CHECK(rules_read(other, &set) == 0);
    options_set(OPT_RULE_MORE_LOANS, "5");
    options_set(OPT_RULE_INFLATION, "on");
    rules_new_game(0);
    CHECK(rules_part_needed() && rules_write(save) == 0);
    /* The layout: version, length, one byte for each id. */
    uint8_t *data = NULL;
    uint32_t n = 0;
    CHECK(save_part_read(save, PART, 1, 1000, &data, &n) == 1 && n == 136);
    if (data && n == 136) {
        static const uint8_t first[8] = {1, 0, 0, 0, 136, 0, 0, 0};
        CHECK(!memcmp(data, first, 8) && data[8 + 22] == 5 && data[8 + 70] == 1 && data[8 + 61] == 0);
    }
    free(data);
    rules_reset();
    CHECK(rules_read(save, &set) == 1);
    rules_take(&set);
    CHECK(set.tail == NULL && rule_value(RULE_MORE_LOANS) == 5 && rule_on(RULE_INFLATION));
    /* A second write replaces the part and adds no row. */
    CHECK(rules_write(save) == 0);
    uint32_t count = 0;
    FILE *f = host_fopen(save, "rb");
    if (f) { fseek(f, 8, SEEK_SET); CHECK(fread(&count, 4, 1, f) == 1); fclose(f); }
    CHECK(count == 1);
    /* The next game, loaded from a save with no part, has every rule option off. */
    container(save, version);
    CHECK(rules_read(save, &set) == 0);
    rules_take(&set);
    CHECK(rule_value(RULE_MORE_LOANS) == 0 && !rules_part_needed());

    uint8_t d[400];
    /* Truncated: the part ends before its bytes; damaged heads. */
    head(d, 1, 136);
    d[8 + 70] = 1;
    with_part(version, d, 136);
    CHECK(truncate(save, HEADER + (version % 2 ? 100 : 5)) == 0 && rules_read(save, &set) == -1 && !set.tail);
    CHECK(truncate(save, HEADER) == 0 && rules_read(save, &set) == -1);
    with_part(version, d, 100);
    CHECK(rules_read(save, &set) == -1);
    head(d, 0, 136);
    with_part(version, d, 136);
    CHECK(rules_read(save, &set) == -1);
    head(d, 1, 135);
    with_part(version, d, 136);
    CHECK(rules_read(save, &set) == -1);
    head(d, 1, 137);
    with_part(version, d, 136);
    CHECK(rules_read(save, &set) == -1);
    head(d, 1, 136);
    with_part(version, d, 136);
    uint32_t huge = 0x7fffffff;
    patch(save, 12 + 4, &huge, 4);
    CHECK(rules_read(save, &set) == -1);

    /* A later version: unknown ids, unknown values and the bytes after the values come back as they were. */
    head(d, 7, 150);
    d[8 + 127] = 200;                   /* an id that this version does not know */
    d[8 + 22] = 1;                      /* no value of more loans */
    d[8 + 34] = 9;                      /* a later value of retirements */
    d[8 + 4] = 1;
    for (int i = 136; i < 150; i++) d[i] = (uint8_t)(i * 3);
    with_part(version, d, 150);
    CHECK(rules_read(save, &set) == 1);
    rules_take(&set);
    CHECK(rule_value(127) == 0 && rule_value(RULE_MORE_LOANS) == 0 && rule_value(RULE_RETIREMENTS) == 0 &&
          rule_on(RULE_NO_WORK_PERMITS));
    container(other, version);
    CHECK(rules_part_needed() && rules_write(other) == 0);
    CHECK(save_part_read(other, PART, 1, 1000, &data, &n) == 1 && n == 150 && !memcmp(data, d, 150));
    free(data);
    rules_reset();
    CHECK(!rules_part_needed());
    /* Only unknown ids are on: the part is still needed. */
    head(d, 1, 136);
    d[8 + 99] = 1;
    with_part(version, d, 136);
    CHECK(rules_read(save, &set) == 1);
    rules_take(&set);
    CHECK(rules_part_needed());
    rules_reset();
    unlink(other);

    /* A full container takes no part and stays as it is. */
    container(save, version);
    uint32_t full = 999;
    patch(save, 8, &full, 4);
    long before = size_of(save);
    rules_new_game(0);
    CHECK(rules_write(save) == 1 && size_of(save) == before);
    rules_reset();
}

static const RuleRow *row(int id)
{
    for (int i = 0; i < rule_row_count; i++)
        if (rule_rows[i].id == id) return &rule_rows[i];
    return NULL;
}

/* The six rules that can change for the game in play, and none other (the owner, 14 December 2026). */
static void this_game(void)
{
    static const int six[] = {RULE_NO_POSITION_COMPLAINTS, RULE_JOBS_ABROAD, RULE_MANAGE_ANY_TEAM,
                              RULE_CREATIVITY_MARKING, RULE_FITNESS, RULE_KEEPERS};
    int n = 0;
    for (int i = 0; i < rule_row_count; i++) n += rule_game_changeable(&rule_rows[i]);
    CHECK(n == 6);
    for (int i = 0; i < 6; i++) CHECK(rule_game_changeable(row(six[i])) && rule_words(row(six[i])) == 2);
    CHECK(!rule_game_changeable(row(RULE_LOAD_ALL_PLAYERS)) && !rule_game_changeable(row(RULE_MORE_REGENS)) &&
          !rule_game_changeable(row(RULE_INFLATION)) && !rule_game_changeable(row(RULE_POTENTIAL_GROWS)) &&
          !rule_game_changeable(row(RULE_FIRST_SEASON_TICKETS)) && !rule_game_changeable(row(RULE_REAL_PLAYERS)));
    CHECK(rules_this_game_is_open());   /* a native build: open */

    /* No game: nothing changes. */
    game_on = 0;
    rules_reset();
    CHECK(rules_set_game_word(row(RULE_FITNESS), 1) == 0 && !rule_on(RULE_FITNESS));

    /* A save with no part (all off), loaded: the switch sets the game's value, the next new game keeps its own. */
    game_on = 1;
    container(save, 1);
    RuleSet set;
    CHECK(rules_read(save, &set) == 0);
    rules_reset();                      /* season.c: no part, every rule option off */
    options_set(OPT_RULE_MANAGE_ANY_TEAM, "off");
    CHECK(!rules_part_needed());
    CHECK(rules_set_game_word(row(RULE_MANAGE_ANY_TEAM), 1) == 1);
    CHECK(rule_on(RULE_MANAGE_ANY_TEAM) && rule_game_word(row(RULE_MANAGE_ANY_TEAM)) == 1);
    CHECK(rule_next_word(row(RULE_MANAGE_ANY_TEAM)) == 0 && !strcmp(options_string(OPT_RULE_MANAGE_ANY_TEAM), "off"));
    CHECK(rules_set_game_word(row(RULE_MANAGE_ANY_TEAM), 1) == 0);      /* the same value: no change */
    CHECK(rules_set_game_word(row(RULE_MANAGE_ANY_TEAM), 2) == 0);      /* no such word */
    CHECK(rules_set_game_word(row(RULE_INFLATION), 1) == 0 && !rule_on(RULE_INFLATION));   /* not one of the six */
    /* The next save carries it: the part, read back by the next load. */
    CHECK(rules_part_needed() && rules_write(save) == 0);
    CHECK(rules_read(save, &set) == 1 && set.value[RULE_MANAGE_ANY_TEAM] == 1 && set.value[RULE_INFLATION] == 0);
    rules_take(&set);
    CHECK(rule_on(RULE_MANAGE_ANY_TEAM));
    /* Manage any team goes from off to on only (review C126): a human may by then manage a club of a nation that was
     * not loaded, which only the rule lets the game manage (manager_options.c, fix_missing_jobs 0x69d09b). */
    CHECK(rule_game_can_turn(row(RULE_MANAGE_ANY_TEAM), 0) == 0 && rule_game_can_turn(row(RULE_MANAGE_ANY_TEAM), 1) == 1);
    CHECK(rules_set_game_word(row(RULE_MANAGE_ANY_TEAM), 0) == 0 && rule_on(RULE_MANAGE_ANY_TEAM));
    rules_take(&(RuleSet){0});          /* a game with all rules off again */
    CHECK(!rules_part_needed());
    /* The other five go both ways: off again, and with every rule off the save has no part, as before. */
    CHECK(rules_set_game_word(row(RULE_FITNESS), 1) == 1 && rule_game_can_turn(row(RULE_FITNESS), 0) == 1);
    CHECK(rules_set_game_word(row(RULE_FITNESS), 0) == 1 && !rule_on(RULE_FITNESS));
    CHECK(!rules_part_needed());

    /* A game with other rules on keeps them; only the one switched changes. */
    options_set(OPT_RULE_INFLATION, "on");
    options_set(OPT_RULE_FITNESS, "on");
    rules_new_game(0);
    CHECK(rule_on(RULE_INFLATION) && rule_on(RULE_FITNESS));
    CHECK(rules_set_game_word(row(RULE_FITNESS), 0) == 1);
    CHECK(rule_on(RULE_INFLATION) && !rule_on(RULE_FITNESS) && rules_part_needed());
    CHECK(!strcmp(options_string(OPT_RULE_FITNESS), "on"));             /* settings.txt keeps the next game's value */
    options_set(OPT_RULE_INFLATION, "off");
    options_set(OPT_RULE_FITNESS, "off");
    rules_reset();
    game_on = 0;

    /* By key and word (RECOMP_TEST_RULE_GAME). */
    rules_reset();
    game_on = 1;
    CHECK(rules_set_game_key("goalkeeper_fix", "on") == 1 && rule_on(RULE_KEEPERS));
    CHECK(rules_set_game_key("goalkeeper_fix", "yes") == 0 && rules_set_game_key("inflation", "on") == 0 &&
          rules_set_game_key("no_such_rule", "on") == 0);
    rules_reset();
    game_on = 0;

    rules_this_game_open(0);
    CHECK(!rules_this_game_is_open());
    rules_this_game_open(1);
}

int main(void)
{
    snprintf(dir, sizeof dir, "%s/rules_test_XXXXXX", getenv("TMPDIR") ? getenv("TMPDIR") : "/tmp");
    if (!mkdtemp(dir)) { perror("mkdtemp"); return 2; }
    snprintf(settings, sizeof settings, "%s/settings.txt", dir);
    snprintf(save, sizeof save, "%s/a.sav", dir);
    options_load(settings);
    ids();
    new_games();
    this_game();
    for (uint32_t version = 1; version <= 4; version++) saves(version);
    unlink(save);
    unlink(settings);
    rmdir(dir);
    if (failures) { printf("%d failures\n", failures); return 1; }
    printf("rules: all checks passed\n");
    return 0;
}
