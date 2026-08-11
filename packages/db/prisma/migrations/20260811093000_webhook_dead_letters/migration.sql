-- CreateTable
CREATE TABLE "webhook_dead_letters" (
    "id" UUID NOT NULL,
    "subscription_id" UUID NOT NULL,
    "customer_id" UUID NOT NULL,
    "event_id" UUID NOT NULL,
    "event_type" TEXT NOT NULL,
    "body" TEXT NOT NULL,
    "attempts" INTEGER NOT NULL,
    "response_status" INTEGER,
    "response_body" TEXT,
    "last_error" TEXT NOT NULL,
    "correlation_id" TEXT,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "webhook_dead_letters_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "webhook_dead_letters_created_at_id_idx" ON "webhook_dead_letters"("created_at" DESC, "id" DESC);

-- CreateIndex
CREATE INDEX "webhook_dead_letters_customer_id_created_at_id_idx" ON "webhook_dead_letters"("customer_id", "created_at" DESC, "id" DESC);

-- CreateIndex
CREATE INDEX "webhook_dead_letters_subscription_id_created_at_id_idx" ON "webhook_dead_letters"("subscription_id", "created_at" DESC, "id" DESC);

-- AddForeignKey
ALTER TABLE "webhook_dead_letters" ADD CONSTRAINT "webhook_dead_letters_subscription_id_fkey" FOREIGN KEY ("subscription_id") REFERENCES "webhook_subscriptions"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- What failed for good before this table existed. The table is young, so one statement is
-- enough. A delivery has no time for its last try, but `next_try_at` is within two minutes of it.
INSERT INTO "webhook_dead_letters" (
    "id", "subscription_id", "customer_id", "event_id", "event_type", "body", "attempts",
    "response_status", "response_body", "last_error", "correlation_id", "created_at"
)
SELECT
    "id", "subscription_id", "customer_id", "event_id", "event_type", "body", "attempts",
    "response_status", "response_body", COALESCE("last_error", ''), "correlation_id", "next_try_at"
FROM "webhook_deliveries"
WHERE "status" = 'failed' AND "event_type" <> 'webhook.test';
