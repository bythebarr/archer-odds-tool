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

  python3 scripts/cbb-plays-backtest.py rows.json <cache>/summary [spread-rows.json]

v6 (the default since 2026-12-09): pass the rows from scripts/cbb-sos-study.ts as both files; the margin is the
shipped read's (fourFactorsRead with the prior, the conference flag and the spread ratings: v5 plus 3-point luck).

v5: pass spread-rows.json, the same study run
with CBB_TEAM_PRIOR=3,1 (each team's ratings pulled toward its own last season,
ratings.ts SPREAD_TEAM_PRIOR). The margin then comes from those rows with no
second blend of last season; the total stays on rows.json. Without it, v4.
"""
import json, os, sys
from statistics import NormalDist
import numpy as np

# --raw: keep the opening spreads that contradict their own moneyline (the records shipped before 2026-12-09).
CHECK = "--raw" not in sys.argv
args = [a for a in sys.argv[1:] if a != "--raw"]
rows_path, summaries = args[0], args[1]
spread_rows = {r["id"] + r["season"]: r for r in json.load(open(args[2]))} if len(args) > 2 else None
SEASONS = {"2025": "2025-26", "2026": "2026-27"}


def american_prob(x):
    return 100 / (x + 100) if x > 0 else -x / (-x + 100)


def check_spread(away_spread, ml_away, ml_home):
    """src/lib/cbb/lineIntegrity.ts checkSpread: the spread against the moneyline quoted with it."""
    if away_spread is None or ml_away is None or ml_home is None or abs(ml_away) < 100 or abs(ml_home) < 100:
        return "unchecked"
    a, h = american_prob(ml_away), american_prob(ml_home)
    p = a / (a + h)
    s = -away_spread
    ml_fav, sp_fav = np.sign(p - 0.5), np.sign(s)
    if ml_fav == 0 or sp_fav == 0 or ml_fav == sp_fav:
        return "ok"
    m = 11.4 * NormalDist().inv_cdf(p)
    return "contradicted" if abs(-s - m) + 2 <= abs(s - m) else "mismatch"


def price(x):
    try:
        x = str(x).strip()
        return 100.0 if x.upper() == "EVEN" else float(x)
    except (TypeError, ValueError):
        return None


CHECKS = {}


def opening(event_id):
    """DraftKings' opening spread (as an away margin) and total. A spread that contradicts the opening
    moneyline (CHECK) is None: excluded, not flipped; the cached summary is left as it is. Totals are kept."""
    p = os.path.join(summaries, event_id[5:] + ".json")
    if not os.path.exists(p):
        return None, None
    pc = (json.load(open(p)).get("pickcenter") or [{}])[0]
    try:
        away_line = float(pc["pointSpread"]["away"]["open"]["line"])
        spread = -away_line  # as an away margin
    except (KeyError, TypeError, ValueError):
        away_line = spread = None
    try:
        total = float(pc["total"]["over"]["open"]["line"].lstrip("ou"))
    except (KeyError, TypeError, ValueError, AttributeError):
        total = None
    ml = pc.get("moneyline") or {}
    q = lambda side: price(((ml.get(side) or {}).get("open") or {}).get("odds"))
    c = check_spread(away_line, q("away"), q("home"))
    CHECKS[event_id] = c
    if c == "contradicted" and CHECK:
        spread = None
    return spread, total


def v4(r):
    n = min(r["games"]["away"], r["games"]["home"])
    p, pr = r["proj"], r["prior"]
    m = p["margin"] + (3 / (3 + n) * (pr["margin"] - p["margin"]) if pr else 0)
    t = p["total"] + (6 / (6 + n) * 0.4 * (pr["total"] - p["total"]) if pr else 0)
    if spread_rows is not None:
        sr = spread_rows[r["id"] + r["season"]]
        # v6: rows from scripts/cbb-sos-study.ts carry the shipped read's margin (scale and 3-point luck in it).
        if "v6" in sr:
            return sr["v6"]["margin"], t
        m = sr["proj"]["margin"]
    # v5: non-conference x1.18 only on projected blowouts (fourFactors.ts NON_CONFERENCE_MIN); v4 scaled every one.
    nc = 1.18 if (spread_rows is None or abs(m) >= 10) else 1
    return m * (1 if r["conf"] is None else 0.91 if r["conf"] else nc), t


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

from collections import Counter
print("opening spread vs its moneyline:", dict(Counter(CHECKS[r["id"]] for r in rows if r["id"] in CHECKS)), "(contradicted excluded)" if CHECK else "(--raw: all kept)")
print(f"games with an opening spread: {len(mae['v4'])}; mean miss: open {np.mean(mae['open']):.3f}, close {np.mean(mae['close']):.3f}, v4 {np.mean(mae['v4']):.3f}")
for k, kind, lo, hi, neu in TIERS:
    o = out[k]
    w, l, p = o["open"]
    cw, cl_, cp = o["close"]
    print(f"{k:9} open {w}-{l}-{p} {w / (w + l):.1%} roi {(w * 100 / 110 - l) / (w + l):+.1%} | close {cw}-{cl_}-{cp} {cw / (cw + cl_):.1%} | moved toward v4 {o['moved'][0]}/{o['moved'][1]} | "
          + "  ".join(f"{SEASONS[s]} {a}-{b}" for s, (a, b) in o["seasons"].items()))

# ---- Confidence (src/lib/cbb/leans.ts CONFIDENCE): v4's side at the opening line, by distance from it; neutral sites apart from 4 points up.
BINS = [("spread", 6, 1e9, True), ("spread", 4, 6, True), ("spread", 6, 1e9, None), ("spread", 4, 6, None), ("spread", 3, 4, None), ("spread", 2, 3, None), ("spread", 1, 2, None), ("spread", 0, 1, None),
        ("total", 6, 1e9, None), ("total", 4, 6, None), ("total", 2, 4, None), ("total", 0, 2, None)]
cal = {b: [0, 0] for b in BINS}
# Does winning the four-factor matchups add anything at the same distance? Spread, 2+ points off: by battles won by v4's side.
bat = {}
for r in rows:
    om, ot = opening(r["id"])
    m, t = v4(r)
    for kind, model, op, actual in (("spread", m, om, r["margin"]), ("total", t, ot, r["total"])):
        if op is None:
            continue
        gap = abs(model - op)
        side = np.sign(model - op)
        x = np.sign(actual - op) * side
        if x == 0 or side == 0:
            continue
        b = next(b for b in BINS if b[0] == kind and b[1] <= gap < b[2] and (b[3] is None or r["neutral"]))
        cal[b][0 if x > 0 else 1] += 1
        if kind == "spread" and gap >= 2 and "battles" in r:
            won = r["battles"]["away"] if side > 0 else r["battles"]["home"]
            edge_backs = (r["battles"]["edge"] > 0) == (side > 0)
            for key in (f"won {'6-8' if won >= 6 else '4-5' if won >= 4 else '0-3'}", f"weighted edge {'backs' if edge_backs else 'against'}"):
                for g in (("2-4" if gap < 4 else "4+"),):
                    k = (key, g)
                    bat.setdefault(k, [0, 0])[0 if x > 0 else 1] += 1
print("\nconfidence bins (at the open, both seasons):")
for b, (w, l) in cal.items():
    print(f"  {b[0]:6} {b[1]}-{'' if b[2] > 1e8 else b[2]} {'neutral' if b[3] else 'all':7} {w}-{l} {w / max(1, w + l):.1%}")
print("\nfour-factor matchups at the same distance (spread, at the open):")
for k in sorted(bat):
    w, l = bat[k]
    print(f"  {k[1]:4} {k[0]:24} {w}-{l} {w / max(1, w + l):.1%}")

# ---- First half (src/lib/cbb/plays.ts H1_PLAY_TIERS, leans.ts H1_CONFIDENCE). No free feed posts first-half
# lines, so the line is a proxy: the full-game line x the D1 first-half share (53.5% of the margin, 46.8% of
# the total, audit.ts), graded on the first-half score. Tiers and bins use the full-game distance from the line
# (the first-half distance is the same times the share).
MS, TS = 0.535, 0.468
H1_TIERS = [("neutral6", "spread", 6, 1e9, True), ("spread6", "spread", 6, 1e9, False), ("spread4", "spread", 4, 6, False), ("total6", "total", 6, 1e9, False), ("total4", "total", 4, 6, False)]
h1 = {t[0]: {"open": [0, 0, 0], "close": [0, 0, 0], "seasons": {s: [0, 0] for s in SEASONS}} for t in H1_TIERS}
h1cal = {b: [0, 0] for b in BINS}
for r in rows:
    if r.get("h1Margin") is None:
        continue
    om, ot = opening(r["id"])
    m, t = v4(r)
    for kind, model, op, cl, actual, share in (("spread", m, om, r["closeMargin"], r["h1Margin"], MS), ("total", t, ot, r["closeTotal"], r["h1Total"], TS)):
        if op is None or cl is None:
            continue
        gap = abs(model - op)
        side = np.sign(model - op)
        if side == 0:
            continue
        x = np.sign(actual - op * share) * side
        if x != 0:
            b = next(b for b in BINS if b[0] == kind and b[1] <= gap < b[2] and (b[3] is None or r["neutral"]))
            h1cal[b][0 if x > 0 else 1] += 1
        tier = next((k for k, kk, lo, hi, neu in H1_TIERS if kk == kind and lo <= gap < hi and (not neu or r["neutral"])), None)
        if not tier:
            continue
        o = h1[tier]
        for key, line in (("open", op * share), ("close", cl * share)):
            y = np.sign(actual - line) * side
            o[key][0 if y > 0 else 1 if y < 0 else 2] += 1
            if key == "open" and y != 0:
                o["seasons"][r["season"]][0 if y > 0 else 1] += 1
print("\nfirst half, against the proxy (full-game line x share), first-half score:")
for k, *_ in H1_TIERS:
    o = h1[k]
    w, l, p = o["open"]
    cw, cl_, cp = o["close"]
    print(f"  {k:9} open {w}-{l}-{p} {w / max(1, w + l):.1%} | close {cw}-{cl_}-{cp} {cw / max(1, cw + cl_):.1%} | " + "  ".join(f"{SEASONS[s]} {a}-{b}" for s, (a, b) in o["seasons"].items()))
print("first-half confidence bins (full-game distance from the open):")
for b, (w, l) in h1cal.items():
    print(f"  {b[0]:6} {b[1]}-{'' if b[2] > 1e8 else b[2]} {'neutral' if b[3] else 'all':7} {w}-{l} {w / max(1, w + l):.1%}")
