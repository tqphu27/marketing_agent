CREATE TABLE "brand_links" (
    "from_brand_id" UUID NOT NULL,
    "to_brand_id" UUID NOT NULL,
    "enabled_by_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "brand_links_pkey" PRIMARY KEY ("from_brand_id", "to_brand_id"),
    CONSTRAINT "brand_links_distinct_brands" CHECK ("from_brand_id" <> "to_brand_id"),
    CONSTRAINT "brand_links_from_fkey" FOREIGN KEY ("from_brand_id") REFERENCES "brands"("id") ON DELETE CASCADE,
    CONSTRAINT "brand_links_to_fkey" FOREIGN KEY ("to_brand_id") REFERENCES "brands"("id") ON DELETE CASCADE,
    CONSTRAINT "brand_links_enabler_fkey" FOREIGN KEY ("enabled_by_id") REFERENCES "users"("id") ON DELETE CASCADE
);
