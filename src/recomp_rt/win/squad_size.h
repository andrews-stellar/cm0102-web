/* Squad size limit: the extra squad slots of a club that a human manages (squad_size.c). */
#ifndef RECOMP_SQUAD_SIZE_H
#define RECOMP_SQUAD_SIZE_H

#include <stdint.h>

#define SQUAD_SLOTS 50u             /* the club record's own slots, +0xd7 */
#define SQUAD_EXTRA 25u             /* the most extra slots: a limit of 75 */

int squad_size_rule(void);                   /* 50, 60 or 75: the rule of the running game */
int squad_size_limit(uint32_t club);         /* the most players this club may hold: 50 but for a human's club */
uint32_t squad_size_extra_slots(uint32_t club);  /* the guest address of its extra slots, 0 for none */
int squad_size_extra_count(uint32_t club);   /* the players in its extra slots */
void squad_size_tidy(void);                  /* empties extra slots that hold a player of another club */
void squad_size_turn(void);
void squad_size_poll(void);                  /* the input poll: the first page back once its screen is left */
void squad_size_pick_before(uint32_t club);  /* the team pick of a match: the 50 slots get the selected and best */
void squad_size_pick_after(uint32_t club, uint32_t players);   /* the test switch's log */                  /* the human turn: the tidy, and the test switch */

/* The hooks of tools/recomp/squad_size.py. */
uint32_t rt_squad_more(uint32_t end);
uint32_t rt_squad_slot(uint32_t club, uint32_t i);
uint32_t rt_squad_slots(uint32_t club);
uint32_t rt_squad_free_extra(uint32_t club);
uint32_t rt_squad_limit(uint32_t club);
uint32_t rt_squad_find(uint32_t club, uint32_t staff);
uint32_t rt_squad_has_extra(uint32_t club);
uint32_t rt_squad_room(uint32_t club, uint32_t staff);
void rt_squad_drop(uint32_t club, uint32_t staff);

/* The game's life (season.c). */
void squad_size_reset(void);                 /* no game, or a new one */
int squad_size_damaged(const char *host);    /* 1 when the save's part is damaged; keeps no state */
int squad_size_read(const char *host);       /* before the load: 1 read, 0 no part, -1 damaged */
void squad_size_loaded(void);                /* after the load: the players back into their extra slots */
int squad_size_part_needed(void);
int squad_size_write(const char *host);      /* 0 on success */

#endif
