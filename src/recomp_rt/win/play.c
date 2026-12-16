/* Play (web/README.md, "Play"): the Play button of a save in the page's Saved games loads that save. The runtime does
 * what a player does at the start screen: Restore Saved Game, the save's name typed in the File entry, Ok. The page
 * asks through rt_web_play; a run without a page sets RECOMP_PLAY (tests/smoke/play_run.py).
 *
 * The start screen (build 0x81bab0) opens the dialog for its button of action id 3, Restore Saved Game (0x81ca4f):
 * open_file_dialog 0x58f500 (0x81ca55..0x81caa6, then the call at 0x81ca02) with the title "Restore Saved Game"
 * 0xa80244, the extension ".sav" 0xa5aab8, game options + 0x113 (the name of the save loaded or saved last,
 * savename.c) as the File entry's first text, and the check check_saved_game_file 0x838e10. The dialog (build
 * 0x58f7c0, input 0x58ff80, pushed at 0x58f537..0x58f546) opens with its File entry taking keys. A probe of its
 * widgets (16 November 2026): the entry takes 255 characters; the list rows have action id 2, Cancel 3, Ok 4, Info 5.
 * Its input runs Ok for the button of id 4 (0x590724) and for Enter (0x59026e). Ok adds ".sav" to the name when it
 * has another extension (0x590849..0x59087e), and with the entry empty it shows "The file name entered is blank".
 * The entry refuses some characters and any that would make its text wider than the box
 * (docs/research/2026-10-13-input-inventory.md, the text entry), and a click outside it while it takes keys first ends
 * the typing (the same, "click inside"): the click on Ok may run Ok at once or only end the typing (a run of 16
 * November 2026 needed a second click).
 *
 * So at the start screen the runtime clicks the button of id 3. On the dialog it types the name, without ".sav", one
 * byte per input poll (see win_play); it reads the entry's text back (keys.c) and deletes a wrong character, or the
 * text the entry opened with, with Backspace. When the entry holds exactly the name it clicks Ok, and again, after
 * that click ended and two input polls ran, while the dialog stays with the entry no longer taking keys. A click goes
 * as the click of a key does (user32.c: down, an input poll, up), at the button's place in the game's own widget list
 * (keys.c), so it works at every picture size and in every language of the game; never while a wait for a held button
 * runs (user32.c, in_wait). The play ends when the dialog is gone: the game then loads the save as for a player's Ok,
 * with its own messages when the file does not load. Nothing changes unless a play is asked for.
 *
 * The page hears how it went through Module.rtPlay(code), one of PLAY_* below; a request it refuses at once is the
 * return value of rt_web_play.
 *
 * Resume an online game (features.js online-reload-pause; docs/specs/2026-12-16-online-reload-pause.md, part 3): after
 * the host's page reloaded, the runtime restores the career as a network game on the original's own screens, as the
 * host clicks them (tests/online/browser_restore_host.mjs), read from cm0102.exe 3.9.68 on 16 December 2026:
 * - the start screen's button of action id 5, Network Play (setup_input 0x81bd70: command 5 starts the network session
 *   and pushes Network Play, build 0x81edd0, input 0x81ef70);
 * - Network Play's "Restore Network Game", action id 0x12 (its label at 0x81eeba, the id at 0x81eecf): its input sets
 *   the screen's slot 0 to 1 and slot 1 to 0 and pushes Enter Network Game Name (build 0x81f1a0, input 0x81f2c0;
 *   0x81f0aa..0x81f0d2);
 * - Enter Network Game Name: the game's name in its entry (0xdd70dc, 0x32 bytes, the widget at 0x81f236..0x81f287), then
 *   Next, action id -3 (the Back bar 0x5edcc0 makes it at 0x5eddbe). With a name and slot 0 set, the input opens the
 *   file dialog 0x58f500 with ".sav", the save folder (game options + 0xf) and the game's file name (+ 0x113) as its
 *   first text, and the check 0x838e10 (0x81f72b..0x81f84d). As for a player, the first Next may only end the typing.
 * - the file dialog: the file's name, Ok (as Play above). The input then takes the dialog's result (0xdd6be0 = 5, the
 *   path at 0xdd6be4), writes the file's stem to + 0x113 (0x81f342..0x81f359) and loads it (load_game_data 0x82a9c0 at
 *   0x81f360); the restored game goes on to Manager Status as for a player.
 * The file is the newer of "<career> (online).sav" (net_session.c's online save) and "<career>.sav". When it was the
 * online save, + 0x113 gets the career's name back after the load, so Save Game offers the career's own file. */
#include "win.h"
#include "cp1252.h"
#include "../host.h"
#include "leave_save.h"

#include <SDL.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#ifdef __EMSCRIPTEN__
#include <emscripten.h>
#endif

#define START_BUILD 0x81bab0u
#define DIALOG_BUILD 0x58f7c0u
#define RESTORE_ID 3                /* Restore Saved Game on the start screen (0x81ca4f) */
#define OK_ID 4                     /* Ok of the file dialog (0x590724) */
#define GAME_MADE 0xdd711cu         /* 1 once a game is made or loaded (waits.c) */
#define NAME_MAX 200                /* bytes of a name: the File entry takes 255, Save Game's name buffer is 200 */
#define START_WAIT_MS 300000u       /* the intro and the settings box may come first, at the player's pace */
#define STEP_WAIT_MS 30000u         /* from the last step that went forward */
#define TYPE_GAP_MS 40u             /* as the page's keyboard (user32.c, WEB_TYPE_GAP_MS) */
#define TYPE_TRIES 4                /* the same key this often without the entry taking it: it does not fit */
#define OK_TRIES 3

/* The outcomes the page hears (web/play.js); -1: the play goes on. */
enum { PLAY_OK, PLAY_LETTERS, PLAY_LONG, PLAY_IN_GAME, PLAY_NO_START, PLAY_NO_DIALOG, PLAY_NO_TYPING, PLAY_CLOSED,
       PLAY_BUSY, PLAY_NO_FILE, PLAY_NO_NETWORK };

#define NETPLAY_BUILD 0x81edd0u     /* Network Play */
#define NAME_BUILD 0x81f1a0u        /* Enter Network Game Name */
#define NETWORK_ID 5                /* the start screen's Network Play */
#define RESTORE_NET_ID 0x12         /* Network Play's Restore Network Game */
#define NEXT_ID (-3)                /* Next of the Back bar */
#define GAME_NAME_MAX 0x31          /* the name entry's buffer is 0x32 bytes */
#define GAME_OPTIONS 0xae3138u      /* + 0xf the save folder, + 0x113 the game's file name */
#define ONLINE_END " (online)"

static char wanted[NAME_MAX + 1];   /* the file name's bytes, without ".sav" */
static char shown[256];             /* the name as asked, for the log */
static char game_name[GAME_NAME_MAX + 1];   /* a network restore: the game's name */
static char career[NAME_MAX + 1];   /* a network restore: the career's file name, without " (online)" and ".sav" */
static int network;                 /* this play restores a network game */
static enum { IDLE, AT_START, AT_NETPLAY, AT_NAME, NAMED, IN_DIALOG, TYPED } stage;
static uint64_t since, typed_at;
static uint32_t typed_poll, released_poll;
static size_t typed_len;            /* the entry's length when the last key went */
static int tries, clicks, seen, released;

static void end(int code, const char *what)
{
    stage = IDLE;
    if (network && code == PLAY_OK) {
        /* Restored from the online save: the game's file name is the career's again (Save Game's own file). */
        uint32_t options = rd32(g_mem, GAME_OPTIONS);
        char *name = options ? (char *)(g_mem + options + 0x113) : NULL;
        size_t n = name ? strnlen(name, NAME_MAX + 16) : 0, k = strlen(ONLINE_END);
        if (n > k && !strcmp(name + n - k, ONLINE_END)) {
            name[n - k] = 0;
            /* The career's own save is behind the online save just loaded: Exit Game asks (review C180). */
            exit_ask_after_online_load(g_mem);
            fprintf(stderr, "recomp: play: the game's file name is %s again; Exit Game asks to save\n", name);
        }
    }
    fprintf(stderr, "recomp: play: %s: %s\n", shown, what);
#ifdef __EMSCRIPTEN__
    EM_ASM({ try { if (typeof Module.rtPlay === 'function') Module.rtPlay($0); } catch (e) { console.error(e); } }, code);
#else
    (void)code;
#endif
}

/* A request that is refused at once: the play in progress, if any, goes on. */
static int refuse(const char *name, int code, const char *what)
{
    fprintf(stderr, "recomp: play: %.200s: %s\n", name, what);
    return code;
}

int win_play(const char *utf8)
{
    const char *name = utf8 ? utf8 : "";
    if (stage != IDLE) return refuse(name, PLAY_BUSY, "another save is opening");
    size_t n = strlen(name);
    if (n > 4 && !SDL_strcasecmp(name + n - 4, ".sav")) n -= 4;
    if (n > NAME_MAX) return refuse(name, PLAY_LONG, "the name is too long for the game's File entry");
    char base[NAME_MAX + 1];
    memcpy(base, name, n);
    base[n] = 0;
    /* The game's list of saves holds each file name as the host gives it, in UTF-8, one character per byte (a probe of
     * "Köln 2001.sav", 16 November 2026: the row read "KÃ¶ln 2001"), and a click on the row puts those bytes in the
     * File entry; the path code passes a valid UTF-8 sequence through as it is (cp1252.h, cp1252_to_utf8). The runtime
     * types the same bytes, so a name in any script opens as the row would open it. The entry refuses control
     * characters and " * / < > | { } [ ] ~, and : \ ? in this entry (its flags have neither 0x8000 nor 0x10000). */
    int bad = !base[0] || !utf8_ok(base);
    for (const unsigned char *p = (const unsigned char *)base; *p; p++)
        bad |= *p < 0x20 || *p == 0x7f || strchr("\"*/<>|{}[]~:\\?", *p) != NULL;
    if (bad) return refuse(name, PLAY_LETTERS, "the name has characters the game's File entry does not take");
    if (rd32(g_mem, GAME_MADE)) return refuse(name, PLAY_IN_GAME, "a game is in play");
    snprintf(shown, sizeof shown, "%s", name);
    memcpy(wanted, base, n + 1);
    network = 0;
    stage = AT_START;
    since = SDL_GetTicks64();
    fprintf(stderr, "recomp: play: %s: waiting for the start screen\n", shown);
    return -1;
}

/* The newer of "<career> (online).sav" and "<career>.sav" in the save folder, into wanted; 0 when neither is there. */
static int pick_file(void)
{
    uint32_t options = rd32(g_mem, GAME_OPTIONS);
    if (!options) return 0;
    const char *dir = (const char *)(g_mem + options + 0xf);
    char online[NAME_MAX + 16], path[1200], host[2048];
    snprintf(online, sizeof online, "%s%s", career, ONLINE_END);
    const char *names[2] = {online, career};
    int64_t best = -1, best_ns = -1;
    for (int i = 0; i < 2; i++) {
        HostStat st;
        snprintf(path, sizeof path, "%s%s.sav", dir, names[i]);
        if (!win_existing_file(path, host, sizeof host) || host_stat(host, &st)) continue;
        if (st.mtime > best || (st.mtime == best && st.mtime_ns > best_ns)) {
            best = st.mtime, best_ns = st.mtime_ns;
            snprintf(wanted, sizeof wanted, "%s", names[i]);
        }
    }
    return best >= 0;
}

/* One key towards an entry that holds the target; 1 once it does. */
static int type_text(const char *target, uint64_t now)
{
    const char *text = keys_typing_text();
    if (!text) return 0;
    if (!strcmp(text, target)) return 1;
    if (waits_poll_count() == typed_poll || now - typed_at < TYPE_GAP_MS) return 0;   /* the last key is not in yet */
    size_t have = strlen(text);
    int adding = have < strlen(target) && !strncmp(text, target, have);
    if (typed_len != have) { tries = 0; since = now; }  /* the entry took the last key: a step forward */
    else if (adding && ++tries >= TYPE_TRIES) {
        end(PLAY_NO_TYPING, "the File entry does not take the name (too wide for it)");
        return 0;
    }
    typed_len = have;
    win_char(adding ? (uint8_t)target[have] : 0x08);
    typed_poll = waits_poll_count();
    typed_at = now;
    return 0;
}

int win_play_network(const char *career_utf8, const char *game_utf8)
{
    const char *c = career_utf8 ? career_utf8 : "", *g = game_utf8 ? game_utf8 : "";
    if (stage != IDLE) return refuse(c, PLAY_BUSY, "another save is opening");
    size_t n = strlen(c), k = strlen(ONLINE_END);
    if (n > 4 && !SDL_strcasecmp(c + n - 4, ".sav")) n -= 4;
    if (n > k && !strncmp(c + n - k, ONLINE_END, k)) n -= k;
    if (!n || n + k > NAME_MAX || !g[0] || strlen(g) > GAME_NAME_MAX) return refuse(c, PLAY_LONG, "the names do not fit the game's entries");
    if (!utf8_ok(c) || !utf8_ok(g)) return refuse(c, PLAY_LETTERS, "the names are not text");
    if (rd32(g_mem, GAME_MADE)) return refuse(c, PLAY_IN_GAME, "a game is in play");
    memcpy(career, c, n);
    career[n] = 0;
    snprintf(game_name, sizeof game_name, "%s", g);
    snprintf(shown, sizeof shown, "%s (Restore Network Game \"%s\")", career, game_name);
    wanted[0] = 0;
    network = 1;
    stage = AT_START;
    since = SDL_GetTicks64();
    fprintf(stderr, "recomp: play: %s: waiting for the start screen\n", shown);
    return -1;
}

void win_play_poll(void)
{
    static int env_read;
    if (!env_read) {
        env_read = 1;
        const char *e = getenv("RECOMP_PLAY");
        if (e && *e) {
            char name[512];
            snprintf(name, sizeof name, "%s", e);
            unsetenv("RECOMP_PLAY");                     /* not again after Restart Game (host/posix.c keeps the env) */
            win_play(name);
        }
    }
    if (stage == IDLE) return;
    uint64_t now = SDL_GetTicks64();
    int x, y;
    if (stage == AT_START) {
        if (rd32(g_mem, GAME_MADE)) { end(PLAY_IN_GAME, "a game was made or loaded first"); return; }
        if (now - since > START_WAIT_MS) { end(PLAY_NO_START, "the start screen did not come"); return; }
        if (!waits_screen_up(START_BUILD) || waits_in_box() || win_click_busy()) return;
        if (network && !pick_file()) { end(PLAY_NO_FILE, "neither the online save nor the career's save is there"); return; }
        if (!keys_button(network ? NETWORK_ID : RESTORE_ID, &x, &y)) {
            if (network) end(PLAY_NO_NETWORK, "the start screen has no Network Play");
            return;
        }
        if (!win_click(x, y)) return;
        fprintf(stderr, "recomp: play: %s: %s\n", shown, network ? "Network Play" : "Restore Saved Game");
        if (network) {
            fprintf(stderr, "recomp: play: %s: the file is %s.sav\n", shown, wanted);
            stage = AT_NETPLAY;
            since = now;
            return;
        }
        stage = IN_DIALOG;
        since = now;
        typed_poll = waits_poll_count();
        typed_at = 0;
        typed_len = (size_t)-1;
        tries = clicks = seen = released = 0;
        return;
    }
    if (rd32(g_mem, GAME_MADE)) { end(PLAY_OK, "Ok"); return; }     /* the save is loaded */
    if (stage == AT_NETPLAY || stage == AT_NAME || stage == NAMED) {
        if (now - since > STEP_WAIT_MS) {
            end(stage == AT_NETPLAY ? PLAY_NO_NETWORK : stage == AT_NAME ? PLAY_NO_TYPING : PLAY_NO_DIALOG,
                stage == AT_NETPLAY ? "Network Play did not open" : stage == AT_NAME ? "the game's name did not go in" : "Next did not open the saves");
            return;
        }
        if (waits_in_box()) return;
        if (stage == AT_NETPLAY) {
            if (!waits_screen_up(NETPLAY_BUILD) || win_click_busy() || !keys_button(RESTORE_NET_ID, &x, &y) || !win_click(x, y)) return;
            fprintf(stderr, "recomp: play: %s: Restore Network Game\n", shown);
            stage = AT_NAME, since = now, typed_poll = waits_poll_count(), typed_at = 0, typed_len = (size_t)-1, tries = 0;
            return;
        }
        if (waits_screen_up(DIALOG_BUILD)) {          /* Next opened the saves */
            stage = IN_DIALOG, since = now, typed_poll = waits_poll_count(), typed_at = 0, typed_len = (size_t)-1;
            tries = clicks = seen = released = 0;
            return;
        }
        if (!waits_screen_up(NAME_BUILD)) return;
        if (stage == AT_NAME) {
            if (!type_text(game_name, now) || stage == IDLE || win_click_busy() || !keys_button(NEXT_ID, &x, &y) || !win_click(x, y)) return;
            fprintf(stderr, "recomp: play: %s: the game's name, Next\n", shown);
            stage = NAMED, clicks = 1, released = 0, since = now;
            return;
        }
        /* NAMED: the first Next may only have ended the typing; Next again once that click has ended and two input
         * polls ran. Unlike the dialog's entry, this one may take keys again at once (a run of 16 December 2026: the
         * entry kept its cursor and a wait for it to let go never ended), so the walk does not wait for that. */
        if (win_click_busy()) { released = 0; return; }
        if (!released) { released = 1; released_poll = waits_poll_count(); return; }
        if (waits_poll_count() - released_poll < 2 || clicks >= OK_TRIES) return;
        if (!keys_button(NEXT_ID, &x, &y) || !win_click(x, y)) return;
        clicks++;
        released = 0;
        fprintf(stderr, "recomp: play: %s: Next again\n", shown);
        return;
    }
    if (seen && waits_top_build() != DIALOG_BUILD && !waits_in_box()) {     /* the dialog is gone */
        if (stage == TYPED) end(PLAY_OK, "Ok");
        else end(PLAY_CLOSED, "Restore Saved Game was closed");
        return;
    }
    if (now - since > STEP_WAIT_MS) {
        if (!seen) end(PLAY_NO_DIALOG, "Restore Saved Game did not open");
        else if (stage == TYPED) end(PLAY_NO_DIALOG, "Ok did not load it");
        else end(PLAY_NO_TYPING, "the File entry did not take the name");
        return;
    }
    if (!waits_screen_up(DIALOG_BUILD) || waits_in_box()) return;
    seen = 1;
    if (stage == IN_DIALOG) {
        if (!type_text(wanted, now) || stage == IDLE || win_click_busy() || !keys_button(OK_ID, &x, &y) || !win_click(x, y)) return;
        stage = TYPED;                                  /* this click may only end the typing */
        clicks = 1;
        released = 0;
        since = now;
        return;
    }
    /* TYPED: the dialog stays. Once the last click has ended and two input polls ran with the entry no longer taking
     * keys, Ok again. */
    if (win_click_busy()) { released = 0; return; }
    if (!released) { released = 1; released_poll = waits_poll_count(); return; }
    if (keys_typing_text() || waits_poll_count() - released_poll < 2 || clicks >= OK_TRIES) return;
    if (!keys_button(OK_ID, &x, &y) || !win_click(x, y)) return;
    clicks++;
    released = 0;
    fprintf(stderr, "recomp: play: %s: Ok again\n", shown);
}

#ifdef __EMSCRIPTEN__
/* The page's Play button (web/play.js): the file name of the save, in UTF-8. -1: on its way (Module.rtPlay tells the
 * end); else the PLAY_* code of a request refused at once. */
EMSCRIPTEN_KEEPALIVE int rt_web_play(const char *utf8) { return win_play(utf8); }

/* Resume an online game (web/reloadpause.js): the career's file name and the game's name, UTF-8. As rt_web_play. */
EMSCRIPTEN_KEEPALIVE int rt_web_play_network(const char *career_utf8, const char *game_utf8) { return win_play_network(career_utf8, game_utf8); }

/* 1 once a game is made or loaded: the page then restarts the game before a play. */
EMSCRIPTEN_KEEPALIVE int rt_web_in_game(void) { return rd32(g_mem, GAME_MADE) != 0; }
#endif
