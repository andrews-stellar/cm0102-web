/* A browser host's save when it leaves the page (net_session.c, web/phonehost.js): whether the save the page asked for
 * runs at this poll of the screen loop. Pure, for its test (tests/leavesave/test_leave_save.c). */
#ifndef LEAVE_SAVE_H
#define LEAVE_SAVE_H

/* hosting: this game hosts a network game; turns: human turns since the game started; game_on: a game is loaded;
 * in_turn: the poll is inside the human turn game_run_human_turn 0x5cde40 (testrun.c's wrap), not in the day's work.
 * 1: save now, 0: the game cannot save here (the page reminds the host to save). */
int leave_save_may(int hosting, int turns, int game_on, int in_turn);

/* The online save of a host (features.js online-reload-pause; docs/specs/2026-12-16-online-reload-pause.md, D2): from the
 * game's file name (game options + 0x113), the name of the online save, "<career> (online)", and the career's own,
 * without a " (online)" at its end (a game restored from its online save). An empty name is "Network Game", as the
 * host's quit save names it. 1, or 0 when a name does not fit. */
int online_save_names(const char *game, char *online, unsigned online_room, char *career, unsigned career_room);

/* Exit Game's "Save Game Before Exit" (C180): it asks unless the game has a save file (0xdd7130), the save's date
 * (0xdd70a0, 8 bytes) is not before the game's date, and nothing changed since (0xa801bc == 0; set at 0x6b60b2, read at
 * 0x762a08 and 0x762bde). save_game_data 0x82e430 sets the first two and clears the third (0x82f699..0x82f6aa), and
 * load_game_data clears the third (0x82cd74). Addresses read from cm0102.exe 3.9.68 on 16 December 2026. mem: the game's
 * memory (g_mem). The online save keeps the three around its save_game_data; a load of the online save sets 0xa801bc,
 * so Exit Game asks while the career's own save is behind. */
#include <stdint.h>
typedef struct { uint8_t date[8]; uint8_t flag[4], changed[4]; } ExitAsk;
void exit_ask_keep(const uint8_t *mem, ExitAsk *k);
void exit_ask_put(uint8_t *mem, const ExitAsk *k);
void exit_ask_after_online_load(uint8_t *mem);

#endif
