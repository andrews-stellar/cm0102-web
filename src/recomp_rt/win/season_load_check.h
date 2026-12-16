/* A saved game that lacks a key competition name (0.6.1 item 10, season_load_check.c). */
#ifndef RECOMP_SEASON_LOAD_CHECK_H
#define RECOMP_SEASON_LOAD_CHECK_H

#include <stdint.h>

/* The number of key ids of the competitions that set_key_ids 0x601a40 would report with the box "index.cpp 5809"
 * when names[0..count) are the long names of the club comp and nation comp records. name_at gives the text of a
 * name address of cm0102.exe (NULL when it has none). */
int season_key_comps_missing(const char *const *names, int count, const char *(*name_at)(uint32_t));

/* Calls each(key name) for each name of a key competition id that set_key_ids would report with no record of it;
 * returns their count. */
int season_key_comps_each_missing(const char *const *names, int count, const char *(*name_at)(uint32_t),
                                  void (*each)(const char *));

/* 1 when a save with no season part and a missing key competition name shows that the Bosman Edition wrote it, so
 * the names were lost with the part (0.6.0, items 4 and 10); 0 for a save that the original wrote from a database
 * of other names (an update or an edited database), which then loads as the original would. file is the name of
 * the save file (no folder), parts[0..nparts) the names of the rows of its container, names[0..count) the long
 * names of its club comp and nation comp records. The marks are in season_load_check.c. */
int season_save_bosman_marked(const char *file, const char *const *parts, int nparts, const char *const *names,
                              int count, const char *(*name_at)(uint32_t));

/* A save of the original from a database of other names (not marked): which record of the save takes each missing key
 * name in the key match. names[0..count) are the long names of the save's records (the club comps, then the nation
 * comps, as [0xae23d0]), ids their record ids (+0), place their continent (+0x59) and nation (+0x5d) as
 * season_comp_place gives them, and file_of their file (0 club_comp.dat, 1 nation_comp.dat); the stock_ arrays the
 * same of the 3.9.68 data of the game folder. For each missing key name: the stock record of that name gives a record
 * id, and the save's record of that id in the same file, with the same place, takes the name, unless that record has
 * a key name of its own, or took one already. out gets the index of each such record and the key name; returns their
 * count (at most max). */
typedef struct {
    uint32_t index;
    char name[52];
} SeasonKeyMap;

int season_key_comps_map(const char *const *names, const int32_t *ids, const int64_t *place,
                         const unsigned char *file_of, int count, const char *const *stock_names,
                         const int32_t *stock_ids, const int64_t *stock_place, const unsigned char *stock_file_of,
                         int stock_count, const char *(*name_at)(uint32_t), SeasonKeyMap *out, int max);

/* The place of a competition record (0x6b bytes): its continent (+0x59) and nation (+0x5d), each below 0 as -1 (the
 * 3.9.68 data writes -2 for none, a newer database -1; docs/research/2026-10-14-game-creation-inventory.md). */
int64_t season_comp_place(const unsigned char *record);

/* The tables whose names set_key_ids 0x601a40 matches (docs/research/2026-10-14-game-creation-inventory.md, 2e), each
 * with the long names of its records (+4): colour.dat, nation.dat, the club comps and nation comps, continent.dat,
 * staff_comp.dat, club.dat. */
enum { SEASON_KEY_COLOUR, SEASON_KEY_NATION, SEASON_KEY_COMP, SEASON_KEY_CONTINENT, SEASON_KEY_STAFF_COMP,
       SEASON_KEY_CLUB, SEASON_KEY_TABLES };

typedef struct {
    const char *const *names;
    int count;
} SeasonKeyTable;

/* The number of key ids of every table that set_key_ids would report with the box "index.cpp 5809" for these
 * records (an id is found when any table's record has a name of it). */
int season_key_ids_missing(const SeasonKeyTable tables[SEASON_KEY_TABLES], const char *(*name_at)(uint32_t));

/* The result of the key check of one save (season.c key_comps_check), kept per revision of the file: the menu of
 * Restore Last Saved Game (save_last.c, a pure read at each build), the click and the load ask for the same file.
 * A revision is the path, the size, the time of the last change (seconds and nanoseconds) and the inode, so a file
 * written again, also by the browser's store, is a new revision. */
typedef struct {
    char path[1024];
    uint64_t size, ino;
    int64_t mtime, mtime_ns;
} SeasonFileRev;

typedef struct {
    SeasonFileRev rev;
    int verdict;          /* 0 load, 1 refuse: incomplete, 2 refuse: a database of a modified program */
    int missing;          /* key competition ids missing before the map */
    int lost;             /* key ids of every table still missing after the map */
    int n;                /* the map: key competition names for records of the save (given to the game at the load) */
    SeasonKeyMap *map;
    unsigned stamp;
} SeasonKeyCheck;

/* The kept check of this revision, or NULL. */
SeasonKeyCheck *season_key_cache_find(const SeasonFileRev *rev);

/* A new entry for this revision (any older one of the same path goes; the oldest entry goes when all are used):
 * verdict 0, no map. The caller fills it. */
SeasonKeyCheck *season_key_cache_put(const SeasonFileRev *rev);

/* 1 when a save of the original (not marked) is refused because lost key ids of its database stay missing after the
 * map: a database too different from this game's. Below the threshold the load goes on as the original's does, with
 * its box "index.cpp 5809" for each (review C166, the owner's decision of 15 December 2026). */
int season_key_refuse(int lost);

#endif
