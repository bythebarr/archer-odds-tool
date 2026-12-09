"""Schedule-strength variants against v5 as shipped (docs/cbb-sos-metrics-study.md).

Rows from scripts/cbb-sos-study.ts, one file per variant. v5 is rebuilt as cbb-plays-backtest.py does it: the
margin from the spread ratings x 0.91 (conference) / 1.18 (non-conference, |margin| >= 10); the total from the
plain ratings plus 6/(6+n) x 40% of last season's read. Only games every file has, with a close and an open.

For each variant and season: mean miss against the final (and its paired difference from the base, with a
standard error), against the close and against DraftKings' open, and the best-play tiers' records at the open.

  python3 scripts/cbb-sos-study.py <cache>/summary base.json variant.json [...]
"""
import json, os, sys
import numpy as np

summaries, files = sys.argv[1], sys.argv[2:]
SEASONS = ("2025", "2026")


def opening(event_id):
    p = os.path.join(summaries, event_id[5:] + ".json")
    if not os.path.exists(p):
        return None, None
    pc = (json.load(open(p)).get("pickcenter") or [{}])[0]
    try:
        spread = -float(pc["pointSpread"]["away"]["open"]["line"])
    except (KeyError, TypeError, ValueError):
        spread = None
    try:
        total = float(pc["total"]["over"]["open"]["line"].lstrip("ou"))
    except (KeyError, TypeError, ValueError, AttributeError):
        total = None
    return spread, total


def v5(r):
    n = min(r["games"]["away"], r["games"]["home"])
    m = r["spread"]
    m *= 1 if r["conf"] is None else 0.91 if r["conf"] else (1.18 if abs(m) >= 10 else 1)
    p, pr = r["proj"], r["prior"]
    t = p["total"] + (6 / (6 + n) * 0.4 * (pr["total"] - p["total"]) if pr else 0)
    return m, t


data = {f: {r["id"] + r["season"]: r for r in json.load(open(f)) if r["season"] in SEASONS and r["closeMargin"] is not None} for f in files}
keys = sorted(set.intersection(*(set(d) for d in data.values())))
opens = {}
for k in keys:
    opens[k] = opening(data[files[0]][k]["id"])
keys = [k for k in keys if opens[k][0] is not None]
print(f"games with a close and an opening spread, in every file: {len(keys)}")

TIERS = [("neutral6", "spread", 6, 1e9, True), ("spread6", "spread", 6, 1e9, False), ("spread4", "spread", 4, 6, False), ("total6", "total", 6, 1e9, False)]
base = files[0]
bm = {k: v5(data[base][k]) for k in keys}
for f in files:
    name = os.path.basename(f).removesuffix(".json")
    print(f"\n== {name}")
    for s in SEASONS:
        ks = [k for k in keys if data[f][k]["season"] == s]
        R = [data[f][k] for k in ks]
        M = np.array([v5(r) for r in R])
        fin = np.array([[r["margin"], r["total"]] for r in R], float)
        cl = np.array([[r["closeMargin"], np.nan if r["closeTotal"] is None else r["closeTotal"]] for r in R], float)
        op = np.array([[opens[k][0], np.nan if opens[k][1] is None else opens[k][1]] for k in ks], float)
        B = np.array([bm[k] for k in ks])
        e = np.abs(M - fin)
        d = e - np.abs(B - fin)
        line = []
        for j, lab in ((0, "spread"), (1, "total")):
            ok = ~np.isnan(d[:, j])
            line.append(f"{lab}: final {np.nanmean(e[:, j]):.3f} (vs base {np.mean(d[ok, j]):+.3f} ± {np.std(d[ok, j]) / np.sqrt(ok.sum()):.3f}), close {np.nanmean(np.abs(M[:, j] - cl[:, j])):.3f}, open {np.nanmean(np.abs(M[:, j] - op[:, j])):.3f}")
        print(f"  {s} ({len(ks)}): " + " | ".join(line))
    # Tiers at the open, both seasons.
    rec = {t[0]: [0, 0] for t in TIERS}
    sea = {t[0]: {s: [0, 0] for s in SEASONS} for t in TIERS}
    for k in keys:
        r = data[f][k]
        m, t = v5(r)
        for kind, model, o, actual in (("spread", m, opens[k][0], r["margin"]), ("total", t, opens[k][1], r["total"])):
            if o is None:
                continue
            gap = abs(model - o)
            tier = next((n for n, kk, lo, hi, neu in TIERS if kk == kind and lo <= gap < hi and (not neu or r["neutral"])), None)
            x = np.sign(actual - o) * np.sign(model - o)
            if tier and x != 0:
                rec[tier][0 if x > 0 else 1] += 1
                sea[tier][r["season"]][0 if x > 0 else 1] += 1
    print("  tiers at the open: " + " | ".join(f"{n} {w}-{l} {w / max(1, w + l):.1%} ({' / '.join(f'{a}-{b}' for a, b in sea[n].values())})" for n, (w, l) in rec.items()))
