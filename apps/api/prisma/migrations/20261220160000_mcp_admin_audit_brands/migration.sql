ALTER TABLE "audit_events" ADD COLUMN "brand_ids" UUID[] NOT NULL DEFAULT ARRAY[]::UUID[];
CREATE INDEX "audit_events_brand_ids_idx" ON "audit_events" USING GIN ("brand_ids");
