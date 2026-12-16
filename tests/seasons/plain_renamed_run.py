#!/usr/bin/env python3
"""A save of CM 01/02 3.9.68 without the Bosman Edition, from a database that names key competitions otherwise,
loads and plays on (season_load_check.c, the marks; the player's upload of 15 December 2026).

Usage:
    python3 tests/seasons/plain_renamed_run.py <cm0102_recomp> <game folder> <base save> --keep <folder> [--days 40]
        [--boxes 0] [--clubs n]

The base save: a base game (2001/02, changing rules off), for example start.sav of tests/fixtures/fixtures.py
(Arsenal, 14.7.01). The run makes plain.sav of it as the original would have written it from another database:
    - no part of the Bosman Edition: every bosman_*.dat row goes, and each merged part (*.parts) becomes the files
      it holds, one row each, as the original writes them (save_parts.c);
    - two key competitions renamed in club_comp.dat, English Premier Division to "FA Premier League" and French
      First Division to "Ligue 1" (two key ids that set_key_ids 0x601a40 reports), and the file of each competition
      named after its new name ("<name>_<id>.tmp", Cup 0x5210fe, League 0x6891ce), with the name at its start
      (0x50 bytes, Cup 0x521228) changed too, as the save of a game of that database writes it. A league that the
      game does not run (France in start.sav, England only) has no file.
Then it loads plain.sav with the steps of the same-save check (tests/smoke/smoke_run.py --same-save --save): Go on
Holiday, and the runtime saves --days game days later (RECOMP_SAVE_AFTER_DAYS). From start.sav (14.7.01) the 40
days pass Arsenal's friendlies and the first rounds of the renamed English Premier Division (from 18.8.01).

The pass rule:
    1. the load does not refuse plain.sav ("This save is incomplete", "so the game does not load it")
    2. each missing key name goes to the record of its record id in the game's data (season_key_comps_map), so the
       original's set_key_ids finds every key competition: --boxes boxes "index.cpp 5809" (0), each closed with its
       Ok as a player would
    3. the game plays the days and saves (code 0, samesave.sav), with no other error box (with a key id at -1 the
       load stops at "eng_prm..cpp 84")
    4. the new save keeps the database's names ("FA Premier League" in its club_comp.dat), and its season part
       (bosman_season.dat) keeps the names of the key match, so a later load finds them
    5. that new save loads again, with no box (with --clubs below the threshold: one box for each renamed club), to the first news of the game (its own Go on Holiday steps are not
       those of start.sav's first screen, so the leg ends there)
With --clubs n the save also renames n key clubs in club.dat (River Plate to "River Plate FC" and so on): key ids
that no record sets, whatever the map finds. Below the threshold (n < 20, season_key_refuse) the load goes on as
the original's does: one box "index.cpp 5809" for each, each closed with its Ok, and the rules above. At 20 or more
the pass rule is: the load refuses the save with one message ("This save's database is too different from this
game's to load it.") before any "index.cpp 5809" box, the original's "Setup..cpp 1044" of a failed load follows,
and the game does not play.
The run folder keeps plain.sav, the user folder and stderr.txt.
"""
import os
import re
import shutil
import struct
import subprocess
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(HERE, "..", "..", "tools", "save"))
sys.path.insert(0, os.path.join(HERE, "..", "smoke"))
sys.path.insert(0, os.path.join(HERE, "..", "fixtures"))
import savfile  # noqa: E402
import smoke_run  # noqa: E402
import fixtures  # noqa: E402

RECORD = 0x6B
OK_BUTTON = "399 330"
RENAMES = {"English Premier Division": "FA Premier League", "French First Division": "Ligue 1"}
CLUB_RECORD = 0x245                 # club.dat (include/database.h DB_CLUB_SIZE), the long name at +4
# Key clubs of set_key_ids (match_club_key_id 0x6146b0), each of its own reported key id and named once in start.sav's
# club.dat. --clubs n renames the first n ("<name> FC"): each is one key id that no record sets.
KEY_CLUBS = ["MLS All Stars East", "MLS All Stars West", "River Plate", "Independiente",
             "Independiente Rivadavia de Mendoza", "Argentino de Rosario", "Temperley", "Boca Juniors",
             "Gimnasia y Esgrima de La Plata", "San Lorenzo de Almagro", "Argentinos Juniors", "Rosario Central",
             "Newell's Old Boys", "Racing Club", "Platense", "Ferro Carril Oeste", "Estudiantes de La Plata",
             "Gimnasia y Esgrima de Jujuy", "Crystal Palace", "Glasgow Celtic"]
REFUSE_AT = 20                      # season_key_refuse: key ids still missing after the map that refuse a save
REFUSAL = "This save's database is too different from this game's to load it."


def file_name(name, rec_id):
    """The temp file of a competition (Cup 0x5210fe..0x521162, League 0x6891ce..0x68923a)."""
    return "%s_%d.tmp" % (re.sub(r"[/.]", "_", name[:50]), rec_id)


def make_plain(base, out, clubs=0):
    sav = savfile.Sav(base)
    files = []
    for m in sav.members:
        if m.merged_in is None and m.name.lower().endswith(savfile.MERGED):
            continue                                    # its files come as virtual members
        if m.name.lower().startswith("bosman_"):
            continue
        files.append([m.name, bytearray(sav.read_member(m.name))])
    by_name = {n.lower(): f for n, f in ((f[0], f) for f in files)}
    comps = by_name["club_comp.dat"][1]
    done = []
    for at in range(0, len(comps) - RECORD + 1, RECORD):
        old = comps[at + 4:at + 55].split(b"\0")[0].decode("latin-1")
        if old not in RENAMES:
            continue
        new, rec_id = RENAMES[old], struct.unpack_from("<i", comps, at)[0]
        comps[at + 4:at + 55] = new.encode("latin-1").ljust(51, b"\0")
        f = by_name.get(file_name(old, rec_id).lower())    # none for a league the game does not run
        if f is not None:
            f[0] = file_name(new, rec_id)
            if f[1][:len(old) + 1] == old.encode("latin-1") + b"\0":
                f[1][:0x50] = new.encode("latin-1").ljust(0x50, b"\0")
        done.append(f"{old} ({rec_id}) -> {new}" + ("" if f is not None else " (no file: not running)"))
    if clubs:
        table = by_name["club.dat"][1]
        for name in KEY_CLUBS[:clubs]:
            old_b, new_b = name.encode("latin-1"), (name + " FC").encode("latin-1")
            hits = [at for at in range(0, len(table) - CLUB_RECORD + 1, CLUB_RECORD)
                    if table[at + 4:at + 55].split(b"\0")[0] == old_b]
            if len(hits) != 1:
                raise SystemExit(f"plain_renamed_run.py: {len(hits)} clubs named {name}")
            table[hits[0] + 4:hits[0] + 55] = new_b.ljust(51, b"\0")
        done.append(f"{clubs} key clubs renamed")
    if not any("no file" not in d for d in done):
        raise SystemExit("plain_renamed_run.py: no renamed competition runs in the base save")
    if len(done) != len(RENAMES) + bool(clubs):
        raise SystemExit(f"plain_renamed_run.py: renamed only {done}")
    if len(files) > savfile.MAX_ENTRIES:
        raise SystemExit("plain_renamed_run.py: more than 1000 parts")
    header = bytearray(savfile.HEADER_SIZE)
    header[:8] = sav.blob[:8]                                  # version and the second word, as the base save
    struct.pack_into("<i", header, 8, len(files))
    body = bytearray()
    for k, (name, data) in enumerate(files):
        row = 12 + k * savfile.ENTRY_SIZE
        struct.pack_into("<II", header, row, savfile.HEADER_SIZE + len(body), len(data))
        header[row + 8:row + 8 + len(name.encode("latin-1"))] = name.encode("latin-1")
        body += savfile.encode(bytes(data)) if sav.compressed else data
    with open(out, "xb") as f:
        f.write(header + body)
    return done, len(files)


def play(program, game, user, home, shots, days, boxes):
    """Loads the one save of the user folder, closes boxes boxes with Ok, goes on holiday and saves days later.
    With days 0 it ends at the first news of the loaded game."""
    with open(os.path.join(user, "settings.txt"), "w") as f:
        f.write("display = classic\nfaster_days = off\ndatabase = 3.9.68\n")
    holiday = smoke_run.STEPS[smoke_run.STEPS.index("wait first-news") + 1:]
    holiday = [s for s in holiday if "dump" not in s and "quit" not in s]
    load = smoke_run.without_intro_click(smoke_run.load_steps(fixtures))
    # The player's Ok on each box index.cpp 5809 of the load (the game's own box waits for it; the Ok of the box
    # in classic mode, as tests/smoke/big_save_run.py), then the first news.
    at = load.index("wait first-news")
    load[at:at] = [s for _ in range(boxes) for s in ("wait box 120000", f"1500 move {OK_BUTTON}",
                                                      f"1500 click {OK_BUTTON}")]
    steps = load + (holiday + ["400000 quit"] if days else ["3000 quit"])
    env = dict(os.environ, HOME=home, SDL_VIDEODRIVER="dummy", SDL_AUDIODRIVER="dummy", RECOMP_NO_BOX="1",
               RECOMP_SCREEN_LOG="1", RECOMP_USER_DIR=user, RECOMP_FIXED_CLOCK="1",
               RECOMP_IDLE_COUNT="1", **({"RECOMP_SAVE_AFTER_DAYS": str(days)} if days else {}),
               RECOMP_SCRIPT="; ".join(smoke_run.scaled_steps("classic", shots, steps)))
    return subprocess.run([program, "--game", game, "-seed", "1"], env=env, capture_output=True, text=True,
                          errors="replace", timeout=1800)


def main(argv):
    if len(argv) < 4 or "--keep" not in argv:
        print(__doc__)
        return 2
    program, game, base = (os.path.abspath(a) for a in argv[1:4])
    keep = os.path.abspath(argv[argv.index("--keep") + 1])
    days = int(argv[argv.index("--days") + 1]) if "--days" in argv else 40
    boxes = int(argv[argv.index("--boxes") + 1]) if "--boxes" in argv else 0
    clubs = int(argv[argv.index("--clubs") + 1]) if "--clubs" in argv else 0
    if clubs > len(KEY_CLUBS):
        raise SystemExit(f"plain_renamed_run.py: --clubs {clubs}: at most {len(KEY_CLUBS)}")
    if clubs and clubs < REFUSE_AT and "--boxes" not in argv:
        boxes = clubs                    # below the threshold: the original's box for each, then the load goes on
    if os.path.exists(keep):
        print(f"plain_renamed_run.py: {keep} exists; use a new --keep folder")
        return 2
    user, home, shots = (os.path.join(keep, d) for d in ("user", "home", "shots"))
    for d in (user, home, shots):
        os.makedirs(d)
    plain = os.path.join(user, "plain.sav")
    done, parts = make_plain(base, plain, clubs)
    shutil.copyfile(plain, os.path.join(keep, "plain.sav"))
    print(f"plain.sav: {parts} parts, no part of the Bosman Edition; {'; '.join(done)}")
    r = play(program, game, user, home, shots, days, boxes)
    with open(os.path.join(keep, "stderr.txt"), "w") as f:
        f.write(r.stderr)
    shown = re.findall(r"^recomp: message box from .*$|^recomp: season box: .*$", r.stderr, re.M)
    key_boxes = [b for b in shown if "5809" in b]
    other = [b for b in shown if "5809" not in b]
    saved = os.path.exists(os.path.join(user, smoke_run.SAVE_NAME))
    print(f"load and {days} days: code {r.returncode}, saved {saved}, {len(key_boxes)} boxes index.cpp 5809, "
          f"other boxes {other}")
    fails = []
    # The check of the save's tables runs once for one revision (season_key_cache): the start screen's Restore Last
    # Saved Game (a read at each build) and the load reuse it.
    reads = len(re.findall(r"^recomp: key check of .*plain\.sav: its tables are read$", r.stderr, re.M))
    print(f"the tables of plain.sav were checked {reads} time(s)")
    if reads != 1:
        fails.append(f"0: the tables of plain.sav were checked {reads} times, not once")
    if clubs >= REFUSE_AT:
        # --clubs n at the threshold or above: n key clubs that no record of the save has.
        refused = f"recomp: season box: Load Game: {REFUSAL}" in shown
        print(f"--clubs {clubs}: refused with one message {refused}")
        if not refused:
            fails.append("clubs 1: the load did not refuse the save with the message of a database too different")
        if key_boxes or [b for b in other if REFUSAL not in b and "Setup..cpp 1044" not in b]:
            fails.append(f"clubs 2: other boxes than the refusal and the original's Setup..cpp 1044: {shown}")
        if saved:
            fails.append("clubs 3: the game played and saved")
        for f in fails:
            print("FAIL ", f)
        print("FAIL" if fails else "PASS")
        return 1 if fails else 0
    if "This save is incomplete" in r.stderr or "so the game does not load it" in r.stderr:
        fails.append("1: the load refused plain.sav")
    if len(key_boxes) != boxes:
        fails.append(f"2: {len(key_boxes)} boxes index.cpp 5809, not {boxes}")
    if r.returncode != 0 or not saved:
        fails.append(f"3: the game did not play the {days} days to its save (code {r.returncode})")
    if other:
        fails.append(f"3: other error boxes: {other}")
    if saved:
        new = savfile.Sav(os.path.join(user, smoke_run.SAVE_NAME))
        names = {n for n in (m.name for m in new.members)}
        comps = new.read_member("club_comp.dat")
        kept = [n for n in RENAMES.values() if n.encode("latin-1") + b"\0" in comps]
        print(f"the new save: names {kept} in club_comp.dat, season part {'bosman_season.dat' in names}")
        if len(kept) != len(RENAMES):
            fails.append(f"4: the new save's club_comp.dat lost a name of the database ({kept})")
        if "bosman_season.dat" not in names:
            fails.append("4: the new save has no season part with the names of the key match")
        elif not all(k.encode("latin-1") in new.read_member("bosman_season.dat") for k in RENAMES):
            fails.append("4: the season part does not hold the key names")
    if saved:
        again = os.path.join(keep, "again")
        u2, h2, s2 = (os.path.join(again, d) for d in ("user", "home", "shots"))
        for d in (u2, h2, s2):
            os.makedirs(d)
        shutil.copyfile(os.path.join(user, smoke_run.SAVE_NAME), os.path.join(u2, "again.sav"))
        r2 = play(program, game, u2, h2, s2, 0, clubs)      # the renamed key clubs give their boxes again
        with open(os.path.join(again, "stderr.txt"), "w") as f:
            f.write(r2.stderr)
        shown2 = re.findall(r"^recomp: message box from .*$|^recomp: season box: .*$", r2.stderr, re.M)
        # The load ended in the game: the runtime's line at its first human turn (after the boxes of --clubs the
        # last Ok can leave another screen than the first news).
        news = "script reached first-news" in r2.stderr or bool(re.search(r"^recomp: game date \d+/\d+ at a human turn$",
                                                                           r2.stderr, re.M))
        print(f"5 the new save loads again: in the game {news}, {len(shown2)} boxes")
        if not news or [b for b in shown2 if "5809" not in b] or len(shown2) != clubs:
            fails.append("5: the new save does not load again and play on with no box")
    for f in fails:
        print("FAIL ", f)
    print("FAIL" if fails else "PASS")
    return 1 if fails else 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))
