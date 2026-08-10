-- CreateTable
CREATE TABLE "tracking_polls" (
    "leg_id" UUID NOT NULL,
    "polled_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "tracking_polls_pkey" PRIMARY KEY ("leg_id")
);

-- AddForeignKey
ALTER TABLE "tracking_polls" ADD CONSTRAINT "tracking_polls_leg_id_fkey" FOREIGN KEY ("leg_id") REFERENCES "shipment_legs"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
