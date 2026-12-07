/**
 * The live self-audit (audit.ts, docs/cbb-audit.md): every game this season
 * that both models read before tip and that has since gone final, from stored
 * rows only — the frozen reads, the stored box scores (final and first-half
 * scores) and the last line the free poll stored before tip. Built at most
 * once an hour. Server-only.
 */
import { unstable_cache } from "next/cache";
import { prisma } from "@/lib/prisma";
import { todayEt } from "@/lib/dateEt";
import { audit, type Audit, type AuditRow } from "./audit";
import { compositeAuditRows, fourFactorsAuditRows, type AuditFinal } from "./auditRows";
import { CBB_MODEL_KEY, type CbbFrozenRead } from "./daily";
import { CBB_4F_MODEL_KEY, cbbSeason, seasonStart, type Cbb4fFrozen } from "./fourFactorsDaily";
import { linesFromRows } from "./lines";
import type { BoxSide } from "./boxScores";

const etDay = (d: Date) => new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York" }).format(d);

export const getCbbAudit = unstable_cache(
  async (): Promise<(Audit & { games: number }) | null> => {
    const today = todayEt();
    const from = new Date(`${seasonStart(cbbSeason(today))}T12:00:00Z`);
    const preds = await prisma.modelPrediction.findMany({
      where: {
        scheduledStartUtc: { gte: from },
        settlement: { isNot: null },
        OR: [
          { run: { modelKey: CBB_4F_MODEL_KEY }, marketKey: "cbb4f:spread" },
          { run: { modelKey: CBB_MODEL_KEY }, marketKey: { in: ["cbb:spread", "cbb:total", "cbb:h1Spread", "cbb:h1Total"] } },
        ],
      },
      select: { eventRef: true, marketKey: true, scheduledStartUtc: true, featureSnapshot: true },
    });
    if (!preds.length) return null;
    const ids = [...new Set(preds.map((p) => p.eventRef))];
    const boxes = new Map((await prisma.cbbGameBox.findMany({ where: { eventId: { in: ids } }, select: { eventId: true, home: true, away: true } })).map((b) => [b.eventId, b]));
    const lineRows = await prisma.sportEventLine.findMany({ where: { eventId: { in: ids } } });
    const byGame = new Map<string, typeof preds>();
    for (const p of preds) (byGame.get(p.eventRef) ?? byGame.set(p.eventRef, []).get(p.eventRef)!).push(p);

    const rows: AuditRow[] = [];
    for (const [eventId, list] of byGame) {
      const box = boxes.get(eventId);
      if (!box) continue;
      const home = box.home as unknown as BoxSide;
      const away = box.away as unknown as BoxSide;
      const final: AuditFinal = {
        margin: away.pts - home.pts,
        total: away.pts + home.pts,
        h1Margin: away.h1 !== undefined && home.h1 !== undefined ? away.h1 - home.h1 : null,
        h1Total: away.h1 !== undefined && home.h1 !== undefined ? away.h1 + home.h1 : null,
      };
      const start = list[0]!.scheduledStartUtc;
      const close = linesFromRows(lineRows.filter((l) => l.eventId === eventId && l.polledAt < start));
      const day = etDay(start);
      const ff = list.find((p) => p.marketKey === "cbb4f:spread");
      if (ff) {
        const read = (ff.featureSnapshot as unknown as Cbb4fFrozen).read;
        rows.push(...fourFactorsAuditRows(day, `${read.away} @ ${read.home}`, read, close, final));
      }
      const comp = list.filter((p) => p.marketKey.startsWith("cbb:")).map((p) => p.featureSnapshot as unknown as CbbFrozenRead);
      if (comp.length) rows.push(...compositeAuditRows(day, `${comp[0]!.away} @ ${comp[0]!.home}`, comp, close, final));
    }
    if (!rows.length) return null;
    return { ...audit(rows), games: new Set(rows.map((r) => `${r.day}|${r.game}`)).size };
  },
  ["cbb-audit-v1"],
  { revalidate: 3600 }
);
