#!/usr/bin/env python3
"""Rules of the game in play (the owner's decision of 14 December 2026; web/features.js 'rules-this-game').

Usage:
    python3 tests/smoke/rules_this_game_run.py <cm0102_recomp> <game folder> [--dir <fixtures folder>]

start.sav (tests/fixtures, a game with every rule option off, so its save has no bosman_rules.dat): the side bar's Game
Options, Bosman Edition Options, the Rules tab (options_screen.c: x 435..535), a dump of the box, Close, then the
holiday; the runtime saves 2 game days after the load. RECOMP_TEST_RULE_GAME=manage_any_team=on asks, at the first
wait of the loaded game, what Yes in the box's confirm does (web_options.c). Two runs:
- open (RECOMP_TEST_RULES_THIS_GAME=1, as the page opens it for a Club Legend): the Rules tab offers the six rules of
  this game, the rule is set, and the save carries it in bosman_rules.dat, though start.sav had no such part.
- locked (RECOMP_TEST_RULES_THIS_GAME=0, early access for someone else): the tab shows the game's values fixed, as
  before, nothing is set, and the save has no bosman_rules.dat.
"""
import os
import subprocess
import sys
import tempfile

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import smoke_run  # noqa: E402

FIXTURES = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "fixtures", "fixtures.py")
HOLIDAY = [s for s in smoke_run.STEPS[smoke_run.STEPS.index("wait first-news") + 1:] if "dump" not in s and "quit" not in s]
STEPS = smoke_run.OPTIONS_OPEN + ["1000 click 485 155",       # the Rules tab
                                  "3000 dump {d}/rules.bmp"] + smoke_run.OPTIONS_CLOSE + HOLIDAY
MANAGE_ANY_TEAM = 52        # its id in rules_list.h: the byte at +8 + id of the part


def run(program, game, work, extra, open_):
    out = os.path.join(work, "open" if open_ else "locked")
    path = os.path.join(work, "rules.steps")
    with open(path, "w") as f:
        f.write("\n".join(STEPS) + "\n")
    env = dict(os.environ, RECOMP_TEST_RULES_THIS_GAME="1" if open_ else "0",
               RECOMP_TEST_RULE_GAME="manage_any_team=on")
    r = subprocess.run([sys.executable, FIXTURES, "play", program, game, "start.sav", path, out, "--days", "2", *extra],
                       env=env, capture_output=True, text=True)
    log_path = os.path.join(out, "stderr.txt")
    log = open(log_path, errors="replace").read() if os.path.exists(log_path) else ""
    save = os.path.join(out, smoke_run.SAVE_NAME)
    parts = smoke_run.save_files(save) if os.path.exists(save) else None    # decoded, as the game reads them
    return r.returncode, log, parts


def main(argv):
    if len(argv) < 3:
        print(__doc__)
        return 2
    program, game = os.path.abspath(argv[1]), os.path.abspath(argv[2])
    with tempfile.TemporaryDirectory(prefix="cm0102-rules-game-") as work:
        code_o, log_o, parts_o = run(program, game, work, argv[3:], True)
        code_l, log_l, parts_l = run(program, game, work, argv[3:], False)
    rules_o = parts_o.get("bosman_rules.dat") if parts_o else None
    checks = [
        ("both runs end with a save", code_o == 0 and code_l == 0 and parts_o is not None and parts_l is not None,
         f"codes {code_o}, {code_l}"),
        ("both runs built the Rules tab", "options box built, tab 5" in log_o and "options box built, tab 5" in log_l, ""),
        ("open: the tab offers the six rules of this game", "rules of this game: 6 can change" in log_o, ""),
        ("open: the rule is set for this game", "rule option manage_any_team = on for this game" in log_o, ""),
        ("open: the save carries it in bosman_rules.dat",
         rules_o is not None and len(rules_o[0]) > 8 + MANAGE_ANY_TEAM and rules_o[0][8 + MANAGE_ANY_TEAM] == 1, ""),
        ("locked: the tab shows the game's values fixed", "rules of this game: fixed" in log_l
         and "can change" not in log_l, ""),
        ("locked: nothing is set, the save has no rules part", "for this game taken" not in log_l
         and parts_l is not None and "bosman_rules.dat" not in parts_l, ""),
    ]
    ok = True
    for what, good, detail in checks:
        print(f"{'ok  ' if good else 'FAIL'} {what}{': ' + detail if detail else ''}")
        ok &= good
    print("rules of this game: all ok" if ok else "rules of this game: FAILED")
    return 0 if ok else 1


if __name__ == "__main__":
    sys.exit(main(sys.argv))
