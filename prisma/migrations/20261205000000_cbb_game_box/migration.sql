-- ESPN team box scores for the CBB four-factors model's own ratings
-- (lib/cbb/boxScores.ts, lib/cbb/ratings.ts, docs/cbb-four-factors.md).
-- Additive only: one new table, nothing else touched. Reversible by dropping it.

-- CreateTable
CREATE TABLE "CbbGameBox" (
    "eventId" TEXT NOT NULL,
    "day" TEXT NOT NULL,
    "season" INTEGER NOT NULL,
    "neutral" BOOLEAN NOT NULL,
    "periods" INTEGER NOT NULL,
    "homeId" TEXT NOT NULL,
    "awayId" TEXT NOT NULL,
    "homeD1" BOOLEAN NOT NULL,
    "awayD1" BOOLEAN NOT NULL,
    "home" JSONB NOT NULL,
    "away" JSONB NOT NULL,
    "pulledAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CbbGameBox_pkey" PRIMARY KEY ("eventId")
);

-- CreateIndex
CREATE INDEX "CbbGameBox_season_day_idx" ON "CbbGameBox"("season", "day");
