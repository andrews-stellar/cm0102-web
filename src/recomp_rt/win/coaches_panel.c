/* The Coaches panel of the training screen: its edited copy is freed once (a crash report of 30 November 2026).
 *
 * The Coaches button of the training screen (training_screens_handle_event 0x8b83f0) allocates a 54-byte copy of
 * the session's coach table (0x8b9465), copies session+0x7a3 into it (0x8b94e5..0x8b950d), opens the panel with
 * draw 0x8ba940 and event handler 0x8baea0 (0x7fe600 at 0x8b950f), and sets the panel's slots: 0 the session,
 * 1 the copy, 2 the club (0x7ff270 at 0x8b9526, 0x8b9535, 0x8b954a). The handler
 * (training_screens_coaches_panel_handle_event 0x8baea0) reads slots 0 and 1 (0x7ff010 at 0x8baeac, 0x8baeba).
 * Cancel frees the copy (0x8bb08f) and OK copies it into the session (TRAINING_EDIT_SESSION::set_coach_record
 * 0x8b0ce0 at 0x8bb0cf) and frees it (0x8bb0d5); both return -9, the panel's close. Nothing clears slot 1, so a
 * second call of the handler before the panel is gone (a second click that reaches it, as a touch screen can give)
 * frees the copy again. The CRT of Windows let that pass; the runtime's heap stops the game ("free of ..., which
 * is not a heap block", caller 0x8bb0da, block state FREE): a player's game ended so on the training screen.
 *
 * Here a call of the handler whose copy (slot 1) is no longer a block in use returns -9, as the call that freed it
 * did, and runs none of the original: nothing is copied from the freed block and nothing is freed twice. With the
 * copy in use the handler runs as before. RECOMP_TEST_COACHES_FREED=1 frees the copy before the first call of the
 * handler, as the first of two clicks would, and RECOMP_COACHES_PANEL=keep turns the fix off, for the test that
 * the original then stops (tests/smoke/coaches_panel_run.py).
 *
 * Two reports of 2 and 3 December 2026 had the line of this fix and then stopped in the heap (list_alloc, "memory
 * access out of bounds"), so the copy may be freed by other code while the panel is open, whose later use breaks the
 * heap. The line says which code freed the copy last (rt_heap_freed_by: the caller of free and return addresses of
 * the stack), for the next report.
 *
 * The heap broken by the panel's draw (G3b and G3c of the error triage of 16 December 2026). The draw
 * (training_screens_draw_coaches_panel 0x8ba940) reads the copy (slot 1, 0x7ff010 at 0x8ba9a2) as 6 rows of 9 bytes
 * (0x8ba9bf..0x8baa33): a row whose coach id (its first dword) is not -1 and whose coach is not among the club's
 * (0x8ba9c7..0x8baa14: the staff table 0xae23bc, 110 bytes a record, then the club's slots +0xd3 and +0x19f) is cleared,
 * -1 into its first dword (0x8baa1b). A freed small block of the runtime's heap keeps the next block of its free list
 * in that first dword (heap.c list_free). So a draw after OK or Cancel freed the copy reads that link as a coach id:
 * an address read out of bounds in the draw itself (G3c, 0x8ba940), or -1 written over the link, which the second
 * 64-byte malloc after it follows (G3b, list_alloc under 0x944e84). The player's reports of 15 December had the line
 * of the fix above, then list_alloc. Here:
 * - when the handler's original frees the copy (OK 0x8bb0d5, Cancel 0x8bb08f; the copy was in use before the call and
 *   is not after), slot 1 is set to 0 by a plain store (the node's slot n is the dword at node + 8n + 0x14, 0x7ff0b2;
 *   the Coaches button sets slot 1 with no copy of its own, push 0 at 0x8b952b, so the node's close frees nothing
 *   there, 0x7fcf07..0x7fcf1a). A block of the heap that takes the copy's address later is not the panel's copy;
 * - a call of the handler with slot 1 at 0 returns -9, as one with a freed copy does;
 * - a call of the draw with slot 1 at 0 or not a block in use draws nothing: the panel is closing.
 * Nothing changes for a panel whose copy is in use, and no block is allocated or freed, so the game's memory and
 * decisions stay the same (Q152). RECOMP_TEST_COACHES_FREED=draw runs the draw once after OK freed the copy, as a
 * repaint before the panel's close would (tests/smoke/coaches_panel_run.py: with the fix off, the heap breaks). */
#include "win.h"
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#define SCREENS 0xb74450u           /* the screen stack, this of 0x7ff010 */
#define NODE_SLOT 0x7ff010u         /* thiscall (slot): a slot of the current screen node */
#define CRT_FREE 0x9452cau          /* free */
#define PANEL_CLOSE 0xfffffff7u     /* -9, what OK and Cancel return (0x8bb097, 0x8bb0dd) */
#define PANEL_DRAW 0x8ba940u       /* training_screens_draw_coaches_panel */

void o_008baea0(void);

static uint32_t slot(int n)
{
    Cpu saved = cpu;
    cpu.ecx = SCREENS;
    uint32_t a[1] = {(uint32_t)n};
    uint32_t r = rt_callback(NODE_SLOT, 1, a);
    cpu = saved;
    return r;
}

/* The address of slot n of the current screen node, as 0x7ff010 finds it (0x7ff010..0x7ff023, 0x7ff0b2). */
static uint32_t slot_addr(int n)
{
    int16_t top = (int16_t)rd16(g_mem, SCREENS + 0x382a);
    uint32_t node = rd32(g_mem, SCREENS + (uint32_t)(top * 0x300) + 0x7e2);
    return node ? node + 8u * (uint32_t)n + 0x14 : 0;
}

static int kept(void)
{
    const char *k = getenv("RECOMP_COACHES_PANEL");
    return k && !strcmp(k, "keep");
}

static int test_mode(const char *mode)
{
    const char *t = getenv("RECOMP_TEST_COACHES_FREED");
    return t && !strcmp(t, mode);
}

RT_WRAP(008baea0, coaches_panel_event)
{
    uint32_t copy = slot(1);
    if (rt_unwinding) return;
    static int test_done;
    if (!test_done && copy && test_mode("1") && rt_heap_live(copy)) {
        test_done = 1;
        uint32_t a[1] = {copy};
        Cpu saved = cpu;
        rt_callback(CRT_FREE, 1, a);
        cpu = saved;
        if (rt_unwinding) return;
        fprintf(stderr, "recomp: coaches panel: test: the copy %#x freed before the handler\n", copy);
    }
    if (!kept() && !copy) {                          /* the copy was freed by a call before: the panel closes */
        rt_ret_stdcall(PANEL_CLOSE, 0);
        return;
    }
    if (copy && !rt_heap_live(copy) && !kept()) {
        uint32_t by[6];
        int n = rt_heap_freed_by(copy, by, 6);
        fprintf(stderr, "recomp: coaches panel: its copy %#x is freed already: the panel closes; freed by", copy);
        if (!n) fprintf(stderr, " (not among the last frees)");
        for (int i = 0; i < n; i++) if (by[i]) fprintf(stderr, " %#x", by[i]);
        fprintf(stderr, "\n");
        rt_ret_stdcall(PANEL_CLOSE, 0);
        return;
    }
    uint32_t at = slot_addr(1);
    o_008baea0();
    if (rt_unwinding || !copy || rt_heap_live(copy)) return;
    /* OK or Cancel freed the copy: the slot forgets it, so no later draw or call reads it. */
    if (!kept() && at && rd32(g_mem, at) == copy) wr32(g_mem, at, 0);
    static int draw_done;
    if (!draw_done && test_mode("draw")) {
        draw_done = 1;
        fprintf(stderr, "recomp: coaches panel: test: the panel drawn after its copy %#x was freed\n", copy);
        Cpu saved = cpu;
        rt_callback(PANEL_DRAW, 0, NULL);
        cpu = saved;
    }
}

void o_008ba940(void);

RT_WRAP(008ba940, coaches_panel_draw)
{
    uint32_t copy = slot(1);
    if (rt_unwinding) return;
    if (!kept() && (!copy || !rt_heap_live(copy))) {
        static uint32_t told;
        if (told++ < 3) fprintf(stderr, "recomp: coaches panel: drawn after its copy was freed: nothing drawn\n");
        rt_ret_cdecl(0);
        return;
    }
    o_008ba940();
}
