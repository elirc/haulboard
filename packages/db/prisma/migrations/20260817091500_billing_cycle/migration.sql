-- CreateEnum
CREATE TYPE "billing_cycle" AS ENUM ('monthly', 'per_delivery');

-- AlterTable
-- Everybody has had a monthly invoice so far.
ALTER TABLE "customers" ADD COLUMN     "billing_cycle" "billing_cycle" NOT NULL DEFAULT 'monthly';
