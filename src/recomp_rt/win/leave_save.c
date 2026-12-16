#include "leave_save.h"

int leave_save_may(int hosting, int turns, int game_on, int in_turn)
{
    return hosting && turns > 0 && game_on && in_turn;
}

#include <stdio.h>
#include <string.h>

#define ONLINE " (online)"

int online_save_names(const char *game, char *online, unsigned online_room, char *career, unsigned career_room)
{
    const char *g = game && *game ? game : "Network Game";
    size_t n = strlen(g), k = strlen(ONLINE);
    if (n > k && !strcmp(g + n - k, ONLINE)) n -= k;
    if (n + 1 > career_room || n + k + 1 > online_room) return 0;
    memcpy(career, g, n);
    career[n] = 0;
    snprintf(online, online_room, "%s%s", career, ONLINE);
    return 1;
}
