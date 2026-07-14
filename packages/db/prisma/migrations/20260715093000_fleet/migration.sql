-- CreateEnum
CREATE TYPE "route_status" AS ENUM ('draft', 'started', 'finished');

-- CreateEnum
CREATE TYPE "stop_kind" AS ENUM ('pickup', 'delivery');

-- CreateTable
CREATE TABLE "vehicles" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "code" TEXT NOT NULL,
    "license_plate" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "vehicles_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "drivers" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "user_id" UUID NOT NULL,
    "phone" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "drivers_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "driver_assignments" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "driver_id" UUID NOT NULL,
    "vehicle_id" UUID NOT NULL,
    "day" DATE NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "driver_assignments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "routes" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "day" DATE NOT NULL,
    "warehouse_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "status" "route_status" NOT NULL DEFAULT 'draft',
    "assignment_id" UUID,
    "version" INTEGER NOT NULL DEFAULT 1,
    "started_at" TIMESTAMPTZ(3),
    "finished_at" TIMESTAMPTZ(3),
    "created_by_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "routes_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "route_stops" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "route_id" UUID NOT NULL,
    "leg_id" UUID NOT NULL,
    "kind" "stop_kind" NOT NULL,
    "position" INTEGER NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "route_stops_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "vehicles_code_key" ON "vehicles"("code");

-- CreateIndex
CREATE UNIQUE INDEX "vehicles_license_plate_key" ON "vehicles"("license_plate");

-- CreateIndex
CREATE UNIQUE INDEX "drivers_user_id_key" ON "drivers"("user_id");

-- CreateIndex
CREATE UNIQUE INDEX "driver_assignments_driver_id_day_key" ON "driver_assignments"("driver_id", "day");

-- CreateIndex
CREATE UNIQUE INDEX "driver_assignments_vehicle_id_day_key" ON "driver_assignments"("vehicle_id", "day");

-- CreateIndex
CREATE UNIQUE INDEX "driver_assignments_id_day_key" ON "driver_assignments"("id", "day");


-- CreateIndex
CREATE INDEX "routes_assignment_id_idx" ON "routes"("assignment_id");

-- CreateIndex
CREATE UNIQUE INDEX "routes_day_warehouse_id_name_key" ON "routes"("day", "warehouse_id", "name");

-- CreateIndex
CREATE UNIQUE INDEX "route_stops_route_id_position_key" ON "route_stops"("route_id", "position");

-- CreateIndex
CREATE UNIQUE INDEX "route_stops_route_id_leg_id_kind_key" ON "route_stops"("route_id", "leg_id", "kind");

-- AddForeignKey
ALTER TABLE "drivers" ADD CONSTRAINT "drivers_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "driver_assignments" ADD CONSTRAINT "driver_assignments_driver_id_fkey" FOREIGN KEY ("driver_id") REFERENCES "drivers"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "driver_assignments" ADD CONSTRAINT "driver_assignments_vehicle_id_fkey" FOREIGN KEY ("vehicle_id") REFERENCES "vehicles"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "routes" ADD CONSTRAINT "routes_warehouse_id_fkey" FOREIGN KEY ("warehouse_id") REFERENCES "warehouses"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "routes" ADD CONSTRAINT "routes_assignment_id_day_fkey" FOREIGN KEY ("assignment_id", "day") REFERENCES "driver_assignments"("id", "day") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "route_stops" ADD CONSTRAINT "route_stops_route_id_fkey" FOREIGN KEY ("route_id") REFERENCES "routes"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "route_stops" ADD CONSTRAINT "route_stops_leg_id_fkey" FOREIGN KEY ("leg_id") REFERENCES "shipment_legs"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "routes"
  ADD CONSTRAINT "routes_started_check"
    CHECK (("status" = 'draft') = ("started_at" IS NULL)),
  ADD CONSTRAINT "routes_finished_check"
    CHECK (("status" = 'finished') = ("finished_at" IS NOT NULL)),
  -- Nobody drives off without a driver and a vehicle.
  ADD CONSTRAINT "routes_assigned_check"
    CHECK ("status" = 'draft' OR "assignment_id" IS NOT NULL);

ALTER TABLE "route_stops" ADD CONSTRAINT "route_stops_position_check" CHECK ("position" >= 1);

-- A leg is on one route at most: two stops with the same leg have the same route.
ALTER TABLE "route_stops" ADD CONSTRAINT "route_stops_one_route_per_leg"
  EXCLUDE USING gist ("leg_id" WITH =, "route_id" WITH <>);
