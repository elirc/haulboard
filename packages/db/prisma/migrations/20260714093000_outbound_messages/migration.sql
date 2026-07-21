-- CreateEnum
CREATE TYPE "message_channel" AS ENUM ('email', 'sms');

-- CreateEnum
CREATE TYPE "message_status" AS ENUM ('queued', 'sent', 'failed', 'withdrawn');

-- AlterTable
ALTER TABLE "notification_preferences" ADD COLUMN     "email" BOOLEAN,
ADD COLUMN     "sms" BOOLEAN,
ALTER COLUMN "in_app" DROP NOT NULL;

-- CreateTable
CREATE TABLE "notification_contacts" (
    "user_id" UUID NOT NULL,
    "phone" TEXT,
    "time_zone" TEXT NOT NULL,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "notification_contacts_pkey" PRIMARY KEY ("user_id")
);

-- CreateTable
CREATE TABLE "outbound_messages" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "channel" "message_channel" NOT NULL,
    "status" "message_status" NOT NULL DEFAULT 'queued',
    "recipient" TEXT NOT NULL,
    "template" TEXT NOT NULL,
    "subject" TEXT,
    "body" TEXT,
    "secret" BOOLEAN NOT NULL DEFAULT false,
    "time_zone" TEXT,
    "user_id" UUID,
    "customer_id" UUID,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "last_error" TEXT,
    "send_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "sent_at" TIMESTAMPTZ(3),
    "provider_id" TEXT,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "outbound_messages_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "outbound_messages_created_at_id_idx" ON "outbound_messages"("created_at" DESC, "id" DESC);

-- CreateIndex
CREATE INDEX "outbound_messages_recipient_created_at_id_idx" ON "outbound_messages"("recipient", "created_at" DESC, "id" DESC);

-- AddForeignKey
ALTER TABLE "notification_contacts" ADD CONSTRAINT "notification_contacts_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- The job asks every two seconds what is due, and almost every row was sent long ago.
CREATE INDEX "outbound_messages_due_idx" ON "outbound_messages" ("send_at") WHERE "status" = 'queued';
