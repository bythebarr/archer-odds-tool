# Usage: python3 scripts/cbb-edge-study-audit.py <edge-rows.json from scripts/cbb-edge-study.ts>. See docs/cbb-edge-study.md.
"""The 'what does the close know' study over edge-rows.json (scripts/cbb-edge-study.ts)."""
import json, sys
import numpy as np

H1M, H1T = 0.535, 0.468
rows = json.load(open(sys.argv[1]))
S = sorted({r["season"] for r in rows})
by = {s: [r for r in rows if r["season"] == s] for s in S}
mae = lambda e: float(np.mean(np.abs(e)))
def p(*a): print(*a)

def arr(rs, f):
    return np.array([f(r) for r in rs], dtype=float)

# ---------- 1. First-half audit ----------
p("=== 1. FIRST HALF: 4F x share vs close x share (proxy) ===")
for s in S:
    for kind, share, pk, ck, ak in [("spread", H1M, "margin", "closeMargin", "h1Margin"), ("total", H1T, "total", "closeTotal", "h1Total")]:
        rs = [r for r in by[s] if r[ck] is not None and r[ak] is not None]
        ours = arr(rs, lambda r: r["proj"][pk] * share); close = arr(rs, lambda r: r[ck] * share); act = arr(rs, lambda r: r[ak])
        closer = np.mean(np.abs(act - ours) < np.abs(act - close))
        p(f"{s} 1H {kind:6} n={len(rs):5} ours {mae(act-ours):.2f}  close-proxy {mae(act-close):.2f}  ours closer {closer:.1%}  bias ours {np.mean(act-ours):+.2f} close {np.mean(act-close):+.2f}")
        # gap bands and lean side
        gap = ours - close
        for lo, hi in ([(0, .5), (.5, 1), (1, 2), (2, 3), (3, 99)] if kind == "spread" else [(0, 1), (1, 2), (2, 4), (4, 6), (6, 99)]):
            m = (np.abs(gap) >= lo) & (np.abs(gap) < hi) & (act != close)
            if m.sum() < 30: continue
            win = np.mean(np.sign(gap[m]) == np.sign((act - close)[m]))
            p(f"      gap {lo}-{hi if hi<99 else '+'}: n={m.sum():5}  our side of the proxy won {win:.1%}   ours miss {mae((act-ours)[m]):.2f} close {mae((act-close)[m]):.2f}")

# How good is a flat share? share by game size
p("\n--- is the first half a flat share of the game? (fit on the close) ---")
for s in S:
    rs = [r for r in by[s] if r["closeTotal"] is not None and r["h1Total"] is not None and r["closeMargin"] is not None]
    ct = arr(rs, lambda r: r["closeTotal"]); cm = arr(rs, lambda r: r["closeMargin"]); ht = arr(rs, lambda r: r["h1Total"]); hm = arr(rs, lambda r: r["h1Margin"])
    for lo, hi in [(0, 4), (4, 9), (9, 15), (15, 99)]:
        m = (np.abs(cm) >= lo) & (np.abs(cm) < hi)
        p(f"{s} |spread| {lo}-{hi}: n={m.sum():5}  1H total / close total {np.sum(ht[m])/np.sum(ct[m]):.3f}   1H margin / close margin {np.sum(hm[m]*cm[m])/np.sum(cm[m]**2):.3f}")

# ---------- 2. Does our disagreement with the close carry information? ----------
p("\n=== 2. BLEND TEST: actual - close = w * (ours - close); fit on one season, scored on the others ===")
def blend_rows(s, kind, half):
    pk, ck, ak = ("margin", "closeMargin", "h1Margin" if half else "margin") if kind == "spread" else ("total", "closeTotal", "h1Total" if half else "total")
    share = (H1M if kind == "spread" else H1T) if half else 1
    rs = [r for r in by[s] if r[ck] is not None and r[ak] is not None]
    return arr(rs, lambda r: r["proj"][pk] * share), arr(rs, lambda r: r[ck] * share), arr(rs, lambda r: r[ak])
for kind in ["spread", "total"]:
    for half in [False, True]:
        ws = {}
        for s in S:
            o, c, a = blend_rows(s, kind, half)
            d = o - c
            ws[s] = float(np.sum(d * (a - c)) / np.sum(d * d))
        line = f"{'1H ' if half else ''}{kind:6} w by season: " + "  ".join(f"{s}:{ws[s]:+.3f}" for s in S)
        p(line)
        for s in S:
            o, c, a = blend_rows(s, kind, half)
            w = np.mean([ws[t] for t in S if t != s])
            p(f"      {s}: close {mae(a-c):.3f}  close + {w:.2f}*(ours-close) {mae(a-(c+w*(o-c))):.3f}")

# ---------- 3. What explains the gap (close - ours)? ----------
p("\n=== 3. WHAT THE CLOSE KNOWS: the gap (close - ours) and the candidate inputs ===")
def feats(r, kind):
    g = lambda d, k: (d or {}).get(k)
    pk = "margin" if kind == "spread" else "total"
    pr = r["prior"][pk] - r["proj"][pk] if r["prior"] else None
    n = min(r["games"]["away"], r["games"]["home"])
    ra, rh = r["rest"]["away"], r["rest"]["home"]
    oa, oh = r["out"]["away"], r["out"]["home"]
    fa, fh = r["form"]["away"], r["form"]["home"]
    if kind == "spread":
        return {
            "prior gap (last season's read - ours)": pr,
            "prior gap x early (n<=8)": (pr * (n <= 8)) if pr is not None else None,
            "rest edge (away - home days)": (ra - rh) if ra is not None and rh is not None else None,
            "form (away last-5 miss - home's)": (fa["m"] - fh["m"]) if fa and fh else None,
            "lineup: home regulars' mpg out - away's (hindsight)": (oh - oa) if oa is not None and oh is not None else None,
            "neutral site": 1.0 if r["neutral"] else 0.0,
            "conference game x ours": (r["proj"]["margin"] if r["conf"] else 0.0),
        }
    return {
        "prior gap (last season's read - ours)": pr,
        "prior gap x early (n<=8)": (pr * (n <= 8)) if pr is not None else None,
        "rest (sum of days)": (ra + rh) if ra is not None and rh is not None else None,
        "form (sum of last-5 total misses)": (fa["t"] + fh["t"]) if fa and fh else None,
        "lineup: regulars' mpg out, both (hindsight)": (oa + oh) if oa is not None and oh is not None else None,
        "neutral site": 1.0 if r["neutral"] else 0.0,
        "conference game": 1.0 if r["conf"] else 0.0,
    }
for kind, pk, ck, ak in [("spread", "margin", "closeMargin", "margin"), ("total", "total", "closeTotal", "total")]:
    p(f"\n--- {kind}: r with the gap (close - ours), with our miss (actual - ours), with the close's miss (actual - close); n ---")
    names = list(feats(by[S[-1]][0], kind).keys())
    for s in S:
        rs = [r for r in by[s] if r[ck] is not None]
        gap = arr(rs, lambda r: r[ck] - r["proj"][pk]); om = arr(rs, lambda r: r[ak] - r["proj"][pk]); cmiss = arr(rs, lambda r: r[ak] - r[ck])
        p(f"  {s}: games {len(rs)}")
        for nm in names:
            x = np.array([feats(r, kind)[nm] if feats(r, kind)[nm] is not None else np.nan for r in rs], dtype=float)
            m = ~np.isnan(x)
            if m.sum() < 200 or np.std(x[m]) == 0: continue
            c = lambda y: np.corrcoef(x[m], y[m])[0, 1]
            z = c(cmiss) * np.sqrt(m.sum())
            p(f"     {nm:52} gap r {c(gap):+.3f}   our miss r {c(om):+.3f}   close's miss r {c(cmiss):+.3f} (z {z:+.1f})   n {m.sum()}")

# ---------- 4. Early season: by games played ----------
p("\n=== 4. BY GAMES PLAYED (min of the two teams): ours vs close, spread ===")
for s in S:
    rs = [r for r in by[s] if r["closeMargin"] is not None]
    for lo, hi in [(3, 5), (5, 8), (8, 12), (12, 18), (18, 99)]:
        m = [r for r in rs if lo <= min(r["games"]["away"], r["games"]["home"]) < hi]
        if len(m) < 50: continue
        o = arr(m, lambda r: r["proj"]["margin"]); c = arr(m, lambda r: r["closeMargin"]); a = arr(m, lambda r: r["margin"])
        pr = [r for r in m if r["prior"]]
        extra = ""
        if pr:
            po = arr(pr, lambda r: r["prior"]["margin"]); pa = arr(pr, lambda r: r["margin"]); poo = arr(pr, lambda r: r["proj"]["margin"])
            extra = f"   | with a prior (n {len(pr)}): ours {mae(pa-poo):.2f}  last season's read {mae(pa-po):.2f}  50/50 {mae(pa-(po+poo)/2):.2f}"
        p(f"{s} games {lo}-{hi if hi<99 else '+'}: n={len(m):5} ours {mae(a-o):.2f} close {mae(a-c):.2f} gap {mae(a-o)-mae(a-c):+.2f}{extra}")

# ---------- 5. Corrections, fit on one season and scored on another ----------
p("\n=== 5. CORRECTIONS: ours + fitted terms, fit on one season, scored on the other ===")
def design(rs, kind, k):
    pk = "margin" if kind == "spread" else "total"
    X = []
    for r in rs:
        n = min(r["games"]["away"], r["games"]["home"])
        lam = k / (k + n)
        pr = (r["prior"][pk] - r["proj"][pk]) * lam if r["prior"] else 0.0
        f = feats(r, kind)
        if kind == "spread":
            rest = f["rest edge (away - home days)"] or 0.0
            rest = float(np.clip(rest, -4, 4))
            form = f["form (away last-5 miss - home's)"] or 0.0
            X.append([pr, rest, form, f["neutral site"]])
        else:
            form = f["form (sum of last-5 total misses)"] or 0.0
            X.append([pr, form, f["conference game"]])
    return np.array(X)
for kind, pk, ak, ck in [("spread", "margin", "margin", "closeMargin"), ("total", "total", "total", "closeTotal")]:
    for k in [0, 4, 8, 16]:
        for fit, test in [("2025", "2026"), ("2026", "2025")]:
            if fit not in by or test not in by: continue
            rf = [r for r in by[fit] if r[ck] is not None]; rt = [r for r in by[test] if r[ck] is not None]
            Xf = design(rf, kind, k); yf = arr(rf, lambda r: r[ak] - r["proj"][pk])
            beta, *_ = np.linalg.lstsq(Xf, yf, rcond=None)
            Xt = design(rt, kind, k); ot = arr(rt, lambda r: r["proj"][pk]); at = arr(rt, lambda r: r[ak]); ct = arr(rt, lambda r: r[ck])
            p(f"{kind:6} prior k={k:2} fit {fit} -> {test}: ours {mae(at-ot):.3f} corrected {mae(at-(ot+Xt@beta)):.3f} close {mae(at-ct):.3f}   beta {np.round(beta,3).tolist()}")
