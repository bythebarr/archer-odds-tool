-- The closing number, quote time and whole closing quote on a settlement, for
-- the CBB decision ledger (src/lib/cbb/decision.ts, docs/cbb-decision-tracking.md).
-- Additive only: three nullable columns, no backfill, no existing row changes.
-- Reversible by dropping the three columns.

-- AlterTable
ALTER TABLE "PredictionSettlement" ADD COLUMN "closingLine" DOUBLE PRECISION,
ADD COLUMN "closingQuotedAt" TIMESTAMP(3),
ADD COLUMN "closingQuote" JSONB;
