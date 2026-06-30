-- Staff list all shipments, newest first. One statement per file: CONCURRENTLY cannot run in a transaction.
CREATE INDEX CONCURRENTLY "shipments_created_at_id_idx" ON "shipments"("created_at" DESC, "id" DESC);
