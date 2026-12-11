"""RPI, schedule strength and win-loss record against the opening line and v6 (docs/cbb-sos-metrics-study.md, section 6).

The NCAA's RPI is public arithmetic on results: 25% a team's win percentage (home wins x0.6, road wins x1.4,
home losses x1.4, road losses x0.6, neutral x1), 50% its opponents' win percentage (each opponent's record
without its games against the team), 25% its opponents' opponents' win percentage. The NET's results half
(the Team Value Index) is not published, so it can't be rebuilt; its other half is adjusted net efficiency,
which is v6's own base. This tests the results side.

For every scored game, each team's numbers come from Division I games before that day only. Features, away
minus home: RPI, SOS (the RPI without the team's own record: 2/3 opponents + 1/3 opponents' opponents)
and the weighted win percentage. Opening spreads that contradict their own moneyline are left out
(lineIntegrity.ts). Each is checked per season against what the opening line missed and what v6 missed (actual
- line): correlation and its standard error. With 3 features x 2 targets, a pass needs the same sign and past
2 standard errors in both seasons. A survivor is fit on one season and scored on the other: v6 + b x feature
against the final, and v6's plays 4+ off the open.

  python3 scripts/cbb-rpi-study.py <cache>/scoreboard <cache>/summary <cache>/teams.json sos/v6.json
"""
import json, os, sys
from collections import defaultdict
from datetime import datetime, timedelta
from statistics import NormalDist
import numpy as np

boards, summaries, teams_path, rows_path = sys.argv[1:5]
D1 = {t["team"]["id"] for t in json.load(open(teams_path))["sports"][0]["leagues"][0]["teams"]}


def et_day(iso):
    return (datetime.fromisoformat(iso.replace("Z", "+00:00")) - timedelta(hours=5)).strftime("%Y-%m-%d")


def season_of(day):
    y, m = int(day[:4]), int(day[5:7])
    return str(y if m >= 7 else y - 1)


# Every final Division I game: (day, season, away, home, away won, neutral).
games = {}
for f in sorted(os.listdir(boards)):
    for e in json.load(open(os.path.join(boards, f))).get("events", []):
        if e["status"]["type"]["name"] != "STATUS_FINAL":
            continue
        c = e["competitions"][0]
        t = {x["homeAway"]: x for x in c["competitors"]}
        if "home" not in t or "away" not in t:
            continue
        a, h = t["away"]["team"]["id"], t["home"]["team"]["id"]
        if a not in D1 or h not in D1:
            continue
        try:
            sa, sh = float(t["away"]["score"]), float(t["home"]["score"])
        except (KeyError, TypeError, ValueError):
            continue
        if sa == sh:
            continue
        day = et_day(e["date"])
        games[e["id"]] = (day, season_of(day), a, h, sa > sh, bool(c.get("neutralSite")))
games = sorted(games.items(), key=lambda kv: kv[1][0])
print("Division I finals:", len(games))


def rpi_tables(gs):
    """RPI, SOS and weighted win% for every team from a season's games so far."""
    rec = defaultdict(list)  # team -> [(opp, won, site)] with site 'h' / 'a' / 'n'
    for _, (_, _, a, h, aw, neu) in gs:
        rec[a].append((h, aw, "n" if neu else "a"))
        rec[h].append((a, not aw, "n" if neu else "h"))
    W = {"h": (0.6, 1.4), "a": (1.4, 0.6), "n": (1.0, 1.0)}  # (win weight, loss weight)

    def wwp(t):
        w = sum(W[s][0] for _, won, s in rec[t] if won)
        l = sum(W[s][1] for _, won, s in rec[t] if not won)
        return w / (w + l) if w + l else 0.5

    wins = {t: sum(1 for _, won, _ in g if won) for t, g in rec.items()}

    def wp_without(o, t):
        g = [x for x in rec[o] if x[0] != t]
        return sum(1 for _, won, _ in g if won) / len(g) if g else None

    owp = {}
    for t, g in rec.items():
        v = [x for x in (wp_without(o, t) for o, _, _ in g) if x is not None]
        owp[t] = float(np.mean(v)) if v else 0.5
    oowp = {t: float(np.mean([owp[o] for o, _, _ in g])) if g else 0.5 for t, g in rec.items()}
    out = {}
    for t in rec:
        w = wwp(t)
        out[t] = {"rpi": 0.25 * w + 0.5 * owp[t] + 0.25 * oowp[t], "sos": (2 * owp[t] + oowp[t]) / 3, "wwp": w, "wp": wins[t] / len(rec[t]), "n": len(rec[t])}
    return out


# Tables for each day that has a scored game, from the season's games before it.
by_id = dict(games)
rows = [r for r in json.load(open(rows_path)) if r["season"] in ("2025", "2026") and "v6" in r and r["id"][5:] in by_id]
days = sorted({r["day"] for r in rows})
tables = {}
for d in days:
    s = season_of(d)
    tables[d] = rpi_tables([g for g in games if g[1][1] == s and g[1][0] < d])
print("scored games with results:", len(rows), "days:", len(days))


def american_prob(x):
    return 100 / (x + 100) if x > 0 else -x / (-x + 100)


def price(x):
    try:
        x = str(x).strip()
        return 100.0 if x.upper() == "EVEN" else float(x)
    except (TypeError, ValueError):
        return None


def opening(eid):
    """DraftKings' opening spread as an away margin; None when it contradicts its own moneyline (lineIntegrity.ts)."""
    p = os.path.join(summaries, eid + ".json")
    if not os.path.exists(p):
        return None
    pc = (json.load(open(p)).get("pickcenter") or [{}])[0]
    try:
        away_line = float(pc["pointSpread"]["away"]["open"]["line"])
    except (KeyError, TypeError, ValueError):
        return None
    ml = pc.get("moneyline") or {}
    q = lambda side: price(((ml.get(side) or {}).get("open") or {}).get("odds"))
    ma, mh = q("away"), q("home")
    if ma is not None and mh is not None and abs(ma) >= 100 and abs(mh) >= 100:
        a, h = american_prob(ma), american_prob(mh)
        p_ = a / (a + h)
        s = -away_line  # the away team's expected margin, as in lineIntegrity.ts
        if np.sign(p_ - 0.5) != 0 and np.sign(s) != 0 and np.sign(p_ - 0.5) != np.sign(s):
            m = 11.4 * NormalDist().inv_cdf(p_)
            if abs(-s - m) + 2 <= abs(s - m):
                return None
    return -away_line


data = []
drops = defaultdict(int)
for r in rows:
    eid = r["id"][5:]
    _, s, a, h, _, _ = by_id[eid]
    T = tables[r["day"]]
    if a not in T or h not in T or T[a]["n"] < 3 or T[h]["n"] < 3:
        drops["under 3 D1 games"] += 1
        continue
    o = opening(eid)
    if o is None:
        drops["no usable opening spread"] += 1
        continue
    A, H = T[a], T[h]
    data.append({
        "season": s, "actual": r["margin"], "v6": r["v6"]["margin"], "open": o, "neutral": r["neutral"],
        "rpi": A["rpi"] - H["rpi"], "sos": A["sos"] - H["sos"], "wwp": A["wwp"] - H["wwp"],
    })
print("games with an opening spread and both teams 3+ D1 games:", len(data), "· dropped:", dict(drops))
FEATS = ["rpi", "sos", "wwp"]


def corr(x, y):
    x, y = np.asarray(x), np.asarray(y)
    r = float(np.corrcoef(x, y)[0, 1])
    return r, 1 / np.sqrt(len(x))


print("\nCorrelation with each line's miss (actual − line), r ± SE. Positive: the feature favors the side that beat the line.")
print(f"{'feature':8} {'season':7} {'n':>5} {'vs open':>16} {'vs v6':>16}")
passed = []
for f in FEATS:
    res = {}
    for s in ("2025", "2026"):
        d = [x for x in data if x["season"] == s]
        fx = [x[f] for x in d]
        ro = corr(fx, [x["actual"] - x["open"] for x in d])
        rv = corr(fx, [x["actual"] - x["v6"] for x in d])
        res[s] = (ro, rv)
        print(f"{f:8} {s:7} {len(d):5} {ro[0]:+.3f} ± {ro[1]:.3f}   {rv[0]:+.3f} ± {rv[1]:.3f}")
    for k, name in ((0, "open"), (1, "v6")):
        a, b = res["2025"][k], res["2026"][k]
        if np.sign(a[0]) == np.sign(b[0]) and abs(a[0]) > 2 * a[1] and abs(b[0]) > 2 * b[1]:
            passed.append((f, name))
print("\npasses (same sign, past 2 SE in both seasons):", passed or "none")


def plays(d, margin):
    w = l = 0
    for x, m in zip(d, margin):
        gap = m - x["open"]
        if abs(gap) < 4:
            continue
        res = np.sign((x["actual"] - x["open"]) * np.sign(gap))
        w += res > 0
        l += res < 0
    return int(w), int(l)


print("\nFit on one season, scored on the other: v6 + b × feature (b fit on v6's miss).")
for f in FEATS:
    for fit, score in (("2025", "2026"), ("2026", "2025")):
        a = [x for x in data if x["season"] == fit]
        b_ = float(np.polyfit([x[f] for x in a], [x["actual"] - x["v6"] for x in a], 1)[0])
        d = [x for x in data if x["season"] == score]
        base = [x["v6"] for x in d]
        adj = [x["v6"] + b_ * x[f] for x in d]
        mae = lambda m: float(np.mean([abs(x["actual"] - y) for x, y in zip(d, m)]))
        pb, pa = plays(d, base), plays(d, adj)
        print(f"  {f:5} fit {fit} → {score}: b {b_:+7.2f} · miss {mae(base):.3f} → {mae(adj):.3f} ({mae(adj) - mae(base):+.3f}) · plays 4+ {pb[0]}–{pb[1]} ({pb[0] / max(1, sum(pb)):.1%}) → {pa[0]}–{pa[1]} ({pa[0] / max(1, sum(pa)):.1%})")
