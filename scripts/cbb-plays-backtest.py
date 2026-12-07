"""Backtest of the best-plays tiers (src/lib/cbb/plays.ts, docs/cbb-plays.md).

Rows from scripts/cbb-transfer-study.ts (the four-factors read from the games
before each day, last season's read, games played, the conference flag, the
close and the final). DraftKings' opening lines come from the same ESPN cache
(each game summary's pickcenter). v4 is rebuilt from those parts exactly as
fourFactors.ts does it: prior weight 3/(3+n) on the margin and 6/(6+n) x 40%
on the total, then the margin x 0.91 (conference) / 1.18 (non-conference).

Each game takes the first tier it fits, judged against the opening line;
records at the open and at the close, and how often the line moved toward v4.
Prints the numbers PLAY_TIERS carries.

  python3 scripts/cbb-plays-backtest.py rows.json <cache>/summary
"""
import json, os, sys
import numpy as np

rows_path, summaries = sys.argv[1], sys.argv[2]
SEASONS = {"2025": "2025-26", "2026": "2026-27"}


def opening(event_id):
    p = os.path.join(summaries, event_id[5:] + ".json")
    if not os.path.exists(p):
        return None, None
    pc = (json.load(open(p)).get("pickcenter") or [{}])[0]
    try:
        spread = -float(pc["pointSpread"]["away"]["open"]["line"])  # as an away margin
    except (KeyError, TypeError, ValueError):
        spread = None
    try:
        total = float(pc["total"]["over"]["open"]["line"].lstrip("ou"))
    except (KeyError, TypeError, ValueError, AttributeError):
        total = None
    return spread, total


def v4(r):
    n = min(r["games"]["away"], r["games"]["home"])
    p, pr = r["proj"], r["prior"]
    m = p["margin"] + (3 / (3 + n) * (pr["margin"] - p["margin"]) if pr else 0)
    t = p["total"] + (6 / (6 + n) * 0.4 * (pr["total"] - p["total"]) if pr else 0)
    return m * (1 if r["conf"] is None else 0.91 if r["conf"] else 1.18), t


TIERS = [  # key, kind, min, max, neutral only -- the order of PLAY_TIERS
    ("neutral6", "spread", 6, 1e9, True),
    ("spread6", "spread", 6, 1e9, False),
    ("spread4", "spread", 4, 6, False),
    ("total6", "total", 6, 1e9, False),
]

rows = [r for r in json.load(open(rows_path)) if r["season"] in SEASONS and r["closeMargin"] is not None]
out = {t[0]: {"open": [0, 0, 0], "close": [0, 0, 0], "moved": [0, 0], "seasons": {s: [0, 0] for s in SEASONS}} for t in TIERS}
mae = {"open": [], "close": [], "v4": []}
for r in rows:
    om, ot = opening(r["id"])
    m, t = v4(r)
    if om is not None:
        mae["open"].append(abs(r["margin"] - om)); mae["close"].append(abs(r["margin"] - r["closeMargin"])); mae["v4"].append(abs(r["margin"] - m))
    for kind, model, op, cl, actual in (("spread", m, om, r["closeMargin"], r["margin"]), ("total", t, ot, r["closeTotal"], r["total"])):
        if op is None or cl is None:
            continue
        gap = abs(model - op)
        tier = next((k for k, kk, lo, hi, neu in TIERS if kk == kind and lo <= gap < hi and (not neu or r["neutral"])), None)
        if not tier:
            continue
        side = np.sign(model - op)
        o = out[tier]
        for key, line in (("open", op), ("close", cl)):
            x = np.sign(actual - line) * side
            o[key][0 if x > 0 else 1 if x < 0 else 2] += 1
            if key == "open" and x != 0:
                o["seasons"][r["season"]][0 if x > 0 else 1] += 1
        mv = np.sign(cl - op)
        if mv != 0:
            o["moved"][1] += 1
            o["moved"][0] += int(mv == side)

print(f"games with an opening spread: {len(mae['v4'])}; mean miss: open {np.mean(mae['open']):.3f}, close {np.mean(mae['close']):.3f}, v4 {np.mean(mae['v4']):.3f}")
for k, kind, lo, hi, neu in TIERS:
    o = out[k]
    w, l, p = o["open"]
    cw, cl_, cp = o["close"]
    print(f"{k:9} open {w}-{l}-{p} {w / (w + l):.1%} roi {(w * 100 / 110 - l) / (w + l):+.1%} | close {cw}-{cl_}-{cp} {cw / (cw + cl_):.1%} | moved toward v4 {o['moved'][0]}/{o['moved'][1]} | "
          + "  ".join(f"{SEASONS[s]} {a}-{b}" for s, (a, b) in o["seasons"].items()))
