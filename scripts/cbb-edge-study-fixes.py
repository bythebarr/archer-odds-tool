# Usage: python3 scripts/cbb-edge-study-fixes.py <edge-rows.json from scripts/cbb-edge-study.ts>. See docs/cbb-edge-study.md.
"""Follow-ups: calibration, conference shrink, neutral totals, shrunk prior, 1H shares, lineups, blend. Fit on one season, scored on the other."""
import json, sys
import numpy as np

H1M, H1T = 0.535, 0.468
rows = [r for r in json.load(open(sys.argv[1])) if r["closeMargin"] is not None and r["closeTotal"] is not None]
S = ["2025", "2026"]
by = {s: [r for r in rows if r["season"] == s] for s in S}
mae = lambda e: float(np.mean(np.abs(e)))
A = lambda rs, f: np.array([f(r) for r in rs], dtype=float)
def other(s): return "2026" if s == "2025" else "2025"
def side(pred, close, act):
    d = pred - close; m = (np.abs(d) > 1e-9) & (np.abs(act - close) > 1e-9)
    return float(np.mean(np.sign(d[m]) == np.sign((act - close)[m]))), int(m.sum())
def p(*a): print(*a)

p("=== A. calibration: slope of actual on ours (1 = right size); conference vs not ===")
for s in S:
    for lab, f in [("all", lambda r: True), ("conference", lambda r: r["conf"]), ("non-conference", lambda r: not r["conf"])]:
        rs = [r for r in by[s] if f(r)]
        o = A(rs, lambda r: r["proj"]["margin"]); a = A(rs, lambda r: r["margin"]); c = A(rs, lambda r: r["closeMargin"])
        so = np.sum(o * a) / np.sum(o * o); sc = np.sum(c * a) / np.sum(c * c)
        p(f"{s} {lab:15} n={len(rs):5}  slope ours {so:.3f}   slope close {sc:.3f}   mean |ours| {np.mean(np.abs(o)):.2f} |close| {np.mean(np.abs(c)):.2f}")

p("\n=== B. shrink our margin (separately conference / non-conference), fit on one season, scored on the other ===")
def fit_shrink(rs):
    out = {}
    for conf in [True, False]:
        q = [r for r in rs if bool(r["conf"]) == conf]
        o = A(q, lambda r: r["proj"]["margin"]); a = A(q, lambda r: r["margin"])
        out[conf] = float(np.sum(o * a) / np.sum(o * o))
    return out
for s in S:
    k = fit_shrink(by[other(s)])
    rs = by[s]
    o = A(rs, lambda r: r["proj"]["margin"]); a = A(rs, lambda r: r["margin"]); c = A(rs, lambda r: r["closeMargin"])
    adj = A(rs, lambda r: r["proj"]["margin"] * k[bool(r["conf"])])
    so, n = side(o, c, a); sa, _ = side(adj, c, a)
    p(f"{s}: slopes fit on {other(s)} conf {k[True]:.3f} non {k[False]:.3f}   ours {mae(a-o):.3f} -> {mae(a-adj):.3f}  close {mae(a-c):.3f}   side of close won {so:.1%} -> {sa:.1%} (n {n})")

p("\n=== C. totals: neutral-site and conference offsets, fit on one season ===")
for s in S:
    f = by[other(s)]
    off = {}
    for key in [(True, True), (True, False), (False, True), (False, False)]:
        q = [r for r in f if (bool(r["neutral"]), bool(r["conf"])) == key]
        off[key] = float(np.mean(A(q, lambda r: r["total"] - r["proj"]["total"]))) if q else 0.0
    rs = by[s]
    o = A(rs, lambda r: r["proj"]["total"]); a = A(rs, lambda r: r["total"]); c = A(rs, lambda r: r["closeTotal"])
    adj = A(rs, lambda r: r["proj"]["total"] + off[(bool(r["neutral"]), bool(r["conf"]))])
    so, n = side(o, c, a); sa, _ = side(adj, c, a)
    p(f"{s}: offsets {{neutral,conf}} {[(k, round(v,2)) for k,v in off.items()]}   ours {mae(a-o):.3f} -> {mae(a-adj):.3f}  close {mae(a-c):.3f}  side won {so:.1%} -> {sa:.1%}")

p("\n=== D. last season's read as an early-season prior: ours + k/(k+n) * (shrink*prior - ours) ===")
def prior_adj(rs, k, sh, key="margin"):
    out = []
    for r in rs:
        n = min(r["games"]["away"], r["games"]["home"])
        o = r["proj"][key]
        if not r["prior"]: out.append(o); continue
        if key == "margin": pr = sh * r["prior"]["margin"]
        else: pr = r["proj"][key] + sh * (r["prior"][key] - r["proj"][key])  # totals: shrink the prior's difference
        out.append(o + k / (k + n) * (pr - o))
    return np.array(out)
grid = [(k, sh) for k in [1, 2, 4, 8, 16] for sh in [0.4, 0.6, 0.8, 1.0]]
for key, ak, ck in [("margin", "margin", "closeMargin"), ("total", "total", "closeTotal")]:
    for s in S:
        f = by[other(s)]; af = A(f, lambda r: r[ak])
        best = min(grid, key=lambda g: mae(af - prior_adj(f, g[0], g[1], key)))
        rs = by[s]; a = A(rs, lambda r: r[ak]); c = A(rs, lambda r: r[ck]); o = A(rs, lambda r: r["proj"][key])
        adj = prior_adj(rs, best[0], best[1], key)
        early = A(rs, lambda r: min(r["games"]["away"], r["games"]["home"]) < 10) > 0
        so, n = side(o, c, a); sa, _ = side(adj, c, a)
        p(f"{key:6} {s}: best on {other(s)} k={best[0]} shrink={best[1]}   ours {mae(a-o):.3f} -> {mae(a-adj):.3f}  close {mae(a-c):.3f}   early (<10 games, n {early.sum()}): {mae((a-o)[early]):.3f} -> {mae((a-adj)[early]):.3f} close {mae((a-c)[early]):.3f}   side won {so:.1%} -> {sa:.1%}")

p("\n=== E. first half: share by game size, fit on one season, scored on the other (against the real first half) ===")
def h1fit(rs):
    cm = A(rs, lambda r: r["closeMargin"]); ct = A(rs, lambda r: r["closeTotal"]); hm = A(rs, lambda r: r["h1Margin"]); ht = A(rs, lambda r: r["h1Total"])
    # total: h1 = ct * (a + b*|cm|/10); margin: h1 = cm*a + b*cm*|cm|/10
    X = np.c_[ct, ct * np.abs(cm) / 10]; bt, *_ = np.linalg.lstsq(X, ht, rcond=None)
    Xm = np.c_[cm, cm * np.abs(cm) / 10]; bm, *_ = np.linalg.lstsq(Xm, hm, rcond=None)
    return bt, bm
for s in S:
    f = [r for r in by[other(s)] if r["h1Total"] is not None]; bt, bm = h1fit(f)
    rs = [r for r in by[s] if r["h1Total"] is not None]
    hm = A(rs, lambda r: r["h1Margin"]); ht = A(rs, lambda r: r["h1Total"])
    for lab, M, T in [("close", A(rs, lambda r: r["closeMargin"]), A(rs, lambda r: r["closeTotal"])), ("ours", A(rs, lambda r: r["proj"]["margin"]), A(rs, lambda r: r["proj"]["total"]))]:
        flatM = M * H1M; flatT = T * H1T
        varM = bm[0] * M + bm[1] * M * np.abs(M) / 10
        varT = bt[0] * T + bt[1] * T * np.abs(M) / 10
        p(f"{s} {lab:5}: 1H spread flat {mae(hm-flatM):.3f} by size {mae(hm-varM):.3f}   1H total flat {mae(ht-flatT):.3f} by size {mae(ht-varT):.3f}   (fit {other(s)}: total {bt.round(4).tolist()} margin {bm.round(4).tolist()})")

p("\n=== F. lineups (hindsight): games where a team's regulars who sat add up to 20+ mpg ===")
for s in S:
    for lab, f in [("home short-handed", lambda r: (r["out"]["home"] or 0) - (r["out"]["away"] or 0) >= 20), ("away short-handed", lambda r: (r["out"]["away"] or 0) - (r["out"]["home"] or 0) >= 20), ("neither", lambda r: abs((r["out"]["home"] or 0) - (r["out"]["away"] or 0)) < 5)]:
        q = [r for r in by[s] if f(r)]
        if len(q) < 30: continue
        o = A(q, lambda r: r["proj"]["margin"]); a = A(q, lambda r: r["margin"]); c = A(q, lambda r: r["closeMargin"])
        p(f"{s} {lab:18} n={len(q):5}  close - ours {np.mean(c-o):+.2f}   actual - ours {np.mean(a-o):+.2f}   actual - close {np.mean(a-c):+.2f}   ours miss {mae(a-o):.2f} close {mae(a-c):.2f}")

p("\n=== G. blend out of sample: close + w*(ours - close) ===")
for key, ak, ck in [("margin", "margin", "closeMargin"), ("total", "total", "closeTotal")]:
    for s in S:
        f = by[other(s)]
        d = A(f, lambda r: r["proj"][key] - r[ck]); y = A(f, lambda r: r[ak] - r[ck]); w = float(np.sum(d * y) / np.sum(d * d))
        rs = by[s]; o = A(rs, lambda r: r["proj"][key]); a = A(rs, lambda r: r[ak]); c = A(rs, lambda r: r[ck])
        b = c + w * (o - c)
        big = np.abs(o - c) >= (4 if key == "margin" else 6)
        sb, nb = side(o[big], c[big], a[big])
        p(f"{key:6} {s}: w={w:+.3f} (fit {other(s)})  close {mae(a-c):.3f}  blend {mae(a-b):.3f}   ours far from close (n {nb}): our side won {sb:.1%}")
