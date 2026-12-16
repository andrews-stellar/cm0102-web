/* The save on leaving the page (review C154): only inside the human turn. ScreenManager::monitor 0x7fc7e0 (whose poll at
 * 0x7fcc14 takes the ask) is also called from the day loop 0x5cccd0 (0x5cd2a3), MATCH_DAY::show_match_day_screen
 * 0x6b42a0 (0x6b433e) and MATCH_DAY::play_matches 0x6b4360 (0x6b481a, 0x6b49c7): a save there would be a game half way
 * through a match day, over the host's own save. */
#include "leave_save.h"

#include <stdio.h>
#include <string.h>

static int fails;
static void check(int got, int want, const char *what)
{
    if (got != want) { printf("FAIL %s: %d, want %d\n", what, got, want); fails++; }
    else printf("ok   %s\n", what);
}
static void name(const char *game, const char *online, const char *career)
{
    char o[64], c[64];
    int ok = online_save_names(game, o, sizeof o, c, sizeof c);
    if (!ok || strcmp(o, online) || strcmp(c, career)) { printf("FAIL names of \"%s\": \"%s\", \"%s\"\n", game, o, c); fails++; }
    else printf("ok   names of \"%s\": \"%s\" beside \"%s\"\n", game, o, c);
}

int main(void)
{
    check(leave_save_may(1, 3, 1, 1), 1, "the host at its human turn saves");
    check(leave_save_may(1, 3, 1, 0), 0, "a match day (the poll outside the human turn) does not save");
    check(leave_save_may(0, 3, 1, 1), 0, "not hosting: no save");
    check(leave_save_may(1, 0, 1, 1), 0, "no human turn yet: no save");
    check(leave_save_may(1, 3, 0, 1), 0, "no game: no save");
    /* The online save (features.js online-reload-pause, the owner's D2): "<name> (online)" beside the career's save,
     * never the career's own file; a game restored from its online save names the career again. */
    name("Sunday", "Sunday (online)", "Sunday");
    name("Sunday (online)", "Sunday (online)", "Sunday");
    name("", "Network Game (online)", "Network Game");
    char small[8], c[64];
    check(online_save_names("Sunday", small, sizeof small, c, sizeof c), 0, "no room: no name");
    return fails ? 1 : 0;
}
