-- CreateEnum
CREATE TYPE "stop_status" AS ENUM ('planned', 'arrived', 'completed', 'failed');

-- AlterTable
ALTER TABLE "route_stops" ADD COLUMN     "arrived_at" TIMESTAMPTZ(3),
ADD COLUMN     "failure_reason" TEXT,
ADD COLUMN     "finished_at" TIMESTAMPTZ(3),
ADD COLUMN     "status" "stop_status" NOT NULL DEFAULT 'planned';

-- CreateTable
CREATE TABLE "proofs_of_delivery" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "stop_id" UUID NOT NULL,
    "recipient_name" TEXT NOT NULL,
    "photo_key" TEXT,
    "signature_key" TEXT,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "proofs_of_delivery_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "proofs_of_delivery_stop_id_key" ON "proofs_of_delivery"("stop_id");

-- CreateIndex
CREATE INDEX "route_stops_leg_id_idx" ON "route_stops"("leg_id");

-- AddForeignKey
ALTER TABLE "proofs_of_delivery" ADD CONSTRAINT "proofs_of_delivery_stop_id_fkey" FOREIGN KEY ("stop_id") REFERENCES "route_stops"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "route_stops"
  ADD CONSTRAINT "route_stops_finished_check"
    CHECK (("status" IN ('completed', 'failed')) = ("finished_at" IS NOT NULL)),
  ADD CONSTRAINT "route_stops_failure_check"
    CHECK (("status" = 'failed') = ("failure_reason" IS NOT NULL));

ALTER TABLE "proofs_of_delivery" ADD CONSTRAINT "proofs_of_delivery_file_check"
  CHECK ("photo_key" IS NOT NULL OR "signature_key" IS NOT NULL);

-- Only open stops count from now on. After a failed try, the leg goes on another route.
ALTER TABLE "route_stops" DROP CONSTRAINT "route_stops_one_route_per_leg";
ALTER TABLE "route_stops" ADD CONSTRAINT "route_stops_one_route_per_leg"
  EXCLUDE USING gist ("leg_id" WITH =, "route_id" WITH <>) WHERE ("finished_at" IS NULL);
