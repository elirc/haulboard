CREATE SEQUENCE "receipt_reference_seq";

CREATE FUNCTION next_receipt_reference() RETURNS text LANGUAGE sql VOLATILE AS
$$ SELECT 'RCV-' || lpad(nextval('receipt_reference_seq')::text, 8, '0') $$;

-- CreateEnum
CREATE TYPE "receipt_status" AS ENUM ('expected', 'arrived', 'counting', 'completed');

-- CreateTable
CREATE TABLE "inbound_receipts" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "reference" TEXT NOT NULL DEFAULT next_receipt_reference(),
    "customer_id" UUID NOT NULL,
    "warehouse_id" UUID NOT NULL,
    "status" "receipt_status" NOT NULL DEFAULT 'expected',
    "customer_ref" TEXT,
    "expected_on" DATE,
    "dock_bin_id" UUID,
    "arrived_at" TIMESTAMPTZ(3),
    "completed_at" TIMESTAMPTZ(3),
    "created_by_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "inbound_receipts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "inbound_receipt_lines" (
    "receipt_id" UUID NOT NULL,
    "sku_id" UUID NOT NULL,
    "customer_id" UUID NOT NULL,
    "expected_quantity" INTEGER NOT NULL,
    "counted_quantity" INTEGER,
    "counted_by_id" UUID,

    CONSTRAINT "inbound_receipt_lines_pkey" PRIMARY KEY ("receipt_id","sku_id")
);

-- CreateIndex
CREATE UNIQUE INDEX "inbound_receipts_reference_key" ON "inbound_receipts"("reference");

-- CreateIndex
CREATE INDEX "inbound_receipts_customer_id_created_at_idx" ON "inbound_receipts"("customer_id", "created_at" DESC);

-- CreateIndex
CREATE INDEX "inbound_receipts_warehouse_id_status_created_at_idx" ON "inbound_receipts"("warehouse_id", "status", "created_at" DESC);

-- CreateIndex
CREATE UNIQUE INDEX "inbound_receipts_id_customer_id_key" ON "inbound_receipts"("id", "customer_id");

-- What is in a bin. The unique index starts with the SKU and does not help there.
CREATE INDEX "stock_levels_bin_id_idx" ON "stock_levels"("bin_id");

-- AddForeignKey
ALTER TABLE "inbound_receipts" ADD CONSTRAINT "inbound_receipts_customer_id_fkey" FOREIGN KEY ("customer_id") REFERENCES "customers"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "inbound_receipts" ADD CONSTRAINT "inbound_receipts_warehouse_id_fkey" FOREIGN KEY ("warehouse_id") REFERENCES "warehouses"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "inbound_receipts" ADD CONSTRAINT "inbound_receipts_dock_bin_id_fkey" FOREIGN KEY ("dock_bin_id") REFERENCES "bins"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "inbound_receipt_lines" ADD CONSTRAINT "inbound_receipt_lines_receipt_id_customer_id_fkey" FOREIGN KEY ("receipt_id", "customer_id") REFERENCES "inbound_receipts"("id", "customer_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "inbound_receipt_lines" ADD CONSTRAINT "inbound_receipt_lines_sku_id_customer_id_fkey" FOREIGN KEY ("sku_id", "customer_id") REFERENCES "skus"("id", "customer_id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "inbound_receipts"
  ADD CONSTRAINT "inbound_receipts_arrived_check"
    CHECK ("status" = 'expected' OR ("dock_bin_id" IS NOT NULL AND "arrived_at" IS NOT NULL)),
  ADD CONSTRAINT "inbound_receipts_completed_check"
    CHECK (("status" = 'completed') = ("completed_at" IS NOT NULL));

ALTER TABLE "inbound_receipt_lines"
  ADD CONSTRAINT "inbound_receipt_lines_expected_check" CHECK ("expected_quantity" >= 0),
  ADD CONSTRAINT "inbound_receipt_lines_counted_check" CHECK ("counted_quantity" >= 0);
