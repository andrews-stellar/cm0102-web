/* The rule options of a game (rules.h).
 *
 * The part bosman_rules.dat of a save, version 1, 136 bytes, little endian:
 *   +0  u32 format version (1)
 *   +4  u32 length of the part in bytes (136)
 *   +8  128 bytes, one for each id of rules_list.h: 0 off, else the value
 * The part is written only when a byte is not 0, so a save with every rule option off has no such part. A byte of an
 * id that this version does not know, and a value that its row does not have, count as off, stay in the game and go
 * back into its saves. A later version only adds fields after the bytes and makes the length larger: this version
 * keeps the version and the bytes after +136 and writes them back. A part that ends early is damaged, and its game is
 * not loaded (season.c). The container, the order of the writes and the proof that the original skips our parts:
 * season.c and docs/research/2026-12-02-rule-options-0.8.0.md. */
#include "rules.h"
#include "save_part.h"
#include "season.h"

#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#define PART_NAME "bosman_rules.dat"
#define PART_VERSION 1u
#define HEAD 8u
#define PART_SIZE (HEAD + RULE_IDS)
#define PART_MAX (1u << 20)        /* only stops a damaged row from asking for a block of gigabytes */

const char *const rule_headings[RULE_HEADINGS] = {
    "Contracts and transfers", "Loans", "Players and regens", "Manager", "Match engine", "Money",
};

const RuleRow rule_rows[] = {
#define X(NAME, id, heading, key, values, first, label) {id, OPT_RULE_##NAME, heading, key, values, label, first},
    RULE_LIST(X)
#undef X
};
const int rule_row_count = (int)(sizeof rule_rows / sizeof rule_rows[0]);

static RuleSet now;                /* the game that runs: all 0 with none */
static int active;                 /* a game runs, or is being made or loaded */

/* The row of an id, NULL for an id that this version does not know. */
static const RuleRow *row_of(int id)
{
    static const RuleRow *by_id[RULE_IDS];
    static int made;
    if (!made) {
        for (int i = 0; i < rule_row_count; i++) by_id[rule_rows[i].id] = &rule_rows[i];
        made = 1;
    }
    return id >= 0 && id < RULE_IDS ? by_id[id] : NULL;
}

int rule_words(const RuleRow *r)
{
    int n = 1;
    for (const char *p = r->values; *p; p++) n += *p == '|';
    return n;
}

void rule_word(const RuleRow *r, int n, char *out, int room)
{
    const char *p = r->values;
    while (n-- > 0 && (p = strchr(p, '|'))) p++;
    size_t len = p ? strcspn(p, "|") : 0;
    snprintf(out, (size_t)room, "%.*s", (int)len, p ? p : "");
}

static int word_of(const RuleRow *r, int value)
{
    int n = value - r->first + 1;
    return value > 0 && n >= 1 && n < rule_words(r) ? n : 0;
}

static int value_of(const RuleRow *r, int word) { return word > 0 ? r->first + word - 1 : 0; }

int rule_next_word(const RuleRow *r) { return season_code_on() ? options_enum(r->option) : 0; }
int rule_game_word(const RuleRow *r) { return word_of(r, now.value[r->id]); }

/* The six rules that can change for the game in play (rules.h). Each reads its byte at the moment it acts, and keeps
 * nothing across days: regen_rules.c rt_no_position_complaints (the branch 0x8b20b7 of update_player_training
 * 0x8b1750), manager_options.c (score_staff_for_job 0x69d1b0, club_can_be_managed 0x544820), creativity_marking.c
 * (calc_match_attributes 0x6ec010, calc_ratings 0x6eecb0), fitness_keepers.c (update_player_fitness 0x62c680,
 * init_squad_fitness 0x62a920, staff_normalise_player_attributes 0x538bc0 and 0x538ec0). */
static const int game_changeable[] = {RULE_NO_POSITION_COMPLAINTS, RULE_JOBS_ABROAD, RULE_MANAGE_ANY_TEAM,
                                      RULE_CREATIVITY_MARKING, RULE_FITNESS, RULE_KEEPERS};
#ifdef __EMSCRIPTEN__
static int this_game_open;         /* the page opens it for a player who has it (early access) */
#else
static int this_game_open = 1;
#endif

int rule_game_changeable(const RuleRow *r)
{
    for (size_t i = 0; r && i < sizeof game_changeable / sizeof game_changeable[0]; i++)
        if (r->id == game_changeable[i]) return 1;
    return 0;
}

/* Manage any team turns on only (review C126): once on, a human may manage a club of a nation that was not loaded,
 * which only the rule lets the game manage (manager_options.c: club_can_be_managed 0x544820 for the board 0x695f1b, the
 * money test 0x69eb5d and fix_missing_jobs 0x69d09b). Off again, that club would get no vacancy when its manager goes. */
int rule_game_can_turn(const RuleRow *r, int word)
{
    if (!rule_game_changeable(r)) return 0;
    return !(r->id == RULE_MANAGE_ANY_TEAM && word == 0);
}

void rules_this_game_open(int open) { this_game_open = open != 0; }
int rules_this_game_is_open(void) { return this_game_open; }

/* RECOMP_RULE_LOG=1 (a test aid): at exit, one line for each rule option with the number of times that the code of its
 * sites got an answer that is not 0. A plain count: only the game's thread asks. */
static unsigned long long reached[RULE_IDS];

static void rule_log_end(void)
{
    for (int i = 0; i < rule_row_count; i++)
        fprintf(stderr, "recomp: rule log: %s reached %llu\n", rule_rows[i].key, reached[rule_rows[i].id]);
}

static int rule_log(void)
{
    static int on = -1;
    if (on < 0) {
        const char *v = getenv("RECOMP_RULE_LOG");
        on = v && !strcmp(v, "1");
        if (on) atexit(rule_log_end);
    }
    return on;
}

/* Hot (no_work_permits: 3.8 bn calls in a season), so the byte of the game is read first, and the answer of a byte
 * is kept: the row and its words never change. */
int rule_value(int id)
{
    static uint8_t seen_byte[RULE_IDS], answer[RULE_IDS];
    if ((unsigned)id >= RULE_IDS) return 0;
    uint8_t byte = now.value[id];
    if (!byte) return 0;
    if (seen_byte[id] != byte) {
        const RuleRow *r = row_of(id);
        answer[id] = (uint8_t)(r ? value_of(r, word_of(r, byte)) : 0);
        seen_byte[id] = byte;
    }
    int value = answer[id];
    if (value && rule_log()) reached[id]++;
    return value;
}

int rule_on(int id) { return rule_value(id) != 0; }

int rule_data_value(int id)
{
    const RuleRow *r = row_of(id);
    return active ? rule_value(id) : r ? value_of(r, rule_next_word(r)) : 0;
}

int rules_set_game_word(const RuleRow *r, int word)
{
    if (!season_game_on() || !rule_game_can_turn(r, word) || word < 0 || word >= rule_words(r)) return 0;
    uint8_t value = (uint8_t)value_of(r, word);
    if (rule_game_word(r) == word) return 0;
    now.value[r->id] = value;      /* the next save writes the part (rules_part_needed), or leaves it out when all are 0 */
    char text[16];
    rule_word(r, word, text, sizeof text);
    fprintf(stderr, "recomp: rule option %s = %s for this game\n", r->key, text);
    return 1;
}

int rules_set_game_key(const char *key, const char *word)
{
    for (int i = 0; key && word && i < rule_row_count; i++) {
        if (strcmp(rule_rows[i].key, key)) continue;
        for (int n = 0; n < rule_words(&rule_rows[i]); n++) {
            char w[16];
            rule_word(&rule_rows[i], n, w, sizeof w);
            if (!strcmp(w, word)) return rules_set_game_word(&rule_rows[i], n);
        }
    }
    return 0;
}

void rules_free(RuleSet *set)
{
    free(set->tail);
    memset(set, 0, sizeof *set);
}

void rules_reset(void)
{
    rules_free(&now);
    active = 0;
}

static void log_rules(const char *what)
{
    for (int i = 0; i < rule_row_count; i++) {
        int n = rule_game_word(&rule_rows[i]);
        if (!n) continue;
        char word[16];
        rule_word(&rule_rows[i], n, word, sizeof word);
        fprintf(stderr, "recomp: %s: rule option %s = %s\n", what, rule_rows[i].key, word);
    }
}

/* The rule options that act at the load of the database, before the game is made: Start New Game loads the data
 * again when one of them is not as at the last load (season_dates.c). */
static const int data_rules[] = {RULE_LOAD_ALL_PLAYERS, RULE_REAL_PLAYERS};
#define DATA_RULES ((int)(sizeof data_rules / sizeof data_rules[0]))
static int loaded_with[DATA_RULES];

void rules_new_game(int data_loaded)
{
    rules_reset();
    for (int i = 0; i < rule_row_count; i++)
        now.value[rule_rows[i].id] = (uint8_t)value_of(&rule_rows[i], rule_next_word(&rule_rows[i]));
    if (data_loaded)        /* changed on a screen after Start New Game: the data in memory fits the old value */
        for (int i = 0; i < DATA_RULES; i++) now.value[data_rules[i]] = (uint8_t)loaded_with[i];
    active = 1;
    log_rules("new game");
}

void rules_take(RuleSet *set)
{
    rules_reset();
    now = *set;
    memset(set, 0, sizeof *set);
    active = 1;
    log_rules("loaded game");
}

static uint32_t get32(const uint8_t *p) { return p[0] | (uint32_t)p[1] << 8 | (uint32_t)p[2] << 16 | (uint32_t)p[3] << 24; }
static void put32(uint8_t *p, uint32_t v)
{
    for (int i = 0; i < 4; i++) p[i] = (uint8_t)(v >> (8 * i));
}

int rules_read(const char *host, RuleSet *out)
{
    memset(out, 0, sizeof *out);
    uint8_t *data = NULL;
    uint32_t size = 0;
    int result = save_part_read(host, PART_NAME, PART_SIZE, PART_MAX, &data, &size);
    if (result != 1) return result;
    uint32_t version = get32(data), length = get32(data + 4);
    result = -1;
    if (version < 1 || length < PART_SIZE || length > size) goto done;
    uint32_t tail = length - PART_SIZE;
    if (tail) {
        out->tail = malloc(tail);
        if (!out->tail) goto done;
        memcpy(out->tail, data + PART_SIZE, tail);
        out->tail_size = tail;
    }
    memcpy(out->value, data + HEAD, RULE_IDS);
    out->version = version;
    result = 1;
done:
    free(data);
    return result;
}

int rules_part_needed(void)
{
    for (int i = 0; i < RULE_IDS; i++)
        if (now.value[i]) return 1;
    return now.tail_size != 0;
}

int rules_write(const char *host)
{
    uint32_t size = PART_SIZE + now.tail_size;
    uint8_t *data = malloc(size);
    if (!data) return 1;
    put32(data, now.version > PART_VERSION ? now.version : PART_VERSION);
    put32(data + 4, size);
    memcpy(data + HEAD, now.value, RULE_IDS);
    if (now.tail_size) memcpy(data + PART_SIZE, now.tail, now.tail_size);
    int bad = save_part_add(host, PART_NAME, data, size);
    free(data);
    return bad;
}

void rules_data_loaded(void)
{
    for (int i = 0; i < DATA_RULES; i++) loaded_with[i] = rule_data_value(data_rules[i]);
}

int rules_data_stale(void)
{
    for (int i = 0; i < DATA_RULES; i++)
        if (loaded_with[i] != rule_data_value(data_rules[i])) return 1;
    return 0;
}

void rules_data_forget(void) { memset(loaded_with, 0, sizeof loaded_with); }
