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

#define SAVED_FLAG 0xdd7130u
#define SAVED_DATE 0xdd70a0u
#define CHANGED 0xa801bcu

void exit_ask_keep(const uint8_t *mem, ExitAsk *k)
{
    memcpy(k->date, mem + SAVED_DATE, sizeof k->date);
    memcpy(k->flag, mem + SAVED_FLAG, sizeof k->flag);
    memcpy(k->changed, mem + CHANGED, sizeof k->changed);
}

void exit_ask_put(uint8_t *mem, const ExitAsk *k)
{
    memcpy(mem + SAVED_DATE, k->date, sizeof k->date);
    memcpy(mem + SAVED_FLAG, k->flag, sizeof k->flag);
    memcpy(mem + CHANGED, k->changed, sizeof k->changed);
}

void exit_ask_after_online_load(uint8_t *mem)
{
    static const uint8_t one[4] = {1, 0, 0, 0};
    memcpy(mem + CHANGED, one, sizeof one);
}
