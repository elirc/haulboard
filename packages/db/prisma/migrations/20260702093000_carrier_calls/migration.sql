-- CreateEnum
CREATE TYPE "carrier_call_outcome" AS ENUM ('ok', 'timeout', 'unavailable', 'rate_limited', 'rejected');

-- CreateTable
CREATE TABLE "carrier_calls" (
    "id" BIGSERIAL NOT NULL,
    "carrier_id" TEXT NOT NULL,
    "operation" TEXT NOT NULL,
    "attempt" INTEGER NOT NULL,
    "outcome" "carrier_call_outcome" NOT NULL,
    "http_status" INTEGER,
    "duration_ms" INTEGER NOT NULL,
    "correlation_id" TEXT,
    "started_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "carrier_calls_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "carrier_calls_carrier_id_started_at_idx" ON "carrier_calls"("carrier_id", "started_at" DESC);

-- AddForeignKey
ALTER TABLE "carrier_calls" ADD CONSTRAINT "carrier_calls_carrier_id_fkey" FOREIGN KEY ("carrier_id") REFERENCES "carriers"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
