/* The season of a game: start year, changing rules and the season part of a save (season.h).
 *
 * The save container (zip.cpp of the original, tools/save/savfile.py): three words (version, flags, count),
 * then 1000 rows of 0x10c bytes (offset, size, name of 260 bytes), then the parts. Version 2 and 4 store each
 * part with the byte run code of zwrite 0x932e10, version 1 and 3 store it as it is (zopen 0x9326e0 maps 1
 * to 3 and 2 to 4).
 *
 * The part bosman_season.dat, version 1, 16 bytes, little endian:
 *   +0  u32 format version (1)
 *   +4  u32 length of the part in bytes (16)
 *   +8  u32 start year
 *   +12 u32 changing rules (0 or 1)
 * A later version only adds fields after these and makes the length larger. A reader takes the fields that
 * it knows and that lie inside the length, and gives the others their old meaning.
 * Version 2 (0.6.0 slice 16) adds the news texts, the changed names and the last season point of the season
 * change after +16 (season_change.h). A game with none of them writes version 1. A later version keeps the
 * fields of version 2 first, so this reader takes them and leaves what follows.
 * Version 3 (0.6.2 slice 12) adds the caps above 255 after the row A18 list, and version 4 (item 66) the goals above
 * 255 after the caps (season_change.h, caps_wide.h). A game with no player above 255 caps or goals writes version 1
 * or 2 as before. Version 5 (0.6.2 slice 4b) writes both of those fields and then the marks of qualifying campaigns
 * that keep the original's shape (season_intl.h), only while a game holds such a campaign.
 *
 * The original opens a part by its exact name (zopen 0x9326e0, the name scan at 0x93293b) and extracts only
 * the parts whose name ends in .tmp (load_game_data 0x82a9c0 calls 0x933320 with "*.tmp" at 0x82acbc), so it
 * never reads this part. The runtime adds the part to the file of the save after the original's last part
 * (save_fifa_transfer_rules 0x8395b0), before the save deletes the old file and renames its temporary file to
 * the name (0.6.1 item 10), and reads it before the load 0x82a9c0 runs. Neither touches the game's memory. The
 * proof: docs/research/2026-10-17-season-save-part.md. */
#include "win.h"
#include "season.h"
#include "tier_a.h"
#include "season_names.h"
#include "season_change.h"
#include "season_calendar.h"
#include "season_calendar_move.h"
#include "caps_wide.h"
#include "season_dates.h"
#include "season_intl.h"
#include "season_divisions.h"
#include "season_load_check.h"
#include "options.h"
#include "rules.h"
#include "real_players.h"
#include "squad_size.h"
#include "player_log.h"
#include "save_part.h"
#include "season_shape.h"
#include "../host.h"

#include <fcntl.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

/* rt_season_year (rt.h, defined in rt.c with 2001): read by the year sites of tools/recomp/seasons.py. */
static int rules_now;                          /* changing rules of the game that runs */
static int new_year = SEASON_FIRST_YEAR;        /* the season of the next new game */
static int new_rules = -1;                      /* -1: the option changing_rules */
static int game_on;                             /* 1 from a made or loaded game to free_game_data */

#define GAME_DATE 0xae2c90u        /* the game date: s16 day of the year, s16 year, u32 leap year */
#define DATE_SET 0x0054a130u       /* Date::set, thiscall (day 1 to 31, month 0 to 11, year, weekday or -1) */

#define PART_NAME "bosman_season.dat"
#define PART_VERSION 1u
#define PART_VERSION_NEWS 2u       /* with the news texts of season_change.c */
#define PART_SIZE 16u
#define HEADER_ROWS 1000u
#define ROW_SIZE 0x10cu
#define ROW_NAME 8u
#define NAME_SIZE 260u
/* The largest part that a reader takes. Version 1 has 16 bytes; version 2 adds the news texts (8 KB a season
 * at most, season_change.c) and the changed names. Up to 0.6.1 the limit was 1 MB, about 0.9 MB for 99 seasons.
 * 0.6.2 (slice 1) has no year limit, so the limit is 64 MB, more than 8 KB of news in each of 7000 seasons. It
 * only stops a damaged row from asking for a block of gigabytes. */
#define PART_MAX (1u << 26)
#define INDEX_MAX (1u << 20)       /* the largest index.dat that key_comps_check reads (the 1 MB of 0.6.1) */

/* The test switch RECOMP_SEASON_CODE=off (Q342): the season code does nothing. The start year stays 2001, so
 * every year site of tools/recomp/seasons.py gives the original's result; the runtime reads and writes no
 * season part, takes no year from RECOMP_START_SEASON or the Choose Season screen, and changing rules stay
 * off. A base game with the switch must give the same save as the same game without it. */
int season_code_on(void)
{
    static int on = -1;
    if (on < 0) {
        const char *v = getenv("RECOMP_SEASON_CODE");
        on = !(v && !strcmp(v, "off"));
        if (!on) fprintf(stderr, "recomp: season code off (RECOMP_SEASON_CODE=off)\n");
    }
    return on;
}

void season_init(void)
{
    if (!season_code_on()) return;
    tier_a();                            /* the Tier A switch: read once, at the start (tier_a.c) */
    if (season_date_jump()) fprintf(stderr, "recomp: date jump switch on: a new game starts up to %d\n", SEASON_JUMP_LAST);
    const char *v = getenv("RECOMP_START_SEASON");     /* test only, until the Choose Season screen */
    if (!v || !*v) return;
    int y = atoi(v);
    if (y < SEASON_FIRST_YEAR || y > season_last_start_year()) {
        fprintf(stderr, "recomp: RECOMP_START_SEASON=%s is not a year from %d to %d, so 2001 is used%s\n", v,
                SEASON_FIRST_YEAR, season_last_start_year(),
                season_date_jump() ? "" : " (a later year needs the date jump switch RECOMP_DATE_JUMP=1)");
        return;
    }
    if (y > SEASON_NEW_GAME_LAST) fprintf(stderr, "recomp: date jump: a new game in %d\n", y);
    new_year = y;
    rt_season_year = (uint32_t)y;
    fprintf(stderr, "recomp: a new game starts in %d/%02d\n", y, (y + 1) % 100);
}

/* Q358: the season formatters key_nation_format_club_season 0x669630 and key_nation_format_comp_season
 * 0x6697c0 write "%d/%d" (0x9eb024) with (year + 1) % 10 (0x6696d3..0x6696e6, 0x669869..0x669876): "2009/0".
 * With the season code on they write "%d/%02d" with (year + 1) % 100: "2009/10", "2001/02". The format lives
 * in runtime memory. */
uint32_t rt_season_text_mod(uint32_t original) { return season_code_on() ? 100u : original; }

uint32_t rt_season_text_format(uint32_t original)
{
    static uint32_t format;
    if (!season_code_on()) return original;
    if (!format) {
        format = win_static_alloc(8);
        win_put_str(format, "%d/%02d", 8);
    }
    return format;
}

int season_start_year(void) { return (int)rt_season_year; }
int season_game_on(void) { return game_on; }
int season_changing_rules(void) { return rules_now; }
/* Slice 26: the changing rules of the next new game, as create_game sets them (below). */
int season_next_rules(void)
{
    return !season_code_on() ? 0 : new_rules < 0 ? options_bool(OPT_CHANGING_RULES) : new_rules;
}

int season_set_new_game(int start_year, int changing_rules)
{
    if (!season_code_on() || start_year < SEASON_FIRST_YEAR || start_year > season_last_start_year()) return 0;
    new_year = start_year;
    new_rules = changing_rules < 0 ? -1 : !!changing_rules;
    if (game_on) return 1;          /* a game runs: the values apply at its end, to the next new game */
    rt_season_year = (uint32_t)start_year;
    /* The start screen set the game date to 1 January of the old start year (0x81b938). A new game takes its
     * season from the year of that date (key_nation_build_table 0x667150, called at 0x81cf37). */
    if ((int16_t)rd16(g_mem, GAME_DATE + 2) != start_year) {
        uint32_t ecx = cpu.ecx;
        cpu.ecx = GAME_DATE;
        uint32_t args[4] = {1, 0, (uint32_t)start_year, 0xffffffffu};
        rt_callback(DATE_SET, 4, args);        /* it gives back the registers, except while it unwinds */
        if (!rt_unwinding) cpu.ecx = ecx;
    }
    return 1;
}

/* A message box of the game (0x5e8290, cdecl (title, text, 0)) with plain words for the player. The texts
 * live in runtime memory (win_static_alloc), not in the game's heap. */
#define MESSAGE_BOX 0x005e8290u
#define BOX_TEXT 400u
static void season_box(const char *title, const char *text)
{
    static uint32_t title_at, text_at;
    if (!title_at) {
        title_at = win_static_alloc(64);
        text_at = win_static_alloc(BOX_TEXT);
    }
    snprintf((char *)g_mem + title_at, 64, "%s", title);
    snprintf((char *)g_mem + text_at, BOX_TEXT, "%s", text);
    fprintf(stderr, "recomp: season box: %s: %s\n", title, text);
    uint32_t args[3] = {title_at, text_at, 0};
    rt_callback(MESSAGE_BOX, 3, args);
}

/* The part of a game: written only when the game is not 2001 with changing rules off, or when the season
 * code holds news or changed names (season_change.c): a load needs the names in the data (season_change_rename).
 * Also when a player has more than 255 caps (caps_wide.c, in the size): a 2001 game keeps them too. */
static int part_needed(void)
{
    return rt_season_year != SEASON_FIRST_YEAR || rules_now || season_change_part_size() != 0;
}

/* The parts of a game, each only when it is needed: the season part, the rule options part (rules.c), the part of the
 * real new players (real_players.c) and the player log (player_log.c). */
static int parts_needed(void)
{
    return part_needed() || rules_part_needed() || real_players_part_needed() || player_log_needed() ||
           squad_size_part_needed();
}
static int add_part(const char *host);
/* 0 on success, 1 when the season part could not be added, 2 when the rule options part could not, 3 when the part
 * of the real new players could not, 4 when the player log could not, 5 when the extra squad slots (squad_size.c)
 * could not. */
static int add_parts(const char *host)
{
    if (part_needed() && add_part(host)) return 1;
    if (rules_part_needed() && rules_write(host)) return 2;
    if (real_players_part_needed() && real_players_write(host)) return 3;
    if (squad_size_part_needed() && squad_size_write(host)) return 5;
    return player_log_needed() && player_log_write(host) ? 4 : 0;
}

static int read_at(int fd, int64_t at, void *buf, uint32_t n)
{
    return host_seek(fd, at, SEEK_SET) == at && host_read(fd, buf, n) == (long)n;
}

static void put32(uint8_t *p, uint32_t v) { memcpy(p, &v, 4); }
static uint32_t get32(const uint8_t *p) { uint32_t v; memcpy(&v, p, 4); return v; }

/* Adds the part to the save file at host path. 0 on success. */
static int add_part(const char *host)
{
    uint32_t extra = season_change_part_size(), size = PART_SIZE + extra;
    if (extra > PART_MAX - PART_SIZE) return 1;
    uint8_t *data = malloc(size);
    if (!data) return 1;
    put32(data, (uint32_t)season_change_part_form());
    put32(data + 4, size);
    put32(data + 8, rt_season_year);
    put32(data + 12, (uint32_t)rules_now);
    if (extra) season_change_part_write(data + PART_SIZE);
    /* Test switch (tests/seasons/save_crash_run.py): the program stops here, as 0.6.0 did on Linux when the
     * write went past the block (glibc free(), 0.6.1 item 10). */
    if (getenv("RECOMP_TEST_PART_CRASH")) abort();
    int bad = save_part_add(host, PART_NAME, data, size);
    free(data);
    return bad;
}

/* Reads the part of the save file at host path into year and rules. 1 when the file has the part, 0 when it
 * has none (or the file is no container: the original's load then reports that itself), -1 when the part is
 * damaged. A part of a later version is read: its first fields keep their meaning (see the top). With news 1
 * the news texts of version 2 go to season_change.c (a load); a damaged news field makes the part damaged. */
static int read_part(const char *host, int *year, int *rules, int news)
{
    uint8_t *data = NULL;
    uint32_t size = 0;
    int result = save_part_read(host, PART_NAME, PART_SIZE, PART_MAX, &data, &size);
    if (result != 1) return result;
    result = -1;
    uint32_t form = get32(data), length = get32(data + 4);
    if (form < 1 || length < PART_SIZE || length > size) goto done;
    uint32_t y = get32(data + 8), r = get32(data + 12);
    if (y > SEASON_YEAR_MAX || !season_year_ok((int)y) || r > 1) goto done;   /* the first test: no u32 to int wrap */
    /* Version 2 and every later version hold whole news fields after +16 (see the top). A load that
     * cannot read them is refused: the changed names in them are needed to load the game's data
     * (season_change_rename). */
    if (news && form >= PART_VERSION_NEWS &&
        (length < PART_SIZE + 12 || !season_change_part_read(data + PART_SIZE, length - PART_SIZE, form))) {
        season_change_reset();
        goto done;
    }
    *year = (int)y;
    *rules = (int)r;
    result = 1;
done:
    free(data);
    return result;
}

/* The start year of a save file for the Choose Season screen (slice 13): only reads the file. */
int season_of_save(const char *host, int *year)
{
    int rules = 0;
    *year = SEASON_FIRST_YEAR;
    return read_part(host, year, &rules, 0);
}

void o_0082e430(void);

/* 1 while the original's save 0x82e430 runs; part_added when the part is in its file (save_last_part). */
static int saving, part_added;

void o_008395b0(void);

/* save_fifa_transfer_rules, cdecl (archive): the last part of every save (one caller, 0x82f5b0). The archive
 * starts with the name of its file, the name that the rename at 0x82f684 moves: temp_save_file.sav with the
 * option bit 0x20000000 (a fresh game.cfg has it), else the name of the save. The part goes in here, before the
 * save deletes the old file (0x82f5e3) and renames the new one (0x82f684): a program that stops while the part
 * goes in leaves the old save whole, and only a whole new file takes its name. Before 0.6.1 the part went in
 * after the rename, so a crash at that point left a save of renamed records without its part, which loads to
 * the box "index.cpp 5809" (0.6.1 items 4 and 10). */
RT_WRAP(008395b0, save_last_part)
{
    char path[1024], host[2048];
    snprintf(path, sizeof path, "%.1023s", win_str(rt_arg(0)));
    o_008395b0();
    if (rt_unwinding || !saving || !parts_needed()) return;
    if (win_existing_file(path, host, sizeof host) && !add_parts(host)) part_added = 1;
}

/* A save above 4 GB fails (files.c, win_save_begin): the box says so, the result is that of a failed save. */
static int save_too_big(void)
{
    int failed = win_save_end();
    if (!failed) return 0;
    if (rt_unwinding) return 1;
    season_box("Save Game", failed == 1 ? "The game is not saved: the saved game would be larger than 4 GB. Your "
               "earlier saved game is not changed." : "The game is not saved: the saved game would be larger than "
               "4 GB. The game deleted the earlier saved game of this name before it saved.");
    cpu.eax = 0;
    return 1;
}

/* The save of a game, cdecl (path, flags): 1 when the file is written. The file at path is whole when it
 * returns: with the option bit 0x20000000 the save writes temp_save_file.sav and renames it to path first
 * (0x82e5cb, 0x82f684). The test saves of testrun.c and the Auto Save (0x7617d8) come here too. */
static void save_game_body(void)
{
    win_save_begin();
    if (!season_code_on()) {
        o_0082e430();
        save_too_big();
        return;
    }
    char path[1024];
    snprintf(path, sizeof path, "%.1023s", win_str(rt_arg(0)));
    squad_size_tidy();                          /* no player of another club in an extra squad slot */
    saving = 1, part_added = 0;
    season_calendar_log_entry("save");
    season_move_log_entries("save");
    o_0082e430();
    saving = 0;
    if (save_too_big() || rt_unwinding) return;
    if (cpu.eax == 1 && season_shape_on()) {    /* the format-row check: the notes go next to the save */
        char shapes_host[2048];
        if (win_existing_file(path, shapes_host, sizeof shapes_host)) season_shape_save(shapes_host);
    }
    if (cpu.eax != 1 || !parts_needed() || part_added) return;
    /* A part is not in the file yet: a save that did not reach its last part, or an add that failed. */
    char host[2048];
    int failed = win_existing_file(path, host, sizeof host) ? add_parts(host) : part_needed() ? 1 :
                 rules_part_needed() ? 2 : real_players_part_needed() ? 3 : squad_size_part_needed() ? 5 : 4;
    if (!failed) return;
    if (failed == 5) {
        fprintf(stderr, "cm0102_recomp: the extra squad slots of this game could not be added to the save %s.\n", path);
        season_box("Save Game", "The game could not write the players of its extra squad slots into the saved game. "
                   "Do not use this save: they would load outside their squads. Save the game again, perhaps under "
                   "another name.");
        if (!rt_unwinding) cpu.eax = 0;
        return;
    }
    if (failed == 4) {                          /* only display data: the save is whole without it */
        fprintf(stderr, "cm0102_recomp: the clean sheets and scout ratings could not be added to the save %s.\n", path);
        season_box("Save Game", "The game is saved, but the clean sheets and scout ratings could not be written into it.");
        if (!rt_unwinding) cpu.eax = 1;         /* the box went through rt_callback */
        return;
    }
    if (failed == 3) {
        fprintf(stderr, "cm0102_recomp: the real new players of this game could not be added to the save %s.\n", path);
        season_box("Save Game", "The game could not write its list of real new players into the saved game. Do not "
                   "use this save: players could join a second time. Save the game again, perhaps under another name.");
        if (!rt_unwinding) cpu.eax = 0;
        return;
    }
    if (failed == 2) {                          /* the season part, if one is needed, is in the file */
        fprintf(stderr, "cm0102_recomp: the rule options of this game could not be added to the save %s.\n", path);
        season_box("Save Game", "The game could not write its rule options into the saved game. Do not use this save: "
                   "it would load with every rule option off. Save the game again, perhaps under another name.");
        if (!rt_unwinding) cpu.eax = 0;
        return;
    }
    /* The file stays a whole save without the part, which would load as a 2001/02 game: the save fails. */
    fprintf(stderr, "cm0102_recomp: the season of this game (%u, changing rules %s) could not be added to the "
                    "save %s.\n", rt_season_year, rules_now ? "on" : "off", path);
    char text[BOX_TEXT];
    snprintf(text, sizeof text, "The game could not write its season (%u/%02u) into the saved game. Do not use "
             "this save: it would load as a 2001/02 game. Save the game again, perhaps under another name.",
             rt_season_year, (rt_season_year + 1) % 100);
    season_box("Save Game", text);
    if (!rt_unwinding) cpu.eax = 0;             /* the result of a failed save */
}

/* The browser's memory breadcrumb (web/breadcrumb.js) counts the whole save as one phase: the flag is up from the
 * start of the save to its end (host/web.c rt_web_saving). A save opens temp_save_file.sav about 138 times. While the
 * Asyncify engine suspends inside the save the wrap returns with rt_unwinding set: the save is not over then. */
RT_WRAP(0082e430, save_game)
{
#ifdef __EMSCRIPTEN__
    void rt_web_note_saving(int on);
    rt_web_note_saving(1);
#endif
    save_game_body();
#ifdef __EMSCRIPTEN__
    if (!rt_unwinding) rt_web_note_saving(0);
#endif
}

#define RECORD 0x6bu
#define MAX_RECORDS 8192

static const char *exe_name(uint32_t address) { return win_str(address); }

/* The competition records of a save, or of the stock data: long names, record ids (+0) and files (0 club_comp.dat,
 * 1 nation_comp.dat), the club comps first, as the array at [0xae23d0]. */
typedef struct {
    char store[MAX_RECORDS][52];
    const char *names[MAX_RECORDS];
    int32_t ids[MAX_RECORDS];
    int64_t place[MAX_RECORDS];
    unsigned char file_of[MAX_RECORDS];
    int count;
} CompRecords;

static void add_records(CompRecords *c, const uint8_t *data, uint32_t size, unsigned char file)
{
    for (uint32_t r = 0; r + RECORD <= size && c->count < MAX_RECORDS; r += RECORD, c->count++) {
        memcpy(c->store[c->count], data + r + 4, 51);
        c->store[c->count][51] = 0;
        c->names[c->count] = c->store[c->count];
        c->ids[c->count] = (int32_t)get32(data + r);
        c->place[c->count] = season_comp_place(data + r);
        c->file_of[c->count] = file;
    }
}

/* The records of the game folder's 3.9.68 data (Data/club_comp.dat, Data/nation_comp.dat): 1 when both are read. */
static int stock_records(CompRecords *c)
{
    static const char *const files[2] = {"club_comp.dat", "nation_comp.dat"};
    c->count = 0;
    for (int f = 0; f < 2; f++) {
        char path[1200];
        snprintf(path, sizeof path, "%s/Data/%s", win_game_dir, files[f]);
        int fd = host_open(path, O_RDONLY, 0);
        if (fd < 0) return 0;
        int64_t size = host_seek(fd, 0, SEEK_END);
        uint8_t *data = size > 0 && size <= MAX_RECORDS * RECORD ? malloc((size_t)size) : NULL;
        int ok = data && read_at(fd, 0, data, (uint32_t)size);
        host_close(fd);
        if (ok) add_records(c, data, (uint32_t)size, (unsigned char)f);
        free(data);
        if (!ok) return 0;
    }
    return 1;
}

/* The long names (+4, at most room bytes) of the records of the part file in the save at host, for the key tables of
 * set_key_ids: names gets pointers into a block that the caller frees. 0 when the part cannot be read. */
static int part_names(const char *host, const char *file, uint32_t record, uint32_t room, char **block,
                      const char ***names, int *count)
{
    uint8_t *data = NULL;
    uint32_t size = 0;
    *block = NULL, *names = NULL, *count = 0;
    if (save_part_read(host, file, 0, 1u << 28, &data, &size) != 1) return 0;
    int n = (int)(size / record);
    char *b = malloc((size_t)n * (room + 1) + 1);
    const char **p = malloc(((size_t)n + 1) * sizeof *p);
    if (!b || !p) {
        free(data), free(b), free(p);
        return 0;
    }
    for (int i = 0; i < n; i++) {
        memcpy(b + (size_t)i * (room + 1), data + (size_t)i * record + 4, room);
        b[(size_t)i * (room + 1) + room] = 0;
        p[i] = b + (size_t)i * (room + 1);
    }
    free(data);
    *block = b, *names = p, *count = n;
    return 1;
}

static void log_unmatched(const char *key)
{
    fprintf(stderr, "recomp: no record of the save takes the key competition name %s: the original's box "
            "index.cpp 5809\n", key);
}

/* The check of the key competition names of the save at host, which has no season part. 1 when the load refuses it:
 * it lacks a key competition name, so its load would stop at the box "index.cpp 5809" (season_load_check.c), and it
 * shows that the Bosman Edition wrote it (season_save_bosman_marked): a save of renamed records without its part. It
 * reads the long names of club_comp.dat and nation_comp.dat. Only for the English names: set_key_ids takes the
 * records' names when the language of the names [0x9b5984] is 0 (0x603c52), else the names of eng.lng, which no
 * rename changes. A save keeps that language as the last 4 bytes of index.dat (written at 0x531488 before the close
 * at 0x531499, read at 0x52894b in database_load). 0 when unsure.
 *
 * A save that lacks a key name and shows no mark is a save of CM 01/02 3.9.68 without the Bosman Edition from a
 * database of other names. Its load goes on, and with map each missing key name goes to the record of the same
 * record id in the game folder's data (season_key_comps_map), as a name in the data (season_change_keep_data_name):
 * with a key id at -1 the load stops later (the English Premier Division: the box eng_prm..cpp 84). A key name with no
 * such record gets the original's box. */
static void key_check_compute(const char *host, SeasonKeyCheck *c)
{
    int fd = host_open(host, O_RDONLY, 0);
    if (fd < 0) return;
    static CompRecords save, stock;
    static char part_store[HEADER_ROWS][NAME_SIZE + 1];
    static const char *parts[HEADER_ROWS];
    int files = 0, english = 0, nparts = 0;
    save.count = 0;
    uint8_t head[12], row[ROW_SIZE], *stored = NULL, *data = NULL;
    if (!read_at(fd, 0, head, 12)) goto done;
    uint32_t version = get32(head), rows = get32(head + 8);
    if (version < 1 || version > 4 || rows > HEADER_ROWS) goto done;
    /* The club comps first, then the nation comps (the array at [0xae23d0]), whatever the order of the rows. */
    for (int pass = 0; pass < 3; pass++) {
        for (uint32_t k = 0; k < rows; k++) {
            if (!read_at(fd, 12 + (int64_t)k * ROW_SIZE, row, ROW_SIZE)) goto done;
            const char *name = (const char *)row + ROW_NAME;
            if (pass == 0) {
                memcpy(part_store[nparts], name, NAME_SIZE);
                part_store[nparts][NAME_SIZE] = 0;
                parts[nparts] = part_store[nparts];
                nparts++;
            }
            int index = pass == 0 && !strncmp(name, "index.dat", NAME_SIZE);
            if (!index && strncmp(name, pass == 1 ? "club_comp.dat" : pass == 2 ? "nation_comp.dat" : "",
                                  NAME_SIZE)) continue;
            uint32_t offset = get32(row), size = get32(row + 4);
            if (size > MAX_RECORDS * RECORD || (index && size > INDEX_MAX)) goto done;
            uint32_t room = version == 2 || version == 4 ? 2 * size : size;
            free(stored), free(data);
            stored = malloc(room + 1), data = malloc(size + 1);
            if (!stored || !data) goto done;
            int64_t end = host_seek(fd, 0, SEEK_END);
            if (end < (int64_t)offset) goto done;
            if ((int64_t)offset + room > end) room = (uint32_t)(end - offset);
            if (!read_at(fd, offset, stored, room)) goto done;
            if (version == 2 || version == 4) {
                if (!save_part_decode(stored, room, data, size)) goto done;
            } else {
                if (room < size) goto done;
                memcpy(data, stored, size);
            }
            if (index) {
                english = size >= 4 && get32(data + size - 4) == 0;
                continue;
            }
            add_records(&save, data, size, (unsigned char)(pass - 1));
            files++;
            break;
        }
    }
done:
    free(stored);
    free(data);
    host_close(fd);
    if (files != 2 || !english) return;
    int missing = season_key_comps_missing(save.names, save.count, exe_name);
    c->missing = missing;
    const char *slash = strrchr(host, '/'), *back = strrchr(host, '\\'), *file = host;
    if (slash && slash + 1 > file) file = slash + 1;
    if (back && back + 1 > file) file = back + 1;
    if (season_save_bosman_marked(file, parts, nparts, save.names, save.count, exe_name)) {
        if (!missing) return;
        fprintf(stderr, "recomp: the save %s has no season part and lacks %d key competition names\n", host, missing);
        c->verdict = 1;
        return;
    }
    /* Not marked: a save of the original, or one the Bosman Edition wrote before any mark. The competitions first. */
    static SeasonKeyMap got[MAX_RECORDS];
    int n = 0;
    if (missing) {
        fprintf(stderr, "recomp: the save %s has no season part and lacks %d key competition names, and nothing in "
                "it shows the Bosman Edition: a save of the original from another database\n", host, missing);
        n = stock_records(&stock) ? season_key_comps_map(save.names, save.ids, save.place, save.file_of, save.count,
                                                        stock.names, stock.ids, stock.place, stock.file_of,
                                                        stock.count, exe_name, got, MAX_RECORDS) : 0;
        for (int i = 0; i < n; i++) save.names[got[i].index] = got[i].name;
        season_key_comps_each_missing(save.names, save.count, exe_name, log_unmatched);
    }
    /* Then every key table of set_key_ids 0x601a40 (2e of docs/research/2026-10-14-game-creation-inventory.md): the
     * names of colour.dat, nation.dat, continent.dat, staff_comp.dat and club.dat, each at +4, and the competitions
     * with the names of the map. A key id that no record sets gives the box "index.cpp 5809" for each, and a database
     * whose names a patcher changed in the program too lacks many (the player's save of 15 December 2026: 127,
     * then the fatal box discipline..cpp 296). With 20 or more (season_key_refuse) the save is refused with one
     * message; with fewer the load goes on as on main, with the original's boxes (the owner's decisions, C166). */
    static const struct { int table; const char *file; uint32_t record, room; } other[] = {
        {SEASON_KEY_COLOUR, "colour.dat", 0x3a, 51}, {SEASON_KEY_NATION, "nation.dat", 0x122, 51},
        {SEASON_KEY_CONTINENT, "continent.dat", 0xc6, 26}, {SEASON_KEY_STAFF_COMP, "staff_comp.dat", 0x65, 51},
        {SEASON_KEY_CLUB, "club.dat", 0x245, 51}};
    SeasonKeyTable tables[SEASON_KEY_TABLES] = {{0}};
    char *blocks[5] = {0};
    const char **lists[5] = {0};
    int read_all = 1;
    for (int k = 0; k < 5; k++) {
        int count = 0;
        read_all &= part_names(host, other[k].file, other[k].record, other[k].room, &blocks[k], &lists[k], &count);
        tables[other[k].table].names = lists[k];
        tables[other[k].table].count = count;
    }
    tables[SEASON_KEY_COMP].names = save.names;
    tables[SEASON_KEY_COMP].count = save.count;
    int lost = read_all ? season_key_ids_missing(tables, exe_name) : 0;
    for (int k = 0; k < 5; k++) free(blocks[k]), free(lists[k]);
    c->lost = lost;
    if (season_key_refuse(lost)) {
        fprintf(stderr, "recomp: the save %s has no season part and its database lacks %d key ids (after %d key "
                "competition names went to records of the same id): a database too different from this game's\n",
                host, lost, n);
        c->verdict = 2;
        return;
    }
    if (lost)                                   /* a few: the original's box for each, and the load goes on (C166) */
        fprintf(stderr, "recomp: the save %s has no season part and its database lacks %d key ids, fewer than the "
                "refusal needs: the original's box index.cpp 5809 for each\n", host, lost);
    if (!missing) return;
    c->map = n ? malloc((size_t)n * sizeof *c->map) : NULL;
    if (n && !c->map) return;
    for (int i = 0; i < n; i++) {
        c->map[i] = got[i];
        fprintf(stderr, "recomp: the key match sees \"%s\" as %s (record id %d of the game's data)\n",
                save.store[got[i].index], got[i].name, (int)save.ids[got[i].index]);
    }
    c->n = n;
    fprintf(stderr, "recomp: %d key competition names go to records of the same id, no key id stays missing\n", n);
}

/* The key check of the save at host, which has no season part: 0 load, 1 refuse (incomplete, a marked save), 2 refuse
 * (a database too different from this game's). The check only reads the file, and its result is kept per revision of the file
 * (season_key_cache, season_load_check.h): the build of Restore Last Saved Game (save_last.c) asks at each build, then
 * the click and the load ask again for the same file. With map (the load, after season_change_reset) the map's key
 * competition names go to the game (season_change_keep_data_name); that is the load's own step, never kept. */
static int key_comps_check(const char *host, int map)
{
    static SeasonKeyCheck lone;
    SeasonKeyCheck *c;
    HostStat st;
    SeasonFileRev rev;
    memset(&rev, 0, sizeof rev);
    if (!host_stat(host, &st) && snprintf(rev.path, sizeof rev.path, "%s", host) < (int)sizeof rev.path) {
        rev.size = st.size, rev.ino = st.ino, rev.mtime = st.mtime, rev.mtime_ns = st.mtime_ns;
        c = season_key_cache_find(&rev);
        if (!c) {
            c = season_key_cache_put(&rev);
            fprintf(stderr, "recomp: key check of %s: its tables are read\n", host);
            key_check_compute(host, c);
        }
    } else {                                    /* no revision to keep it by: checked each time */
        free(lone.map);
        memset(&lone, 0, sizeof lone);
        c = &lone;
        fprintf(stderr, "recomp: key check of %s: its tables are read\n", host);
        key_check_compute(host, c);
    }
    if (map && c->verdict == 0 && c->n) {
        for (int i = 0; i < c->n; i++) season_change_keep_data_name(c->map[i].index, c->map[i].name);
        fprintf(stderr, "recomp: the load gives %d key competition names to records of the same id\n", c->n);
    }
    return c->verdict;
}

/* 1 when the load wrap below would refuse the save at this Windows path before the original runs: no season part and a
 * lost key competition name, a damaged season part, a damaged rule options part, or (with full) news fields that a
 * newer version made unreadable. A refused load returns 0 to 0x81c53a, and with no error screen set that ends in the
 * exit at 0x81c67d, so the button Restore Last Saved Game (save_last.c) takes a save that this test passes.
 *
 * Without full the test only reads the file and changes no state (the build of Setup Game, which asks for each
 * rebuild). The news fields can be read only by season_change_part_read, which sets the game's state (the news,
 * renames, caps), so the test of them (full) runs at the click, where the load that follows sets the state again, and
 * never while a game runs. It then puts the state back to that of a new game. */
int season_save_refused(const char *winpath, int full)
{
    if (!season_code_on()) return 0;
    char host[2048];
    int year = SEASON_FIRST_YEAR, rules = 0, news = full && !game_on;
    if (!win_existing_file(winpath, host, sizeof host)) return 0;
    int part = read_part(host, &year, &rules, news);
    if (news) {
        season_change_reset();
        caps_wide_reset();
    }
    if (part < 0 || (part == 0 && key_comps_check(host, 0))) return 1;
    RuleSet set;
    int bad = rules_read(host, &set) < 0;       /* the third refusal of the load wrap */
    free(set.tail);
    return bad || squad_size_damaged(host);
}

void o_0082a9c0(void);

/* The load of a saved game, cdecl (path): nonzero when the game is loaded. The season comes from the save
 * before any code of the load runs: the load builds the league table from the game year (0x82b845). */
RT_WRAP(0082a9c0, load_game)
{
#ifdef __EMSCRIPTEN__
    {   /* the page's memory breadcrumb: the size of the save being loaded (host/web.c) */
        char loaded[2048];
        void rt_web_note_save_loaded(const char *host_path);
        rt_web_note_save_loaded(win_existing_file(win_str(rt_arg(0)), loaded, sizeof loaded) ? loaded : NULL);
    }
#endif
    season_dates_forget();                      /* slice 11b: the data comes from the save */
    caps_wide_reset();                          /* 0.6.2 slice 12: the season part below gives the caps back */
    if (!season_code_on()) {
        rules_reset();
        real_players_reset();
        player_log_reset();
        squad_size_reset();
        o_0082a9c0();
        if (!rt_unwinding && cpu.eax) game_on = 1;
        return;
    }
    char host[2048], path[1024];
    int year = SEASON_FIRST_YEAR, rules = 0;
    snprintf(path, sizeof path, "%.1023s", win_str(rt_arg(0)));
    season_change_reset();
    int found = win_existing_file(path, host, sizeof host), part = found ? read_part(host, &year, &rules, 1) : 0;
    /* A save of renamed records without its part (in 0.6.0, a crash after the rename of the save and before
     * the part went in: 0.6.1 items 4 and 10) cannot give the names back, and its load would stop at the box
     * "index.cpp 5809" (season_load_check.c). The load refuses it before any code of the original runs. */
    int keys = found && part == 0 ? key_comps_check(host, 1) : 0;
    if (keys == 1) {
        season_change_reset();
        fprintf(stderr, "cm0102_recomp: the save %s has renamed competitions but no season part, so the game does "
                "not load it.\n", path);
        season_box("Load Game", "This save is incomplete. Load an earlier save.");
        if (!rt_unwinding) rt_ret_cdecl(0);
        return;
    }
    /* A save of the original whose database lacks many key names that no record of the same id gives back (in any
     * key table, season_key_refuse: a database too different from this game's, such as one whose names a patcher
     * changed in the program too). Its load would show a box "index.cpp 5809" for each and then stop
     * (key_comps_check). One message, and the load fails before any code of the original runs. A few such names
     * load as on main: the original's box for each. */
    if (keys == 2) {
        season_change_reset();
        fprintf(stderr, "cm0102_recomp: the save %s has a database too different from this game's, so the game does "
                "not load it.\n", path);
        season_box("Load Game", "This save's database is too different from this game's to load it.");
        if (!rt_unwinding) rt_ret_cdecl(0);
        return;
    }
    if (part < 0) {
        season_change_reset();
        caps_wide_reset();
        /* A damaged part: the season of the game is not known, so the game is not loaded. The load fails
         * before any code of the original runs, as its own early failures do (0x82aa28), and the callers
         * report a failed load (for example 0x81bef1). */
        fprintf(stderr, "cm0102_recomp: the season part of the save %s is damaged, so the game does not load it.\n",
                path);
        season_box("Load Game", "This saved game cannot be loaded. Its season data is damaged, or it comes from "
                   "a newer version of the Bosman Edition.");
        if (!rt_unwinding) rt_ret_cdecl(0);
        return;
    }
    RuleSet set;
    if (found && rules_read(host, &set) < 0) {  /* as a damaged season part: the game is not loaded */
        season_change_reset();
        caps_wide_reset();
        fprintf(stderr, "cm0102_recomp: the rule options of the save %s are damaged, so the game does not load it.\n",
                path);
        season_box("Load Game", "This saved game cannot be loaded. Its rule options are damaged, or it comes "
                   "from a newer version of the Bosman Edition.");
        if (!rt_unwinding) rt_ret_cdecl(0);
        return;
    }
    RealClosed real = {0};
    if (found && real_players_read(host, &real) < 0) {
        rules_free(&set);
        season_change_reset();
        caps_wide_reset();
        fprintf(stderr, "cm0102_recomp: the real new players of the save %s are damaged, so the game does not load it.\n",
                path);
        season_box("Load Game", "This saved game cannot be loaded. Its list of real new players is damaged, or it "
                   "comes from a newer version of the Bosman Edition.");
        if (!rt_unwinding) rt_ret_cdecl(0);
        return;
    }
    if (found && squad_size_read(host) < 0) {
        rules_free(&set);
        real_players_take(&real);
        real_players_reset();
        season_change_reset();
        caps_wide_reset();
        fprintf(stderr, "cm0102_recomp: the extra squad slots of the save %s are damaged, so the game does not load "
                "it.\n", path);
        season_box("Load Game", "This saved game cannot be loaded. Its extra squad slots are damaged, or it comes from "
                   "a newer version of the Bosman Edition.");
        if (!rt_unwinding) rt_ret_cdecl(0);
        return;
    }
    if (!found) squad_size_reset();
    rt_season_year = (uint32_t)year;
    rules_now = rules;
    if (found) rules_take(&set);
    else rules_reset();
    real_players_take(&real);
    /* Only display data: a damaged part is left out and the game loads. */
    if (!found) player_log_reset();
    else if (player_log_read(host) < 0)
        fprintf(stderr, "cm0102_recomp: the clean sheets and scout ratings of the save %s are damaged and left "
                "out.\n", path);
    if (year != SEASON_FIRST_YEAR || rules)
        fprintf(stderr, "recomp: the save is a game of %d/%02d with changing rules %s\n", year, (year + 1) % 100,
                rules ? "on" : "off");
    o_0082a9c0();
    if (rt_unwinding) return;
    if (cpu.eax) {
        game_on = 1;
        squad_size_loaded();                    /* the players of the extra squad slots, by staff id */
        season_shape_load(found ? host : NULL);     /* the format-row check: the notes of the save, by slot */
        season_change_loaded();
        season_calendar_log_entry("load");
        season_move_log_entries("load");
    } else {                                    /* a failed load: back to the values of a new game */
        rt_season_year = (uint32_t)new_year;
        rules_now = 0;
        rules_reset();
        real_players_reset();
        player_log_reset();
        squad_size_reset();
        season_change_reset();
        caps_wide_reset();
    }
}

void o_00828110(void);

/* The creation of a new game, cdecl (flag): nonzero when the game is made. Its changing rules are those of
 * the last season_set_new_game, or the option. */
RT_WRAP(00828110, create_game)
{
    rt_season_year = (uint32_t)new_year;
    rules_now = !season_code_on() ? 0 : new_rules < 0 ? options_bool(OPT_CHANGING_RULES) : new_rules;
    if (season_code_on()) rules_new_game(rd32(g_mem, 0xae23a8u) != 0);    /* the nation table */
    else rules_reset();
    real_players_reset();
    player_log_reset();
    squad_size_reset();
    season_change_reset();
    caps_wide_reset();
    season_dates_at_create();                   /* slice 11b: the dates of the loaded data fit this year */
    season_intl_at_create();                    /* slice 27: Australia in Asia from 2006/07 */
    season_change_creating(1);
    season_divisions_test_extra();              /* slice 20 test switch, before the trims of create_game (item 226) */
    o_00828110();
    season_change_creating(0);
    if (!rt_unwinding && cpu.eax) {
        game_on = 1;
        season_change_new_game();
    } else if (!rt_unwinding) {
        rules_reset();                          /* no game was made */
    }
}

void o_0082ff40(void);

/* The end of a game, cdecl (flag): it frees the game and sets the game date to 1 January of the start
 * year (0x8304ec). The values go back to those of a new game first, so that date is the new game's. */
RT_WRAP(0082ff40, free_game)
{
    net_session_game_ends();                    /* 0.7.0 slice 6: the game ends */
    game_on = 0;
    season_dates_forget();
    rt_season_year = (uint32_t)new_year;
    rules_now = 0;
    rules_reset();
    real_players_reset();
    player_log_reset();
    squad_size_reset();
    season_change_reset();
    caps_wide_reset();
    o_0082ff40();
}

#define FIXTURES 0xae2a58u         /* the fixture store: one block per calendar year, +0x1130 s16 year,
                                    * +0x112c the next block (holiday_next.c); the last points to the first */

/* Test log (RECOMP_SEASON_LOG=1): at each human turn where it changes, the game date, the start year and
 * the calendar years of the fixture store. A game that starts in 2010 must hold no year before 2010. It
 * only reads memory. */
void season_log_turn(void)
{
    static int on = -1;
    static char last[512];
    if (on < 0) on = getenv("RECOMP_SEASON_LOG") && *getenv("RECOMP_SEASON_LOG");
    if (!on) return;
    char now[512];
    size_t n = (size_t)snprintf(now, sizeof now, "start year %u, changing rules %s, fixture years", rt_season_year,
                                rules_now ? "on" : "off");
    /* Every 32-bit address lies inside g_mem (4 GB and a page, rt_init), so b + 0x1130 stays inside. */
    uint32_t store = rd32(g_mem, FIXTURES);
    for (uint32_t b = store, k = 0; b && k < 100 && n < sizeof now - 8; b = rd32(g_mem, b + 0x112c), k++) {
        if (k && b == store) break;            /* the blocks form a ring */
        n += (size_t)snprintf(now + n, sizeof now - n, " %d", (int16_t)rd16(g_mem, b + 0x1130));
    }
    if (!strcmp(now, last)) return;
    snprintf(last, sizeof last, "%s", now);
    fprintf(stderr, "recomp: season log: date %d/%d, %s\n", (int16_t)rd16(g_mem, GAME_DATE),
            (int16_t)rd16(g_mem, GAME_DATE + 2), now);
}
