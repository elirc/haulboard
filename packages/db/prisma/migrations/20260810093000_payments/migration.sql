-- CreateEnum
CREATE TYPE "payment_status" AS ENUM ('pending', 'succeeded', 'failed');

-- AlterTable
ALTER TABLE "invoices" ADD COLUMN     "paid_at" TIMESTAMPTZ(3),
ADD COLUMN     "paid_cents" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "pending_cents" INTEGER NOT NULL DEFAULT 0;

-- CreateTable
CREATE TABLE "payments" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "invoice_id" UUID NOT NULL,
    "amount_cents" INTEGER NOT NULL,
    "status" "payment_status" NOT NULL DEFAULT 'pending',
    "idempotency_key" TEXT NOT NULL,
    "card_token" TEXT,
    "provider_id" TEXT,
    "failure_reason" TEXT,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "asked_at" TIMESTAMPTZ(3),
    "next_try_at" TIMESTAMPTZ(3),
    "last_error" TEXT,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "completed_at" TIMESTAMPTZ(3),

    CONSTRAINT "payments_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "payments_invoice_id_idempotency_key_key" ON "payments"("invoice_id", "idempotency_key");

-- AddForeignKey
ALTER TABLE "payments" ADD CONSTRAINT "payments_invoice_id_fkey" FOREIGN KEY ("invoice_id") REFERENCES "invoices"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- What the `payments` job looks for every two seconds. It is nearly always empty.
CREATE INDEX "payments_due_idx" ON "payments" ("next_try_at") WHERE "status" = 'pending';

ALTER TABLE "payments" ADD CONSTRAINT "payments_amount_check" CHECK ("amount_cents" > 0);

-- Nobody pays more than the invoice, also not with two payments at the same moment.
ALTER TABLE "invoices" ADD CONSTRAINT "invoices_paid_check" CHECK (
  "paid_cents" >= 0 AND "pending_cents" >= 0 AND "paid_cents" + "pending_cents" <= "total_cents"
);
ALTER TABLE "invoices" ADD CONSTRAINT "invoices_status_paid_check"
  CHECK (("status" = 'paid') = ("paid_cents" = "total_cents"));
