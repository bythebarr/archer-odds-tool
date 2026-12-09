/**
 * The CBB prospective test's scorecard (docs/cbb-decision-tracking.md): every
 * frozen cohort set, from the decision ledger and its settlements. Read-only.
 *
 *   npx tsx scripts/cbb-decision-report.ts [out.md]
 *
 * Needs DATABASE_URL. Prints Markdown (and writes it to out.md when given).
 */
import { writeFileSync } from "fs";
import { prisma } from "@/lib/prisma";
import { loadLedger } from "@/lib/cbb/decisionTrack";
import { evaluate, formatReport } from "@/lib/cbb/decisionEval";
import { COHORT_SETS } from "@/lib/cbb/cohorts";

async function main() {
  const rows = await loadLedger();
  const md = COHORT_SETS.map((set) => formatReport(evaluate(set, rows))).join("\n---\n\n");
  process.stdout.write(md);
  if (process.argv[2]) writeFileSync(process.argv[2], md);
  await prisma.$disconnect();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
