-- For the daily clean-up, which deletes the oldest rows.
CREATE INDEX "processed_events_processed_at_idx" ON "processed_events"("processed_at");
