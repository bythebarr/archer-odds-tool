/**
 * Does a refit of the four-factors corrections hold up on seasons it wasn't
 * fitted on? (docs/cbb-audit.md, "Refitting a flagged input".) Fits extra
 * corrections on one season's misses, separately for November–December and
 * January on, then reports the mean miss before and after on every season:
 * a change earns its place only where the other seasons improve too.
 *
 *   npx tsx scripts/cbb-refit-check.ts <fit rows.json> <test rows.json>...
 *
 * Rows come from scripts/cbb-season-rows.ts.
 */
import { readFileSync } from "node:fs";

interface Row {
  day: string;
  neutral: boolean;
  proj: { awayMargin: number; total: number; possessions: number };
  battles: { factor: string; end: string; z: number }[];
  margin: number;
  total: number;
}
const [fitPath, ...testPaths] = process.argv.slice(2);
if (!fitPath || !testPaths.length) throw new Error("usage: <fit rows.json> <test rows.json>...");
const load = (p: string) => JSON.parse(readFileSync(p, "utf8")) as Row[];
const fit = load(fitPath);
const z = (r: Row, end: string, f: string) => r.battles.find((b) => b.end === end && b.factor === f)?.z ?? 0;
const early = (r: Row) => ["11", "12"].includes(r.day.slice(5, 7));
const mean = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;
const LT = mean(fit.map((r) => r.proj.possessions));

/** Least squares, no intercept. */
function ols(X: number[][], y: number[]): number[] {
  const k = X[0]!.length;
  const M = Array.from({ length: k }, (_, i) => [...Array.from({ length: k }, (_, j) => X.reduce((a, x) => a + x[i]! * x[j]!, 0)), X.reduce((a, x, n) => a + x[i]! * y[n]!, 0)]);
  for (let i = 0; i < k; i++) {
    const p = M.slice(i).reduce((b, r, n) => (Math.abs(r[i]!) > Math.abs(M[b]![i]!) ? n + i : b), i);
    [M[i], M[p]] = [M[p]!, M[i]!];
    for (let r = 0; r < k; r++) if (r !== i) M[r] = M[r]!.map((v, c) => v - (M[r]![i]! / M[i]![i]!) * M[i]![c]!);
  }
  return M.map((r, i) => r[k]! / r[i]!);
}

const SPECS = { "flagged: orb, ftr; tempo": { battles: ["orb", "ftr"], total: 1 }, "all four battles; tempo, shooting": { battles: ["efg", "tov", "orb", "ftr"], total: 2 } };
for (const [name, spec] of Object.entries(SPECS)) {
  console.log(`== ${name}`);
  const mX = (r: Row) => spec.battles.map((f) => z(r, "awayOffense", f) - z(r, "homeOffense", f));
  const tX = (r: Row) => [r.proj.possessions - LT, z(r, "awayOffense", "efg") + z(r, "homeOffense", "efg")].slice(0, spec.total);
  for (const phase of [true, false]) {
    const F = fit.filter((r) => early(r) === phase);
    const bm = ols(F.map(mX), F.map((r) => r.margin - r.proj.awayMargin));
    const bt = ols(F.map(tX), F.map((r) => r.total - r.proj.total));
    console.log(`  ${phase ? "Nov–Dec" : "Jan on "}: margin ${bm.map((b) => b.toFixed(3)).join(", ")} | total ${bt.map((b) => b.toFixed(3)).join(", ")}`);
    for (const p of [fitPath, ...testPaths]) {
      const T = load(p).filter((r) => early(r) === phase);
      if (!T.length) continue;
      const dot = (b: number[], x: number[]) => b.reduce((a, v, i) => a + v * x[i]!, 0);
      const m0 = mean(T.map((r) => Math.abs(r.margin - r.proj.awayMargin)));
      const m1 = mean(T.map((r) => Math.abs(r.margin - r.proj.awayMargin - dot(bm, mX(r)))));
      const t0 = mean(T.map((r) => Math.abs(r.total - r.proj.total)));
      const t1 = mean(T.map((r) => Math.abs(r.total - r.proj.total - dot(bt, tX(r)))));
      console.log(`    ${p === fitPath ? "fit " : "test"} ${p} (${T.length}): margin ${m0.toFixed(3)} → ${m1.toFixed(3)} | total ${t0.toFixed(3)} → ${t1.toFixed(3)}`);
    }
  }
}
