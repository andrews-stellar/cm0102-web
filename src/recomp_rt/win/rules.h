/* The rule options of a game (0.8.0 slice 5).
 *
 * A rule option is off by default. The settings file holds the default of a new game, and the Rules tab of the
 * Options box sets it before the game starts. A new game takes the values of that moment and keeps them. The save
 * holds them in the part bosman_rules.dat (rules.c), which is there only when a rule option is on. A save without
 * the part has every rule option off.
 * Online games: the host runs the game, so the host's game holds the rule options. A joiner's own program runs no
 * game (ScreenManager::run_network_client 0x7fdc00), and there every rule option reads as off.
 * RECOMP_SEASON_CODE=off (season.c) leaves every rule option off. */
#ifndef RECOMP_RULES_H
#define RECOMP_RULES_H

#include <stdint.h>
#include "options.h"
#include "rules_list.h"

#define RULE_IDS 128
enum {
#define X(NAME, id, heading, key, values, first, label) RULE_##NAME = id,
    RULE_LIST(X)
#undef X
};

int rule_on(int id);      /* 1 when the rule option of the running game is on; 0 with no game */
int rule_value(int id);   /* 0 = off/original; else the value of the row as listed in rules_list.h */

/* For code at the load of the database, which runs before the new game is made: the value of the game that runs
 * or loads, or with no game the value that the next new game gets. */
int rule_data_value(int id);

/* ---- The Rules tab ---- */
typedef struct {
    int id;
    OptionId option;      /* the default of the next new game */
    int heading;
    const char *key, *values, *label;
    int first;
} RuleRow;

#define RULE_HEADINGS 6
extern const RuleRow rule_rows[];
extern const int rule_row_count;
extern const char *const rule_headings[RULE_HEADINGS];

int rule_words(const RuleRow *r);                             /* the count of words of a row */
void rule_word(const RuleRow *r, int n, char *out, int room); /* word n, as in settings.txt */
int rule_next_word(const RuleRow *r);                         /* the word that the next new game gets */
int rule_game_word(const RuleRow *r);                         /* the word of the running game, 0 with none */

/* ---- Rules that can change for the game in play (the owner's decision of 14 December 2026) ----
 * Six rule options act only on what happens from the day they are read, so a game can take a new value mid-game:
 * No complaints about a new position, Easier jobs abroad, Manage any team, Creativity and marking fixes, More real
 * fitness, Handling and reflexes less linked. The others act at the load of the database, at the new game, or on
 * sums made over seasons, and stay as the game started. The Rules tab offers the six (options_screen.c), behind early
 * access (web/features.js 'rules-this-game'): the page opens it (rt_web_rules_this_game). Locked by default in the
 * browser until the page says, open in a native build. */
int rule_game_changeable(const RuleRow *r);                   /* 1 for the six */
int rule_game_can_turn(const RuleRow *r, int word);           /* 1: the game in play may take this word now */
int rules_set_game_word(const RuleRow *r, int word);          /* the game's own value: 1 changed, 0 not (no game, not
                                                                 one of the six, a word the row has not, the same) */
int rules_set_game_key(const char *key, const char *word);    /* the same by settings.txt key and word (a test aid) */
void rules_this_game_open(int open);                          /* early access: the page's word */
int rules_this_game_is_open(void);

/* ---- The game's life (season.c) ---- */
typedef struct {
    uint8_t value[RULE_IDS];
    uint32_t version;     /* of the part read, 0 for none */
    uint8_t *tail;        /* the bytes after the values: a part of a later version, kept for the next save */
    uint32_t tail_size;
} RuleSet;

void rules_reset(void);                                /* no game: every rule option off */
void rules_new_game(int data_loaded);                  /* the values of the options. With the database in memory, the
                                                          values that act at its load are those of that load */
int rules_read(const char *host, RuleSet *out);        /* 1 read, 0 no part (all off), -1 damaged */
void rules_take(RuleSet *set);                         /* the values of a loaded game; takes the tail over */
void rules_free(RuleSet *set);
int rules_part_needed(void);
int rules_write(const char *host);                     /* adds the part to a save: 0 on success */

/* The data in memory was loaded with other values of the rule options that act at its load (0x524d50). */
void rules_data_loaded(void);
int rules_data_stale(void);
void rules_data_forget(void);      /* the tables are freed: database_free_all_tables 0x528080, also before a save loads (0x82abf2) */

#endif
