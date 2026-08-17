-- CreateTable
CREATE TABLE "lane_durations" (
    "origin" TEXT NOT NULL,
    "destination" TEXT NOT NULL,
    "service_level" "service_level" NOT NULL,
    "status" "shipment_status" NOT NULL,
    "minutes" INTEGER NOT NULL,
    "shipments" INTEGER NOT NULL,
    "counted_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "lane_durations_pkey" PRIMARY KEY ("origin","destination","service_level","status")
);
