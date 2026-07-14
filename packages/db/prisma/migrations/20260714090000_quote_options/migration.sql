-- A quote compares service levels, so the level belongs to the option. Nothing has
-- written to these two tables yet, so no backfill is needed.
ALTER TABLE "quotes"
  DROP COLUMN "service_level",
  ADD COLUMN "missing_carriers" JSONB NOT NULL DEFAULT '[]';

ALTER TABLE "quote_options"
  ADD COLUMN "service_level" "service_level" NOT NULL,
  ADD COLUMN "cost_currency" CHAR(3) NOT NULL DEFAULT 'USD';
