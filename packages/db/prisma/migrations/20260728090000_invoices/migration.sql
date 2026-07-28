-- CreateEnum
CREATE TYPE "invoice_status" AS ENUM ('issued', 'overdue');

-- CreateTable
CREATE TABLE "invoices" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "number" TEXT NOT NULL,
    "customer_id" UUID NOT NULL,
    "billing_name" TEXT NOT NULL,
    "billing_email" TEXT NOT NULL,
    "currency" CHAR(3) NOT NULL,
    "total_cents" INTEGER NOT NULL,
    "status" "invoice_status" NOT NULL DEFAULT 'issued',
    "period_end" TIMESTAMPTZ(3) NOT NULL,
    "issued_at" TIMESTAMPTZ(3) NOT NULL,
    "due_date" DATE NOT NULL,

    CONSTRAINT "invoices_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "invoice_counters" (
    "year" INTEGER NOT NULL,
    "last_number" INTEGER NOT NULL,

    CONSTRAINT "invoice_counters_pkey" PRIMARY KEY ("year")
);

-- AlterTable
ALTER TABLE "charges" ADD COLUMN "invoice_id" UUID;

-- CreateIndex
CREATE UNIQUE INDEX "invoices_number_key" ON "invoices"("number");

-- CreateIndex
CREATE INDEX "invoices_customer_id_period_end_idx" ON "invoices"("customer_id", "period_end");

-- CreateIndex
CREATE INDEX "invoices_status_due_date_idx" ON "invoices"("status", "due_date");

-- CreateIndex
CREATE UNIQUE INDEX "invoices_id_customer_id_currency_key" ON "invoices"("id", "customer_id", "currency");

-- CreateIndex
CREATE INDEX "charges_invoice_id_idx" ON "charges"("invoice_id");

-- AddForeignKey
ALTER TABLE "invoices" ADD CONSTRAINT "invoices_customer_id_fkey" FOREIGN KEY ("customer_id") REFERENCES "customers"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- With three columns, a charge cannot get onto the invoice of another customer, or onto one
-- in another currency.
-- AddForeignKey
ALTER TABLE "charges" ADD CONSTRAINT "charges_invoice_id_customer_id_currency_fkey" FOREIGN KEY ("invoice_id", "customer_id", "currency") REFERENCES "invoices"("id", "customer_id", "currency") ON DELETE RESTRICT ON UPDATE CASCADE;

-- What the next invoices will take. It stays small, however many charges there are.
CREATE INDEX "charges_uninvoiced_idx" ON "charges" ("customer_id", "incurred_at")
  WHERE "invoice_id" IS NULL;

ALTER TABLE "invoices" ADD CONSTRAINT "invoices_total_check" CHECK ("total_cents" > 0);
