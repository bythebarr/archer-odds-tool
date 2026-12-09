/**
 * The prospective test's scorecard (docs/cbb-decision-tracking.md). Pure.
 *
 * Reads the immutable decision ledger (decision.ts) and its settlements and
 * reports each frozen cohort (cohorts.ts) at the prices that were actually on
 * offer when the model published: record, hit rate, the market's implied and
 * no-vig chances, wins over expectation, ROI, closing-line value, calibration,
 * slate-clustered intervals, drawdown, the open / decision / close records,
 * season and version splits, and overlap. Then each primary cohort's status at
 * its latest checkpoint (50 / 100 / 200 / 300 / 500 settled bets), with the
 * error rate spent across repeated looks and split across cohorts.
 */
import { clv, outcomeAt, unitProfit, type DecisionGrade, type DecisionSelection, type Quote } from "./decision";
import { closeMember, inSet, type Cohort, type CohortSet } from "./cohorts";
import { normCdf } from "./decision";

export const CHECKPOINTS = [50, 100, 200, 300, 500] as const;
/** One-sided family error rate across all looks, before splitting across primary cohorts. */
export const ALPHA = 0.05;
export const BOOTSTRAP = 2000;

export type Status = "Collecting data" | "Promising but unvalidated" | "Validated" | "Inconclusive" | "Rejected";

export interface LedgerRow {
  id: string;
  selection: DecisionSelection;
  grade: DecisionGrade | null;
}

/** One graded bet in a cohort: the number and price it's graded at, and its result. */
export interface Bet {
  id: string;
  slate: string;
  season: string;
  version: string;
  publishedAt: string;
  result: "hit" | "miss" | "push";
  american: number;
  profit: number;
  implied: number;
  noVig: number | null;
  modelProb: number | null;
  clvPoints: number | null;
  clvProb: number | null;
  /** The same side at the open and at the close, where known: +1 / −1 / 0 and the profit at that moment's price. */
  atOpen: { x: number; profit: number | null } | null;
  atClose: { x: number; profit: number | null } | null;
  /** Points the line moved toward the side from the open to the decision (spreads and totals). */
  openToDecision: number | null;
}

export interface Record3 {
  n: number;
  w: number;
  l: number;
  p: number;
  roi: number | null;
}

export interface CohortMetrics {
  key: string;
  label: string;
  primary: boolean;
  timing: Cohort["timing"];
  n: number;
  w: number;
  l: number;
  p: number;
  voids: number;
  hitRate: number | null;
  avgImplied: number | null;
  avgNoVig: number | null;
  /** Wins minus the no-vig expectation over decided bets. */
  winsOverExpected: number | null;
  roi: number | null;
  /** Slate-clustered bootstrap 95% interval for ROI. */
  roiCi: [number, number] | null;
  /** One-sided p-value for ROI > 0, slate-clustered (normal approximation). */
  p1: number | null;
  clvPoints: number | null;
  clvProb: number | null;
  clvPositiveShare: number | null;
  maxDrawdown: number;
  calibration: { bin: string; n: number; predicted: number; actual: number }[];
  atOpen: Record3;
  atDecision: Record3;
  atClose: Record3;
  avgOpenToDecision: number | null;
  seasons: { key: string; rec: Record3 }[];
  versions: { key: string; rec: Record3 }[];
  slates: number;
  concentration: { topSlateShare: number | null; roiWithoutBestSlate: number | null };
  checkpoint: number | null;
  status: Status;
  statusReason: string;
}

export interface Report {
  set: string;
  activatedAt: string;
  modelVersion: string;
  logged: number;
  settled: number;
  /** Logged selections by market and quote status. */
  coverage: Record<string, Record<string, number>>;
  /** Settled, priced selections with a closing quote found (the poll's last rows before tip), of all settled priced ones. */
  closeCoverage: { withClose: number; of: number };
  cohorts: CohortMetrics[];
  overlap: { a: string; b: string; shared: number }[];
}

const mean = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);

/** Deterministic PRNG (mulberry32) so a report is reproducible. */
function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const hash = (s: string) => [...s].reduce((h, c) => (Math.imul(h, 31) + c.charCodeAt(0)) | 0, 7);

/** Profit and stake by slate. */
function bySlate(bets: Bet[]): { profit: number; n: number }[] {
  const m = new Map<string, { profit: number; n: number }>();
  for (const b of bets) {
    const x = m.get(b.slate) ?? { profit: 0, n: 0 };
    x.profit += b.profit;
    x.n++;
    m.set(b.slate, x);
  }
  return [...m.values()];
}

/** ROI's slate-clustered bootstrap interval (resample whole slates). */
export function clusteredRoiCi(bets: Bet[], seed: string, B = BOOTSTRAP): [number, number] | null {
  const s = bySlate(bets);
  if (s.length < 2) return null;
  const r = rng(hash(seed));
  const out: number[] = [];
  for (let i = 0; i < B; i++) {
    let p = 0;
    let n = 0;
    for (let j = 0; j < s.length; j++) {
      const x = s[Math.floor(r() * s.length)];
      p += x.profit;
      n += x.n;
    }
    out.push(p / n);
  }
  out.sort((a, b) => a - b);
  return [out[Math.floor(0.025 * B)], out[Math.min(B - 1, Math.floor(0.975 * B))]];
}

/** One-sided p for ROI > 0: the ratio estimator's slate-clustered standard error, normal tail. */
export function clusteredP(bets: Bet[]): number | null {
  const s = bySlate(bets);
  const N = bets.length;
  if (s.length < 2 || !N) return null;
  const roi = s.reduce((a, x) => a + x.profit, 0) / N;
  const v = (s.length / (s.length - 1)) * s.reduce((a, x) => a + (x.profit - roi * x.n) ** 2, 0);
  const se = Math.sqrt(v) / N;
  if (se === 0) return roi > 0 ? 0 : 1;
  return 1 - normCdf(roi / se);
}

/** Largest peak-to-trough fall in cumulative units, bets in publication order. */
export function maxDrawdown(bets: Bet[]): number {
  let cum = 0;
  let peak = 0;
  let dd = 0;
  for (const b of [...bets].sort((x, y) => x.publishedAt.localeCompare(y.publishedAt) || x.id.localeCompare(y.id))) {
    cum += b.profit;
    peak = Math.max(peak, cum);
    dd = Math.max(dd, peak - cum);
  }
  return dd;
}

/** O'Brien–Fleming-type spending (Lan–DeMets): the error rate allowed by information fraction t. */
export const spent = (t: number, alpha = ALPHA) => (t <= 0 ? 0 : 2 * (1 - normCdf(1.959963984540054 / Math.sqrt(Math.min(1, t)))) * (alpha / 0.05));

/** The error rate this look may use: what the spending function adds since the previous look. */
export function lookAlpha(checkpoint: number, alpha = ALPHA): number {
  const i = CHECKPOINTS.indexOf(checkpoint as (typeof CHECKPOINTS)[number]);
  const max = CHECKPOINTS[CHECKPOINTS.length - 1];
  const prev = i <= 0 ? 0 : CHECKPOINTS[i - 1];
  return spent(checkpoint / max, alpha) - spent(prev / max, alpha);
}

/** The latest checkpoint a cohort with n settled bets has reached. */
export const checkpointOf = (n: number): number | null => [...CHECKPOINTS].reverse().find((c) => n >= c) ?? null;

/**
 * A primary cohort's status at a checkpoint, from the first `checkpoint` bets only:
 *   Rejected: from 100 bets, the ROI interval's top is below zero; or at 500, ROI ≤ 0.
 *   Validated: ROI > 0 with p under this look's spent error rate ÷ the number of primary cohorts,
 *     AND not concentrated (best slate ≤ 25% of the profit, still positive without it, 20+ slates).
 *   Promising but unvalidated: ROI > 0 and p < 0.10 before any correction.
 *   Inconclusive: anything else. Collecting data: under 50 bets.
 */
export function classify(
  bets: Bet[],
  opts: { primaries: number; seed: string }
): { checkpoint: number | null; status: Status; reason: string } {
  const sorted = [...bets].sort((x, y) => x.publishedAt.localeCompare(y.publishedAt) || x.id.localeCompare(y.id));
  const cp = checkpointOf(sorted.length);
  if (cp === null) return { checkpoint: null, status: "Collecting data", reason: `${sorted.length} settled bets; first look at ${CHECKPOINTS[0]}` };
  const at = sorted.slice(0, cp);
  const roi = at.reduce((a, b) => a + b.profit, 0) / at.length;
  const ci = clusteredRoiCi(at, opts.seed);
  const p = clusteredP(at);
  const conc = concentration(at);
  const threshold = lookAlpha(cp) / opts.primaries;
  const pct = (x: number) => `${(x * 100).toFixed(1)}%`;
  if ((cp >= 100 && ci && ci[1] < 0) || (cp === CHECKPOINTS[CHECKPOINTS.length - 1] && roi <= 0))
    return { checkpoint: cp, status: "Rejected", reason: `ROI ${pct(roi)} at ${cp} bets${ci ? `, 95% ${pct(ci[0])} to ${pct(ci[1])}` : ""}` };
  const spread = new Set(at.map((b) => b.slate)).size;
  const concentrated = conc.topSlateShare === null || conc.topSlateShare > 0.25 || (conc.roiWithoutBestSlate ?? 0) <= 0 || spread < 20;
  if (roi > 0 && p !== null && p < threshold && !concentrated)
    return { checkpoint: cp, status: "Validated", reason: `ROI ${pct(roi)}, p ${p.toExponential(2)} < ${threshold.toExponential(2)} (look ${cp}, ÷${opts.primaries} cohorts), ${spread} slates` };
  if (roi > 0 && p !== null && p < 0.1)
    return {
      checkpoint: cp,
      status: "Promising but unvalidated",
      reason: `ROI ${pct(roi)}, p ${p.toFixed(4)} (needs < ${threshold.toExponential(2)} at this look)${concentrated ? "; concentrated in few slates" : ""}`,
    };
  return { checkpoint: cp, status: "Inconclusive", reason: `ROI ${pct(roi)}${p === null ? "" : `, p ${p.toFixed(3)}`} at ${cp} bets` };
}

export function concentration(bets: Bet[]): { topSlateShare: number | null; roiWithoutBestSlate: number | null } {
  const m = new Map<string, { profit: number; n: number }>();
  for (const b of bets) {
    const x = m.get(b.slate) ?? { profit: 0, n: 0 };
    x.profit += b.profit;
    x.n++;
    m.set(b.slate, x);
  }
  const slates = [...m.values()];
  const total = slates.reduce((a, x) => a + x.profit, 0);
  if (!slates.length) return { topSlateShare: null, roiWithoutBestSlate: null };
  const best = slates.reduce((a, x) => (x.profit > a.profit ? x : a));
  const rest = bets.length - best.n;
  return { topSlateShare: total > 0 ? best.profit / total : null, roiWithoutBestSlate: rest ? (total - best.profit) / rest : null };
}

function rec3(xs: { x: number; profit: number | null }[]): Record3 {
  const w = xs.filter((r) => r.x > 0).length;
  const l = xs.filter((r) => r.x < 0).length;
  const p = xs.filter((r) => r.x === 0).length;
  const priced = xs.filter((r) => r.profit !== null);
  return { n: xs.length, w, l, p, roi: priced.length ? priced.reduce((a, r) => a + r.profit!, 0) / priced.length : null };
}

const sideQuote = (q: Quote, market: DecisionSelection["market"], side: DecisionSelection["side"]) => {
  if (market === "spread") return { line: q.awaySpread === null ? null : side === "away" ? q.awaySpread : -q.awaySpread, price: side === "away" ? q.awaySpreadPrice : q.homeSpreadPrice };
  if (market === "total") return { line: q.total, price: side === "over" ? q.overPrice : q.underPrice };
  return { line: null, price: side === "away" ? q.awayMl : q.homeMl };
};

/** A decision-timed bet from a settled row; null for voids and unpriced selections. */
export function betOf(r: LedgerRow): Bet | null {
  const s = r.selection;
  const g = r.grade;
  if (!g || g.result === "void" || !s.side || s.american === null || g.actual === null) return null;
  const final = s.market === "total" ? { margin: 0, total: g.actual } : { margin: g.actual, total: 0 };
  const c = clv(s, g);
  const at = (line: number | null, price: number | null) => {
    if (s.market !== "moneyline" && line === null) return null;
    const x = outcomeAt(s.market, s.side!, line, final);
    return { x, profit: price === null ? null : unitProfit(x > 0 ? "hit" : x < 0 ? "miss" : "push", price) };
  };
  const close = g.closingQuote ? sideQuote(g.closingQuote, s.market, s.side) : null;
  return {
    id: r.id,
    slate: s.slate,
    season: s.season,
    version: s.modelVersion.split("@")[0],
    publishedAt: s.publishedAt,
    result: g.result,
    american: s.american,
    profit: unitProfit(g.result, s.american),
    implied: s.implied!,
    noVig: s.noVig,
    modelProb: s.modelProb,
    clvPoints: c.points,
    clvProb: c.prob,
    atOpen: s.open.line === null && s.market !== "moneyline" ? null : s.market === "moneyline" && s.open.american === null ? null : at(s.open.line, s.open.american),
    atClose: close ? at(close.line, close.price) : null,
    openToDecision:
      s.open.line === null || s.line === null ? null : s.market === "spread" ? s.open.line - s.line : s.side === "over" ? s.open.line - s.line : s.line - s.open.line,
  };
}

/** Cohort G's bet: the model's frozen number against the close, the side by the close, graded at the close's number and price. */
export function closeBetOf(r: LedgerRow): Bet | null {
  const s = r.selection;
  const g = r.grade;
  if (!g || !g.closingQuote || g.actual === null || g.result === "void") return null;
  const m = closeMember(s, g.closingQuote.awaySpread);
  if (!m) return null;
  const price = m.side === "away" ? g.closingQuote.awaySpreadPrice : g.closingQuote.homeSpreadPrice;
  if (price === null) return null;
  const x = outcomeAt("spread", m.side, m.line, { margin: g.actual, total: 0 });
  const result = x > 0 ? "hit" : x < 0 ? "miss" : "push";
  const other = m.side === "away" ? g.closingQuote.homeSpreadPrice : g.closingQuote.awaySpreadPrice;
  const pa = 1 / (price > 0 ? 1 + price / 100 : 1 + 100 / -price);
  const pb = other === null ? null : 1 / (other > 0 ? 1 + other / 100 : 1 + 100 / -other);
  return {
    id: r.id,
    slate: s.slate,
    season: s.season,
    version: s.modelVersion.split("@")[0],
    publishedAt: s.publishedAt,
    result,
    american: price,
    profit: unitProfit(result, price),
    implied: pa,
    noVig: pb === null ? null : pa / (pa + pb),
    modelProb: null,
    clvPoints: null,
    clvProb: null,
    atOpen: null,
    atClose: { x, profit: unitProfit(result, price) },
    openToDecision: null,
  };
}

function calibration(bets: Bet[]): CohortMetrics["calibration"] {
  const edges = [0, 0.4, 0.45, 0.5, 0.55, 0.6, 0.65, 0.7, 1.01];
  const out: CohortMetrics["calibration"] = [];
  for (let i = 0; i < edges.length - 1; i++) {
    const xs = bets.filter((b) => b.modelProb !== null && b.result !== "push" && b.modelProb >= edges[i] && b.modelProb < edges[i + 1]);
    if (xs.length) out.push({ bin: `${edges[i].toFixed(2)}–${Math.min(1, edges[i + 1]).toFixed(2)}`, n: xs.length, predicted: mean(xs.map((b) => b.modelProb!))!, actual: xs.filter((b) => b.result === "hit").length / xs.length });
  }
  return out;
}

function metrics(c: Cohort, bets: Bet[], voids: number, primaries: number): CohortMetrics {
  const w = bets.filter((b) => b.result === "hit").length;
  const l = bets.filter((b) => b.result === "miss").length;
  const p = bets.filter((b) => b.result === "push").length;
  const decided = bets.filter((b) => b.result !== "push");
  const nv = decided.filter((b) => b.noVig !== null);
  const split = (key: (b: Bet) => string) =>
    [...new Set(bets.map(key))].sort().map((k) => {
      const xs = bets.filter((b) => key(b) === k);
      return { key: k, rec: { ...rec3(xs.map((b) => ({ x: b.result === "hit" ? 1 : b.result === "miss" ? -1 : 0, profit: b.profit }))) } };
    });
  const cls = c.primary ? classify(bets, { primaries, seed: c.key }) : { checkpoint: checkpointOf(bets.length), status: "Inconclusive" as Status, reason: "control: reported, not tested" };
  const clvs = bets.filter((b) => b.clvPoints !== null || b.clvProb !== null);
  return {
    key: c.key,
    label: c.label,
    primary: c.primary,
    timing: c.timing,
    n: bets.length,
    w,
    l,
    p,
    voids,
    hitRate: w + l ? w / (w + l) : null,
    avgImplied: mean(bets.map((b) => b.implied)),
    avgNoVig: mean(bets.filter((b) => b.noVig !== null).map((b) => b.noVig!)),
    winsOverExpected: nv.length ? nv.filter((b) => b.result === "hit").length - nv.reduce((a, b) => a + b.noVig!, 0) : null,
    roi: bets.length ? bets.reduce((a, b) => a + b.profit, 0) / bets.length : null,
    roiCi: clusteredRoiCi(bets, c.key),
    p1: clusteredP(bets),
    clvPoints: mean(bets.filter((b) => b.clvPoints !== null).map((b) => b.clvPoints!)),
    clvProb: mean(bets.filter((b) => b.clvProb !== null).map((b) => b.clvProb!)),
    clvPositiveShare: clvs.length ? clvs.filter((b) => (b.clvPoints ?? b.clvProb ?? 0) > 0).length / clvs.length : null,
    maxDrawdown: maxDrawdown(bets),
    calibration: calibration(bets),
    atOpen: rec3(bets.filter((b) => b.atOpen).map((b) => b.atOpen!)),
    atDecision: rec3(bets.map((b) => ({ x: b.result === "hit" ? 1 : b.result === "miss" ? -1 : 0, profit: b.profit }))),
    atClose: rec3(bets.filter((b) => b.atClose).map((b) => b.atClose!)),
    avgOpenToDecision: mean(bets.filter((b) => b.openToDecision !== null).map((b) => b.openToDecision!)),
    seasons: split((b) => b.season),
    versions: split((b) => b.version),
    slates: new Set(bets.map((b) => b.slate)).size,
    concentration: concentration(bets),
    checkpoint: cls.checkpoint,
    status: cls.status,
    statusReason: cls.reason,
  };
}

/** The whole scorecard for one cohort set. */
export function evaluate(set: CohortSet, rows: LedgerRow[]): Report {
  const inScope = rows.filter((r) => inSet(set, r.selection));
  const coverage: Report["coverage"] = {};
  for (const r of inScope) {
    const m = (coverage[r.selection.market] ??= {});
    m[r.selection.quoteStatus] = (m[r.selection.quoteStatus] ?? 0) + 1;
  }
  const primaries = set.cohorts.filter((c) => c.primary).length;
  const members = new Map<string, Set<string>>();
  const cohorts = set.cohorts.map((c) => {
    const rs = inScope.filter((r) => c.member(r.selection));
    const bets = rs.map((r) => (c.timing === "close" ? closeBetOf(r) : betOf(r))).filter((b): b is Bet => b !== null);
    // Voids: settled selections in the cohort that didn't grade as a bet (game not completed).
    const voids = c.timing === "close" ? 0 : rs.filter((r) => r.grade?.result === "void").length;
    members.set(c.key, new Set(bets.map((b) => b.id)));
    return metrics(c, bets, voids, primaries);
  });
  const overlap: Report["overlap"] = [];
  const prim = set.cohorts.filter((c) => c.primary).map((c) => c.key);
  for (let i = 0; i < prim.length; i++)
    for (let j = i + 1; j < prim.length; j++) {
      const a = members.get(prim[i])!;
      const b = members.get(prim[j])!;
      overlap.push({ a: prim[i], b: prim[j], shared: [...a].filter((x) => b.has(x)).length });
    }
  return {
    set: set.version,
    activatedAt: set.activatedAt,
    modelVersion: set.modelVersion,
    logged: inScope.length,
    settled: inScope.filter((r) => r.grade).length,
    coverage,
    closeCoverage: {
      withClose: inScope.filter((r) => r.grade && r.grade.result !== "void" && r.selection.american !== null && r.grade.closingQuote).length,
      of: inScope.filter((r) => r.grade && r.grade.result !== "void" && r.selection.american !== null).length,
    },
    cohorts,
    overlap,
  };
}

const pc = (x: number | null, d = 1) => (x === null ? "–" : `${(x * 100).toFixed(d)}%`);
const r3 = (r: Record3) => (r.n ? `${r.w}–${r.l}${r.p ? `–${r.p}` : ""} (${pc(r.roi)})` : "–");

/** The scorecard as Markdown, with the brief's direct questions answered from the data so far. */
export function formatReport(rep: Report): string {
  const get = (k: string) => rep.cohorts.find((c) => c.key === k);
  const lines: string[] = [];
  lines.push(`# CBB prospective test: ${rep.set}`, "");
  lines.push(`Activated ${rep.activatedAt} for ${rep.modelVersion}. ${rep.logged} selections logged, ${rep.settled} settled. Paper only.`, "");
  lines.push("## Coverage (logged selections by quote status)", "", "| Market | fresh | stale | missing | unavailable |", "|---|---|---|---|---|");
  for (const [m, s] of Object.entries(rep.coverage)) lines.push(`| ${m} | ${s.fresh ?? 0} | ${s.stale ?? 0} | ${s.missing ?? 0} | ${s.unavailable ?? 0} |`);
  lines.push("", `Closing quote found for ${rep.closeCoverage.withClose} of ${rep.closeCoverage.of} settled priced selections; the rest have no close, CLV or at-close record.`);
  lines.push("", "## Cohorts", "", "| Cohort | Status | n | W–L–P | Hit | No-vig | Wins − exp. | ROI (95%, slates) | CLV pts | CLV prob | Max DD | Open → decision → close |", "|---|---|---|---|---|---|---|---|---|---|---|---|");
  for (const c of rep.cohorts)
    lines.push(
      `| ${c.key}: ${c.label} | ${c.primary ? c.status : "control"} | ${c.n} | ${c.w}–${c.l}–${c.p} | ${pc(c.hitRate)} | ${pc(c.avgNoVig)} | ${c.winsOverExpected === null ? "–" : c.winsOverExpected.toFixed(1)} | ${pc(c.roi)}${c.roiCi ? ` (${pc(c.roiCi[0])} to ${pc(c.roiCi[1])})` : ""} | ${c.clvPoints === null ? "–" : c.clvPoints.toFixed(2)} | ${c.clvProb === null ? "–" : pc(c.clvProb, 2)} | ${c.maxDrawdown.toFixed(1)}u | ${r3(c.atOpen)} → ${r3(c.atDecision)} → ${r3(c.atClose)} |`
    );
  lines.push("", "Status reasons:", "");
  for (const c of rep.cohorts.filter((x) => x.primary)) lines.push(`- **${c.key}** (${c.status}${c.checkpoint ? `, look at ${c.checkpoint}` : ""}): ${c.statusReason}`);
  lines.push("", "## Direct questions (from the data so far)", "");
  const A = get("A");
  const ans = (q: string, a: string) => lines.push(`- **${q}** ${a}`);
  ans("How much of the opening-line edge remains at publication?", A?.n ? `Cohort A: ${r3(A.atOpen)} at the open vs ${r3(A.atDecision)} at the decision; the line had already moved ${A.avgOpenToDecision?.toFixed(2) ?? "–"} points toward the side on average.` : "No settled bets yet.");
  const all = get("ctl-spread");
  ans("Does the market keep moving toward ARCHR after publication?", all?.n ? `All spread sides: mean CLV ${all.clvPoints?.toFixed(2) ?? "–"} points (${pc(all.clvPositiveShare)} positive); cohort A ${A?.clvPoints?.toFixed(2) ?? "–"}.` : "No settled bets yet.");
  const B = get("B");
  const C = get("C");
  ans("Is 4–6 more resilient than 6+?", B?.n || C?.n ? `B (4–6) ${pc(B?.roi ?? null)} on ${B?.n ?? 0}; C (6–8) ${pc(C?.roi ?? null)} on ${C?.n ?? 0}. Close-to-decision: B ${r3(B!.atClose)}, C ${r3(C!.atClose)}.` : "No settled bets yet.");
  const D = get("D");
  const E = get("E");
  ans("Does the underdog signal survive at real prices?", D?.n || E?.n ? `D ${pc(D?.roi ?? null)} on ${D?.n ?? 0} (${D?.status}); E ${pc(E?.roi ?? null)} on ${E?.n ?? 0} (${E?.status}).` : "No settled bets yet.");
  ans("Do alternates trade value for hit rate?", "Not testable: the free feed has no alternate quotes, and no price is invented.");
  const ml = get("ctl-moneyline");
  const tot = get("ctl-total");
  ans("Do moneylines, totals or first halves show anything?", `Moneylines ${pc(ml?.roi ?? null)} on ${ml?.n ?? 0}; totals ${pc(tot?.roi ?? null)} on ${tot?.n ?? 0}; first halves: no real quotes, none graded.`);
  lines.push("", "## Overlap between primary cohorts (shared bets)", "", rep.overlap.filter((o) => o.shared).map((o) => `${o.a}∩${o.b} ${o.shared}`).join(" · ") || "none yet");
  lines.push("", "## Seasons and versions", "");
  for (const c of rep.cohorts.filter((x) => x.n)) lines.push(`- ${c.key}: ${c.seasons.map((s) => `${s.key} ${r3(s.rec)}`).join(" · ")} | ${c.versions.map((v) => `${v.key} ${r3(v.rec)}`).join(" · ")}`);
  lines.push("", "## Calibration (model chance vs result, decided bets)", "");
  for (const c of rep.cohorts.filter((x) => x.calibration.length && (x.key === "ctl-spread" || x.key === "ctl-moneyline" || x.key === "ctl-total")))
    lines.push(`- ${c.key}: ${c.calibration.map((b) => `${b.bin} n=${b.n} ${pc(b.predicted)}→${pc(b.actual)}`).join(" · ")}`);
  return lines.join("\n") + "\n";
}
