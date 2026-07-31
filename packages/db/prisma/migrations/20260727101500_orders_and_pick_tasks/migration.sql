CREATE SEQUENCE "order_reference_seq";

CREATE FUNCTION next_order_reference() RETURNS text LANGUAGE sql VOLATILE AS
$$ SELECT 'ORD-' || lpad(nextval('order_reference_seq')::text, 7, '0') $$;

-- CreateEnum
CREATE TYPE "order_status" AS ENUM ('new', 'allocated', 'picking', 'picked');

-- CreateEnum
CREATE TYPE "pick_status" AS ENUM ('open', 'claimed', 'done');

-- CreateTable
CREATE TABLE "orders" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "reference" TEXT NOT NULL DEFAULT next_order_reference(),
    "customer_id" UUID NOT NULL,
    "warehouse_id" UUID NOT NULL,
    "status" "order_status" NOT NULL DEFAULT 'new',
    "customer_ref" TEXT,
    "ship_to" JSONB NOT NULL,
    "service_level" "service_level" NOT NULL DEFAULT 'standard',
    "allocated_at" TIMESTAMPTZ(3),
    "created_by_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "orders_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "order_lines" (
    "order_id" UUID NOT NULL,
    "sku_id" UUID NOT NULL,
    "customer_id" UUID NOT NULL,
    "quantity" INTEGER NOT NULL,

    CONSTRAINT "order_lines_pkey" PRIMARY KEY ("order_id","sku_id")
);

-- CreateTable
CREATE TABLE "pick_tasks" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "order_id" UUID NOT NULL,
    "sku_id" UUID NOT NULL,
    "bin_id" UUID NOT NULL,
    "customer_id" UUID NOT NULL,
    "quantity" INTEGER NOT NULL,
    "status" "pick_status" NOT NULL DEFAULT 'open',
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "pick_tasks_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "orders_reference_key" ON "orders"("reference");

-- CreateIndex
CREATE INDEX "orders_customer_id_created_at_idx" ON "orders"("customer_id", "created_at" DESC);

-- CreateIndex
CREATE INDEX "orders_warehouse_id_status_created_at_idx" ON "orders"("warehouse_id", "status", "created_at" DESC);

-- CreateIndex
CREATE INDEX "orders_created_at_id_idx" ON "orders"("created_at" DESC, "id" DESC);

-- CreateIndex
CREATE UNIQUE INDEX "orders_id_customer_id_key" ON "orders"("id", "customer_id");

-- CreateIndex
CREATE UNIQUE INDEX "order_lines_order_id_sku_id_customer_id_key" ON "order_lines"("order_id", "sku_id", "customer_id");

-- CreateIndex
CREATE INDEX "pick_tasks_status_bin_id_idx" ON "pick_tasks"("status", "bin_id");

-- CreateIndex
CREATE UNIQUE INDEX "pick_tasks_order_id_sku_id_bin_id_key" ON "pick_tasks"("order_id", "sku_id", "bin_id");

-- AddForeignKey
ALTER TABLE "orders" ADD CONSTRAINT "orders_customer_id_fkey" FOREIGN KEY ("customer_id") REFERENCES "customers"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "orders" ADD CONSTRAINT "orders_warehouse_id_fkey" FOREIGN KEY ("warehouse_id") REFERENCES "warehouses"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "order_lines" ADD CONSTRAINT "order_lines_order_id_customer_id_fkey" FOREIGN KEY ("order_id", "customer_id") REFERENCES "orders"("id", "customer_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "order_lines" ADD CONSTRAINT "order_lines_sku_id_customer_id_fkey" FOREIGN KEY ("sku_id", "customer_id") REFERENCES "skus"("id", "customer_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pick_tasks" ADD CONSTRAINT "pick_tasks_order_id_sku_id_customer_id_fkey" FOREIGN KEY ("order_id", "sku_id", "customer_id") REFERENCES "order_lines"("order_id", "sku_id", "customer_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pick_tasks" ADD CONSTRAINT "pick_tasks_sku_id_bin_id_fkey" FOREIGN KEY ("sku_id", "bin_id") REFERENCES "stock_levels"("sku_id", "bin_id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "orders"
  ADD CONSTRAINT "orders_allocated_check" CHECK (("status" = 'new') = ("allocated_at" IS NULL));
ALTER TABLE "order_lines"
  ADD CONSTRAINT "order_lines_quantity_check" CHECK ("quantity" > 0);
ALTER TABLE "pick_tasks"
  ADD CONSTRAINT "pick_tasks_quantity_check" CHECK ("quantity" > 0);
