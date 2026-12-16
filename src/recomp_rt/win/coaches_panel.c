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
 * the stack), for the next report. */
#include "win.h"
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#define SCREENS 0xb74450u           /* the screen stack, this of 0x7ff010 */
#define NODE_SLOT 0x7ff010u         /* thiscall (slot): a slot of the current screen node */
#define CRT_FREE 0x9452cau          /* free */
#define PANEL_CLOSE 0xfffffff7u     /* -9, what OK and Cancel return (0x8bb097, 0x8bb0dd) */

void o_008baea0(void);

static int test_one(void)
{
    const char *t = getenv("RECOMP_TEST_COACHES_FREED");
    return t && !strcmp(t, "1");
}

static uint32_t slot(int n)
{
    Cpu saved = cpu;
    cpu.ecx = SCREENS;
    uint32_t a[1] = {(uint32_t)n};
    uint32_t r = rt_callback(NODE_SLOT, 1, a);
    cpu = saved;
    return r;
}

RT_WRAP(008baea0, coaches_panel_event)
{
    uint32_t copy = slot(1);
    if (rt_unwinding) return;
    static int test_done;
    if (!test_done && copy && test_one() && rt_heap_live(copy)) {
        test_done = 1;
        uint32_t a[1] = {copy};
        Cpu saved = cpu;
        rt_callback(CRT_FREE, 1, a);
        cpu = saved;
        if (rt_unwinding) return;
        fprintf(stderr, "recomp: coaches panel: test: the copy %#x freed before the handler\n", copy);
    }
    if (copy && !rt_heap_live(copy) && !(getenv("RECOMP_COACHES_PANEL") && !strcmp(getenv("RECOMP_COACHES_PANEL"), "keep"))) {
        uint32_t by[6];
        int n = rt_heap_freed_by(copy, by, 6);
        fprintf(stderr, "recomp: coaches panel: its copy %#x is freed already: the panel closes; freed by", copy);
        if (!n) fprintf(stderr, " (not among the last frees)");
        for (int i = 0; i < n; i++) if (by[i]) fprintf(stderr, " %#x", by[i]);
        fprintf(stderr, "\n");
        rt_ret_stdcall(PANEL_CLOSE, 0);
        return;
    }
    o_008baea0();
    /* RECOMP_TEST_COACHES_FREED=draw: the panel drawn once after OK freed its copy, as a repaint before the close. */
    static int draw_done;
    const char *t = getenv("RECOMP_TEST_COACHES_FREED");
    if (!rt_unwinding && copy && !rt_heap_live(copy) && !draw_done && t && !strcmp(t, "draw")) {
        draw_done = 1;
        fprintf(stderr, "recomp: coaches panel: test: the panel drawn after its copy %#x was freed\n", copy);
        Cpu saved = cpu;
        rt_callback(0x8ba940u, 0, NULL);
        cpu = saved;
    }
}
