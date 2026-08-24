-- CreateEnum
CREATE TYPE "exception_resolution" AS ENUM ('resumed', 'moved_on', 'cancelled');

-- CreateTable
CREATE TABLE "shipment_exceptions" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "shipment_id" UUID NOT NULL,
    "customer_id" UUID NOT NULL,
    "leg_id" UUID,
    "reason" TEXT,
    "source" TEXT NOT NULL,
    "occurred_at" TIMESTAMPTZ(3) NOT NULL,
    "assignee_id" UUID,
    "resolution" "exception_resolution",
    "resolved_at" TIMESTAMPTZ(3),
    "resolved_by_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "shipment_exceptions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "exception_notes" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "exception_id" UUID NOT NULL,
    "author_id" UUID NOT NULL,
    "text" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "exception_notes_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "shipment_exceptions_shipment_id_idx" ON "shipment_exceptions"("shipment_id");

-- CreateIndex
CREATE INDEX "shipment_exceptions_created_at_id_idx" ON "shipment_exceptions"("created_at" DESC, "id" DESC);

-- CreateIndex
CREATE INDEX "exception_notes_exception_id_created_at_idx" ON "exception_notes"("exception_id", "created_at");

-- AddForeignKey
ALTER TABLE "shipment_exceptions" ADD CONSTRAINT "shipment_exceptions_shipment_id_fkey" FOREIGN KEY ("shipment_id") REFERENCES "shipments"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "shipment_exceptions" ADD CONSTRAINT "shipment_exceptions_customer_id_fkey" FOREIGN KEY ("customer_id") REFERENCES "customers"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "shipment_exceptions" ADD CONSTRAINT "shipment_exceptions_leg_id_fkey" FOREIGN KEY ("leg_id") REFERENCES "shipment_legs"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "exception_notes" ADD CONSTRAINT "exception_notes_exception_id_fkey" FOREIGN KEY ("exception_id") REFERENCES "shipment_exceptions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "shipment_exceptions"
  ADD CONSTRAINT "shipment_exceptions_resolved_check" CHECK (("resolved_at" IS NULL) = ("resolution" IS NULL));

-- A shipment is in one status at a time, so it has at most one open exception.
CREATE UNIQUE INDEX "shipment_exceptions_open_key" ON "shipment_exceptions" ("shipment_id") WHERE "resolved_at" IS NULL;

-- The queue: what has waited longest comes first. The resolved ones pile up and stay out of it.
CREATE INDEX "shipment_exceptions_open_idx" ON "shipment_exceptions" ("created_at", "id") WHERE "resolved_at" IS NULL;

-- Shipments that have a problem right now. The index on `status` finds them, and there are few.
-- What was solved before today is in the status history.
INSERT INTO "shipment_exceptions" ("shipment_id", "customer_id", "leg_id", "reason", "source", "occurred_at", "created_at")
SELECT s."id", s."customer_id", l."id", h."reason", h."source", h."occurred_at", h."recorded_at"
FROM "shipments" s
JOIN LATERAL (
  SELECT "reason", "source", "occurred_at", "recorded_at"
  FROM "shipment_status_history"
  WHERE "shipment_id" = s."id" AND "to_status" = 'exception'
  ORDER BY "id" DESC
  LIMIT 1
) h ON true
LEFT JOIN LATERAL (
  SELECT "id"
  FROM "shipment_legs"
  WHERE "shipment_id" = s."id" AND "status" = 'exception'
  ORDER BY "sequence" DESC
  LIMIT 1
) l ON true
WHERE s."status" = 'exception';
