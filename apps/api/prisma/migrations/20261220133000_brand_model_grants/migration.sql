CREATE TABLE "brand_model_grants" (
    "id" UUID NOT NULL,
    "brand_id" UUID NOT NULL,
    "micro_usd" INTEGER NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "brand_model_grants_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "brand_model_grants_positive" CHECK ("micro_usd" > 0),
    CONSTRAINT "brand_model_grants_brand_id_fkey" FOREIGN KEY ("brand_id") REFERENCES "brands"("id") ON DELETE CASCADE
);

CREATE INDEX "brand_model_grants_brand_id_created_at_idx" ON "brand_model_grants"("brand_id", "created_at");
