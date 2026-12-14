#!/usr/bin/env python3
"""Squad size limit (rule option squad_size_limit, src/recomp_rt/win/squad_size.c, docs/specs/2026-12-14-squad-size-limit.md):
a human's club holds more than 50 players, they are saved and loaded, and the squad screen lists them.

Usage:
    python3 tests/smoke/squad_size_run.py <cm0102_recomp> <game folder> [--keep <folder>]

1. A new game (the steps of the smoke run, Arsenal) with squad_size_limit = 75, and one with it off (50). At the first
   news screen the test switch RECOMP_TEST_SQUAD_SIZE=70 signs free players to the human's club through
   player_regen_sign_for_club 0x7a6f10 until it holds 70, and the game is saved at once. At 75 the club holds 70 (20 in
   extra slots) and the save has the part bosman_squads.dat; at 50 the signings stop at 50 and the save has no part.
2. The save of 75 is loaded: the 20 players go back into their extra slots, and the squad screen (manager's menu,
   Squad, Filter: Include Reserves) lists every player of the club, those of the extra slots too (the log of the squad
   list, RECOMP_TEST_SQUAD_SIZE). Its picture is squad.bmp.
3. The save of 75 is loaded and the game goes on holiday for 14 days and is saved: the days run with 70 players (the
   wages, the contracts, the training), and the save still holds them. After the first match of those days the test switch
   moves the best player of the club's side into an extra slot; the next match must pick him again
   (squad_size_pick_before puts the selected and best players into the 50 slots before each team pick), which the log
   of the pick shows.
The runs take about five minutes in all.
"""
import os
import re
import shutil
import struct
import sys
import tempfile

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(HERE, "..", "fixtures"))
import fixtures  # noqa: E402
import smoke_run  # noqa: E402

WANT = 70
TRAINING = ["1000 click 45 165", "wait popup", "1000 click 148 156",   # manager's menu, Squad
            "5000 click 307 527", "7500 dump {d}/training.bmp",          # Training
            "8000 click 445 135", "10500 dump {d}/training2.bmp",        # the page button, between View and Coaches
            "11000 quit"]
CONTINUE = ["1000 click 45 165", "wait popup", "1000 click 148 156",   # manager's menu, Squad
            "5000 click 307 527",                                        # Training, on the second page
            "8000 click 45 120",                                         # Continue Game with Training on top
            "20000 quit"]
SQUAD = ["1000 click 45 165", "wait popup", "1000 click 148 156",   # manager's menu, Squad
         "5000 click 717 135", "6500 click 715 493",                   # Filter, Include Reserves (first team only before)
         "8500 dump {d}/squad.bmp", "9000 quit"]


def new_game(program, game, work, limit):
    user = os.path.join(work, f"new-{limit}", "user")
    os.makedirs(user)
    fixtures.write_settings(user, "classic", [("changing_rules", "off"), ("squad_size_limit", limit)])
    steps = [s for s in smoke_run.STEPS if "dump" not in s]
    steps = steps[:steps.index("wait first-news") + 1] + ["600000 quit"]
    r, _ = fixtures.run(program, game, "classic", user, smoke_run.scaled_steps("classic", work, steps),
                        {"RECOMP_SAVE_AFTER_DAYS": "0", "RECOMP_TEST_SQUAD_SIZE": str(WANT)}, 900)
    save = os.path.join(user, smoke_run.SAVE_NAME)
    return r, save if os.path.exists(save) else None


def load_and_play(program, game, work, save, name, steps, days=None):
    folder = os.path.join(work, name)
    os.makedirs(folder)
    shutil.copyfile(save, os.path.join(folder, "squads.sav"))
    path = os.path.join(folder, "steps.txt")
    with open(path, "w") as f:
        f.write("\n".join(steps) + "\n")
    out = os.path.join(folder, "out")
    os.environ["RECOMP_TEST_SQUAD_SIZE"] = str(WANT)     # the log lines of the extra slots (the club holds 70 already)
    fixtures.play(program, game, folder, "squads.sav", path, out, "classic", [], days)
    log_path = os.path.join(out, "stderr.txt")
    log = open(log_path, errors="replace").read() if os.path.exists(log_path) else ""
    result = os.path.join(out, smoke_run.SAVE_NAME)
    return log, out, result if os.path.exists(result) else None


def damaged_load(program, game, work, save, name, change):
    """The save with its part bosman_squads.dat changed by change(bytes) -> bytes, loaded: the log of the load."""
    sys.path.insert(0, os.path.join(HERE, "..", "..", "tools", "save"))
    import savfile  # noqa: E402
    sav = savfile.Sav(save)
    sav.write_member("bosman_squads.dat", change(sav.read_member("bosman_squads.dat")))
    user = os.path.join(work, name, "user")
    os.makedirs(user)
    sav.save(os.path.join(user, "squads.sav"))
    fixtures.write_settings(user, "classic", [])
    steps = fixtures.LOAD_STEPS[:-1] + ["9000 quit"]
    r, _ = fixtures.run(program, game, "classic", user, smoke_run.scaled_steps("classic", work, steps), {}, 600)
    return r.stderr


def part_players(save):
    """The count of players that the part bosman_squads.dat of the save lists."""
    sys.path.insert(0, os.path.join(HERE, "..", "..", "tools", "save"))
    import savfile  # noqa: E402
    part = savfile.Sav(save).read_member("bosman_squads.dat")
    clubs, = struct.unpack_from("<I", part, 8)
    at, total = 12, 0
    for _ in range(clubs):
        n, = struct.unpack_from("<I", part, at + 4)
        total, at = total + n, at + 8 + 4 * n
    return total


def club_twice(part):
    """The same size, the one club named twice: its first 10 players, then the club again with all but the last two of
    the rest (two entry heads take the place of two players)."""
    club, n = struct.unpack_from("<II", part, 12)
    ids = part[20:20 + 4 * n]
    b = n - 12
    body = struct.pack("<II", club, 10) + ids[:40] + struct.pack("<II", club, b) + ids[40:40 + 4 * b]
    return struct.pack("<III", 1, 12 + len(body), 2) + body


def other_club_too(part):
    """The same size, a player under two clubs, as a loan between two clubs with extra slots writes him (review
    C139): the club's first 10 players, then another club (id 47) with the club's first player and more of the rest."""
    club, n = struct.unpack_from("<II", part, 12)
    ids = part[20:20 + 4 * n]
    b = n - 12
    body = struct.pack("<II", club, 10) + ids[:40] + struct.pack("<II", 47, b) + ids[:4] + ids[40:40 + 4 * (b - 1)]
    return struct.pack("<III", 1, 12 + len(body), 2) + body


def staff_twice(part):
    """The same size, the club's first player in its second player's place too."""
    return part[:24] + part[20:24] + part[28:]


def test_line(log):
    m = re.search(r"squad size test: club \d+, limit (\d+), \d+ players before, \d+ signed, (\d+) now \((\d+) in extra",
                  log)
    return tuple(int(x) for x in m.groups()) if m else None


def main(argv):
    if len(argv) < 3:
        print(__doc__)
        return 2
    program, game = os.path.abspath(argv[1]), os.path.abspath(argv[2])
    keep = argv[argv.index("--keep") + 1] if "--keep" in argv else None
    checks = []
    with tempfile.TemporaryDirectory(prefix="cm0102-squad-size-") as work:
        r75, save75 = new_game(program, game, work, "75")
        r50, save50 = new_game(program, game, work, "off")
        t75, t50 = test_line(r75.stderr), test_line(r50.stderr)
        checks += [
            ("both new games are saved", bool(save75 and save50), f"codes {r75.returncode}, {r50.returncode}"),
            ("75: the club holds 70, 20 of them in extra slots", t75 == (75, WANT, WANT - 50), str(t75)),
            ("50: the signings stop at 50, no extra slot", t50 == (50, 50, 0), str(t50)),
            ("75: the save holds the part bosman_squads.dat",
             bool(save75) and "bosman_squads.dat" in smoke_run.save_parts(save75), ""),
            ("75: database_add_staff_to_club puts one more player into an extra slot, and "
             "database_remove_staff_from_club takes him out again",
             "add 1 (extra slot 20, club link 1), remove 1 (extra slot after 0, club link after 0)" in r75.stderr,
             (re.findall(r"squad size test: add .*", r75.stderr) or ["no line"])[0]),
            ("50: the signings stop at 50, so the add finds no slot",
             "add 0 (extra slot 99, club link 0), remove 0" in r50.stderr,
             (re.findall(r"squad size test: add .*", r50.stderr) or ["no line"])[0]),
            ("75: each player in an extra slot gets a free squad number above 50 (set_squad_number)",
             bool(re.search(r"squad size test: 20 of the 20 players in extra slots have a squad number \(5[1-9] to \d+, "
                            r"0 taken twice\)", r75.stderr)),
             (re.findall(r"squad size test: \d+ of the \d+ players in extra slots.*", r75.stderr) or ["no line"])[0]),
            ("75: a player of an extra slot loaned out keeps his extra slot after a tidy (review C132)",
             bool(re.search(r"loan of staff \d+ to club \d+: in the borrower's squad 1, club link to the borrower 1, "
                            r"after a tidy in his extra slot 1", r75.stderr)),
             (re.findall(r"squad size test: loan of staff .*", r75.stderr) or ["no line"])[0]),
            ("75: a player loaned in from a club where he has a number gets a number at the club (review C140)",
             bool(re.search(r"loan in of staff \d+: in an extra slot 1, number at the club [1-9]\d* ", r75.stderr)),
             (re.findall(r"squad size test: loan in of .*", r75.stderr) or ["no line"])[0]),
            ("75: a fringe youngster set up on the second page keeps his schedule and number and goes back to his extra "
             "slot (review C141)",
             bool(re.search(r"pages: staff \d+ \(age \d+\) on the first page 0, on the second 1; schedule (\d+) set to "
                            r"(\d+), now \2; number now 77; back in an extra slot 1", r75.stderr)),
             (re.findall(r"squad size test: pages: .*", r75.stderr) or ["no line"])[0]),
            ("75: Cancel on Training stores nothing set across a page turn, and Ok stores it (review C148)",
             "Cancel across a page turn stores nothing 1, Ok stores it 1" in r75.stderr,
             (re.findall(r"squad size test: pages: Cancel.*", r75.stderr) or ["no line"])[0]),
            ("50: the save has no such part",
             bool(save50) and "bosman_squads.dat" not in smoke_run.save_parts(save50), ""),
        ]
        if save75:
            log, out, _ = load_and_play(program, game, work, save75, "screen", SQUAD)
            loaded = re.search(r"squad size: club \d+ loads (\d+) players in extra slots", log)
            listed = re.findall(r"squad size: squad list of club \d+: (\d+) players \((\d+) in extra slots\)", log)
            ended = re.search(r"squad size test: loan of staff \d+ ends: in his extra slot (\d), club link back (\d)", log)
            checks += [
                ("after the load the loaned player is still in his extra slot, and end_loan gives him back to the club",
                 bool(ended) and ended.groups() == ("1", "1"), ended.group(0) if ended else "no line"),
                ("the load puts every player of the part back into the extra slots",
                 bool(loaded) and int(loaded.group(1)) == part_players(save75) >= 19,
                 f"{loaded.group(0) if loaded else 'no line'}; the part lists {part_players(save75)}"),
                ("the squad screen lists every player, those of the extra slots too (70, and one on loan in)",
                 any(int(n) >= WANT and int(x) >= 20 for n, x in listed), ", ".join("/".join(x) for x in listed)),
            ]
            if keep:
                os.makedirs(keep, exist_ok=True)
                for f in os.listdir(out):
                    if f.endswith(".bmp"):
                        shutil.copyfile(os.path.join(out, f), os.path.join(keep, f))
            log, out, _ = load_and_play(program, game, work, save75, "training", TRAINING)
            pages = re.findall(r"training list of club \d+, page (\d): (\d+) players of the second page", log)
            turned = re.findall(r"training screen of club \d+ shows page (\d)", log)
            checks += [
                ("the Training screen lists the players of the extra slots on its second page (review C141)",
                 any(p == "2" and int(n) >= 20 for p, n in pages), ", ".join("/".join(x) for x in pages) or "no line"),
                ("its button Players 1-50 / Players 51-75 turns the page", bool(turned), ", ".join(turned) or "no click"),
            ]
            if keep:
                for f in os.listdir(out):
                    if f.endswith(".bmp"):
                        shutil.copyfile(os.path.join(out, f), os.path.join(keep, f))
            log, _, _ = load_and_play(program, game, work, save75, "continue", CONTINUE)
            day = re.search(r"the day's processing starts with the 50 holding the selected and best (\d)", log)
            checks.append(("Continue with Training on its second page: the day's processing finds the selected and best "
                           "in the 50 (the reviewer's note on C148)", bool(day) and day.group(1) == "1",
                           day.group(0) if day else "no line"))
            refused = "the extra squad slots of the save"
            log = damaged_load(program, game, work, save75, "two-clubs", other_club_too)
            checks.append(("a part with one player under two clubs (a loan between two clubs with extra slots) loads "
                           "(review C139)", refused not in log and "squad size: club" in log and "loads 10 players" in log,
                           (re.findall(r"squad size: club \d+ loads.*|.*extra squad slots.*", log) or ["no line"])[0]))
            for what, change in (("a club named twice", club_twice), ("a player named twice", staff_twice)):
                log = damaged_load(program, game, work, save75, what.replace(" ", "-"), change)
                checks.append((f"a part with {what} is refused at the load (review C134)",
                               refused in log and "are damaged" in log, ""))
            holiday = smoke_run.STEPS[smoke_run.STEPS.index("wait first-news") + 1:]
            holiday = [s for s in holiday if "dump" not in s and "quit" not in s] + ["600000 quit"]
            log, _, after = load_and_play(program, game, work, save75, "holiday", holiday, days=14)
            checks += [
                ("14 days on holiday with 70 players: the game is saved", bool(after), ""),
                ("and the save still holds the extra slots",
                 bool(after) and "bosman_squads.dat" in smoke_run.save_parts(after), ""),
            ]
            moved = re.search(r"squad size test: player (\d+) of the side \(ability \d+\) moves into extra slot 0", log)
            sides = re.findall(r"team pick of club \d+: the test's player (\d+) is (in|not in) the side", log)
            checks += [
                ("after the first match the test moves the best player of its side into an extra slot", bool(moved),
                 moved.group(0) if moved else "no line"),
                ("the next match picks him into the side again (the 50 slots get him back before the pick)",
                 bool(moved) and (moved.group(1), "in") in sides, ", ".join("/".join(x) for x in sides) or "no pick line"),
            ]
            day = re.search(r"the day's processing starts with the 50 holding the selected and best (\d)", log)
            checks.append(("with the second page left in the 50, the day's processing finds the selected and best in "
                           "them again (review C148)", bool(day) and day.group(1) == "1",
                           day.group(0) if day else "no line"))
            bad = [l for l in log.splitlines() if "check failed" in l or "recomp: fatal" in l or "message box" in l]
            checks.append(("no failed check or error box in those days", not bad, "; ".join(bad[:3])))
    ok = True
    for what, good, detail in checks:
        print(f"{'ok  ' if good else 'FAIL'} {what}{': ' + detail if detail else ''}")
        ok &= good
    print("squad size: all ok" if ok else "squad size: FAILED")
    return 0 if ok else 1


if __name__ == "__main__":
    sys.exit(main(sys.argv))
