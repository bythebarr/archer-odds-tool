"""Metrics scan against the opening line (docs/cbb-sos-metrics-study.md).

Rows from scripts/cbb-sos-study.ts with CBB_METRICS=1: each team's box-score profile from its games before the
day, offense and allowed, adjusted for its opponents. For each metric, two matchup features, oriented so
positive favors the away team (margin) or a higher score (total):

  edge   (away offense + home allowed) - (home offense + away allowed): the matchup in that stat
  clash  (away offense - league) x (home allowed - league) - the mirror: a style meeting a weakness or a strength

plus a few named style matchups (3-point-heavy offense against a defense that allows threes, tempo clash,
turnover-prone offense against a ball-hawking defense, rebounding).

Each is checked, per season, against what the opening line missed (actual - open) and what v5 missed
(actual - v5): correlation, and the cover rate at the open when backing the side the feature favors in the
fifth of games where it is strongest. A feature that matters beyond the open has to show the same sign in both
seasons. Survivors are fit on one season and scored on the other (v5 + b x feature against the final, and v5's
plays at the open).

First half: does a team's first-half share of its points (fast or slow starters) explain the first-half score
beyond the flat share?

  python3 scripts/cbb-metrics-scan.py <cache>/summary base.json
"""
import json, os, sys
import numpy as np

summaries, path = sys.argv[1], sys.argv[2]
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
    """The shipped model: v6's margin when the rows carry it (scripts/cbb-sos-study.ts), else v5 rebuilt."""
    if "v6" in r:
        return r["v6"]["margin"], r["v6"]["total"]
    n = min(r["games"]["away"], r["games"]["home"])
    m = r["spread"]
    m *= 1 if r["conf"] is None else 0.91 if r["conf"] else (1.18 if abs(m) >= 10 else 1)
    p, pr = r["proj"], r["prior"]
    t = p["total"] + (6 / (6 + n) * 0.4 * (pr["total"] - p["total"]) if pr else 0)
    return m, t


rows = [r for r in json.load(open(path)) if r["season"] in SEASONS and "m" in r]
for r in rows:
    r["open"] = opening(r["id"])
rows = [r for r in rows if r["open"][0] is not None]
for r in rows:  # JSON carries a missing metric (NaN) as null.
    for side in r["m"].values():
        for end in side.values():
            for k, v in end.items():
                end[k] = np.nan if v is None else v
KEYS = list(rows[0]["m"]["away"]["off"].keys())
lg = {k: np.nanmean([r["m"][s][e][k] for r in rows for s in ("away", "home") for e in ("off",)]) for k in KEYS}
lgd = {k: np.nanmean([r["m"][s][e][k] for r in rows for s in ("away", "home") for e in ("def",)]) for k in KEYS}


def g(r, side, end, k):
    return r["m"][side][end][k]


feats = {}  # name -> (kind, fn)
for k in KEYS:
    feats[f"{k} edge"] = ("spread", lambda r, k=k: (g(r, "away", "off", k) + g(r, "home", "def", k)) - (g(r, "home", "off", k) + g(r, "away", "def", k)))
    feats[f"{k} clash"] = ("spread", lambda r, k=k: (g(r, "away", "off", k) - lg[k]) * (g(r, "home", "def", k) - lgd[k]) - (g(r, "home", "off", k) - lg[k]) * (g(r, "away", "def", k) - lgd[k]))
    feats[f"{k} sum"] = ("total", lambda r, k=k: g(r, "away", "off", k) + g(r, "home", "def", k) + g(r, "home", "off", k) + g(r, "away", "def", k))
R = lambda r, s, k: r["r"][s][k]
feats["3PA-heavy offense vs 3PA-allowing defense"] = ("spread", lambda r: (g(r, "away", "off", "tpaRate") - lg["tpaRate"]) * (g(r, "home", "def", "tpaRate") - lgd["tpaRate"]) * g(r, "away", "off", "tpPct") / 100 - (g(r, "home", "off", "tpaRate") - lg["tpaRate"]) * (g(r, "away", "def", "tpaRate") - lgd["tpaRate"]) * g(r, "home", "off", "tpPct") / 100)
feats["turnover-prone offense vs ball-hawk defense"] = ("spread", lambda r: (R(r, "home", "tov") - 18) * (R(r, "away", "tovD") - 18) - (R(r, "away", "tov") - 18) * (R(r, "home", "tovD") - 18))
feats["offensive rebounding vs weak defensive rebounding"] = ("spread", lambda r: (R(r, "away", "orb") - 30) * (R(r, "home", "drb") - 30) - (R(r, "home", "orb") - 30) * (R(r, "away", "drb") - 30))
feats["tempo clash (|tempo gap|, favorite's side)"] = ("spread", lambda r: abs(R(r, "away", "t") - R(r, "home", "t")) * np.sign(v5(r)[0]))
feats["faster team's side"] = ("spread", lambda r: R(r, "away", "t") - R(r, "home", "t"))
feats["tempo clash (total)"] = ("total", lambda r: abs(R(r, "away", "t") - R(r, "home", "t")))
feats["depth: top-5 minute share, favorite's side"] = ("spread", lambda r: (g(r, "away", "off", "top5") - g(r, "home", "off", "top5")))


def table(kind):
    out = []
    n_by = {}
    for name, (kk, fn) in feats.items():
        if kk != kind:
            continue
        res = {}
        for s in SEASONS:
            rs = [r for r in rows if r["season"] == s]
            x, yo, yv, op, act, mod = [], [], [], [], [], []
            for r in rs:
                try:
                    v = fn(r)
                except (TypeError, KeyError):
                    continue
                o = r["open"][0] if kind == "spread" else r["open"][1]
                if o is None or v is None or not np.isfinite(v):
                    continue
                a = r["margin"] if kind == "spread" else r["total"]
                m = v5(r)[0 if kind == "spread" else 1]
                x.append(v); yo.append(a - o); yv.append(a - m)
            x, yo, yv = map(np.array, (x, yo, yv))
            if len(x) < 100:
                continue
            ro = np.corrcoef(x, yo)[0, 1]
            rv = np.corrcoef(x, yv)[0, 1]
            # Strongest fifth: back the side the feature favors (or the over), at the open.
            cut = np.quantile(np.abs(x - np.median(x)), 0.8)
            sel = np.abs(x - np.median(x)) >= cut
            hit = np.sign(yo[sel]) * np.sign(x[sel] - np.median(x))
            w, l = int((hit > 0).sum()), int((hit < 0).sum())
            res[s] = (ro, rv, w, l, len(x))
        if len(res) == 2:
            out.append((name, res))
    se = {s: 2 / np.sqrt(max(r[s][4] for _, r in out)) for s in SEASONS}
    print(f"\n{kind}: r with (actual - open) and (actual - v5), each season; two standard errors ~ {se['2025']:.3f} / {se['2026']:.3f}")
    out.sort(key=lambda t: -min(abs(t[1]['2025'][0]), abs(t[1]['2026'][0])) * (np.sign(t[1]['2025'][0]) == np.sign(t[1]['2026'][0])))
    for name, res in out:
        a, b = res["2025"], res["2026"]
        flag = "*" if np.sign(a[0]) == np.sign(b[0]) and abs(a[0]) > 2 / np.sqrt(a[4]) and abs(b[0]) > 2 / np.sqrt(b[4]) else " "
        flagv = "*" if np.sign(a[1]) == np.sign(b[1]) and abs(a[1]) > 2 / np.sqrt(a[4]) and abs(b[1]) > 2 / np.sqrt(b[4]) else " "
        print(f" {flag}{flagv} {name:52} open r {a[0]:+.3f} / {b[0]:+.3f} | v5 r {a[1]:+.3f} / {b[1]:+.3f} | top fifth at open {a[2]}-{a[3]} {a[2] / max(1, a[2] + a[3]):.1%} / {b[2]}-{b[3]} {b[2] / max(1, b[2] + b[3]):.1%}")
    return out


sp = table("spread")
tt = table("total")

# ---- First half: fast and slow starters.
print("\nfirst half: does each team's first-half share of its points explain the first-half score beyond the flat share?")
for s in SEASONS:
    x, y, xt, yt = [], [], [], []
    for r in rows:
        if r["season"] != s or r.get("h1Margin") is None:
            continue
        a, h = g(r, "away", "off", "h1Share"), g(r, "home", "off", "h1Share")
        ad, hd = g(r, "away", "def", "h1Share"), g(r, "home", "def", "h1Share")
        if not all(np.isfinite(v) for v in (a, h, ad, hd)):
            continue
        m, t = v5(r)
        # Projected points each side, split by the side's own first-half share and what the opponent allows.
        pa, ph = (t + m) / 2, (t - m) / 2
        fa, fh = (a + hd) / 200, (h + ad) / 200
        x.append(pa * fa - ph * fh - 0.535 * m)
        y.append(r["h1Margin"] - 0.535 * m)
        xt.append(pa * fa + ph * fh - 0.468 * t)
        yt.append(r["h1Total"] - 0.468 * t)
    x, y, xt, yt = map(np.array, (x, y, xt, yt))
    b = np.polyfit(x, y, 1)[0]
    bt = np.polyfit(xt, yt, 1)[0]
    print(f"  {s}: {len(x)} games | margin r {np.corrcoef(x, y)[0, 1]:+.3f} (slope {b:.2f}), miss flat {np.mean(np.abs(y)):.3f} -> with splits {np.mean(np.abs(y - x)):.3f}"
          f" | total r {np.corrcoef(xt, yt)[0, 1]:+.3f} (slope {bt:.2f}), miss flat {np.mean(np.abs(yt)):.3f} -> with splits {np.mean(np.abs(yt - xt)):.3f}")
