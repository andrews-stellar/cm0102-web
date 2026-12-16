/* Shared parts of the Windows replacements of the recompiled game (src/recomp_rt/win). Every import is
 * stdcall: a replacement reads its arguments with rt_arg and returns with rt_ret_stdcall. */
#ifndef RECOMP_WIN_H
#define RECOMP_WIN_H

#include "rt.h"
#include "rt_host.h"

#include <stdint.h>
#include <stdio.h>
#include <string.h>

/* Strings in flat memory. */
static inline char *win_str(uint32_t a) { return (char *)(g_mem + a); }
static inline void win_put_str(uint32_t dst, const char *s, uint32_t room)
{
    if (!room) return;
    size_t n = strlen(s);
    if (n >= room) n = room - 1;
    memcpy(g_mem + dst, s, n);
    g_mem[dst + n] = 0;
}

/* Settings of the run (main.c). */
extern char win_game_dir[1024];        /* host folder of the original: cwd, registry Location */
extern char win_user_dir[1024];        /* host folder of every write: ~/Library/Application Support/cm0102 */
int win_newest_save(const char *winfolder, char *name, size_t room, int (*accept)(const char *winpath));   /* files.c: the newest loadable save (0.8.0 slice 19) */
const char *win_save_folder(void);   /* files.c: the folder of the saved games (save_folder or the user folder) */
int win_game_date(int *year, int *month, int *day);   /* savename.c: the game date, month and day from 1; 0 when unknown */
extern char win_exe_path[1024];        /* host path of the player's cm0102.exe: the CD drive D:\ */
extern char **win_argv;                 /* main's arguments: Restart Game starts the program again with them */
extern char win_command_line[1024];    /* the Windows command line: "cm0102.exe" and the options */
extern int win_trace;                  /* RECOMP_TRACE: print each import call */

/* GetLastError. */
extern uint32_t win_last_error;
#define ERROR_FILE_NOT_FOUND 2u
#define ERROR_PATH_NOT_FOUND 3u
#define ERROR_ACCESS_DENIED 5u
#define ERROR_INVALID_HANDLE 6u
#define ERROR_NO_MORE_FILES 18u
#define ERROR_ALREADY_EXISTS 183u
#define ERROR_FILE_EXISTS 80u
void win_error_from_errno(void);

/* Paths (files.c). A Windows path maps to a host path: C:\ is the host root, D:\ is the CD drive, a
 * relative path starts at the current folder. Each part is matched without regard to case. */
int win_host_path(const char *winpath, char *out, size_t room);
/* The host path that a read of a Windows path opens (the user folder first, then the game folder); 0 when
 * the file does not exist. */
int win_existing_file(const char *winpath, char *out, size_t room);
/* The parts of a save merged across seasons (save_parts.c). win_list_files calls each with the name and host path
 * of every file of a Windows folder that matches mask, as FindFirstFileA lists them (the user folder first), and
 * gives the count, -1 when the folder has no host path. While win_find_hide is set, a find leaves out the names for
 * which it gives 1. win_create_file opens a Windows path to write from the start, as CreateFileA with CREATE_ALWAYS
 * (in the user folder): a host descriptor, or -1. */
int win_list_files(const char *folder, const char *mask, void (*each)(const char *name, const char *host, void *ctx),
                   void *ctx);
void win_find_hide(int (*hidden)(const char *name));
int win_create_file(const char *winpath);
/* Deletes the user-folder file of a Windows path (not a save): 1 when a file was deleted (history_trim.c). */
int win_delete_file(const char *winpath);
/* The Windows path of a host folder (C:\ plus the host path). */
void win_windows_path(const char *host, char *out, size_t room);
extern char win_cwd[1024];             /* current folder, as a Windows path */

/* Handles of files (files.c). */
int win_is_file_handle(uint32_t h);
int win_close_file(uint32_t h);
/* A save of the game (season.c): between the two calls, a write that would take a file past 4 GB makes the save
 * fail. win_save_end gives 0 for a good save, 1 when the save failed and the earlier save stays, 2 when the save
 * failed after the game deleted the earlier save of the name. */
void win_save_begin(void);
int win_save_end(void);
/* Memory files (season_records.c, 0.6.0 slice 15b): a read-only open of the host path gives these bytes in place
 * of the file on disk. The caller keeps the buffer until win_memory_files_clear. */
void win_memory_file(const char *host_path, const uint8_t *data, size_t size);
void win_memory_files_clear(void);
/* The .lng files fitted to the database (season_lng.c): at the end of the data load of a new game. fitted: 1 when
 * that load wrote them. */
void season_lng_fit_temp(void);
int season_lng_fitted(void);

/* Memory that the runtime owns and never frees, zeroed (kernel32.c). */
uint32_t win_static_alloc(uint32_t size);

/* Time (kernel32.c): 100 ns units since 1601 from the host clock; the SYSTEMTIME of a struct tm; the
 * host's minutes behind UTC. */
struct tm;
uint64_t win_filetime_now(void);
void win_put_systemtime(uint32_t p, const struct tm *t, uint32_t ms);
int32_t win_bias_minutes(void);
/* 1 when RECOMP_FIXED_CLOCK is set (test runs): repeatable clocks, see kernel32.c. */
int win_fixed_clock(void);

/* The settings file of the user folder: the display mode sets rt_screen_w and rt_screen_h (display.c). */
void win_read_settings(void);
/* Screen fixes (0.8.0 slice 18): text_size.c reads text_size once at start, after the display mode. */
void text_size_init(void);
/* The option database changed: the next file open finds the data set folder again (files.c). */
void win_data_set_changed(void);
const char *win_data_set_dir(void);     /* the host folder of the data set, "" for the game's own Data */
int win_data_set_has(const char *name); /* 1 when the data set folder holds its own copy of Data/<name> */
const char *win_databases_root(void);   /* the folder that holds Databases: the save folder */
void net_lobby_install(void);           /* net_lobby.c: online games in the game list, at the first WSAStartup */
const char *net_lobby_host_line(char *out, unsigned room);   /* this host's place in the lobby, or NULL (slice 7) */
/* 0.7.1 (#137): the game code and invite link while this host's game is open in the lobby (1), else 0. */
int net_lobby_invite(char *code, unsigned code_room, char *link, unsigned link_room);
void net_lobby_test_start(void);        /* the connection test on this game's lobby address (net_test.c) */
/* net_session.c (0.7.0 slice 6): drop in, drop out and host quit. */
void net_session_turn(void);            /* at each human turn */
void net_session_in_turn(int on);       /* 1 while the human turn 0x5cde40 runs (a page's save on leaving: C154) */
void net_session_game_ends(void);       /* at free_game_data 0x82ff40: the game ends */
int net_session_joined(void);           /* 1 while this program is the joiner of a network game */
int net_session_hosting(void);          /* 1 while this game hosts a network game */
typedef struct {                        /* one joining computer: its managers' names and clubs, empty while made */
    int slot, managers;
    char name[64], club[48];
} NetManager;
int net_session_managers(NetManager *out, int max);   /* the human managers online on this host: the count */
int net_session_kick(int slot);         /* closes the connection of a player slot: 0 on success */
int net_session_ping(int slot);         /* the ping of a player slot in ms, -1 when none is known (slice 7) */
int net_session_defer_quit(void);       /* a window close or the script's quit: 1 when the host saves first */
int net_session_screen_idle(void);      /* at the screen loop's poll: 1 when the host saved and now quits */
int net_session_quit_overdue(void);     /* 1 when a deferred quit waited too long for the screen loop */
void win_quit_now(void);                /* user32.c: saves the window place and ends the program with code 0 */
int net_password_ask(int was_wrong);     /* net_password.c: opens the joiner's password box: 1 when it opened */
void net_password_connecting(void);      /* at a join's connect */
int net_password_typed(void);            /* 1 when the last refusal came after a password from the box */
void net_password_reset(void);           /* a join passed or failed for another reason: the password goes */

/* Sound (dsound.c): 0 mutes every sound while the window lacks focus, 1 makes them heard again. */
void win_sound_focus(int focused);

/* Window, input and screen (user32.c, ddraw.c). */
void win_video_init(void);
/* Stores the window size, place and full screen state in window.txt (option remember_window). Call it at quit. */
void win_save_window(void);
/* The Screen Mode of the game (preference bit 0x8 Full, 0x10 Windowed): switches full screen on or off. Called from SetDisplayMode. */
void win_screen_mode(int pref_full);
void win_present(void);                /* show the primary surface */
void win_poll_events(void);            /* SDL events to the message queue */
/* user32.c (0.8.0 slice 22, issue 84): the window events while the game works. win_work_tick is for functions that
 * the work calls often, win_work_pump for file work (at each call it reads the clock). Neither touches game memory or
 * a register, and neither runs game code. */
extern uint32_t win_work_ticks, win_work_limit;
void win_work_pump(void);
static inline void win_work_tick(void) { if (++win_work_ticks >= win_work_limit) win_work_pump(); }
void win_game_work(void);              /* user32.c: game work ran in this pass, no idle sleep (#58) */
void win_progress_idle(void);          /* display.c: the game waits for the player; the progress stage ended */
/* user32.c: a hook on the game's random function 0x90cfc0 (cdecl (range)): called after each call with the esp of
 * the call (the return address is at [esp]), the caller's edi and the result, returns the result to use. NULL
 * when no code asks for it (season_uefa_qual.c, the Champions League group draw). */
extern uint32_t (*win_random_hook)(uint32_t esp, uint32_t edi, uint32_t result);
/* Item 155 (match_numbers.c): 1 unless RECOMP_ORIGINAL_FAULTS keeps the group match_numbers (original_faults.c). */
int win_match_numbers_fix_on(void);
/* original_faults.c, group stale_terms: 1 when TRANSFER_MANAGER::handle_player_accepted_terms 0x8c2180 is called for
 * a person that is not in the offer at the index (the call is then left out). */
int rt_stale_terms(uint32_t tm, uint32_t staff, uint32_t index);
uint32_t win_back_buffer(void);        /* flat address of the RGB565 back buffer, or 0 */
void win_dump_screen(const char *path);
extern uint32_t win_wndproc;

/* Places on the screen of the game for the keys (keys.c). Each gives the place to click in *x, *y and
 * returns 1, or returns 0 when the key has nothing to press now. */
extern uint32_t keys_display;                  /* the screen manager of the last input poll */
int keys_typing(void);                         /* 1 while a text entry takes keys */
int keys_typing_row(void);                     /* its middle row in the picture, or -1 (the browser build's page) */
int keys_continue_game(int *x, int *y);        /* Continue Game in the left bar */
int keys_back(int *x, int *y);                 /* the Back arrow in the left bar */
int keys_news(int *x, int *y);                 /* N: "Next Unread" on the news screen, else "You Have News" */
uint32_t waits_polled_build(void);             /* the top build after an input poll on it, else 0 (waits.c) */
int waits_box_open(void);                      /* a message box of 0x5e8290 is open (waits.c) */
int keys_outside_popup(int *x, int *y);        /* a place outside the open popup */
int keys_button(int id, int *x, int *y);       /* a clickable button with this action id (play.c) */
const char *keys_typing_text(void);            /* the text of the entry that takes keys, or NULL (play.c) */
int keys_left_bar_label(const char *prefix);   /* a left bar button with this text (waits.c) */
void keys_left_bar_labels(char *out, size_t size); /* the texts of the left bar buttons, for the log */
extern uint32_t win_hwnd;

/* Holiday until next match (holiday_next.c). */
int holiday_widget_before(void);               /* at each widget create: 1 for the Go on Holiday item */
void holiday_widget_after(void);               /* after that create: adds the new item */
void screen_sweep_turn(void);                  /* RECOMP_SCREEN_SWEEP, at each human turn (screen_sweep.c) */
void monkey_turn(void);                       /* RECOMP_MONKEY, at each human turn (monkey.c) */
void monkey_turn_end(void);                   /* RECOMP_MONKEY, after each human turn (monkey.c) */
void screen_sweep_build_now(void);             /* test runs: builds and draws the current screen now */
void screen_sweep_menu_item(uint32_t text);    /* RECOMP_COMP_MENU_TEST: an item of the competition menu 0x49d070 */
void squad_numbers_test_poll(void);            /* RECOMP_TEST_SQUAD_NUMBERS=screen, at each input poll (squad_numbers.c) */
void squad_numbers_test_turn(void);            /* RECOMP_TEST_SQUAD_NUMBERS, at each human turn (squad_numbers.c) */
void nation_job_turn(void);                    /* RECOMP_TEST_NATION_JOB, at each human turn (nation_job.c, Q15) */
void checks_turn(void);                        /* RECOMP_CHECKS, at each human turn (checks.c) */
void holiday_next_turn(void);                  /* at each human turn, before the original */
/* The Bosman Edition Options box (options_screen.c). */
uint32_t options_screen_build_fn(void);        /* the build function of the box, for the wait state "options" */
int options_screen_open(int from);             /* pushes the box (from: 1 start screen, 2 game); 0 when it fails */
int options_screen_open_rules(void);            /* the same from Setup Game, on the Rules tab */
void options_screen_after_poll(uint32_t ret, uint32_t display, uint32_t widget);   /* after each input poll */
int options_screen_widget_before(void);        /* at each widget create: 1 for the Game Settings item */
void options_screen_widget_after(void);        /* after that create: adds the Bosman Edition Options item */
uint32_t win_press_count(void);                /* user32.c: the count of mouse presses so far */
void win_sharp_picture_changed(void);          /* user32.c: applies the option sharp_picture at once */
void win_picture_way(char *out, size_t n);    /* user32.c: how the picture is scaled now, for the display report */
int win_short_screen(void);                    /* user32.c: widescreen on a screen less than 800 pixels high */
/* The Assistant's picks (picker.c). picker_compute picks without writing; picker_pick stores the pick as
 * the club's selection. kind 1: best team, 2: most match-fit, 3: under-21. Both return the players picked. */
#define PICK_SLOTS 20
#include "pick_score.h"                /* PICK_UNSCORED: the value of a player whose key attributes are all hidden */
typedef struct {
    int slots;                     /* 11 and the subs */
    uint16_t masks[PICK_SLOTS];    /* the position mask of each slot */
    uint32_t staff[PICK_SLOTS];    /* 0 for an empty slot */
    int fit[PICK_SLOTS];           /* 1 to 20 */
    int score[PICK_SLOTS];         /* key attribute average x fit / 20, times 1200 */
    /* The candidates outside the eleven: the subs in slot order, then the others by their best value. For
     * each, the slot of the 11 with his highest value: the value (as score), the fit and the slot's position
     * bit with its side bits. */
    int bench;
    uint32_t bench_staff[50];
    int bench_fit[50];
    int bench_score[50];
    uint16_t bench_mask[50];
} Pick;
int picker_compute(uint32_t club, uint32_t team_index, int kind, Pick *out);
int picker_compute_view(uint32_t club, uint32_t team_index, int kind, const uint16_t *formation, uint32_t viewer,
                        Pick *out);
/* Squad depth (picker.c, for squad_depth.c; Q106, Q107, Q161): rows of the 11 slots of a formation,
 * row_of[s] is the row of slot s (0 to rows - 1). Each row lists the k + 2 players of the squad with the
 * highest value in its k slots, unavailable players too. xi is the best XI of the same formation: its
 * players in the row's slots come before every other available player of that row. */
#define DEPTH_PLAYERS (11 + 2)
typedef struct {
    int n[11];
    uint32_t staff[11][DEPTH_PLAYERS];
    int fit[11][DEPTH_PLAYERS];
    int score[11][DEPTH_PLAYERS];  /* as Pick.score: the best of the row's slots */
    int out[11][DEPTH_PLAYERS];    /* not 0: the player cannot play the next match: 1 injured, 2 away with a
                                      national team, 3 the squad screen's test (a ban, a loan, the rules) */
} Depth;
int picker_depth(uint32_t club, uint32_t team_index, const uint16_t *formation, uint32_t viewer, const Pick *xi,
                 const int *row_of, int rows, Depth *out);
int picker_pick(uint32_t club, uint32_t team_index, int kind);
/* The rating of each player of a club's squad for the star players (picker.c): reads only, no allocation. */
int picker_ratings(uint32_t club, const uint16_t *formation, uint32_t viewer, uint32_t *ids, int *rating, int max);
/* Planning views (best_xi.c, issue 79): count an injured player as fit, leave out a player who cannot play for
 * another reason. Set before the picker calls of a view and cleared (0, 0) after them. */
void picker_plan(int injured_fit, int leave_grey);
/* The one masking rule of best XI, squad depth and the comparison: the value that a player's screens
 * show, 1 to 20, or 0 when the game hides it from the viewer (0 hides nothing). */
int picker_shown_attribute(uint32_t viewer, uint32_t staff, uint32_t k);
int picker_attribute_known(uint32_t viewer, uint32_t staff, uint32_t k);
int picker_check_turn(void);                   /* at each human turn: the picker check; 1 when done */
/* The Team views screen (views.c): pushes it for a club and team (0 = first team) of a squad screen. */
void views_open(uint32_t club, uint32_t team);
uint32_t columns_attribute_colour(int value);   /* 1 to 20: the attribute colour (RGB565), else 0 */
void views_widget_drawn(uint32_t widget);      /* after the game draws a widget: the pitch */
/* Faster commentary (commentary.c): at each widget create, before the rect is scaled. */
void commentary_widget_before(void);
int bid_list_before(void);              /* bid_list.c */
void bid_list_after(void);
int open_jobs_before(void);             /* open_jobs.c */
void open_jobs_after(void);
void quick_result_widget_before(void);   /* quick_result.c */

/* The wait step of the script (waits.c). */
int waits_parse(const char *name, int *kind, uint32_t *value);   /* 0: no such state */
int waits_reached(int kind, uint32_t value, uint32_t since);    /* since: waits_poll_count() at the start */
uint32_t waits_poll_count(void);
void waits_describe(char *out, size_t size);
void waits_poll(void);                         /* at each input poll */
int waits_screen_up(uint32_t build);           /* the screen of this build function is on top and took a poll */
int waits_in_box(void);                        /* a message box of 0x5e8290 is open */
uint32_t waits_top_build(void);                /* the build function of the screen on top, or 0 */

/* Play (play.c): the page's Play button of a save. */
int win_play(const char *utf8_name);           /* load this save from the start screen; -1, or why not (PLAY_*) */
int win_play_network(const char *career_utf8, const char *game_utf8);  /* Restore Network Game of the career (play.c) */
void win_play_poll(void);                      /* at each input pump (user32.c) */
int win_click(int x, int y);                   /* user32.c: a click of the left button there, as a key's click */
int win_click_busy(void);                      /* user32.c: that click, or the player's left button, is down */
void win_char(uint32_t c);                     /* user32.c: a typed character (code page 1252) or Backspace (8) */

/* COM (com.c). An object starts with its vtable and a reference count at +4. The list of methods ends
 * with a NULL function. */
typedef struct { uint32_t offset; const char *name; RtFn fn; } WinMethod;
uint32_t win_make_vtable(const char *iface, int slots, const WinMethod *methods);
uint32_t win_make_object(uint32_t vtable, uint32_t size);
void win_com_addref(void);
void win_com_release(void);

/* Logging of import calls. */
#define WIN_TRACE(...) do { if (win_trace) fprintf(stderr, __VA_ARGS__); } while (0)

/* Clickable names and cursors (names.c). The SDL types stay out of this header. */
struct SDL_Renderer;
struct SDL_Surface;
int win_cursor_shape(uint32_t handle);          /* an SDL_SystemCursor for a cursor handle of the game */
void names_after_poll(void);                    /* after each input poll: the name under the mouse */
void names_draw(struct SDL_Renderer *renderer); /* the line under it, on the shown frame */
void names_draw_surface(struct SDL_Surface *s); /* the same line on a screen dump */
/* The SDL window, renderer and picture texture of user32.c, NULL before the window opens. */
struct SDL_Window;
struct SDL_Texture;
struct SDL_Window *win_sdl_window(void);
struct SDL_Renderer *win_sdl_renderer(void);
struct SDL_Texture *win_sdl_texture(void);
/* The display report (display_report.c). display_report_event notes a change of the window. display_report_write
 * writes display-report.txt in the user folder, puts its path in path and, when text is not NULL, the report in
 * *text; 0 when the file cannot be written. display_report_key is the work of the report key. */
void display_report_event(const char *what);
int display_report_write(const char *when, char *path, size_t room, char **text);
void display_report_key(void);

/* user32.c: a step of a long sort or a day's work; in the browser, every 1024th lets the page have a moment. */
void win_sort_step(void);

#endif
