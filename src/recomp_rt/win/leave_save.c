#include "leave_save.h"

int leave_save_may(int hosting, int turns, int game_on, int in_turn)
{
    (void)in_turn;
    return hosting && turns > 0 && game_on;
}
