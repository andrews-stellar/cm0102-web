/* A saved game that lacks a key competition name (0.6.1 item 10).
 *
 * set_key_ids 0x601a40 runs at every load of the data, also of a saved game (0x52d8fa in database_load
 * 0x528540). With the English names it calls match_club_comp_key_id 0x60efd0 for each club comp record and then
 * each nation comp record (the loop at 0x60425d, record +4) and stores the record in the key id of the first equal
 * name (_stricmp, ASCII case only). After the chains it checks the key ids (0x6043ac..0x60ba80: cmp [id], -1) and
 * shows the box "v3.9.68 index..cpp 5809" for each one that no record set. Then the load goes on with that id
 * at -1.
 *
 * A season game changes competition names, and the season part of its saves keeps the name in the data
 * (season_change_rename, season_change.h). A save that holds the renamed records without its part (in 0.6.0 a
 * crash after the rename of the save and before the part went in, items 4 and 10) cannot give the names back,
 * so its load stops at that box. The load refuses such a save before any code of the original runs
 * (season.c load_game), with a message that tells the player to load an earlier save.
 *
 * The names in another language: set_key_ids then matches the English names of eng.lng (0x603c52..0x603c89),
 * which no rename changes, so the check is only for the English names (season.c).
 *
 * A save of CM 01/02 3.9.68 without the Bosman Edition never has a season part, and a database of other names (an
 * update patch, or an edited database: "FA Premier League" for "English Premier Division") lacks key names too.
 * The original loads it as it is (the box index.cpp 5809 for each missing id, then on), so the refusal is only for a
 * save that shows that the Bosman Edition wrote it (season_save_bosman_marked). The marks, each from the code:
 *
 *   1. The file is temp_save_file.sav. The save writes that file and renames it to the save's name only at its
 *      end (0x82e5cb, the rename at 0x82f684, option bit 0x20000000), so a file of that name is a save that did
 *      not reach its end. Since 0.6.1 a crash while the part goes in leaves exactly this file (season.c
 *      save_last_part; tests/seasons/save_crash_run.py step 5).
 *   2. A part of the Bosman Edition: a row named bosman_*.dat (season.c, rules.c, real_players.c, squad_size.c,
 *      player_log.c), or a merged part *.parts (save_parts.c, 0.6.2 slice 13). The original writes neither.
 *   3. A part named after the missing key name: "<name>_<record id>.tmp". Each save writes the file of every
 *      competition under the long name its record has then (Cup::save_cup_to_disk 0x5210fe..0x521162,
 *      League::save 0x6891ce..0x68923a: "%s_%d.tmp" with "/" and "." made "_"), nothing deletes a file during a
 *      game, and a new game and a load first delete every *.tmp of CM3_TEMP (0x90cd50 as step 1 of the new game;
 *      0x82ac45 in load_game_data, before the parts are extracted, so the old files come back from the save).
 *      So a part of a name that no record has now is the file of a record that had that name in this game and
 *      lost it, and the season code changes a record's name (season_change_rename; that the original never does is
 *      an inference, not a search of its code). A save of another
 *      database has no such part: its records had their names from the start. A 0.6.0 save that renamed after
 *      an earlier save of the same game (the player's autosave of July 2002: a 2001 game, renamed at the season
 *      change) has the files of the old names.
 *
 * Such a save's load goes on, but a key id at -1 stops it later: with the English Premier Division renamed, the
 * creator of the English league shows the box eng_prm..cpp 84 (0x573574) while the load builds it (a plain save of
 * start.sav, tests/seasons/plain_renamed_run.py). So each missing key name goes to the save's record of the record id
 * that the game folder's 3.9.68 data gives that name, in the same file and with the same continent (+0x59) and nation
 * (+0x5d) (season_key_comps_map; the player's database renumbered its nation comps, so id 450, Copa America in the
 * data, is its UEFA European Championship), and the key match sees
 * it there as a name in the data (season_change_keep_data_name, the wrap of 0x60efd0), as for a record that the
 * season code renamed. The record keeps its own name on every screen. A key name with no such record (another
 * database without that record id), or whose record has a key name of its own, keeps the original's box. */
#include "season_load_check.h"

#include <ctype.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <strings.h>

int key_comp_entry_count(void);                     /* src/cm3/key_comp_names.c */
uint32_t key_comp_entry(int i, int *slot, int *slot2);
int key_id_reported(int slot);
int key_chain_length(int table);
uint32_t key_chain_entry(int table, int i, int *slot, int *slot2);

#define MAX_SLOTS 2048

/* Calls each(key name, arg) for each name of the key table whose key id set_key_ids would report as missing: a
 * reported id that no record of these names sets (each name of such an id, once per entry); stops and returns 1
 * when each returns nonzero. With each NULL it returns the count of missing key ids (the boxes "index.cpp 5809"). */
static int missing_keys(const char *const *names, int count, const char *(*name_at)(uint32_t),
                        int (*each)(const char *, void *), void *arg)
{
    static unsigned char wanted[MAX_SLOTS], found[MAX_SLOTS];
    memset(wanted, 0, sizeof wanted);
    memset(found, 0, sizeof found);
    int entries = key_comp_entry_count();
    for (int i = 0; i < entries; i++) {
        int slot, slot2;
        const char *key = name_at(key_comp_entry(i, &slot, &slot2));
        int ids[2] = {slot, slot2}, hit = 0;
        for (int r = 0; key && !hit && r < count; r++) hit = !strcasecmp(names[r], key);
        for (int k = 0; k < 2; k++) {
            if (ids[k] < 0 || ids[k] >= MAX_SLOTS || !key_id_reported(ids[k])) continue;
            wanted[ids[k]] = 1;
            if (hit) found[ids[k]] = 1;
        }
    }
    if (each) {
        for (int i = 0; i < entries; i++) {
            int slot, slot2;
            const char *key = name_at(key_comp_entry(i, &slot, &slot2));
            int ids[2] = {slot, slot2}, lost = 0;
            for (int k = 0; k < 2; k++)
                lost |= ids[k] >= 0 && ids[k] < MAX_SLOTS && wanted[ids[k]] && !found[ids[k]];
            if (key && lost && each(key, arg)) return 1;
        }
        return 0;
    }
    int missing = 0;
    for (int s = 0; s < MAX_SLOTS; s++) missing += wanted[s] && !found[s];
    return missing;
}

int season_key_comps_missing(const char *const *names, int count, const char *(*name_at)(uint32_t))
{
    return missing_keys(names, count, name_at, NULL, NULL);
}

typedef struct {
    void (*each)(const char *);
    int n;
} EachMissing;

static int each_missing(const char *key, void *arg)
{
    EachMissing *e = arg;
    e->each(key);
    e->n++;
    return 0;
}

int season_key_comps_each_missing(const char *const *names, int count, const char *(*name_at)(uint32_t),
                                  void (*each)(const char *))
{
    EachMissing e = {each, 0};
    missing_keys(names, count, name_at, each_missing, &e);
    return e.n;
}

typedef struct {
    const char *const *parts;
    int nparts;
} Parts;

/* 1 when a part is the file "<key>_<digits>.tmp" of a competition named key (mark 3 at the top). */
static int old_name_part(const char *key, void *arg)
{
    const Parts *p = arg;
    char file[64];
    snprintf(file, sizeof file, "%.50s", key);
    for (char *c = file; *c; c++)
        if (*c == '/' || *c == '.') *c = '_';
    size_t n = strlen(file);
    for (int i = 0; i < p->nparts; i++) {
        const char *part = p->parts[i], *d;
        if (strncasecmp(part, file, n) || part[n] != '_') continue;
        for (d = part + n + 1; isdigit((unsigned char)*d); d++) {}
        if (d > part + n + 1 && !strcasecmp(d, ".tmp")) return 1;
    }
    return 0;
}

int season_save_bosman_marked(const char *file, const char *const *parts, int nparts, const char *const *names,
                              int count, const char *(*name_at)(uint32_t))
{
    if (file && !strcasecmp(file, "temp_save_file.sav")) return 1;
    for (int i = 0; i < nparts; i++) {
        size_t n = strlen(parts[i]);
        if (!strncasecmp(parts[i], "bosman_", 7) || (n > 6 && !strcasecmp(parts[i] + n - 6, ".parts"))) return 1;
    }
    Parts p = {parts, nparts};
    return missing_keys(names, count, name_at, old_name_part, &p);
}

/* 1 when name is a key competition name of the key table (any entry). */
static int is_key_name(const char *name, const char *(*name_at)(uint32_t))
{
    int slot, slot2, entries = key_comp_entry_count();
    for (int i = 0; i < entries; i++) {
        const char *key = name_at(key_comp_entry(i, &slot, &slot2));
        if (key && !strcasecmp(name, key)) return 1;
    }
    return 0;
}

typedef struct {
    const char *const *names, *const *stock_names;
    const int32_t *ids, *stock_ids;
    const int64_t *place, *stock_place;
    const unsigned char *file_of, *stock_file_of;
    int count, stock_count, max, n;
    const char *(*name_at)(uint32_t);
    SeasonKeyMap *out;
} MapState;

static int map_one(const char *key, void *arg)
{
    MapState *m = arg;
    int j = 0;
    while (j < m->stock_count && strcasecmp(m->stock_names[j], key)) j++;
    if (j == m->stock_count) return 0;                  /* not a record of the stock data */
    for (int i = 0; i < m->count; i++) {
        if (m->file_of[i] != m->stock_file_of[j] || m->ids[i] != m->stock_ids[j]) continue;
        if (m->place[i] != m->stock_place[j]) return 0;     /* the id of another competition: a renumbered file */
        for (int k = 0; k < m->n; k++)
            if (m->out[k].index == (uint32_t)i) return 0;   /* took a key name already */
        if (is_key_name(m->names[i], m->name_at) || m->n == m->max) return 0;
        m->out[m->n].index = (uint32_t)i;
        snprintf(m->out[m->n].name, sizeof m->out[m->n].name, "%.50s", key);
        m->n++;
        return 0;
    }
    return 0;
}

int season_key_comps_map(const char *const *names, const int32_t *ids, const int64_t *place,
                         const unsigned char *file_of, int count, const char *const *stock_names,
                         const int32_t *stock_ids, const int64_t *stock_place, const unsigned char *stock_file_of,
                         int stock_count, const char *(*name_at)(uint32_t), SeasonKeyMap *out, int max)
{
    MapState m = {names, stock_names, ids, stock_ids, place, stock_place, file_of, stock_file_of, count, stock_count,
                  max, 0, name_at, out};
    missing_keys(names, count, name_at, map_one, &m);
    return m.n;
}

static int32_t place_part(const unsigned char *p)
{
    int32_t v = (int32_t)((uint32_t)p[0] | (uint32_t)p[1] << 8 | (uint32_t)p[2] << 16 | (uint32_t)p[3] << 24);
    return v < 0 ? -1 : v;
}

int64_t season_comp_place(const unsigned char *record)
{
    return (int64_t)place_part(record + 0x59) * 0x100000000ll + (uint32_t)place_part(record + 0x5d);
}

int season_key_ids_missing(const SeasonKeyTable tables[SEASON_KEY_TABLES], const char *(*name_at)(uint32_t))
{
    static unsigned char wanted[MAX_SLOTS], found[MAX_SLOTS];
    memset(wanted, 0, sizeof wanted);
    memset(found, 0, sizeof found);
    for (int t = 0; t < SEASON_KEY_TABLES; t++) {
        int entries = key_chain_length(t);
        for (int i = 0; i < entries; i++) {
            int slot, slot2;
            const char *key = name_at(key_chain_entry(t, i, &slot, &slot2));
            int ids[2] = {slot, slot2}, hit = 0;
            for (int r = 0; key && !hit && r < tables[t].count; r++) hit = !strcasecmp(tables[t].names[r], key);
            for (int k = 0; k < 2; k++) {
                if (ids[k] < 0 || ids[k] >= MAX_SLOTS || !key_id_reported(ids[k])) continue;
                wanted[ids[k]] = 1;
                if (hit) found[ids[k]] = 1;
            }
        }
    }
    int missing = 0;
    for (int s = 0; s < MAX_SLOTS; s++) missing += wanted[s] && !found[s];
    return missing;
}

#define CACHE_SLOTS 32

static SeasonKeyCheck cache[CACHE_SLOTS];
static unsigned cache_clock;

static int same_rev(const SeasonFileRev *a, const SeasonFileRev *b)
{
    return !strcmp(a->path, b->path) && a->size == b->size && a->ino == b->ino && a->mtime == b->mtime &&
           a->mtime_ns == b->mtime_ns;
}

SeasonKeyCheck *season_key_cache_find(const SeasonFileRev *rev)
{
    for (int i = 0; i < CACHE_SLOTS; i++)
        if (cache[i].stamp && same_rev(&cache[i].rev, rev)) {
            cache[i].stamp = ++cache_clock;
            return &cache[i];
        }
    return NULL;
}

SeasonKeyCheck *season_key_cache_put(const SeasonFileRev *rev)
{
    int slot = -1;
    for (int i = 0; i < CACHE_SLOTS && slot < 0; i++)       /* the old revision of the same path */
        if (cache[i].stamp && !strcmp(cache[i].rev.path, rev->path)) slot = i;
    for (int i = 0; i < CACHE_SLOTS && slot < 0; i++)
        if (!cache[i].stamp) slot = i;
    if (slot < 0) {                                         /* the entry used longest ago */
        slot = 0;
        for (int i = 1; i < CACHE_SLOTS; i++)
            if (cache[i].stamp < cache[slot].stamp) slot = i;
    }
    free(cache[slot].map);
    memset(&cache[slot], 0, sizeof cache[slot]);
    cache[slot].rev = *rev;
    cache[slot].stamp = ++cache_clock;
    return &cache[slot];
}

/* The threshold (review C166, the owner's decision of 15 December 2026). Every data update of the forum that the site's
 * library holds (13 measured: October 2003 to October 2026, the originals 3.9.60 and 3.9.68) keeps every key name of
 * the 3.9.68 program: 0 missing. A hand edit in the editor renames one or a few. The player's save of a database whose
 * names a patcher changed in the program too lacks 127 after the map (193 key competition names, 120 awards, a
 * nation before it). 20 lies well above a hand edit and well below such a database. */
#define REFUSE_LOST 20

int season_key_refuse(int lost) { return lost >= REFUSE_LOST; }
