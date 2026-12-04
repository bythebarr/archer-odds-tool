-- The CBB matchup composite's daily TeamRankings snapshot (lib/cbb,
-- docs/cbb-composite.md). Additive only: one new table, nothing else touched.
-- Reversible by dropping it.

-- CreateTable
CREATE TABLE "CbbTeamStat" (
    "id" TEXT NOT NULL,
    "asOf" TEXT NOT NULL,
    "stat" TEXT NOT NULL,
    "teamSlug" TEXT NOT NULL,
    "teamName" TEXT NOT NULL,
    "season" DOUBLE PRECISION,
    "last3" DOUBLE PRECISION,
    "last1" DOUBLE PRECISION,
    "home" DOUBLE PRECISION,
    "away" DOUBLE PRECISION,
    "prevSeason" DOUBLE PRECISION,
    "pulledAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CbbTeamStat_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "CbbTeamStat_asOf_stat_teamSlug_key" ON "CbbTeamStat"("asOf", "stat", "teamSlug");

-- CreateIndex
CREATE INDEX "CbbTeamStat_asOf_idx" ON "CbbTeamStat"("asOf");
