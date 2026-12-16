#!/usr/bin/env python3
"""Long-game soak (0.6.0 slice 30a, check 2 of docs/research/brief-0.6.0/slice-30a.md): one game from a start
season to the end of a last season, played as the season jump (no match engine, the manager on holiday), with a
save near each season change that a new program loads and plays on.

Usage:
    python3 tests/seasons/soak_run.py <cm0102_recomp> <game folder> --keep <folder> [--start 2001] [--last 2027]
        [--seed 1] [--nations all|England,...] [--database <folder>] [--changing-rules on|off] [--leg-days 365]
        [--extra regional,c2,spain,...] [--timeout 14400] [--env NAME=VALUE ...] [--checkpoints 10]

The legs. Leg 0 makes the game (tests/seasons/rules_report_check.py: the steps of a new game, the season jump to
--last, the rules report) with RECOMP_SAVE_AFTER_DAYS=<leg days>: at the first human turn that many game days after
its first, the runtime saves samesave.sav and ends the program (src/recomp_rt/win/testrun.c). Each later leg copies
that save into a new user folder, loads it (tests/fixtures/fixtures.py LOAD_STEPS, as season_nl_run.py's
load_and_jump), plays on and saves again. The game starts in July, so each save comes in July of the next year,
near the season change. The last leg (the one that starts in the summer of --last) has no save: the season jump
ends the program after the end report of --last (season_report.c).

The checks of each leg:
    - no message box of the game in its log (RECOMP_SCREEN_LOG prints "recomp: message box from", waits.c): the
      script stops the game by its PID at the first one, so a box does not wait for the timeout
    - no line of the season change net (O288, season_playoffs.c): a league that was not complete on its update day
    - the program ends with code 0
    - a leg that must save leaves samesave.sav in its user folder
At the end: the last leg's rules report holds the end of --last, and over the reports of all legs every
division's edition moves on from the end of one season to the next (rules_report_check.league_stalls). The run
folder holds one folder per leg (leg00, leg01, ...) with its stderr.txt, report.tsv and user folder, and soak.tsv
with one line per leg (leg, the season it starts in, the result, seconds, the first box).

--env sets a test variable for every leg, for example --env RECOMP_TIER_A=1 (the Tier A switch, 0.6.2 slice 3) or
--env RECOMP_DATE_JUMP=1. --checkpoints N keeps a checkpoint save in each July of a year that N divides, and the last
save. When a leg passes, the script deletes the loaded copy of the leg before it, and that leg's save if it is not a
checkpoint save. So a run to 2300 keeps one save a decade. (With --leg-days 365 each save comes in July.)

A leg of Select All takes about 20 to 60 minutes on a loaded machine (a 2001 game to 2027/28: 27 legs). The script
starts one game at a time and waits while /Users/max/Projects/cm0102/run-logs/HOLD exists, while 15 or more games
run on this Mac, or while the load of the last minute is 24 or more.
"""
import os
import shutil
import subprocess
import sys
import time

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
sys.path.insert(0, os.path.join(HERE, "..", "smoke"))
sys.path.insert(0, os.path.join(HERE, "..", "fixtures"))
import rules_report_check as rrc  # noqa: E402
import smoke_run  # noqa: E402

HOLD = "/Users/max/Projects/cm0102/run-logs/HOLD"
BOX = "recomp: message box from"
NET = "recomp: season change net:"     # O288's net (season_playoffs.c entry_unfinished): it must never act


def first_net(log):
    try:
        with open(log, encoding="latin-1") as f:
            for line in f:
                if line.startswith(NET):
                    return line.strip()
    except OSError:
        pass
    return None


def arg(argv, name, default=None):
    return argv[argv.index(name) + 1] if name in argv else default


def wait_for_room():
    """Waits until the HOLD file is gone, fewer than 15 games run and the load is below 24."""
    while True:
        games = subprocess.run(["pgrep", "-x", "cm0102_recomp"], capture_output=True, text=True).stdout.split()
        if len(games) < 15 and os.getloadavg()[0] < 24 and not os.path.exists(HOLD):
            return
        time.sleep(30)


def first_box(log):
    try:
        with open(log, encoding="latin-1") as f:
            for line in f:
                if line.startswith(BOX):
                    return line.strip()
    except OSError:
        pass
    return None


def play(args, env, log, timeout):
    """Runs the program; stops it by its PID at the first error box. Returns (code, seconds, box)."""
    start = time.time()
    with open(log, "w") as out:
        p = subprocess.Popen(args, env=env, stdout=subprocess.DEVNULL, stderr=out)
        box = None
        while p.poll() is None:
            time.sleep(5)
            box = first_box(log)
            if box or time.time() - start > timeout:
                p.kill()
                p.wait()
                break
    code = p.returncode if not box and time.time() - start <= timeout else ("box" if box else "timeout")
    return code, time.time() - start, box or first_box(log)


LEG_ENV = {}        # --env NAME=VALUE: test variables for every leg


def leg_env(program, game, user, home, shots, steps, last, report, extra):
    table = rrc.rules_table(program, game)
    extra = dict(LEG_ENV, **extra)
    env = dict(os.environ, HOME=home, SDL_VIDEODRIVER="dummy", SDL_AUDIODRIVER="dummy", RECOMP_NO_BOX="1",
                RECOMP_USER_DIR=user, RECOMP_FIXED_CLOCK="1", RECOMP_SEASON_JUMP=str(last), RECOMP_SCREEN_LOG="1",
                RECOMP_RULES_REPORT=report, RECOMP_RULES_TABLE=table, RECOMP_SEASON_INTL_LOG="1",
                RECOMP_SCRIPT="; ".join(smoke_run.scaled_steps("classic", shots, steps)))
    env.update(extra)
    return env


def folders(work):
    user, home, shots = (os.path.join(work, d) for d in ("user", "home", "shots"))
    for d in (user, home, shots):
        os.makedirs(d, exist_ok=True)
    return user, home, shots


def settings(user, rules, database, option="3.9.68"):
    import custom_database_run as cdr
    # sound = off: the intro of each leg takes 5.5 s in place of 20 s (the game waits for its sounds, 0x5cce15), and
    # the game is the same (docs/research/2026-12-05-speed-hotspots.md).
    lines = ["display = classic", f"changing_rules = {rules}", "faster_days = on", "sound = off"]
    if database:                               # a leg with a database never falls back to the base data
        database = rrc.database_folder(database)
        cdr.copy_data(database, os.path.join(user, "Databases", os.path.basename(database)))
        lines.append("database = folder:" + os.path.basename(database))
    else:
        lines.append("database = " + option)   # 3.9.68, or 3.9.60 / 3.9.65 (RECOMP_DATA_DIR names the data)
    with open(os.path.join(user, "settings.txt"), "w") as f:
        f.write("\n".join(lines) + "\n")


def read_database(o, work, result):
    """The result of a leg; stops when the leg has a database and the game fell back to its own Data."""
    if o["database"]:
        rrc.no_fallback(os.path.join(work, "stderr.txt"), o["database"])
    return result


def new_game_leg(o, work, save_days):
    user, home, shots = folders(work)
    settings(user, o["rules"], o["database"], o.get("option", "3.9.68"))
    steps = rrc.league_steps(o["nations"], o["extra"])
    extra = {"RECOMP_START_SEASON": str(o["start"])}
    test_extra = [e for e in o["extra"] if e in rrc.ENV_EXTRA]     # Spain and Portugal: a test switch, no click
    if test_extra:
        extra["RECOMP_TEST_EXTRA"] = ",".join(test_extra)
    if save_days:
        extra["RECOMP_SAVE_AFTER_DAYS"] = str(save_days)
    env = leg_env(o["program"], o["game"], user, home, shots, steps, o["last"], os.path.join(work, "report.tsv"), extra)
    return read_database(o, work, play([o["program"], "--game", o["game"], "-seed", str(o["seed"])], env,
                                       os.path.join(work, "stderr.txt"), o["timeout"]))


SHAPES = ".shapes"   # the shape notes of a save (season_shape_save): the format-row check of a loaded leg needs them


def copy_save(src, dst, move=False):
    """Copies (or moves) a save and its shape notes file <save>.shapes, if it has one. Without the notes a leg that
    loads the save reports no piece that a set-up noted before the save, and its format rows fail (season_shape.h)."""
    (shutil.move if move else shutil.copyfile)(src, dst)
    if os.path.exists(src + SHAPES):
        (shutil.move if move else shutil.copyfile)(src + SHAPES, dst + SHAPES)
    elif os.path.exists(dst + SHAPES):
        os.remove(dst + SHAPES)


def load_leg(o, work, save, save_days, name="soak.sav"):
    import fixtures
    user, home, shots = folders(work)
    settings(user, o["rules"], o["database"], o.get("option", "3.9.68"))
    copy_save(save, os.path.join(user, name))
    # The save was made on holiday, so the loaded game goes on by itself and shows no first news to wait for.
    load = smoke_run.without_intro_click(fixtures.LOAD_STEPS)
    steps = [x for x in load if x != "wait first-news"] + [f"{o['timeout'] * 1000} quit"]
    extra = {"RECOMP_SAVE_AFTER_DAYS": str(save_days)} if save_days else {}
    env = leg_env(o["program"], o["game"], user, home, shots, steps, o["last"], os.path.join(work, "report.tsv"), extra)
    return read_database(o, work, play([o["program"], "--game", o["game"], "-seed", str(o["seed"])], env,
                                       os.path.join(work, "stderr.txt"), o["timeout"]))


def prune(work, season, every):
    """--checkpoints: the leg in work saved in July of season, and the next leg has passed. Its loaded copy goes,
    and its save too unless every divides season."""
    names = ["soak.sav"] + ([smoke_run.SAVE_NAME] if season % every else [])
    for name in names:
        path = os.path.join(work, "user", name)
        if os.path.exists(path):
            os.remove(path)


def main(argv):
    if len(argv) < 3 or "--keep" not in argv:
        print(__doc__)
        return 2
    nations = arg(argv, "--nations", "all")
    o = {"program": os.path.abspath(argv[1]), "game": os.path.abspath(argv[2]), "keep": os.path.abspath(arg(argv, "--keep")),
         "start": int(arg(argv, "--start", 2001)), "last": int(arg(argv, "--last", 2027)),
         "seed": int(arg(argv, "--seed", 1)), "nations": nations.split(","),
         "database": os.path.abspath(arg(argv, "--database")) if "--database" in argv else None,
         "rules": arg(argv, "--changing-rules", "on"), "days": int(arg(argv, "--leg-days", 365)),
         "timeout": int(arg(argv, "--timeout", 14400)),
         "extra": [e for e in arg(argv, "--extra", "").split(",") if e],
         "checkpoints": int(arg(argv, "--checkpoints", 0))}
    for i, a in enumerate(argv):
        if a == "--env" and i + 1 < len(argv) and "=" in argv[i + 1]:
            name, value = argv[i + 1].split("=", 1)
            LEG_ENV[name] = value
    if o["last"] < o["start"]:
        print("soak_run.py: --last is before --start")
        return 2
    os.makedirs(o["keep"], exist_ok=True)
    summary = os.path.join(o["keep"], "soak.tsv")
    with open(summary, "w") as f:
        f.write("leg\tseason\tresult\tseconds\tbox\n")
    fails, save = [], None
    for leg in range(o["last"] - o["start"] + 1):
        season = o["start"] + leg
        work = os.path.join(o["keep"], f"leg{leg:02d}")
        if os.path.exists(work):
            print(f"soak_run.py: {work} exists; use a new --keep folder")
            return 2
        save_days = o["days"] if season < o["last"] else 0
        wait_for_room()
        if leg == 0:
            code, took, box = new_game_leg(o, work, save_days)
        else:
            code, took, box = load_leg(o, work, save, save_days)
        saved = os.path.join(work, "user", smoke_run.SAVE_NAME)
        result = "ok"
        net = first_net(os.path.join(work, "stderr.txt"))
        if box:
            result = "box"
        elif net:
            result, box = "net", net
        elif code != 0:
            result = f"code {code}"
        elif save_days and not os.path.exists(saved):
            result = "no save"
        with open(summary, "a") as f:
            f.write(f"{leg}\t{season}/{(season + 1) % 100:02d}\t{result}\t{took:.0f}\t{box or ''}\n")
        print(f"leg {leg} ({season}/{(season + 1) % 100:02d}): {result} after {took:.0f} s{': ' + box if box else ''}",
              flush=True)
        if result != "ok":
            fails.append(f"leg {leg} ({season}/{(season + 1) % 100:02d}): {result} ({work})")
            break
        if o["checkpoints"] and leg and season < o["last"]:
            prune(os.path.join(o["keep"], f"leg{leg - 1:02d}"), season, o["checkpoints"])
        save = saved
    if not fails:
        seasons, _ = rrc.read_report(os.path.join(o["keep"], f"leg{o['last'] - o['start']:02d}", "report.tsv"))
        if not seasons or seasons[-1]["season"] != o["last"] or seasons[-1]["phase"] != "end":
            fails.append(f"the last leg's report does not end with the end of {o['last']}/{(o['last'] + 1) % 100:02d}")
    # Every division moves on from one season to the next (rules_report_check.league_stalls, O278), all legs.
    reports = [os.path.join(o["keep"], f"leg{n:02d}", "report.tsv") for n in range(o["last"] - o["start"] + 1)]
    comps = [c for r in reports if os.path.exists(r) for c in rrc.read_report(r)[1]]
    fails += [f"league stall: {line}" for line in rrc.league_stalls(comps)]
    for f in fails:
        print(f"FAIL  {f}")
    print("PASS" if not fails else f"FAILED: {len(fails)}")
    return 1 if fails else 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))
