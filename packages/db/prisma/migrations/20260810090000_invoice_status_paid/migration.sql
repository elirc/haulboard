-- On its own, because PostgreSQL does not let the same transaction use a new value.
-- AlterEnum
ALTER TYPE "invoice_status" ADD VALUE 'paid';
