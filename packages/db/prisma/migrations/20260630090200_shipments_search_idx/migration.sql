-- Search on any part of our reference or the customer's own.
CREATE INDEX CONCURRENTLY "shipments_search_idx" ON "shipments" USING GIN ("reference" gin_trgm_ops, "customer_ref" gin_trgm_ops);
