"""Cross-market edge and pricing-efficiency audit of the shipped CBB read (v6). Research only: reads the
backtest rows and DraftKings' quoted prices, changes nothing in the app. Report: docs/cbb-market-audit.md.

  python3 scripts/cbb-market-audit-odds.py <cache>/summary odds.json      # one pass over the ESPN cache
  python3 scripts/cbb-market-audit.py rows.json odds.json out.json         # rows from scripts/cbb-sos-study.ts

Data: each row is the read from the games before that day (no look-ahead in the ratings), with v6's margin
(fourFactorsRead: prior, conference scale, 3-point luck) and the total rebuilt as cbb-plays-backtest.py does.
Prices are DraftKings' open and close from ESPN's pickcenter: moneyline, spread and total with their odds.
There are no first-half or alternate-line quotes anywhere in the cache, so those parts are outcome-only and
say so; nothing here invents a price.

Splits: 2025-26 is discovery (the normal sigma used for model probabilities is fitted on it alone), 2026-27
(through Dec 7) is the validation season. 2026-27 was visible while v5/v6 and the tiers were chosen, so it
is a weaker check than an untouched one; nothing in this script picks a threshold.

Intervals are 95% bootstrap intervals resampling slates (days), so games on one day move together.
Multiple comparisons: Benjamini-Hochberg at q = 0.10 over every priced cell with 50+ bets.
"""
import json, math, sys
from collections import defaultdict
import numpy as np

rows_path, odds_path, out_path = sys.argv[1], sys.argv[2], sys.argv[3]
SEASONS = {"2025": "2025-26", "2026": "2026-27"}
MS, TS = 0.535, 0.468  # src/lib/cbb/audit.ts FIRST_HALF_MARGIN_SHARE / FIRST_HALF_TOTAL_SHARE
RNG = np.random.default_rng(20261209)
B = 10000
MIN_N = 50
ODDS_BUCKETS = [(-1000, -501), (-500, -301), (-300, -251), (-250, -201), (-200, -176), (-175, -151), (-150, -126), (-125, -110),
                (-109, 109), (110, 129), (130, 159), (160, 199), (200, 299), (300, 499), (500, 1000)]
GAP_BINS = [(0, 1), (1, 2), (2, 3), (3, 4), (4, 6), (6, 8), (8, 10), (10, 1e9)]
PVALS = []  # (label, p) for Benjamini-Hochberg
OUT = {}


def phi(x):
    return 0.5 * (1 + math.erf(x / math.sqrt(2)))


def dec(a):
    return 1 + (a / 100 if a > 0 else 100 / -a)


def imp(a):
    return 1 / dec(a)


def bucket(a):
    if a is None:
        return None
    if -100 < a < 100:  # ESPN writes even money as +100 / -100
        a = 100
    for lo, hi in ODDS_BUCKETS:
        if lo <= a <= hi:
            return f"{lo:+d} to {hi:+d}"
    return "beyond ±1000"


def fmt_b(lo, hi):
    return f"{lo:+d} to {hi:+d}"


# ---------------------------------------------------------------- load
odds = json.load(open(odds_path))
games = []
for r in json.load(open(rows_path)):
    if r["season"] not in SEASONS:
        continue
    o = odds.get(r["id"][5:])
    if not o or not o.get("open") or o["open"].get("spA") is None:
        continue
    n = min(r["games"]["away"], r["games"]["home"])
    p, pr = r["proj"], r["prior"]
    t = p["total"] + (6 / (6 + n) * 0.4 * (pr["total"] - p["total"]) if pr else 0)
    op, cl = o["open"], o.get("close") or {}
    games.append({
        "id": r["id"], "day": r["day"], "season": r["season"], "neutral": r["neutral"], "conf": r["conf"], "n": n,
        "m": r["v6"]["margin"], "t": t, "poss": p.get("poss"),
        "margin": r["margin"], "total": r["total"], "h1m": r.get("h1Margin"), "h1t": r.get("h1Total"),
        # lines as the away margin / the total
        "om": -op["spA"], "cm": -cl["spA"] if cl.get("spA") is not None else None,
        "ot": op.get("tot"), "ct": cl.get("tot"),
        "o": op, "c": cl,
    })


def contradicts(q, line):
    """The quote's spread favourite is not its moneyline favourite (line as the away margin, 1.5+ points so a
    pick'em wobble doesn't count). True / False, or None when there is no moneyline to check against."""
    a, h = q.get("mlA"), q.get("mlH")
    if a is None or h is None or line is None or abs(line) < 1.5:
        return None if (a is None or h is None) else False
    return (imp(a) > imp(h)) != (line > 0)


for g in games:
    g["bad_open"] = contradicts(g["o"], g["om"])
    g["bad_close"] = contradicts(g["c"], g["cm"])
RAW = games
# Every analysis below uses clean openers only: an opening spread whose favourite contradicts the opening
# moneyline is a feed error (see the data-quality section), and it is knowable at the open, so dropping it adds
# no look-ahead. A contradicted close is dropped from the closing-line work the same way.
games = [g for g in RAW if not g["bad_open"]]
for g in games:
    if g["bad_close"]:
        g["cm"] = None
print(f"games with a DraftKings opening spread: {len(RAW)}", {SEASONS[s]: sum(g['season'] == s for g in RAW) for s in SEASONS},
      f"; contradicted openers dropped: {sum(bool(g['bad_open']) for g in RAW)}; clean: {len(games)}")

disc = [g for g in games if g["season"] == "2025"]
SIG_M = float(np.std([g["margin"] - g["m"] for g in disc]))
SIG_T = float(np.std([g["total"] - g["t"] for g in disc if g["total"] is not None]))
# context sigma for the normalized gap: by the fewer games played of the two teams (discovery season only)
NB = [(0, 4), (4, 9), (9, 16), (16, 99)]
SIG_CTX = {}
for lo, hi in NB:
    xs = [g for g in disc if lo <= g["n"] < hi]
    SIG_CTX[("m", lo)] = float(np.std([g["margin"] - g["m"] for g in xs]))
    SIG_CTX[("t", lo)] = float(np.std([g["total"] - g["t"] for g in xs]))


def sig_ctx(kind, n):
    lo = next(l for l, h in NB if l <= n < h)
    return SIG_CTX[(kind, lo)]


OUT["sigma"] = {"margin": SIG_M, "total": SIG_T, "context": {f"{k[0]} n>={k[1]}": v for k, v in SIG_CTX.items()}}
print(f"sigma (fitted on 2025-26): margin {SIG_M:.2f}, total {SIG_T:.2f}")


# ---------------------------------------------------------------- stats
def summarize(bets, priced=True, label=None, test=True):
    """bets: dicts with day, season, res (1 win / 0 loss / None push), price (American, or None), nv (no-vig prob of
    the side, or None), mp (model prob, or None), clv (or None). Returns a row dict."""
    n = len(bets)
    if n == 0:
        return {"n": 0}
    w = sum(b["res"] == 1 for b in bets)
    l = sum(b["res"] == 0 for b in bets)
    pu = n - w - l
    dec_ = [b for b in bets if b["res"] is not None]
    row = {"n": n, "w": w, "l": l, "p": pu, "hit": w / max(1, w + l)}
    by_day = defaultdict(lambda: [0.0, 0.0, 0, 0])  # profit and stakes (priced bets only), wins, decided (all bets)
    for b in bets:
        d = by_day[b["day"]]
        has_price = priced and b.get("price") is not None
        if has_price:
            d[1] += 1  # a push is a stake returned: 0 profit, 1 stake
        if b["res"] is None:
            continue
        if has_price:
            d[0] += (dec(b["price"]) - 1) if b["res"] == 1 else -1
        d[2] += b["res"]
        d[3] += 1
    days = list(by_day.values())
    arr = np.array(days)
    idx = RNG.integers(0, len(days), size=(B, len(days)))
    sw, sd = arr[idx, 2].sum(1), arr[idx, 3].sum(1)
    hits = sw / np.maximum(sd, 1)
    row["hit_ci"] = [float(np.quantile(hits, 0.025)), float(np.quantile(hits, 0.975))]
    # ROI over the priced bets (W-L above counts every bet); skipped when under 90% of the cell has a quote
    if priced and sum(b.get("price") is not None for b in bets) >= 0.9 * n:
        prof, st = arr[:, 0].sum(), arr[:, 1].sum()
        row["roi"] = prof / st
        rois = arr[idx, 0].sum(1) / arr[idx, 1].sum(1)
        row["roi_ci"] = [float(np.quantile(rois, 0.025)), float(np.quantile(rois, 0.975))]
        row["p_roi"] = float((rois <= 0).mean())  # one-sided: ROI > 0
        row["imp"] = float(np.mean([imp(b["price"]) for b in dec_ if b.get("price") is not None]))
        if test and label and n >= MIN_N:
            PVALS.append((label, row["p_roi"]))
    nv = [b for b in dec_ if b.get("nv") is not None]
    if nv:
        row["nv"] = float(np.mean([b["nv"] for b in nv]))
        row["a_minus_e"] = float(sum(b["res"] - b["nv"] for b in nv))
    mp = [b for b in dec_ if b.get("mp") is not None]
    if mp:
        row["mp"] = float(np.mean([b["mp"] for b in mp]))
        row["cal_err"] = row["mp"] - sum(b["res"] for b in mp) / len(mp)
    clv = [b["clv"] for b in bets if b.get("clv") is not None]
    if clv:
        row["clv"] = float(np.mean(clv))
        row["clv_pos"] = float(np.mean([c > 0 for c in clv]))
    for s, name in SEASONS.items():
        sb = [b for b in bets if b["season"] == s and b["res"] is not None]
        if sb:
            sw_ = sum(b["res"] for b in sb)
            row[name] = [sw_, len(sb) - sw_]
            sp = [b for b in bets if b["season"] == s and b.get("price") is not None]
            if priced and len(sp) >= 0.9 * len([b for b in bets if b["season"] == s]):
                # pushes stay in as returned stakes, as in the overall ROI
                row[name + " roi"] = sum(0 if b["res"] is None else (dec(b["price"]) - 1) if b["res"] else -1 for b in sp) / len(sp)
    return row


def pct(x, d=1):
    return "–" if x is None else f"{x * 100:.{d}f}%"


def line(name, r, cols=("n", "wlp", "hit", "imp", "nv", "ae", "roi", "clv", "seasons", "cal")):
    if r.get("n", 0) == 0:
        return f"| {name} | 0 |" + " |" * (len(cols) - 1)
    out = []
    for c in cols:
        if c == "n":
            out.append(str(r["n"]))
        elif c == "wlp":
            out.append(f"{r['w']}–{r['l']}–{r['p']}")
        elif c == "hit":
            out.append(f"{pct(r['hit'])} ({pct(r['hit_ci'][0], 0)}–{pct(r['hit_ci'][1], 0)})")
        elif c == "imp":
            out.append(pct(r.get("imp")))
        elif c == "nv":
            out.append(pct(r.get("nv")))
        elif c == "ae":
            out.append("–" if "a_minus_e" not in r else f"{r['a_minus_e']:+.1f}")
        elif c == "roi":
            out.append("–" if "roi" not in r else f"{r['roi'] * 100:+.1f}% ({r['roi_ci'][0] * 100:+.0f} to {r['roi_ci'][1] * 100:+.0f})")
        elif c == "clv":
            out.append("–" if "clv" not in r else f"{r['clv']:+.3f}")
        elif c == "seasons":
            out.append(" / ".join(
                (f"{r[n_][0]}–{r[n_][1]}" + (f" ({r[n_ + ' roi'] * 100:+.0f}%)" if n_ + " roi" in r else "")) if n_ in r else "–"
                for n_ in SEASONS.values()))
        elif c == "cal":
            out.append("–" if "cal_err" not in r else f"{r['cal_err'] * 100:+.1f} pts")
    flag = " ⚠ n<50" if r["n"] < MIN_N else ""
    return f"| {name}{flag} | " + " | ".join(out) + " |"


HDR = ("| Cell | Bets | W–L–P | Hit (95% CI) | Avg implied | Avg no-vig | Actual − expected wins | ROI at quoted price (95% CI) | CLV | 2025-26 / 2026-27 | Calibration (model − actual) |\n"
       "|---|---|---|---|---|---|---|---|---|---|---|")
REPORT = []


def section(title):
    REPORT.append(f"\n## {title}\n")


def table(rows, hdr=HDR):
    REPORT.append(hdr)
    REPORT.extend(rows)
    REPORT.append("")


def say(s):
    REPORT.append(s)


# ---------------------------------------------------------------- bet builders
def nv2(a, b):
    if a is None or b is None:
        return None, None
    x, y = imp(a), imp(b)
    return x / (x + y), y / (x + y)


def res(x):
    return None if x == 0 else int(x > 0)


def ml_bet(g, when="open", min_edge=0.0):
    """ARCHR's moneyline side: the side whose model win probability beats the no-vig price."""
    q, qc = g["o"], g["c"]
    if q.get("mlA") is None or q.get("mlH") is None:
        return None
    pa = phi(g["m"] / SIG_M)
    na, nh = nv2(q["mlA"], q["mlH"])
    ca, ch = nv2(qc.get("mlA"), qc.get("mlH"))
    ea, eh = pa - na, (1 - pa) - nh
    if max(ea, eh) <= min_edge:
        return None
    away = ea > eh
    return {"day": g["day"], "season": g["season"], "res": int((g["margin"] > 0) == away),
            "price": q["mlA"] if away else q["mlH"], "nv": na if away else nh, "mp": pa if away else 1 - pa,
            "clv": None if ca is None else ((ca - na) if away else (ch - nh)), "away": away,
            "edge": max(ea, eh), "g": g}


def spread_bet(g, line_key="om", price_when="open", shift=0.0, side=None):
    L = g[line_key]
    if L is None:
        return None
    s = side if side is not None else np.sign(g["m"] - L)
    if s == 0:
        return None
    q = g["o"] if price_when == "open" else g["c"]
    price = (q.get("spAo") if s > 0 else q.get("spHo")) if shift == 0 else None
    na, nh = nv2(q.get("spAo"), q.get("spHo"))
    # a side at the line moved `shift` points in its favour (positive = bought protection)
    x = (g["margin"] - L) * s + shift
    clv = None if g["cm"] is None else (g["cm"] - g["om"]) * s
    return {"day": g["day"], "season": g["season"], "res": res(x), "price": price,
            "nv": None if na is None or shift else (na if s > 0 else nh), "mp": phi(((g["m"] - L) * s + shift) / SIG_M),
            "clv": clv, "side": s, "gap": abs(g["m"] - L), "g": g}


def total_bet(g, line_key="ot", price_when="open", shift=0.0):
    L = g[line_key]
    if L is None or g["total"] is None:
        return None
    s = np.sign(g["t"] - L)
    if s == 0:
        return None
    q = g["o"] if price_when == "open" else g["c"]
    price = (q.get("ovo") if s > 0 else q.get("uno")) if shift == 0 else None
    no, nu = nv2(q.get("ovo"), q.get("uno"))
    x = (g["total"] - L) * s + shift
    clv = None if g["ct"] is None or g["ot"] is None else (g["ct"] - g["ot"]) * s
    return {"day": g["day"], "season": g["season"], "res": res(x), "price": price,
            "nv": None if no is None or shift else (no if s > 0 else nu), "mp": phi(((g["t"] - L) * s + shift) / SIG_T),
            "clv": clv, "side": s, "gap": abs(g["t"] - L), "g": g}


def h1_spread_bet(g):
    if g["h1m"] is None:
        return None
    L = g["om"] * MS
    s = np.sign(g["m"] * MS - L)
    if s == 0:
        return None
    return {"day": g["day"], "season": g["season"], "res": res((g["h1m"] - L) * s), "price": None,
            "mp": None, "clv": None, "side": s, "gap": abs(g["m"] - g["om"]), "g": g}


def h1_total_bet(g):
    if g["h1t"] is None or g["ot"] is None:
        return None
    L = g["ot"] * TS
    s = np.sign(g["t"] * TS - L)
    if s == 0:
        return None
    return {"day": g["day"], "season": g["season"], "res": res((g["h1t"] - L) * s), "price": None,
            "mp": None, "clv": None, "side": s, "gap": abs(g["t"] - g["ot"]), "g": g}


def h1_ml_pick(g):
    if g["h1m"] is None or g["m"] == 0:
        return None
    away = g["m"] > 0
    return {"day": g["day"], "season": g["season"], "res": None if g["h1m"] == 0 else int((g["h1m"] > 0) == away),
            "price": None, "g": g}


def vs_line_bias(xs):
    """How much of the model's disagreement showed up in the result: mean(actual - line) / mean(model - line), both
    signed toward the model's side. 1 = the gap was right on average, 0 = no information, <0 = wrong way."""
    a = np.mean([(b["g"]["margin"] - b["g"]["om"]) * b["side"] for b in xs])
    m = np.mean([(b["g"]["m"] - b["g"]["om"]) * b["side"] for b in xs])
    return a / m if m else float("nan")


ALL_ML = [b for g in games if (b := ml_bet(g))]
ALL_SP = [b for g in games if (b := spread_bet(g))]
ALL_TO = [b for g in games if (b := total_bet(g))]
ALL_H1S = [b for g in games if (b := h1_spread_bet(g))]
ALL_H1T = [b for g in games if (b := h1_total_bet(g))]
ALL_H1ML = [b for g in games if (b := h1_ml_pick(g))]

# ================================================================ 0. predictive accuracy vs the market (price-free)
section("0. Accuracy against the market, before any bet is placed")
acc = []
for s, name in list(SEASONS.items()) + [(None, "both")]:
    gs = [g for g in games if s is None or g["season"] == s]
    mm = np.mean([abs(g["margin"] - g["m"]) for g in gs])
    mo = np.mean([abs(g["margin"] - g["om"]) for g in gs])
    mc = np.mean([abs(g["margin"] - g["cm"]) for g in gs if g["cm"] is not None])
    gt = [g for g in gs if g["ot"] is not None and g["total"] is not None]
    tm = np.mean([abs(g["total"] - g["t"]) for g in gt])
    to = np.mean([abs(g["total"] - g["ot"]) for g in gt])
    tc = np.mean([abs(g["total"] - g["ct"]) for g in gt if g["ct"] is not None])
    g1 = [g for g in gs if g["h1m"] is not None]
    hm = np.mean([abs(g["h1m"] - g["m"] * MS) for g in g1])
    ho = np.mean([abs(g["h1m"] - g["om"] * MS) for g in g1])
    g1t = [g for g in gt if g["h1t"] is not None]
    htm = np.mean([abs(g["h1t"] - g["t"] * TS) for g in g1t])
    hto = np.mean([abs(g["h1t"] - g["ot"] * TS) for g in g1t])
    # moneyline: Brier and log loss, model vs no-vig open and close
    gl = [g for g in gs if g["o"].get("mlA") is not None and g["o"].get("mlH") is not None and g["c"].get("mlA") is not None]
    y = np.array([g["margin"] > 0 for g in gl], float)
    pm = np.array([phi(g["m"] / SIG_M) for g in gl])
    po = np.array([nv2(g["o"]["mlA"], g["o"]["mlH"])[0] for g in gl])
    pc = np.array([nv2(g["c"]["mlA"], g["c"]["mlH"])[0] for g in gl])
    br = lambda p: float(np.mean((p - y) ** 2))
    ll = lambda p: float(-np.mean(y * np.log(np.clip(p, 1e-6, 1)) + (1 - y) * np.log(np.clip(1 - p, 1e-6, 1))))
    acc.append(f"| {name} | {len(gs)} | {mm:.3f} / {mo:.3f} / {mc:.3f} | {tm:.3f} / {to:.3f} / {tc:.3f} | {hm:.3f} / {ho:.3f} | {htm:.3f} / {hto:.3f} | "
               f"{len(gl)}: {br(pm):.4f} / {br(po):.4f} / {br(pc):.4f} | {ll(pm):.4f} / {ll(po):.4f} / {ll(pc):.4f} |")
    OUT.setdefault("accuracy", {})[name] = {"margin": [mm, mo, mc], "total": [tm, to, tc], "h1margin": [hm, ho], "h1total": [htm, hto],
                                            "ml_brier": [br(pm), br(po), br(pc)], "ml_logloss": [ll(pm), ll(po), ll(pc)], "ml_n": len(gl)}
table(acc, "| Season | Games | Margin miss: v6 / DK open / DK close | Total miss: v6 / open / close | 1H margin miss: v6×share / open×share | 1H total miss: v6×share / open×share | Moneyline Brier: model / no-vig open / no-vig close | Log loss: model / open / close |\n|---|---|---|---|---|---|---|---|")

# ================================================================ 0b. data quality
section("0b. Data quality: contradicted opening spreads")
nb = sum(bool(g["bad_open"]) for g in RAW)
nn = sum(bool(g["bad_open"]) for g in RAW if g["neutral"])
nneu = sum(g["neutral"] for g in RAW)
unk = sum(g["bad_open"] is None for g in RAW)
say(f"{nb} of {len(RAW)} opening spreads name a different favourite from the opening moneyline at 1.5+ points ({nn} of {nneu} neutral-site games, "
    f"{nb - nn} of {len(RAW) - nneu} others); {unk} have no opening moneyline to check. In those games the opening moneyline agrees with the close, "
    "so the opening spread is the outlier: the sign is flipped or the teams are swapped in the feed, and it is not a number anyone could bet. "
    "They are dropped from everything below. The tiers, as the backtest grades them, with and without them:\n")
rws = []
dqo = {}
for key, lo, hi, neu in (("neutral6", 6, 1e9, True), ("spread6", 6, 1e9, False), ("spread4", 4, 6, None)):
    for name, gs in (("all openers (as shipped)", RAW), ("contradicted openers only", [g for g in RAW if g["bad_open"]]), ("clean openers", [g for g in RAW if not g["bad_open"]])):
        xs = []
        for g in gs:
            gap = abs(g["m"] - g["om"])
            if not (lo <= gap < hi):
                continue
            if neu is True and not g["neutral"]:
                continue
            if neu is False and g["neutral"]:
                continue
            b = spread_bet(g)
            if b:
                xs.append(b)
        r = summarize(xs, test=False)
        dqo[f"{key} {name}"] = r
        rws.append(line(f"{key}: {name}", r))
# first half, the neutral tier
for name, gs in (("all openers (as shipped)", RAW), ("clean openers", [g for g in RAW if not g["bad_open"]])):
    xs = [b for g in gs if g["neutral"] and abs(g["m"] - g["om"]) >= 6 and (b := h1_spread_bet(g))]
    r = summarize(xs, priced=False, test=False)
    dqo[f"h1neutral6 {name}"] = r
    rws.append(line(f"h1neutral6: {name}", r, cols=("n", "wlp", "hit", "imp", "nv", "ae", "roi", "clv", "seasons", "cal")))
table(rws)
jump_t = sum(1 for g in games if g["ot"] is not None and g["ct"] is not None and abs(g["ct"] - g["ot"]) >= 10)
say(f"Totals: {jump_t} clean games moved 10+ points open to close; no contradiction test exists for totals, so they stay in.\n")
OUT["data_quality"] = {"contradicted": nb, "neutral": nn, "unchecked": unk, "tiers": dqo, "total_jump10": jump_t}

# ================================================================ 1-2. market × odds
section("1–2. Market by odds bucket (ARCHR's side, at DraftKings' opening price)")
say("Every game gives one bet per market: the side ARCHR's number favours against the opening line (spreads, totals) or the side whose model win probability beats the no-vig opening price (moneylines). Odds bucket = the price of the side taken.\n")
mk = {}
for mname, bets in (("FG moneyline", ALL_ML), ("FG spread", ALL_SP), ("FG total", ALL_TO)):
    rws = [line(f"**{mname}, all**", (r := summarize(bets, label=f"{mname} all")))]
    mk[mname] = {"all": r}
    for lo, hi in ODDS_BUCKETS:
        xs = [b for b in bets if b["price"] is not None and bucket(b["price"]) == fmt_b(lo, hi)]
        if xs:
            r = summarize(xs, label=f"{mname} {fmt_b(lo, hi)}")
            mk[mname][fmt_b(lo, hi)] = r
            rws.append(line(f"{mname} {fmt_b(lo, hi)}", r))
    xs = [b for b in bets if b["price"] is not None and bucket(b["price"]) == "beyond ±1000"]
    if xs:
        rws.append(line(f"{mname} beyond ±1000", summarize(xs, label=f"{mname} beyond")))
    table(rws)
OUT["market_odds"] = mk

section("1b. Splits: favourite / underdog, over / under, home / away / neutral")
rws = []
spl = {}
def add(name, xs):
    r = summarize(xs, label=name)
    spl[name] = r
    rws.append(line(name, r))
add("FG ML: favourite (price < 0)", [b for b in ALL_ML if b["price"] < 0])
add("FG ML: underdog (price > 0)", [b for b in ALL_ML if b["price"] > 0])
add("FG ML: home side", [b for b in ALL_ML if not b["away"] and not b["g"]["neutral"]])
add("FG ML: away side", [b for b in ALL_ML if b["away"] and not b["g"]["neutral"]])
add("FG ML: neutral site", [b for b in ALL_ML if b["g"]["neutral"]])
fav = lambda b: (b["g"]["om"] > 0) == (b["side"] > 0)  # the side taken is the market favourite
add("FG spread: favourite", [b for b in ALL_SP if b["g"]["om"] != 0 and fav(b)])
add("FG spread: underdog", [b for b in ALL_SP if b["g"]["om"] != 0 and not fav(b)])
add("FG spread: home side", [b for b in ALL_SP if b["side"] < 0 and not b["g"]["neutral"]])
add("FG spread: away side", [b for b in ALL_SP if b["side"] > 0 and not b["g"]["neutral"]])
add("FG spread: neutral site", [b for b in ALL_SP if b["g"]["neutral"]])
add("FG total: over", [b for b in ALL_TO if b["side"] > 0])
add("FG total: under", [b for b in ALL_TO if b["side"] < 0])
add("FG total: neutral site", [b for b in ALL_TO if b["g"]["neutral"]])
table(rws)
OUT["splits"] = spl

section("1c. First-half markets and alternates: no quoted prices exist")
say("ESPN carries no first-half or alternate-line prices, so these rows are graded outcomes only, against the same proxy the app uses (the full-game opening line × 53.5% of the margin / 46.8% of the total). The proxy is not a line any book posted, so none of this is an executable ROI. −110 needs 52.4%; that is a reference, not a quote.\n")
H1HDR = "| Cell | Bets | W–L–P | Hit (95% CI) | 2025-26 / 2026-27 |\n|---|---|---|---|---|"
rws = []
h1o = {}
for name, xs in (("1H spread vs proxy, all", ALL_H1S), ("1H total vs proxy, all", ALL_H1T),
                 ("1H moneyline (who leads at half), model's FG winner", ALL_H1ML)):
    r = summarize(xs, priced=False)
    h1o[name] = r
    rws.append(line(name, r, cols=("n", "wlp", "hit", "seasons")))
fgw = summarize([{"day": g["day"], "season": g["season"], "res": int((g["margin"] > 0) == (g["m"] > 0))} for g in games if g["m"] != 0], priced=False)
rws.append(line("FG moneyline, model's winner (same games, for comparison)", fgw, cols=("n", "wlp", "hit", "seasons")))
mkt_w = summarize([{"day": g["day"], "season": g["season"], "res": int((g["margin"] > 0) == (g["om"] > 0))} for g in games if g["om"] != 0], priced=False)
rws.append(line("FG moneyline, the market favourite (baseline)", mkt_w, cols=("n", "wlp", "hit", "seasons")))
h1mkt = summarize([{"day": g["day"], "season": g["season"], "res": None if g["h1m"] == 0 else int((g["h1m"] > 0) == (g["om"] > 0))} for g in games if g["om"] != 0 and g["h1m"] is not None], priced=False)
rws.append(line("1H leader, the market favourite (baseline)", h1mkt, cols=("n", "wlp", "hit", "seasons")))
agree = [g for g in games if g["m"] != 0 and g["om"] != 0 and (g["m"] > 0) != (g["om"] > 0)]
h1dis = summarize([{"day": g["day"], "season": g["season"], "res": None if g["h1m"] == 0 else int((g["h1m"] > 0) == (g["m"] > 0))} for g in agree if g["h1m"] is not None], priced=False)
rws.append(line("1H leader where model and market disagree on the winner: model's side", h1dis, cols=("n", "wlp", "hit", "seasons")))
fgdis = summarize([{"day": g["day"], "season": g["season"], "res": int((g["margin"] > 0) == (g["m"] > 0))} for g in agree], priced=False)
rws.append(line("FG winner where model and market disagree: model's side", fgdis, cols=("n", "wlp", "hit", "seasons")))
table(rws, H1HDR)
OUT["h1_outcome"] = h1o

# ---------------------------------------------------------------- the -117 / +127 question
section("2b. Is a price near −117 or +127 different once the model's edge is held fixed?")
say("Moneyline bets, by the model's edge over the no-vig price. Each cell: actual − expected wins per 100 bets (expected = no-vig open probability) and ROI at the quoted price.\n")
EB = [(0, 0.03), (0.03, 0.06), (0.06, 0.10), (0.10, 1)]
PB = [("−125 to −110 (≈ −117)", -125, -110), ("+110 to +129 (≈ +127)", 110, 129), ("−109 to +109", -109, 109),
      ("−175 to −126", -175, -126), ("+130 to +199", 130, 199)]
rws = []
q117 = {}
for pname, lo, hi in PB:
    cells = []
    for elo, ehi in EB:
        xs = [b for b in ALL_ML if lo <= (100 if -100 < b["price"] < 100 else b["price"]) <= hi and elo <= b["edge"] < ehi]
        if not xs:
            cells.append("–")
            continue
        ae = sum(b["res"] - b["nv"] for b in xs) / len(xs) * 100
        roi = sum((dec(b["price"]) - 1) if b["res"] else -1 for b in xs) / len(xs)
        cells.append(f"{len(xs)}: {ae:+.1f} / {roi * 100:+.1f}%")
        q117[f"{pname} edge {elo}-{ehi}"] = {"n": len(xs), "ae_per100": ae, "roi": roi}
    rws.append(f"| {pname} | " + " | ".join(cells) + " |")
# spreads: heavier juice on ARCHR's side vs lighter, same gap
for pname, lo, hi in (("Spread side priced −125 to −112", -125, -112), ("Spread side priced −111 to −109", -111, -109), ("Spread side priced −108 or better", -108, 200)):
    cells = []
    for glo, ghi in ((0, 2), (2, 4), (4, 6), (6, 99)):
        xs = [b for b in ALL_SP if b["price"] is not None and lo <= b["price"] <= hi and glo <= b["gap"] < ghi]
        if not xs:
            cells.append("–")
            continue
        dd = [b for b in xs if b["res"] is not None]
        hit = sum(b["res"] for b in dd) / max(1, len(dd))
        roi = sum((dec(b["price"]) - 1) if b["res"] else -1 for b in dd) / max(1, len(dd))
        cells.append(f"{len(xs)}: {hit * 100:.1f}% / {roi * 100:+.1f}%")
        q117[f"{pname} gap {glo}-{ghi}"] = {"n": len(xs), "hit": hit, "roi": roi}
    rws.append(f"| {pname} | " + " | ".join(cells) + " |")
table(rws, "| Price | ML edge 0–3% · spread gap 0–2 | 3–6% · 2–4 | 6–10% · 4–6 | 10%+ · 6+ |\n|---|---|---|---|---|")
OUT["q117"] = q117

# ================================================================ 3. discrepancy
section("3. Projection discrepancy (raw points and normalized)")
rws = []
dis = {}
for kind, bets in (("spread", ALL_SP), ("total", ALL_TO)):
    for lo, hi in GAP_BINS:
        xs = [b for b in bets if lo <= b["gap"] < hi]
        if not xs:
            continue
        r = summarize(xs, label=f"{kind} gap {lo}-{hi}")
        dis[f"{kind} {lo}-{hi}"] = r
        rws.append(line(f"{kind} {lo}–{'' if hi > 1e8 else hi} pts", r))
table(rws)
say("Normalized: the gap divided by the model's own historical miss for games at that stage of the season (sigma fitted on 2025-26 by the fewer games played: "
    + ", ".join(f"{k} {v:.1f}" for k, v in OUT["sigma"]["context"].items()) + ").\n")
rws = []
for kind, bets, kk in (("spread", ALL_SP, "m"), ("total", ALL_TO, "t")):
    for lo, hi in ((0, 0.1), (0.1, 0.2), (0.2, 0.3), (0.3, 0.45), (0.45, 0.6), (0.6, 9)):
        xs = [b for b in bets if lo <= b["gap"] / sig_ctx(kk, b["g"]["n"]) < hi]
        if not xs:
            continue
        r = summarize(xs, label=f"{kind} z {lo}-{hi}")
        dis[f"{kind} z {lo}-{hi}"] = r
        rws.append(line(f"{kind} z {lo}–{hi if hi < 9 else ''}", r))
table(rws)
say("What the big gaps are made of (spread, at the open). 'Captured' = mean(actual − line) ÷ mean(model − line) toward ARCHR's side: 1 means the disagreement was right on average, 0 means it carried no information.\n")
rws = []
diag = {}
for lo, hi in ((0, 2), (2, 4), (4, 6), (6, 8), (8, 10), (10, 1e9)):
    xs = [b for b in ALL_SP if lo <= b["gap"] < hi]
    if not xs:
        continue
    early = np.mean([b["g"]["n"] < 4 for b in xs])
    nonconf = np.mean([b["g"]["conf"] is False for b in xs])
    neu = np.mean([b["g"]["neutral"] for b in xs])
    big = np.mean([abs(b["g"]["om"]) >= 15 for b in xs])
    jump = np.mean([b["g"]["cm"] is not None and abs(b["g"]["cm"] - b["g"]["om"]) >= 4 for b in xs])
    toward = np.mean([b["clv"] is not None and b["clv"] > 0 for b in xs])
    cap = vs_line_bias(xs)
    diag[f"{lo}-{hi}"] = {"n": len(xs), "early": early, "nonconf": nonconf, "neutral": neu, "line15": big, "jump4": jump, "toward": toward, "captured": cap}
    rws.append(f"| {lo}–{'' if hi > 1e8 else hi} | {len(xs)} | {early:.0%} | {nonconf:.0%} | {neu:.0%} | {big:.0%} | {jump:.0%} | {toward:.0%} | {cap:.2f} |")
table(rws, "| Gap | Bets | Fewer than 4 games played | Non-conference | Neutral | Line 15+ | Line moved 4+ open→close | Close moved toward ARCHR | Captured |\n|---|---|---|---|---|---|---|---|---|")
# big-gap split by data-quality / staleness markers
rws = []
for name, f in (("gap 6+, line moved 4+ (stale or wrong opener?)", lambda b: b["g"]["cm"] is not None and abs(b["g"]["cm"] - b["g"]["om"]) >= 4),
                ("gap 6+, line moved under 4", lambda b: b["g"]["cm"] is not None and abs(b["g"]["cm"] - b["g"]["om"]) < 4),
                ("gap 6+, fewer than 4 games played", lambda b: b["g"]["n"] < 4),
                ("gap 6+, 4+ games played", lambda b: b["g"]["n"] >= 4),
                ("gap 6+, line 15+", lambda b: abs(b["g"]["om"]) >= 15),
                ("gap 6+, line under 15", lambda b: abs(b["g"]["om"]) < 15)):
    xs = [b for b in ALL_SP if b["gap"] >= 6 and f(b)]
    r = summarize(xs, label=f"spread {name}", test="moved" not in name)  # line-move splits use the close: diagnostic only
    diag[name] = r
    rws.append(line(name, r))
table(rws)
OUT["discrepancy"] = dis
OUT["gap_diag"] = diag

# ================================================================ 4. favourite / underdog scenarios
section("4. Favourite / underdog scenarios (at the open)")
say("Lines as the favourite's margin. A: same favourite, line ≤ 4.5. B: same favourite, line ≥ 10, ARCHR 4+ bigger. C: ARCHR has the other team winning. D: same favourite, ARCHR still has them winning but by 2+ less (dog covers, doesn't win). E: ARCHR 4+ closer (any). F: ARCHR 4+ more one-sided (same favourite).\n")


def scen(g):
    s, m = g["om"], g["m"]  # away margins
    if s == 0 or m == 0:
        return []
    fav_away = s > 0
    S, M = abs(s), (m if fav_away else -m)  # M: model margin for the market favourite
    out = []
    if M > 0 and S <= 4.5:
        out.append("A")
    if M > 0 and S >= 10 and M >= S + 4:
        out.append("B")
    if M < 0:
        out.append("C")
    if 0 < M <= S - 2:
        out.append("D")
    if M <= S - 4:
        out.append("E")
    if M >= S + 4:
        out.append("F")
    return out


rws = []
sc = {}
for key in "ABCDEF":
    gs = [g for g in games if key in scen(g)]
    for mname, mk_ in (("fav ML", "favml"), ("dog ML", "dogml"), ("fav spread", "favsp"), ("dog spread", "dogsp"), ("ARCHR total side", "tot")):
        xs = []
        for g in gs:
            fav_away = g["om"] > 0
            if mk_ in ("favml", "dogml"):
                a = fav_away if mk_ == "favml" else not fav_away
                q = g["o"]
                if q.get("mlA") is None or q.get("mlH") is None:
                    continue
                na, nh = nv2(q["mlA"], q["mlH"])
                ca, ch = nv2(g["c"].get("mlA"), g["c"].get("mlH"))
                xs.append({"day": g["day"], "season": g["season"], "res": int((g["margin"] > 0) == a), "price": q["mlA"] if a else q["mlH"],
                           "nv": na if a else nh, "mp": phi(g["m"] / SIG_M) if a else 1 - phi(g["m"] / SIG_M),
                           "clv": None if ca is None else ((ca - na) if a else (ch - nh))})
            elif mk_ in ("favsp", "dogsp"):
                side = (1 if fav_away else -1) * (1 if mk_ == "favsp" else -1)
                b = spread_bet(g, side=side)
                if b:
                    xs.append(b)
            else:
                b = total_bet(g)
                if b:
                    xs.append(b)
        r = summarize(xs, label=f"scenario {key} {mname}")
        sc[f"{key} {mname}"] = r
        rws.append(line(f"{key}: {mname}", r))
table(rws)
OUT["scenarios"] = sc

# ================================================================ 5. alternate lines (outcome-based)
section("5. Alternate lines: outcome-based only")
say("No alternate quotes exist in the data. For ARCHR's spread and total sides, this measures the hit rate if the line were moved k points (k > 0 = bought protection, k < 0 = laid more for plus money), next to the market baseline: the average hit rate of every side at the same move (what a fair alternate would be priced from). 'Excess' = ARCHR − baseline. If the excess shrinks as protection is bought, the books only need fair pricing for the purchase to destroy value; any extra margin on alternates makes it worse.\n")
alt = {}
rws = []
for kind, mk_bet, full in (("spread", spread_bet, "margin"), ("total", total_bet, "total")):
    for gname, gf in (("all", lambda b: True), ("gap 4+", lambda b: b["gap"] >= 4)):
        cells = []
        for k in (-6, -5, -4, -3, -2, -1, 0, 1, 2, 3, 4, 5, 6):
            mb = [b for g in games if (b := mk_bet(g, shift=k)) and gf(b) and b["res"] is not None]
            # baseline: both sides of every game at the same move
            base = []
            for g in games:
                L = g["om"] if kind == "spread" else g["ot"]
                act = g["margin"] if kind == "spread" else g["total"]
                if L is None or act is None:
                    continue
                for s in (1, -1):
                    x = (act - L) * s + k
                    if x != 0:
                        base.append(x > 0)
            hm, hb = np.mean([b["res"] for b in mb]), np.mean(base)
            alt[f"{kind} {gname} k={k}"] = {"n": len(mb), "hit": float(hm), "base": float(hb), "excess": float(hm - hb)}
            cells.append(f"{hm * 100:.1f} / {hb * 100:.1f} / {(hm - hb) * 100:+.1f}")
        rws.append(f"| {kind}, {gname} | " + " | ".join(cells) + " |")
table(rws, "| ARCHR side / baseline / excess (%) | −6 | −5 | −4 | −3 | −2 | −1 | 0 | +1 | +2 | +3 | +4 | +5 | +6 |\n|---|---|---|---|---|---|---|---|---|---|---|---|---|---|")
say("The one alternate with a real quote: the moneyline is the spread moved to zero. For ARCHR's spread side, the same games on the spread and on the moneyline, both at DraftKings' opening prices:\n")
rws = []
for gname, gf in (("all", lambda b: True), ("gap 2–4", lambda b: 2 <= b["gap"] < 4), ("gap 4+", lambda b: b["gap"] >= 4), ("gap 6+", lambda b: b["gap"] >= 6)):
    for role in ("favourite", "underdog"):
        sp, ml = [], []
        for b in ALL_SP:
            g = b["g"]
            if not gf(b) or g["om"] == 0:
                continue
            isfav = (g["om"] > 0) == (b["side"] > 0)
            if isfav != (role == "favourite"):
                continue
            q = g["o"]
            if q.get("mlA") is None or q.get("mlH") is None:
                continue
            a = b["side"] > 0
            na, nh = nv2(q["mlA"], q["mlH"])
            sp.append(b)
            ml.append({"day": g["day"], "season": g["season"], "res": int((g["margin"] > 0) == a), "price": q["mlA"] if a else q["mlH"], "nv": na if a else nh})
        r1, r2 = summarize(sp, label=f"alt spread {gname} {role}"), summarize(ml, label=f"alt ML {gname} {role}")
        alt[f"ml-vs-spread {gname} {role}"] = {"spread": r1, "ml": r2}
        rws.append(line(f"{gname}, {role}: spread", r1))
        rws.append(line(f"{gname}, {role}: moneyline (= line moved to 0)", r2))
table(rws)
OUT["alt"] = alt

# ================================================================ 6. first half vs full game
section("6. First half vs full game, same games, same side")
say("Each game's FG spread bet (at the opening line) is paired with its 1H bet (against the proxy). Pairs are the same game and the same side; the difference is the FG hit rate minus the 1H hit rate, with a slate-clustered interval. Prices: none for 1H, so this is outcome-only.\n")
pairs = []
for g in games:
    a, b = spread_bet(g), h1_spread_bet(g)
    if a and b and a["res"] is not None and b["res"] is not None:
        pairs.append((g, a, b))


def paired(ps):
    days = defaultdict(lambda: [0, 0, 0])
    for g, a, b in ps:
        d = days[g["day"]]
        d[0] += a["res"]; d[1] += b["res"]; d[2] += 1
    arr = np.array(list(days.values()), float)
    idx = RNG.integers(0, len(arr), size=(B, len(arr)))
    diff = (arr[idx, 0].sum(1) - arr[idx, 1].sum(1)) / arr[idx, 2].sum(1)
    fa, fb, n = arr[:, 0].sum(), arr[:, 1].sum(), arr[:, 2].sum()
    return int(n), fa / n, fb / n, (fa - fb) / n, float(np.quantile(diff, 0.025)), float(np.quantile(diff, 0.975))


poss_t = np.quantile([g["poss"] for g, *_ in pairs if g["poss"]], [1 / 3, 2 / 3])
str_t = np.quantile([abs(g["om"]) for g, *_ in pairs], [1 / 3, 2 / 3])
strata = [("all", lambda g, a: True)]
for lo, hi in ((0, 2), (2, 4), (4, 6), (6, 99)):
    strata.append((f"gap {lo}–{hi if hi < 99 else ''}", lambda g, a, lo=lo, hi=hi: lo <= a["gap"] < hi))
strata += [("neutral", lambda g, a: g["neutral"]), ("home/away", lambda g, a: not g["neutral"]),
           ("ARCHR on the home side", lambda g, a: not g["neutral"] and a["side"] < 0), ("ARCHR on the away side", lambda g, a: not g["neutral"] and a["side"] > 0),
           ("ARCHR on the favourite", lambda g, a: (g["om"] > 0) == (a["side"] > 0)), ("ARCHR on the underdog", lambda g, a: (g["om"] > 0) != (a["side"] > 0)),
           ("slow pace (bottom third)", lambda g, a: g["poss"] and g["poss"] < poss_t[0]), ("fast pace (top third)", lambda g, a: g["poss"] and g["poss"] >= poss_t[1]),
           ("close matchup (line in bottom third)", lambda g, a: abs(g["om"]) < str_t[0]), ("mismatch (line in top third)", lambda g, a: abs(g["om"]) >= str_t[1])]
for s, name in SEASONS.items():
    strata.append((name, lambda g, a, s=s: g["season"] == s))
rws = []
h1fg = {}
for name, f in strata:
    ps = [p for p in pairs if f(p[0], p[1])]
    if not ps:
        continue
    n, fa, fb, d, lo, hi = paired(ps)
    h1fg[name] = {"n": n, "fg": fa, "h1": fb, "diff": d, "ci": [lo, hi]}
    rws.append(f"| {name} | {n} | {fa * 100:.1f}% | {fb * 100:.1f}% | {d * 100:+.1f} ({lo * 100:+.1f} to {hi * 100:+.1f}) |")
table(rws, "| Stratum | Pairs | FG cover (open) | 1H cover (proxy) | FG − 1H (95% CI) |\n|---|---|---|---|---|")
# same comparison at the close: does the 1H edge survive the closing proxy?
rws = []
for name, f in (("all", lambda g, a: True), ("gap 4+", lambda g, a: a["gap"] >= 4), ("gap 6+ neutral", lambda g, a: a["gap"] >= 6 and g["neutral"])):
    xs = [(g, spread_bet(g, line_key="cm", side=a["side"]), None) for g, a, b in pairs if f(g, a) and g["cm"] is not None]
    fgc = [x[1]["res"] for x in xs if x[1] and x[1]["res"] is not None]
    h1c = []
    for g, a, b in pairs:
        if f(g, a) and g["cm"] is not None:
            x = (g["h1m"] - g["cm"] * MS) * a["side"]
            if x != 0:
                h1c.append(int(x > 0))
    h1fg[f"close {name}"] = {"fg": float(np.mean(fgc)), "h1": float(np.mean(h1c)), "n": len(fgc)}
    rws.append(f"| {name} | {len(fgc)} | {np.mean(fgc) * 100:.1f}% | {np.mean(h1c) * 100:.1f}% |")
table(rws, "| Same side, graded at the close | Bets | FG cover (close) | 1H cover (close × share) |\n|---|---|---|---|")
# correlation of FG and 1H results
both = [(a["res"], b["res"]) for g, a, b in pairs]
corr = float(np.corrcoef(np.array(both, float).T)[0, 1])
h1fg["corr"] = corr
say(f"Correlation between a game's FG and 1H result on the same side: {corr:.2f}. The two are largely the same bet, not independent evidence.\n")
OUT["h1_vs_fg"] = h1fg

# ================================================================ 7. open vs close
section("7. Opening vs closing line")
TIERS = [("neutral6", 6, 1e9, True), ("spread6", 6, 1e9, False), ("spread4", 4, 6, False)]
oc = {}
rws = []
for key, lo, hi, neu in TIERS:
    xs = [b for b in ALL_SP if lo <= b["gap"] < hi and (not neu or b["g"]["neutral"])]
    # first-tier-wins, as the app assigns them
    if key == "spread6":
        xs = [b for b in xs if not b["g"]["neutral"]]
    if key == "spread4":
        xs = [b for b in xs if not (b["g"]["neutral"] and b["gap"] >= 6)]
    at_open = summarize(xs, label=f"tier {key} open")
    cl = [spread_bet(b["g"], line_key="cm", price_when="close", side=b["side"]) for b in xs if b["g"]["cm"] is not None]
    at_close = summarize([c for c in cl if c], label=f"tier {key} close")
    same = len(cl) == len(xs)
    oc[key] = {"open": at_open, "close": at_close, "identical_games": same}
    rws.append(line(f"{key} at the open (open price)", at_open))
    rws.append(line(f"{key} same games at the close (close price)", at_close))
    for mv, f in (("close moved toward ARCHR", lambda b: b["clv"] is not None and b["clv"] > 0), ("no move", lambda b: b["clv"] == 0),
                  ("moved against ARCHR", lambda b: b["clv"] is not None and b["clv"] < 0)):
        ys = [b for b in xs if f(b)]
        if not ys:
            continue
        r_o = summarize(ys, test=False)  # split by where the close went: diagnostic, not a decision rule
        r_c = summarize([c for b in ys if (c := spread_bet(b["g"], line_key="cm", price_when="close", side=b["side"]))], test=False)
        oc[f"{key} {mv}"] = {"open": r_o, "close": r_c}
        rws.append(line(f"  {key}, {mv}: at the open", r_o))
        rws.append(line(f"  {key}, {mv}: at the close", r_c))
table(rws)
say("Does the gap to the closing line still predict? ARCHR's side against the close, by the remaining gap, at closing prices (a decision made at the close, using only the close):\n")
ALL_SPC = [b for g in games if (b := spread_bet(g, line_key="cm", price_when="close"))]
ALL_TOC = [b for g in games if (b := total_bet(g, line_key="ct", price_when="close"))]
rws = []
for kind, bets in (("spread", ALL_SPC), ("total", ALL_TOC)):
    for lo, hi in GAP_BINS:
        xs = [b for b in bets if lo <= b["gap"] < hi]
        if xs:
            r = summarize(xs, label=f"close {kind} gap {lo}-{hi}")
            oc[f"close {kind} {lo}-{hi}"] = r
            rws.append(line(f"{kind} gap to close {lo}–{'' if hi > 1e8 else hi}", r))
    for lo, hi, neu in ((4, 1e9, True), (6, 1e9, False)):
        xs = [b for b in bets if b["gap"] >= lo and (not neu or b["g"]["neutral"])]
        if xs and kind == "spread":
            r = summarize(xs, label=f"close {kind} gap {lo}+ neutral={neu}")
            oc[f"close {kind} {lo}+ {'neutral' if neu else 'all'}"] = r
            rws.append(line(f"{kind} gap to close {lo}+{' neutral' if neu else ''}", r))
table(rws)
mvt = [b for b in ALL_SP if b["clv"] is not None and b["clv"] != 0]
oc["moved_toward_all"] = float(np.mean([b["clv"] > 0 for b in mvt]))
oc["mean_clv_points_all"] = float(np.mean([b["clv"] for b in ALL_SP if b["clv"] is not None]))
say(f"Across every game, when the spread moved, it moved toward ARCHR's side {oc['moved_toward_all']:.1%} of the time (mean {oc['mean_clv_points_all']:+.2f} points). By gap:\n")
rws = []
for lo, hi in GAP_BINS:
    xs = [b for b in ALL_SP if lo <= b["gap"] < hi and b["clv"] is not None]
    mv = [b for b in xs if b["clv"] != 0]
    full = [b for b in xs if b["clv"] >= b["gap"]]
    rws.append(f"| {lo}–{'' if hi > 1e8 else hi} | {len(xs)} | {np.mean([b['clv'] > 0 for b in mv]) * 100:.0f}% of {len(mv)} | {np.mean([b['clv'] for b in xs]):+.2f} | {len(full) / len(xs) * 100:.0f}% |")
table(rws, "| Gap at open | Bets | Moves toward ARCHR | Mean CLV (pts) | Close reached ARCHR's number |\n|---|---|---|---|---|")
OUT["open_close"] = oc

# ================================================================ 8. calibration
section("8. Confidence calibration")
say("Model cover probability = Φ((ARCHR − line) / sigma), sigma fitted on 2025-26. Calibration by predicted bucket; 2026-27 is the check.\n")
rws = []
cal = {}
for kind, bets in (("spread", ALL_SP), ("total", ALL_TO), ("moneyline (model's side)", ALL_ML)):
    for lo, hi in ((0.5, 0.53), (0.53, 0.56), (0.56, 0.6), (0.6, 0.65), (0.65, 0.75), (0.75, 1.01)):
        for s, name in SEASONS.items():
            xs = [b for b in bets if lo <= b["mp"] < hi and b["season"] == s and b["res"] is not None]
            if len(xs) < 20:
                continue
            p_ = np.mean([b["mp"] for b in xs]); h = np.mean([b["res"] for b in xs])
            cal[f"{kind} {lo}-{hi} {name}"] = {"n": len(xs), "pred": p_, "actual": h}
            rws.append(f"| {kind} | {lo:.2f}–{min(hi, 1):.2f} | {name} | {len(xs)} | {p_ * 100:.1f}% | {h * 100:.1f}% | {(p_ - h) * 100:+.1f} |")
table(rws, "| Market | Predicted | Season | Bets | Predicted | Actual | Over-confidence (pts) |\n|---|---|---|---|---|---|---|")
# the app's CONFIDENCE bins: refit on 2025-26 only, checked on 2026-27
say("The app's confidence bins (leans.ts CONFIDENCE) were set from both seasons. Rebuilt from 2025-26 alone and checked on 2026-27:\n")
CB = [("spread", 6, 1e9, True), ("spread", 4, 6, True), ("spread", 6, 1e9, None), ("spread", 4, 6, None), ("spread", 3, 4, None), ("spread", 2, 3, None),
      ("spread", 1, 2, None), ("spread", 0, 1, None), ("total", 6, 1e9, None), ("total", 4, 6, None), ("total", 2, 4, None), ("total", 0, 2, None)]
rws = []
for kind, lo, hi, neu in CB:
    bets = ALL_SP if kind == "spread" else ALL_TO
    def inb(b):
        if not (lo <= b["gap"] < hi):
            return False
        if neu:
            return b["g"]["neutral"]
        if kind == "spread" and lo >= 4:
            return not b["g"]["neutral"]
        return True
    d = [b for b in bets if inb(b) and b["season"] == "2025" and b["res"] is not None]
    v = [b for b in bets if inb(b) and b["season"] == "2026" and b["res"] is not None]
    hd, hv = np.mean([b["res"] for b in d]), np.mean([b["res"] for b in v])
    cal[f"conf {kind} {lo}-{hi} {neu}"] = {"disc_n": len(d), "disc": hd, "val_n": len(v), "val": hv}
    rws.append(f"| {kind} {lo}–{'' if hi > 1e8 else hi}{' neutral' if neu else (' non-neutral' if kind == 'spread' and lo >= 4 else '')} | {len(d)}: {hd * 100:.1f}% | {len(v)}: {hv * 100:.1f}% | {(hd - hv) * 100:+.1f} |")
table(rws, "| Bin | 2025-26 (discovery) | 2026-27 (check) | Discovery − check (pts) |\n|---|---|---|---|")
OUT["calibration"] = cal

# ================================================================ 9. aggregation
section("9. Aggregation: paper-only joint outcomes")
say("Legs: ARCHR's FG spread side at the open from different games on the same slate. Every pair (and, for gap 4+, every triple) on a slate is formed; slates are weighted by their combinations. Joint ROI uses the product of the legs' quoted opening decimal prices (how a standard multi-leg ticket pays; not a quoted same-game price). Expected = the product of the legs' no-vig probabilities. Nothing here is a selection.\n")
agg = {}
rws = []
for gname, gf in (("all games", lambda b: True), ("gap 4+", lambda b: b["gap"] >= 4), ("gap 2+", lambda b: b["gap"] >= 2)):
    by_day = defaultdict(list)
    for b in ALL_SP:
        if gf(b) and b["res"] is not None and b["price"] is not None and b["nv"] is not None:
            by_day[b["day"]].append(b)
    singles = [b for v in by_day.values() for b in v]
    w1 = np.mean([b["res"] for b in singles])
    e1 = np.mean([b["nv"] for b in singles])
    roi1 = np.mean([(dec(b["price"]) - 1) if b["res"] else -1 for b in singles])
    rws.append(f"| {gname} | 1 | {len(singles)} | {w1 * 100:.2f}% | {e1 * 100:.2f}% | {w1 / e1:.3f} | {roi1 * 100:+.1f}% | – |")
    agg[f"{gname} 1"] = {"n": len(singles), "hit": w1, "exp": e1, "roi": roi1}
    for k in ((2, 3) if gname != "all games" else (2,)):
        from itertools import combinations
        hits, exps, rois, prods, dayk = [], [], [], [], []
        for d, v in by_day.items():
            if len(v) > 40 and k == 3:
                v = v[:40]
            for c in combinations(v, k):
                h = int(all(b["res"] for b in c))
                hits.append(h)
                exps.append(np.prod([b["nv"] for b in c]))
                prods.append(np.prod([b["res"] for b in c]))
                pay = np.prod([dec(b["price"]) for b in c])
                rois.append(pay - 1 if h else -1)
                dayk.append(d)
        hits, exps, rois = np.array(hits), np.array(exps), np.array(rois)
        # slate-clustered CI on ROI
        dd = defaultdict(lambda: [0.0, 0])
        for d, r in zip(dayk, rois):
            dd[d][0] += r; dd[d][1] += 1
        arr = np.array(list(dd.values()))
        idx = RNG.integers(0, len(arr), size=(B, len(arr)))
        rr = arr[idx, 0].sum(1) / arr[idx, 1].sum(1)
        indep = w1 ** k
        agg[f"{gname} {k}"] = {"n": len(hits), "hit": float(hits.mean()), "exp": float(exps.mean()), "indep": indep, "roi": float(rois.mean()),
                               "roi_ci": [float(np.quantile(rr, 0.025)), float(np.quantile(rr, 0.975))]}
        rws.append(f"| {gname} | {k} | {len(hits)} | {hits.mean() * 100:.2f}% | {exps.mean() * 100:.2f}% | {hits.mean() / exps.mean():.3f} | {rois.mean() * 100:+.1f}% ({np.quantile(rr, 0.025) * 100:+.0f} to {np.quantile(rr, 0.975) * 100:+.0f}) | {indep * 100:.2f}% |")
table(rws, "| Legs from | Legs | Combinations | Joint hit | No-vig expected | Hit ÷ expected | ROI at product of quoted prices (95% CI) | Single-leg rate^k |\n|---|---|---|---|---|---|---|---|")
# same-game: spread + total of one game
sg = []
for g in games:
    a, b = spread_bet(g), total_bet(g)
    if a and b and a["res"] is not None and b["res"] is not None:
        sg.append((a["res"], b["res"], a["gap"], b["gap"]))
sga = np.array(sg, float)
agg["same_game"] = {"n": len(sg), "corr": float(np.corrcoef(sga[:, 0], sga[:, 1])[0, 1]), "joint": float((sga[:, 0] * sga[:, 1]).mean()),
                    "indep": float(sga[:, 0].mean() * sga[:, 1].mean())}
say(f"Same game, ARCHR's spread side + ARCHR's total side: {len(sg)} games, correlation {agg['same_game']['corr']:.3f}, joint hit {agg['same_game']['joint'] * 100:.1f}% vs {agg['same_game']['indep'] * 100:.1f}% if independent. No same-game price exists in the data, so no ROI.\n")
# drawdown: chronological, one unit per ticket, singles vs disjoint pairs vs disjoint triples (gap 4+)
dd_rows = []
legs = sorted([b for b in ALL_SP if b["gap"] >= 4 and b["res"] is not None and b["price"] is not None], key=lambda b: (b["day"], b["g"]["id"]))
for k in (1, 2, 3):
    pnl, by = [], defaultdict(list)
    for b in legs:
        by[b["day"]].append(b)
    for d in sorted(by):
        v = by[d]
        for i in range(0, len(v) - k + 1, k):
            c = v[i:i + k]
            h = all(b["res"] for b in c)
            pnl.append(np.prod([dec(b["price"]) for b in c]) - 1 if h else -1)
    cum = np.cumsum(pnl)
    mdd = float(np.max(np.maximum.accumulate(cum) - cum)) if len(cum) else 0
    agg[f"drawdown {k}"] = {"tickets": len(pnl), "roi": float(np.mean(pnl)), "sd": float(np.std(pnl)), "max_dd": mdd, "final": float(cum[-1])}
    dd_rows.append(f"| {k} | {len(pnl)} | {np.mean(pnl) * 100:+.1f}% | {np.std(pnl):.2f} | {mdd:.1f} | {cum[-1]:+.1f} |")
say("Chronological paper run, gap 4+ legs, 1 unit per ticket, legs grouped in slate order into disjoint tickets of k:\n")
table(dd_rows, "| Legs per ticket | Tickets | ROI | SD per ticket (units) | Max drawdown (units) | Final (units) |\n|---|---|---|---|---|---|")
OUT["aggregation"] = agg

# ================================================================ multiple comparisons
section("Multiple comparisons")
ps = sorted(PVALS, key=lambda x: x[1])
m_ = len(ps)
surv = []
for i, (lab, p) in enumerate(ps, 1):
    if p <= 0.10 * i / m_:
        surv = ps[:i]
say(f"{m_} priced cells with {MIN_N}+ bets were tested for ROI > 0 (one-sided, slate bootstrap). Benjamini–Hochberg at q = 0.10 keeps {len(surv)}:\n")
for lab, p in surv:
    say(f"- {lab} (p = {p:.4f})")
say("\nSmallest p-values that did not survive: " + ", ".join(f"{lab} ({p:.3f})" for lab, p in ps[len(surv):len(surv) + 8]))
OUT["bh"] = {"tested": m_, "survivors": surv, "next": ps[len(surv):len(surv) + 8]}

json.dump(OUT, open(out_path, "w"), indent=1, default=float)
open(out_path.replace(".json", ".md"), "w").write("\n".join(REPORT))
print("\n".join(REPORT))
