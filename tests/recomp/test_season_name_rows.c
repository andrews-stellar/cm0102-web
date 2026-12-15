/* The name rows that club records add (season_records.c name_id) and the game's name index (review finding C23,
 * 6 December 2026).
 *
 * The game builds its name index at the load (database_build_nation_name_index 0x539750, [0xae2338], 0x24 bytes a
 * nation). It walks each name table (first names 0xae23f0, second 0xae23f4, common 0xae23f8) and keeps one run of
 * consecutive rows per nation: when the nation of a row differs from the last one, it writes the run it has
 * (start, count of rows, sum of the weights +0x3b) to the last nation's entry (0x5398b6–0x5398dc), so a nation met
 * again later loses its first run. A row whose nation (+0x37) is -1 or past the nation count is skipped without
 * ending the run (0x53988c, 0x539895).
 *
 * The club records add the names of their players after the table's rows, one per new text, in the order of the
 * players. A run of the table's own rows must keep its rows: here the table holds nation 0's three names, then
 * nation 1's three, and the records add names of nation 1, 0 and 1. Each nation's run must still be its own rows.
 *
 * The test includes season_records.c for its static name_id and stubs what the file calls. */
#include "../../src/recomp_rt/win/season_records.c"

#include <stdarg.h>

Cpu cpu;
uint8_t *g_mem;
int rt_unwinding;
char win_game_dir[1024];
void host_closedir(HostDir *d) { (void)d; }
FILE *host_fopen(const char *p, const char *m) { (void)p; (void)m; return NULL; }
HostDir *host_opendir(const char *p) { (void)p; return NULL; }
const char *host_readdir(HostDir *d) { (void)d; return NULL; }
/* season_records.c picks the squad around a match (squad_size.c); the name rows do not need it. */
void squad_size_pick_before(uint32_t club) { (void)club; }
void squad_size_pick_after(uint32_t club, uint32_t players) { (void)club; (void)players; }
uint32_t rt_callback(uint32_t t, int n, const uint32_t *a) { (void)t; (void)n; (void)a; return 0; }
void rt_fatal(const char *fmt, ...)
{
    va_list ap;
    va_start(ap, fmt);
    vfprintf(stderr, fmt, ap);
    va_end(ap);
    exit(2);
}
uint32_t rt_heap_top(void) { return 0; }
int season_changing_rules(void) { return 1; }
int season_closed_abroad(const char *l, const char *n, const char *s) { (void)l; (void)n; (void)s; return 0; }
int season_closed_club(const char *l, const char *n, const char *s) { (void)l; (void)n; (void)s; return 0; }
const char *season_closed_league(const char *d) { (void)d; return NULL; }
int season_closed_row(const char *l, const char *n) { (void)l; (void)n; return 0; }
int season_clubs_list_season(const char *d, int s) { (void)d; (void)s; return 0; }
int season_code_on(void) { return 1; }
void season_data_path(const char *g, const char *n, char *o, size_t s) { (void)g; (void)n; if (s) o[0] = 0; }
int season_dates_career_kept(const SeasonDateShifts *s, uint32_t r) { (void)s; (void)r; return 0; }
int season_dates_plan(const char *f, int n, SeasonShiftPlan *o) { (void)f; (void)n; (void)o; return 0; }
int season_lng_fitted(void) { return 0; }
int season_next_rules(void) { return 1; }
int season_start_year(void) { return 2006; }
const SeasonKnownDb *seasons_db_identify(const char *f) { (void)f; return NULL; }
const SeasonKnownDb *seasons_db_known(const char *n) { (void)n; return NULL; }
SeasonsPrepareStatus seasons_db_prepare(int y, SeasonsPrepare *r) { (void)y; (void)r; return (SeasonsPrepareStatus)0; }
void win_memory_file(const char *p, const uint8_t *d, size_t s) { (void)p; (void)d; (void)s; }
void win_memory_files_clear(void) {}
void o_005267c0(void) {}
void o_006db500(void) {}
void o_0090d2f0(void) {}
void o_0090dae0(void) {}
void season_national_sizes(uint32_t f) { (void)f; }
void season_national_fill(uint32_t f) { (void)f; }
void season_national_prefill(uint32_t f) { (void)f; }

static int failures;
#define CHECK(c, ...) do { if (!(c)) { failures++; printf("FAIL %s:%d: ", __FILE__, __LINE__); printf(__VA_ARGS__); printf("\n"); } } while (0)

#define NATIONS 3
typedef struct { int start, rows, weight; } Run;

/* The index of 0x539750 for one name table: rows of the file, then the added rows. */
static void build_index(Db *db, int t, Run out[NATIONS])
{
    for (int n = 0; n < NATIONS; n++) out[n] = (Run){-1, 0, 0};
    int cur = -1, start = -1, rows = 0, weight = 0;
    int total = count(db, t) + (int)db->add_n[t];
    for (int i = 0; i < total; i++) {
        const uint8_t *r = i < count(db, t) ? row(db, t, i) : db->add[t] + (size_t)(i - count(db, t)) * 0x3c;
        int nation = gets32(r + 0x37);
        if (nation <= -1 || nation >= NATIONS) continue;          /* 0x53988c, 0x539895: skipped, the run goes on */
        if (nation == cur) { rows++; weight += (int8_t)r[0x3b]; continue; }
        if (cur >= 0) out[cur] = (Run){start, rows, weight};      /* 0x5398b6: the run of the last nation */
        cur = nation, start = i, rows = 1, weight = (int8_t)r[0x3b];
    }
    if (cur >= 0) out[cur] = (Run){start, rows, weight};
}

int main(void)
{
    static uint8_t table[6 * 0x3c];
    const char *texts[6] = {"Alan", "Brian", "Colin", "Anders", "Bjorn", "Carl"};
    for (int i = 0; i < 6; i++) {
        uint8_t *r = table + i * 0x3c;
        memcpy(r, texts[i], strlen(texts[i]));
        put32(r + 0x33, (uint32_t)i);
        put32(r + 0x37, (uint32_t)(i < 3 ? 0 : 1));
        r[0x3b] = 10;
    }
    static Db db;
    for (int t = 0; t < T_IDS; t++) db.e[t].table = -1;
    db.files[0].data = table;
    db.nfiles = 1;
    db.e[T_FIRST] = (DbEntry){T_FIRST, 0, 6, 0, 0, 0};
    NameHash h;
    hash_names(&db, T_FIRST, &h);

    Run before[NATIONS];
    build_index(&db, T_FIRST, before);

    /* An old text keeps its id; new texts are added (for players of nation 1, 0 and 1). */
    CHECK(name_id(&db, T_FIRST, &h, "Brian") == 1, "an old text does not keep its id");
    int a = name_id(&db, T_FIRST, &h, "Dmitri");
    int b = name_id(&db, T_FIRST, &h, "Duncan");
    int c = name_id(&db, T_FIRST, &h, "Erik");
    CHECK(a == 6 && b == 7 && c == 8 && db.add_n[T_FIRST] == 3, "new ids %d %d %d, %u rows added", a, b, c, db.add_n[T_FIRST]);
    CHECK(name_id(&db, T_FIRST, &h, "Erik") == 8, "a text added before does not keep its id");
    for (uint32_t i = 0; i < db.add_n[T_FIRST]; i++)
        CHECK(gets32(db.add[T_FIRST] + i * 0x3c + 0x37) == -1 && db.add[T_FIRST][i * 0x3c + 0x3b] == 1,
              "added row %u: nation %d, weight %d, not -1 and 1", i, gets32(db.add[T_FIRST] + i * 0x3c + 0x37), db.add[T_FIRST][i * 0x3c + 0x3b]);

    Run after[NATIONS];
    build_index(&db, T_FIRST, after);
    for (int n = 0; n < 2; n++)
        CHECK(after[n].start == before[n].start && after[n].rows == before[n].rows && after[n].weight == before[n].weight,
              "nation %d: the run is rows %d+%d (weight %d) after the added names, not %d+%d (weight %d)", n,
              after[n].start, after[n].rows, after[n].weight, before[n].start, before[n].rows, before[n].weight);
    free(h.slot);
    if (failures) return 1;
    printf("season name rows: all ok\n");
    return 0;
}
