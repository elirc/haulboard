-- The poller looks for legs on their way every five minutes. One statement per file: CONCURRENTLY cannot run in a transaction.
CREATE INDEX CONCURRENTLY "shipment_legs_carrier_id_status_status_occurred_at_idx" ON "shipment_legs"("carrier_id", "status", "status_occurred_at");
