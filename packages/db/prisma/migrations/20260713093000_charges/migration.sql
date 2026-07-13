-- CreateEnum
CREATE TYPE "charge_type" AS ENUM ('base', 'fuel', 'accessorial', 'storage', 'adjustment', 'cancellation');

-- CreateTable
CREATE TABLE "charges" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "customer_id" UUID NOT NULL,
    "shipment_id" UUID,
    "type" "charge_type" NOT NULL,
    "description" TEXT NOT NULL,
    "amount_cents" INTEGER NOT NULL,
    "currency" CHAR(3) NOT NULL,
    "incurred_at" TIMESTAMPTZ(3) NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "charges_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "charges_customer_id_incurred_at_idx" ON "charges"("customer_id", "incurred_at");

-- CreateIndex
CREATE INDEX "charges_shipment_id_idx" ON "charges"("shipment_id");

-- AddForeignKey
ALTER TABLE "charges" ADD CONSTRAINT "charges_customer_id_fkey" FOREIGN KEY ("customer_id") REFERENCES "customers"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "charges" ADD CONSTRAINT "charges_shipment_id_fkey" FOREIGN KEY ("shipment_id") REFERENCES "shipments"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- A shipment can be delivered twice for real, and is still paid for once. Staff can add
-- as many accessorial charges and adjustments as they need.
CREATE UNIQUE INDEX "charges_once_per_shipment_key" ON "charges" ("shipment_id", "type")
  WHERE "type" IN ('base', 'fuel', 'cancellation');

ALTER TABLE "charges"
  ADD CONSTRAINT "charges_amount_check" CHECK ("type" = 'adjustment' OR "amount_cents" >= 0),
  -- Null is never equal to null, so without this the index above would let a second one in.
  ADD CONSTRAINT "charges_shipment_check"
    CHECK ("type" IN ('storage', 'adjustment') OR "shipment_id" IS NOT NULL);
