-- CreateEnum
CREATE TYPE "bin_kind" AS ENUM ('dock', 'storage', 'packing');

-- CreateEnum
CREATE TYPE "stock_movement_kind" AS ENUM ('receive', 'move', 'reserve', 'release', 'ship', 'adjust');

-- CreateTable
CREATE TABLE "warehouses" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "time_zone" TEXT NOT NULL,
    "address" JSONB NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "warehouses_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "bins" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "warehouse_id" UUID NOT NULL,
    "code" TEXT NOT NULL,
    "zone" TEXT NOT NULL,
    "kind" "bin_kind" NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "bins_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "skus" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "customer_id" UUID NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "skus_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "stock_levels" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "sku_id" UUID NOT NULL,
    "bin_id" UUID NOT NULL,
    "customer_id" UUID NOT NULL,
    "on_hand" INTEGER NOT NULL DEFAULT 0,
    "reserved" INTEGER NOT NULL DEFAULT 0,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "stock_levels_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "stock_movements" (
    "id" BIGSERIAL NOT NULL,
    "kind" "stock_movement_kind" NOT NULL,
    "sku_id" UUID NOT NULL,
    "bin_id" UUID NOT NULL,
    "customer_id" UUID NOT NULL,
    "on_hand_change" INTEGER NOT NULL,
    "reserved_change" INTEGER NOT NULL,
    "cause_type" TEXT,
    "cause_id" TEXT,
    "reason" TEXT,
    "actor_type" TEXT NOT NULL,
    "actor_id" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "stock_movements_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "warehouses_code_key" ON "warehouses"("code");

-- CreateIndex
CREATE UNIQUE INDEX "bins_warehouse_id_code_key" ON "bins"("warehouse_id", "code");

-- CreateIndex
CREATE INDEX "skus_customer_id_created_at_idx" ON "skus"("customer_id", "created_at" DESC);

-- CreateIndex
CREATE UNIQUE INDEX "skus_customer_id_code_key" ON "skus"("customer_id", "code");

-- CreateIndex
CREATE UNIQUE INDEX "skus_id_customer_id_key" ON "skus"("id", "customer_id");

-- CreateIndex
CREATE UNIQUE INDEX "stock_levels_sku_id_bin_id_key" ON "stock_levels"("sku_id", "bin_id");

-- CreateIndex
CREATE INDEX "stock_movements_sku_id_id_idx" ON "stock_movements"("sku_id", "id");

-- AddForeignKey
ALTER TABLE "bins" ADD CONSTRAINT "bins_warehouse_id_fkey" FOREIGN KEY ("warehouse_id") REFERENCES "warehouses"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "skus" ADD CONSTRAINT "skus_customer_id_fkey" FOREIGN KEY ("customer_id") REFERENCES "customers"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_levels" ADD CONSTRAINT "stock_levels_sku_id_customer_id_fkey" FOREIGN KEY ("sku_id", "customer_id") REFERENCES "skus"("id", "customer_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_levels" ADD CONSTRAINT "stock_levels_bin_id_fkey" FOREIGN KEY ("bin_id") REFERENCES "bins"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_movements" ADD CONSTRAINT "stock_movements_sku_id_customer_id_fkey" FOREIGN KEY ("sku_id", "customer_id") REFERENCES "skus"("id", "customer_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_movements" ADD CONSTRAINT "stock_movements_bin_id_fkey" FOREIGN KEY ("bin_id") REFERENCES "bins"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- The last line of defence. StockService checks first, to give a useful answer.
ALTER TABLE "stock_levels"
  ADD CONSTRAINT "stock_levels_on_hand_check" CHECK ("on_hand" >= 0),
  ADD CONSTRAINT "stock_levels_reserved_check" CHECK ("reserved" BETWEEN 0 AND "on_hand");

ALTER TABLE "stock_movements"
  ADD CONSTRAINT "stock_movements_change_check" CHECK ("on_hand_change" <> 0 OR "reserved_change" <> 0),
  ADD CONSTRAINT "stock_movements_reason_check" CHECK ("kind" <> 'adjust' OR "reason" IS NOT NULL);

-- Append-only: a wrong movement is corrected with another one.
CREATE FUNCTION refuse_stock_movement_change() RETURNS trigger LANGUAGE plpgsql AS
$$ BEGIN RAISE EXCEPTION 'stock_movements is append-only'; END $$;

CREATE TRIGGER "stock_movements_append_only"
  BEFORE UPDATE OR DELETE ON "stock_movements"
  FOR EACH ROW EXECUTE FUNCTION refuse_stock_movement_change();
