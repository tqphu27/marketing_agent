-- What the team remembers about a shop (plan 7.4, 4d).
CREATE TABLE "brand_facts" (
    "id" UUID NOT NULL,
    "brand_id" UUID NOT NULL,
    "scope" TEXT NOT NULL DEFAULT 'brand',
    "campaign_id" UUID,
    "topic" TEXT NOT NULL,
    "text" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'proposed',
    "source_message_id" UUID,
    "replaces_id" UUID,
    "valid_from" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "invalidated_at" TIMESTAMPTZ(3),
    "superseded_by_id" UUID,
    "last_confirmed_at" TIMESTAMPTZ(3),
    "confirmed_by_id" UUID,
    "created_by_id" UUID,
    "is_demo" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "brand_facts_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "brand_facts_scope_check" CHECK ("scope" IN ('brand', 'campaign') AND (("scope" = 'campaign') = ("campaign_id" IS NOT NULL))),
    CONSTRAINT "brand_facts_topic_check" CHECK ("topic" IN ('hours', 'tone', 'avoid', 'audience', 'promotion', 'branch', 'other')),
    CONSTRAINT "brand_facts_status_check" CHECK ("status" IN ('proposed', 'confirmed', 'rejected'))
);

CREATE INDEX "brand_facts_brand_id_status_idx" ON "brand_facts"("brand_id", "status");

ALTER TABLE "brand_facts" ADD CONSTRAINT "brand_facts_brand_id_fkey" FOREIGN KEY ("brand_id") REFERENCES "brands"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
