# One pass over the ESPN summary cache: keep DraftKings pickcenter odds (open and close) per event, for scripts/cbb-market-audit.py.
#   python3 scripts/cbb-market-audit-odds.py <cache>/summary odds.json
import json, os, sys
S = sys.argv[1]; out = {}
def f(x):
    try: return float(str(x).lstrip("ou").replace("+", ""))
    except Exception: return None
for fn in os.listdir(S):
    try: j = json.load(open(os.path.join(S, fn)))
    except Exception: continue
    pc = j.get("pickcenter") or []
    pc = [p for p in pc if (p.get("provider") or {}).get("name") == "DraftKings"] or pc
    if not pc: continue
    p = pc[0]; e = {"provider": (p.get("provider") or {}).get("name")}
    for when in ("open", "close"):
        ml = p.get("moneyline") or {}; ps = p.get("pointSpread") or {}; t = p.get("total") or {}
        g = lambda d, side, k: f(((d.get(side) or {}).get(when) or {}).get(k))
        e[when] = {"mlA": g(ml, "away", "odds"), "mlH": g(ml, "home", "odds"),
                   "spA": g(ps, "away", "line"), "spAo": g(ps, "away", "odds"), "spHo": g(ps, "home", "odds"),
                   "tot": g(t, "over", "line"), "ovo": g(t, "over", "odds"), "uno": g(t, "under", "odds")}
    out[fn[:-5]] = e
json.dump(out, open(sys.argv[2], "w"))
print(len(out))
