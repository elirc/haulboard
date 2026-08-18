-- AlterEnum
ALTER TYPE "order_status" ADD VALUE 'dispatched' BEFORE 'cancelled';

-- AlterTable
ALTER TABLE "orders" ADD COLUMN     "dispatched_at" TIMESTAMPTZ(3);
