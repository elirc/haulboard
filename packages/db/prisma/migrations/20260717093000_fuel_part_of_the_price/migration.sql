-- The invoice shows fuel as a line of its own, and it has to be the amount from the quote.
-- Quote options are still empty, so the new column needs no default there.
ALTER TABLE "quote_options" ADD COLUMN "fuel_cents" INTEGER NOT NULL;
ALTER TABLE "shipments" ADD COLUMN "fuel_cents" INTEGER;
