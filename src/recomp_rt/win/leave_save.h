/* A browser host's save when it leaves the page (net_session.c, web/phonehost.js): whether the save the page asked for
 * runs at this poll of the screen loop. Pure, for its test (tests/leavesave/test_leave_save.c). */
#ifndef LEAVE_SAVE_H
#define LEAVE_SAVE_H

/* hosting: this game hosts a network game; turns: human turns since the game started; game_on: a game is loaded;
 * in_turn: the poll is inside the human turn game_run_human_turn 0x5cde40 (testrun.c's wrap), not in the day's work.
 * 1: save now, 0: the game cannot save here (the page reminds the host to save). */
int leave_save_may(int hosting, int turns, int game_on, int in_turn);

#endif
