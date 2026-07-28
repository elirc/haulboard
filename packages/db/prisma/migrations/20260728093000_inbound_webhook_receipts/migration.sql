-- CreateEnum
CREATE TYPE "webhook_receipt_status" AS ENUM ('pending', 'processed', 'failed');

-- CreateTable
CREATE TABLE "inbound_webhook_receipts" (
    "id" BIGSERIAL NOT NULL,
    "carrier_id" TEXT NOT NULL,
    "headers" JSONB NOT NULL,
    "body" TEXT NOT NULL,
    "status" "webhook_receipt_status" NOT NULL DEFAULT 'pending',
    "error" TEXT,
    "correlation_id" TEXT,
    "received_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "processed_at" TIMESTAMPTZ(3),

    CONSTRAINT "inbound_webhook_receipts_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "inbound_webhook_receipts_status_received_at_idx" ON "inbound_webhook_receipts"("status", "received_at");

-- AddForeignKey
ALTER TABLE "inbound_webhook_receipts" ADD CONSTRAINT "inbound_webhook_receipts_carrier_id_fkey" FOREIGN KEY ("carrier_id") REFERENCES "carriers"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

