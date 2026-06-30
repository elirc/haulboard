-- The first history row of a shipment records its creation, so it comes from nowhere.
ALTER TABLE "shipment_status_history" ALTER COLUMN "from_status" DROP NOT NULL;

-- Searching inside references needs trigrams. The index follows in its own migration.
CREATE EXTENSION IF NOT EXISTS pg_trgm;
