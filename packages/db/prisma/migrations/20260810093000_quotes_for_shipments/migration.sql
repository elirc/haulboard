-- Null for a quote that makes a new shipment when it is booked, as all of them did so far.
ALTER TABLE "quotes" ADD COLUMN     "for_shipment_id" UUID;

ALTER TABLE "quotes" ADD CONSTRAINT "quotes_for_shipment_id_fkey" FOREIGN KEY ("for_shipment_id") REFERENCES "shipments"("id") ON DELETE SET NULL ON UPDATE CASCADE;
