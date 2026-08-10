-- AlterEnum
ALTER TYPE "order_status" ADD VALUE 'packed';
ALTER TYPE "order_status" ADD VALUE 'cancelled';

-- AlterTable
ALTER TABLE "orders" ADD COLUMN     "cancelled_at" TIMESTAMPTZ(3),
ADD COLUMN     "packed_at" TIMESTAMPTZ(3);

-- CreateTable
CREATE TABLE "packages" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "order_id" UUID NOT NULL,
    "customer_id" UUID NOT NULL,
    "shipment_id" UUID NOT NULL,
    "number" INTEGER NOT NULL,
    "weight_grams" INTEGER NOT NULL,
    "length_mm" INTEGER NOT NULL,
    "width_mm" INTEGER NOT NULL,
    "height_mm" INTEGER NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "packages_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "package_lines" (
    "package_id" UUID NOT NULL,
    "sku_id" UUID NOT NULL,
    "customer_id" UUID NOT NULL,
    "quantity" INTEGER NOT NULL,

    CONSTRAINT "package_lines_pkey" PRIMARY KEY ("package_id","sku_id")
);

-- CreateIndex
CREATE INDEX "packages_shipment_id_idx" ON "packages"("shipment_id");

-- CreateIndex
CREATE UNIQUE INDEX "packages_order_id_number_key" ON "packages"("order_id", "number");

-- CreateIndex
CREATE UNIQUE INDEX "packages_id_customer_id_key" ON "packages"("id", "customer_id");

-- AddForeignKey
ALTER TABLE "packages" ADD CONSTRAINT "packages_order_id_customer_id_fkey" FOREIGN KEY ("order_id", "customer_id") REFERENCES "orders"("id", "customer_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "packages" ADD CONSTRAINT "packages_shipment_id_fkey" FOREIGN KEY ("shipment_id") REFERENCES "shipments"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "package_lines" ADD CONSTRAINT "package_lines_package_id_customer_id_fkey" FOREIGN KEY ("package_id", "customer_id") REFERENCES "packages"("id", "customer_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "package_lines" ADD CONSTRAINT "package_lines_sku_id_customer_id_fkey" FOREIGN KEY ("sku_id", "customer_id") REFERENCES "skus"("id", "customer_id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "packages"
  ADD CONSTRAINT "packages_number_check" CHECK ("number" > 0);
ALTER TABLE "package_lines"
  ADD CONSTRAINT "package_lines_quantity_check" CHECK ("quantity" > 0);
