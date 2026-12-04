/**
 * The four-factors read for a game's breakdown page. The read the daily job
 * froze before tip when there is one; otherwise (a game on a later day, or one
 * the job didn't freeze) computed from the latest stored T-Rank table and the
 * lines on file — a read of stored rows, cached five minutes. Server-only.
 */
import { unstable_cache } from "next/cache";
import { prisma } from "@/lib/prisma";
import { todayEt } from "@/lib/dateEt";
import { CBB_4F_MODEL_KEY, loadTorvik, type Cbb4fFrozen } from "./fourFactorsDaily";
import { fourFactorsRead, leagueOf, type FourFactorsRead } from "./fourFactors";
import { torvikByDisplayName } from "./torvik";
import { linesFromRows } from "./lines";
import { categoryRecords, type CategoryRecord, type Result } from "./grade";

export interface Cbb4fView {
  read: FourFactorsRead;
  /** Frozen before tip by the daily job (graded), or computed for the page. */
  frozen: boolean;
  /** The T-Rank table's date. */
  asOf: string;
}

export const getCbbFourFactors = unstable_cache(
  async (eventId: string, away: string, home: string, neutral: boolean): Promise<Cbb4fView | null> => {
    const frozen = await prisma.modelPrediction.findFirst({
      where: { eventRef: eventId, marketKey: "cbb4f:spread", run: { modelKey: CBB_4F_MODEL_KEY } },
      select: { featureSnapshot: true, run: { select: { runMetadata: true } } },
      orderBy: { createdAt: "asc" },
    });
    if (frozen) {
      const f = frozen.featureSnapshot as unknown as Cbb4fFrozen;
      const meta = frozen.run.runMetadata as { torvikAsOf?: string } | null;
      return { read: f.read, frozen: true, asOf: meta?.torvikAsOf ?? "" };
    }
    const table = await loadTorvik(todayEt());
    if (!table) return null;
    const byName = new Map(table.teams.map((t) => [t.team, t]));
    const resolve = torvikByDisplayName(byName.keys());
    const a = resolve(away);
    const h = resolve(home);
    if (!a || !h) return null;
    const rows = await prisma.sportEventLine.findMany({ where: { eventId } });
    const lines = linesFromRows(rows);
    return { read: fourFactorsRead({ away, home, neutral }, byName.get(a)!, byName.get(h)!, leagueOf(table.teams), { awaySpread: lines.awaySpread, total: lines.total }), frozen: false, asOf: table.asOf };
  },
  ["cbb-4f-event-v1"],
  { revalidate: 300 }
);

/** The four-factors model's graded record: spread by confidence tier, and total. */
export const getCbbFourFactorsRecords = unstable_cache(
  async (): Promise<CategoryRecord[]> => {
    const settled = await prisma.predictionSettlement.findMany({
      where: { prediction: { run: { modelKey: CBB_4F_MODEL_KEY } } },
      select: { result: true, actual: true, closingPrice: true, prediction: { select: { featureSnapshot: true } } },
    });
    return categoryRecords(
      settled.map((s) => {
        const f = s.prediction.featureSnapshot as unknown as Cbb4fFrozen;
        const key = f.category === "4f:spread" ? `4f:spread:${f.confidence ?? "none"}` : "4f:total";
        return { key, surfaced: f.surfaced, lean: f.lean ?? "", kind: f.kind, period: f.period, result: s.result as Result, actual: s.actual, closingPrice: s.closingPrice };
      })
    );
  },
  ["cbb-4f-records-v1"],
  { revalidate: 300 }
);
