/* Which save without a season part the load refuses as incomplete (season_load_check.c, season_save_bosman_marked):
 * a save of renamed records that the Bosman Edition wrote (0.6.0, items 4 and 10), not a save of CM 01/02 3.9.68
 * without the Bosman Edition whose database names the competitions otherwise. ctest season_load_marks.
 *
 * No cm0102.exe here: name_at gives each name address of the key table a name of its own ("Key 0x9cf63c"), and the
 * records of a whole database are those names. A plain database renames one key record ("Premier League"); a
 * Bosman save renamed it in the game. */
#include "season_load_check.h"

#include <stdio.h>
#include <string.h>

int key_comp_entry_count(void);                     /* src/cm3/key_comp_names.c */
uint32_t key_comp_entry(int i, int *slot, int *slot2);
int key_id_reported(int slot);

#define MAX_NAMES 4096

static char store[MAX_NAMES][52];
static const char *names[MAX_NAMES];
static int count, failures;

static const char *name_at(uint32_t address)
{
    static char text[MAX_NAMES][24];
    static uint32_t at[MAX_NAMES];
    static int n;
    for (int i = 0; i < n; i++)
        if (at[i] == address) return text[i];
    if (n == MAX_NAMES) return NULL;
    at[n] = address;
    snprintf(text[n], sizeof text[n], "Key 0x%x", address);
    return text[n++];
}

/* The stock places: those of the save, but the record at key keeps the place own. */
static const int64_t *stock_place_of(const int64_t *place, int key, int64_t own)
{
    static int64_t stock[MAX_NAMES];
    for (int i = 0; i < MAX_NAMES; i++) stock[i] = place[i];
    stock[key] = own;
    return stock;
}

static void check(int ok, const char *text)
{
    printf("%s  %s\n", ok ? "ok  " : "FAIL", text);
    if (!ok) failures++;
}

/* The decision of the load (season.c lacks_key_comps): refused when a key name is missing and the save is marked. */
static int refused(const char *file, const char *const *parts, int nparts)
{
    return season_key_comps_missing(names, count, name_at) > 0 &&
           season_save_bosman_marked(file, parts, nparts, names, count, name_at);
}

int main(void)
{
    /* The records: one per key name that set_key_ids reports, and some others. */
    int key = -1;
    for (int i = 0; i < key_comp_entry_count() && count < MAX_NAMES - 8; i++) {
        int slot, slot2;
        const char *name = name_at(key_comp_entry(i, &slot, &slot2));
        if (!name) continue;
        if (key < 0 && (key_id_reported(slot) || key_id_reported(slot2))) key = count;
        snprintf(store[count], 52, "%s", name);
        names[count] = store[count];
        count++;
    }
    snprintf(store[count], 52, "Some Other Cup");
    names[count] = store[count];
    count++;
    check(key >= 0, "the key table has a reported key competition");
    if (key < 0) return 1;
    char old[52], file_old[80], file_new[80];
    snprintf(old, sizeof old, "%s", store[key]);
    snprintf(file_old, sizeof file_old, "%s_%d.tmp", old, key);
    for (char *c = file_old; *c; c++)
        if (*c == '.' && strcmp(c, ".tmp")) *c = '_';
    snprintf(file_new, sizeof file_new, "Premier League_%d.tmp", key);

    const char *base[] = {"index.dat", "club_comp.dat", "nation_comp.dat", "fixtures_2001.tmp", "Some Other Cup_9.tmp"};
    check(season_key_comps_missing(names, count, name_at) == 0, "every key name: nothing missing");
    check(!refused("Career.sav", base, 5), "every key name: the save loads");

    /* A database whose key record has another name from the start: the save's part has that name only. */
    snprintf(store[key], 52, "Premier League");
    const char *plain[] = {"index.dat", "club_comp.dat", "nation_comp.dat", "fixtures_2001.tmp", file_new,
                           "fifa_transfer_rules.zip"};
    check(season_key_comps_missing(names, count, name_at) >= 1, "a renamed key record: a key name is missing");
    check(!refused("Career.sav", plain, 6), "a save of 3.9.68 from a database of other names is not refused");
    check(!refused("Game 2.sav", plain, 5), "nor under another name");

    /* 0.6.0: the game renamed the record after an earlier save, so the file of the old name is a part too. */
    const char *cut[] = {"index.dat", "club_comp.dat", "nation_comp.dat", "fixtures_2001.tmp", file_old, file_new,
                         "fifa_transfer_rules.zip"};
    check(refused("Auto Save.sav", cut, 7), "a 0.6.0 save of renamed records (the file of the old name) is refused");
    char upper[80];
    snprintf(upper, sizeof upper, "%s", file_old);
    for (char *c = upper; *c; c++)
        if (*c >= 'a' && *c <= 'z') *c = (char)(*c - 'a' + 'A');
    cut[4] = upper;
    check(refused("Auto Save.sav", cut, 7), "the old name in another case (the key match is _stricmp)");
    char no_id[80];
    snprintf(no_id, sizeof no_id, "%s_.tmp", old);
    cut[4] = no_id;
    check(!refused("Auto Save.sav", cut, 7), "a part of the old name with no record id is not the file of a record");

    /* Since 0.6.1 a crash in the part leaves temp_save_file.sav (save_crash_run.py step 5). */
    check(refused("temp_save_file.sav", plain, 6), "temp_save_file.sav of renamed records is refused");
    check(refused("TEMP_SAVE_FILE.SAV", plain, 6), "in any case of the name");

    /* A part that only the Bosman Edition writes. */
    const char *merged[] = {"index.dat", "club_comp.dat", "nation_comp.dat", "fixtures_#.tmp.parts", file_new};
    check(refused("Mine.sav", merged, 5), "a save with a merged part (0.6.2) is refused");
    const char *rules[] = {"index.dat", "club_comp.dat", "nation_comp.dat", file_new, "bosman_rules.dat"};
    check(refused("Mine.sav", rules, 5), "a save with a bosman_ part is refused");

    /* Every key name there: no mark refuses it. */
    snprintf(store[key], 52, "%s", old);
    check(!refused("temp_save_file.sav", merged, 5), "every key name: a marked save loads");

    /* The map of a save that nothing marks (season_key_comps_map): the stock data holds every key name, record id i,
     * the first half in club_comp.dat; the save renamed the key record. */
    static char stock_store[MAX_NAMES][52];
    static const char *stock[MAX_NAMES];
    static int32_t ids[MAX_NAMES], stock_ids[MAX_NAMES];
    static int64_t place[MAX_NAMES];
    static unsigned char file_of[MAX_NAMES];
    for (int i = 0; i < count; i++) {
        snprintf(stock_store[i], 52, "%s", store[i]);
        stock[i] = stock_store[i];
        ids[i] = stock_ids[i] = i < count / 2 ? i : i - count / 2;
        file_of[i] = i >= count / 2;
        place[i] = (int64_t)(i % 7) * 0x100000000ll + (uint32_t)(i % 5);
    }
    SeasonKeyMap map[8];
    snprintf(store[key], 52, "Premier League");
    int n = season_key_comps_map(names, ids, place, file_of, count, stock, stock_ids, place, file_of, count, name_at, map, 8);
    check(n == 1 && map[0].index == (uint32_t)key && !strcmp(map[0].name, old),
          "a save of other names: the record of the key's record id takes the key name");
    check(!strcmp(store[key], "Premier League"), "and keeps its own name");
    int other = key == 0 ? 1 : 0;
    while (other < count && (!strcmp(store[other], old) || !strcmp(store[other], "Premier League"))) other++;
    ids[key] = 100000;
    n = season_key_comps_map(names, ids, place, file_of, count, stock, stock_ids, place, file_of, count, name_at, map, 8);
    check(n == 0, "no record of that id in the save: none takes the name (the original's box stays)");
    ids[key] = stock_ids[key];
    int64_t own = place[key];
    place[key] = own + 1;           /* the same record id, but another nation: a renumbered file (a real save) */
    n = season_key_comps_map(names, ids, place, file_of, count, stock, stock_ids, stock_place_of(place, key, own),
                             file_of, count, name_at, map, 8);
    check(n == 0, "the record of that id has another continent or nation: none takes the name");
    place[key] = own;
    unsigned char rec[0x6b] = {0};
    rec[0x59] = 0xfe, rec[0x5a] = rec[0x5b] = rec[0x5c] = 0xff;     /* -2 */
    rec[0x5d] = 61;
    int64_t a = season_comp_place(rec);
    rec[0x59] = 0xff;                                               /* -1 */
    check(a == season_comp_place(rec), "a place: -2 (the 3.9.68 data) and -1 (a newer database) are both none");
    unsigned char moved[MAX_NAMES];
    memcpy(moved, file_of, sizeof moved);
    moved[key] ^= 1;
    n = season_key_comps_map(names, ids, place, moved, count, stock, stock_ids, place, file_of, count, name_at, map, 8);
    check(n == 0, "the record id in the other file only: none takes the name");
    snprintf(store[key], 52, "%s", store[other]);
    n = season_key_comps_map(names, ids, place, file_of, count, stock, stock_ids, place, file_of, count, name_at, map, 8);
    check(n == 0, "the record of that id has another key name: it keeps its own key");
    snprintf(store[key], 52, "%s", old);
    n = season_key_comps_map(names, ids, place, file_of, count, stock, stock_ids, place, file_of, count, name_at, map, 8);
    check(n == 0, "every key name: nothing to map");

    /* Every key table (season_key_ids_missing): a database whose key club has another name. */
    int key_chain_length(int table);
    uint32_t key_chain_entry(int table, int i, int *slot, int *slot2);
    static char table_store[SEASON_KEY_TABLES][1024][52];
    static const char *table_names[SEASON_KEY_TABLES][1024];
    SeasonKeyTable tables[SEASON_KEY_TABLES];
    int club = -1;
    for (int t = 0; t < SEASON_KEY_TABLES; t++) {
        int n = 0;
        for (int i = 0; i < key_chain_length(t) && n < 1024; i++) {
            int slot, slot2;
            const char *name = name_at(key_chain_entry(t, i, &slot, &slot2));
            if (!name) continue;
            if (t == SEASON_KEY_CLUB && club < 0 && (key_id_reported(slot) || key_id_reported(slot2))) club = n;
            snprintf(table_store[t][n], 52, "%s", name);
            table_names[t][n] = table_store[t][n];
            n++;
        }
        tables[t].names = table_names[t];
        tables[t].count = n;
    }
    check(club >= 0 && season_key_ids_missing(tables, name_at) == 0, "every table with every key name: none missing");
    char club_old[52];
    snprintf(club_old, sizeof club_old, "%s", table_store[SEASON_KEY_CLUB][club]);
    snprintf(table_store[SEASON_KEY_CLUB][club], 52, "Some New Club Name");
    check(season_key_ids_missing(tables, name_at) >= 1, "a key club with another name: a key id is missing");
    check(season_key_comps_missing(names, count, name_at) == 0, "though every key competition is there");
    snprintf(table_store[SEASON_KEY_CLUB][club], 52, "%s", club_old);
    tables[SEASON_KEY_NATION].count = 0;
    check(season_key_ids_missing(tables, name_at) >= 1, "no nation records: the key nations are missing");

    /* The cache of the check (season_key_cache_find, _put): one revision of a save is checked once. */
    SeasonFileRev rev = {"/user/Career.sav", 1000, 7, 50, 3}, rev2 = rev;
    check(season_key_cache_find(&rev) == NULL, "cache: a save not checked yet is not kept");
    SeasonKeyCheck *c = season_key_cache_put(&rev);
    c->verdict = 2, c->lost = 5;
    SeasonKeyCheck *again = season_key_cache_find(&rev);
    check(again && again->verdict == 2 && again->lost == 5, "cache: the same revision gives the kept result and its count");
    rev2.mtime_ns = 51;
    check(season_key_cache_find(&rev2) == NULL, "cache: a file written again (another time) is checked again");
    rev2 = rev, rev2.size = 1001;
    check(season_key_cache_find(&rev2) == NULL, "cache: another size is checked again");
    rev2 = rev, rev2.ino = 4;
    check(season_key_cache_find(&rev2) == NULL, "cache: another file under the name (inode) is checked again");
    rev2 = rev, rev2.mtime_ns = 52;
    season_key_cache_put(&rev2)->verdict = 0;
    check(season_key_cache_find(&rev) == NULL, "cache: a new revision replaces the old one of the same path");
    for (int i = 0; i < 40; i++) {
        SeasonFileRev r = rev;
        snprintf(r.path, sizeof r.path, "/user/save%d.sav", i);
        season_key_cache_put(&r)->verdict = 1;
    }
    SeasonFileRev last = rev;
    snprintf(last.path, sizeof last.path, "/user/save%d.sav", 39);
    check(season_key_cache_find(&last) && season_key_cache_find(&last)->verdict == 1, "cache: the newest of many saves is kept");

    /* The threshold (C166): a few missing key ids load with the original's boxes, many refuse. */
    check(!season_key_refuse(0), "threshold: no key id missing loads");
    check(!season_key_refuse(1) && !season_key_refuse(19), "threshold: 1 to 19 key ids missing load, with the original's boxes");
    check(season_key_refuse(20) && season_key_refuse(127), "threshold: 20 or more refuse (the player's patched save: 127)");

    printf("%s\n", failures ? "FAIL" : "PASS");
    return failures ? 1 : 0;
}
