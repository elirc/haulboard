-- AlterTable
ALTER TABLE "orders" ADD COLUMN     "picked_at" TIMESTAMPTZ(3);

-- AlterTable
ALTER TABLE "pick_tasks" ADD COLUMN     "claimed_at" TIMESTAMPTZ(3),
ADD COLUMN     "done_at" TIMESTAMPTZ(3),
ADD COLUMN     "packing_bin_id" UUID,
ADD COLUMN     "picked_quantity" INTEGER,
ADD COLUMN     "picker_id" UUID;

-- AddForeignKey
ALTER TABLE "pick_tasks" ADD CONSTRAINT "pick_tasks_packing_bin_id_fkey" FOREIGN KEY ("packing_bin_id") REFERENCES "bins"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "pick_tasks"
  ADD CONSTRAINT "pick_tasks_picker_check" CHECK (("status" = 'open') = ("picker_id" IS NULL)),
  ADD CONSTRAINT "pick_tasks_done_check" CHECK (("status" = 'done') = ("picked_quantity" IS NOT NULL)),
  ADD CONSTRAINT "pick_tasks_picked_check" CHECK ("picked_quantity" BETWEEN 0 AND "quantity"),
  ADD CONSTRAINT "pick_tasks_packing_check" CHECK ("picked_quantity" = 0 OR ("picked_quantity" IS NULL) = ("packing_bin_id" IS NULL));
