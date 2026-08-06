-- CreateEnum
CREATE TYPE "label_status" AS ENUM ('requested', 'pending', 'ready', 'buy_failed', 'voided', 'void_failed');

-- AlterTable
-- Nullable and without a default, so it is quick on a table of any size.
ALTER TABLE "shipment_legs" ADD COLUMN     "replaced_at" TIMESTAMPTZ(3),
ADD COLUMN     "started_at" TIMESTAMPTZ(3);

-- Legs that are on their way already. We cannot tell when an exception came, so it counts
-- as started, and nobody replaces the legs of goods that have left.
UPDATE "shipment_legs" SET "started_at" = "status_occurred_at"
WHERE "status" NOT IN ('created', 'booked', 'cancelled');

-- CreateTable
CREATE TABLE "carrier_labels" (
    "leg_id" UUID NOT NULL,
    "status" "label_status" NOT NULL DEFAULT 'requested',
    "asked_at" TIMESTAMPTZ(3),
    "claimed_until" TIMESTAMPTZ(3),
    "label_url" TEXT,
    "content_type" TEXT,
    "content" BYTEA,
    "last_error" TEXT,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "carrier_labels_pkey" PRIMARY KEY ("leg_id")
);

-- AddForeignKey
ALTER TABLE "carrier_labels" ADD CONSTRAINT "carrier_labels_leg_id_fkey" FOREIGN KEY ("leg_id") REFERENCES "shipment_legs"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
