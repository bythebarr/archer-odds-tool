"""Player-level prior vs v4's team prior (docs/cbb-transfer-study.md).

Rows from scripts/cbb-transfer-study.ts. Every parameter is fit on one season
and scored on the other (2025-26 <-> 2026-27); 2024-25 has no closes.

  python3 scripts/cbb-transfer-study.py rows.json
"""
import json, sys
import numpy as np

rows = [r for r in json.load(open(sys.argv[1])) if r["closeMargin"] is not None and r["season"] in ("2025", "2026")]
S = ["2025", "2026"]
other = {"2025": "2026", "2026": "2025"}
by = {s: [r for r in rows if r["season"] == s] for s in S}
A = lambda rs, f: np.array([f(r) for r in rs], dtype=float)
mae = lambda e: float(np.mean(np.abs(e)))
n_of = lambda r: min(r["games"]["away"], r["games"]["home"])
VARS = ["prior", "roster0", "roster50", "roster100"]


def side(pred, close, act):
    d = pred - close; m = (np.abs(d) > 1e-9) & (np.abs(act - close) > 1e-9)
    return float(np.mean(np.sign(d[m]) == np.sign((act - close)[m]))), int(m.sum())


print("rows with closes:", {s: len(by[s]) for s in S})
for s in S:
    q = [r for r in by[s] if r["vet"]["away"] is not None]
    v = A(q, lambda r: (r["vet"]["away"] + r["vet"]["home"]) / 2); mv = A(q, lambda r: (r["moved"]["away"] + r["moved"]["home"]) / 2)
    print(f"  {s}: minutes from players with D1 minutes last season {np.median(v):.0%} (median), from D1 transfers {np.median(mv):.0%}")

print("\n== Which prior does the close follow? close - ours against prior - ours ==")
for s in S:
    q = [r for r in by[s] if all(r[v] for v in VARS)]
    gap = A(q, lambda r: r["closeMargin"] - r["proj"]["margin"])
    line = f"  {s} (n {len(q)}):"
    for v in VARS:
        line += f"  {v} r {np.corrcoef(A(q, lambda r: r[v]['margin'] - r['proj']['margin']), gap)[0,1]:+.2f}"
    # both at once
    X = np.column_stack([A(q, lambda r: r["prior"]["margin"] - r["proj"]["margin"]), A(q, lambda r: r["roster50"]["margin"] - r["proj"]["margin"])])
    b = np.linalg.lstsq(X, gap, rcond=None)[0]
    print(line + f"   | together: team {b[0]:+.2f}, roster {b[1]:+.2f}")
    for lo, hi in [(3, 6), (6, 10), (10, 99)]:
        m = [r for r in q if lo <= n_of(r) < hi]
        g2 = A(m, lambda r: r["closeMargin"] - r["proj"]["margin"])
        print(f"     games {lo}-{hi}: n {len(m):4}  " + "  ".join(f"{v} r {np.corrcoef(A(m, lambda r: r[v]['margin'] - r['proj']['margin']), g2)[0,1]:+.2f}" for v in VARS))


def prior_val(r, var, key, c=0.0, mix=0.0):
    """A prior for one row: a variant, the box correction c on margins, or a mix of team and roster50."""
    if var == "mix":
        if not (r["prior"] and r["roster50"]): return None
        return (1 - mix) * r["prior"][key] + mix * r["roster50"][key] + (c * (r["box"]["away"] - r["box"]["home"]) if key == "margin" else 0)
    p = r[var]
    if not p: return None
    v = p[key]
    if key == "margin" and c and r["box"]["away"] is not None: v += c * (r["box"]["away"] - r["box"]["home"])
    return v


def adj(rs, var, k, key, share=1.0, c=0.0, mix=0.0):
    out = []
    for r in rs:
        o = r["proj"][key]; p = prior_val(r, var, key, c, mix)
        out.append(o if p is None else o + k / (k + n_of(r)) * share * (p - o))
    return np.array(out)


def scale(rs, x):
    """v4's conference / non-conference scale, fit on the rows given (after the prior)."""
    out = {}
    for conf in (True, False):
        m = np.array([bool(r["conf"]) == conf for r in rs]); a = A(rs, lambda r: r["margin"])
        out[conf] = float(np.sum(x[m] * a[m]) / np.sum(x[m] ** 2))
    return out


def apply_scale(rs, x, sc):
    return np.array([v * sc[bool(r["conf"])] for r, v in zip(rs, x)])


CANDS = [("prior", {}), ("roster0", {}), ("roster50", {}), ("roster100", {}),
         ("roster50", {"c": None}), ("mix", {"mix": None}), ("mix", {"mix": None, "c": None})]
print("\n== Spread: fit on the other season, scored out of sample (then v4's conference scale, also fit on the other season) ==")
res = {}
for var, opt in CANDS:
    name = var + ("+box" if "c" in opt else "") + ("" if var != "mix" else "(team+roster)")
    for s in S:
        f = by[other(s)] if callable(other) else by[other[s]]
        af = A(f, lambda r: r["margin"])
        grid = []
        for k in [1, 2, 3, 4, 6, 8, 12]:
            for c in ([0.0] if "c" not in opt else [0.0, 0.1, 0.2, 0.3, 0.4, 0.6, 0.8]):
                for mix in ([0.0] if "mix" not in opt else [0.0, 0.25, 0.5, 0.75, 1.0]):
                    grid.append((k, c, mix))
        k, c, mix = min(grid, key=lambda g: mae(af - adj(f, var, g[0], "margin", 1, g[1], g[2])))
        sc = scale(f, adj(f, var, k, "margin", 1, c, mix))
        t = by[s]; a = A(t, lambda r: r["margin"]); cl = A(t, lambda r: r["closeMargin"]); o = A(t, lambda r: r["proj"]["margin"])
        x = apply_scale(t, adj(t, var, k, "margin", 1, c, mix), sc)
        early = np.array([n_of(r) < 8 for r in t])
        sd, sn = side(x, cl, a)
        far = np.abs(x - cl) >= 4
        fs, fn = side(x[far], cl[far], a[far])
        res[(name, s)] = mae(a - x)
        print(f"  {name:24} {s}: k {k:2} c {c:.1f} mix {mix:.2f}  miss {mae(a-o):.3f} -> {mae(a-x):.3f} (close {mae(a-cl):.3f})  early(<8 games) {mae((a-x)[early]):.3f} vs close {mae((a-cl)[early]):.3f}  our side {sd:.1%} of {sn}, 4+ off {fs:.1%} of {fn}")

print("\n== Total: prior share fit too ==")
for var in VARS:
    for s in S:
        f = [r for r in by[other[s]] if r["closeTotal"] is not None]; af = A(f, lambda r: r["total"])
        grid = [(k, sh) for k in [1, 2, 3, 4, 6, 8, 12, 16] for sh in [0.4, 0.7, 1.0]]
        k, sh = min(grid, key=lambda g: mae(af - adj(f, var, g[0], "total", g[1])))
        t = [r for r in by[s] if r["closeTotal"] is not None]; a = A(t, lambda r: r["total"]); cl = A(t, lambda r: r["closeTotal"]); o = A(t, lambda r: r["proj"]["total"])
        x = adj(t, var, k, "total", sh)
        print(f"  {var:10} {s}: k {k:2} share {sh}  miss {mae(a-o):.3f} -> {mae(a-x):.3f} (close {mae(a-cl):.3f})  our side {side(x, cl, a)[0]:.1%}")
