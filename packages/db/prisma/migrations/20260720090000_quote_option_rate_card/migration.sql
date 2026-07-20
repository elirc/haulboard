-- A saved rate card never changes, so its id explains the price of an option for good.
-- There are still no quotes, so the column needs no default and no backfill.
ALTER TABLE "quote_options" ADD COLUMN "rate_card_id" UUID NOT NULL;

ALTER TABLE "quote_options" ADD CONSTRAINT "quote_options_rate_card_id_fkey" FOREIGN KEY ("rate_card_id") REFERENCES "rate_cards"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
