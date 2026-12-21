ALTER TABLE "brand_lessons" ADD COLUMN "source_content_ids" UUID[] NOT NULL DEFAULT ARRAY[]::UUID[];
CREATE INDEX "brand_lessons_source_content_ids_idx" ON "brand_lessons" USING GIN ("source_content_ids");

CREATE TABLE "content_quality_signals" (
    "card_id" UUID NOT NULL,
    "brand_id" UUID NOT NULL,
    "content_id" UUID NOT NULL,
    "version_id" UUID,
    "actor_id" UUID NOT NULL,
    "label" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "content_quality_signals_pkey" PRIMARY KEY ("card_id"),
    CONSTRAINT "content_quality_signals_label" CHECK ("label" IN ('accepted', 'revision_requested'))
);

CREATE INDEX "content_quality_signals_brand_id_content_id_created_at_idx"
    ON "content_quality_signals"("brand_id", "content_id", "created_at");
