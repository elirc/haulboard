-- Lets a GiST constraint compare plain columns as well as ranges.
CREATE EXTENSION IF NOT EXISTS btree_gist;

-- CreateTable
CREATE TABLE "rate_cards" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "customer_id" UUID,
    "name" TEXT NOT NULL,
    "currency" CHAR(3) NOT NULL,
    "valid_from" DATE NOT NULL,
    "valid_to" DATE,
    "fuel_surcharge_bps" INTEGER NOT NULL DEFAULT 0,
    "withdrawn_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "rate_cards_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "rate_card_lines" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "rate_card_id" UUID NOT NULL,
    "service_level" "service_level" NOT NULL,
    "zone" SMALLINT NOT NULL,
    "max_weight_lb" INTEGER NOT NULL,
    "price_cents" INTEGER NOT NULL,

    CONSTRAINT "rate_card_lines_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "rate_cards_customer_id_valid_from_idx" ON "rate_cards"("customer_id", "valid_from");

-- CreateIndex
CREATE UNIQUE INDEX "rate_card_lines_band_key" ON "rate_card_lines"("rate_card_id", "service_level", "zone", "max_weight_lb");

-- AddForeignKey
ALTER TABLE "rate_cards" ADD CONSTRAINT "rate_cards_customer_id_fkey" FOREIGN KEY ("customer_id") REFERENCES "customers"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "rate_card_lines" ADD CONSTRAINT "rate_card_lines_rate_card_id_fkey" FOREIGN KEY ("rate_card_id") REFERENCES "rate_cards"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "rate_cards"
  ADD CONSTRAINT "rate_cards_period_check" CHECK ("valid_to" IS NULL OR "valid_to" >= "valid_from"),
  ADD CONSTRAINT "rate_cards_fuel_check" CHECK ("fuel_surcharge_bps" BETWEEN 0 AND 10000);

ALTER TABLE "rate_card_lines"
  ADD CONSTRAINT "rate_card_lines_values_check"
  CHECK ("zone" BETWEEN 1 AND 8 AND "max_weight_lb" > 0 AND "price_cents" > 0);

-- One card per customer and currency on any day, not counting withdrawn ones. NULL is
-- never equal to NULL, so the default cards need a stand-in id to be compared with
-- each other.
ALTER TABLE "rate_cards" ADD CONSTRAINT "rate_cards_no_overlap" EXCLUDE USING gist (
  (COALESCE("customer_id", '00000000-0000-0000-0000-000000000000'::uuid)) WITH =,
  "currency" WITH =,
  daterange("valid_from", "valid_to", '[]') WITH &&
) WHERE ("withdrawn_at" IS NULL);
