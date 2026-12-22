-- What each request to change a post was about, so the same kind can be counted (design section 7).
ALTER TABLE "content_versions" ADD COLUMN "request_kinds" TEXT[] DEFAULT ARRAY[]::TEXT[];

-- A run that drafts empty sections, or one that looks again at what is in use.
ALTER TABLE "brand_strategy_runs" ADD COLUMN "kind" TEXT NOT NULL DEFAULT 'draft';
ALTER TABLE "brand_strategy_runs" ADD CONSTRAINT "brand_strategy_runs_kind_check" CHECK ("kind" IN ('draft', 'refresh'));

-- CreateTable
CREATE TABLE "brand_lesson_runs" (
    "id" UUID NOT NULL,
    "brand_id" UUID NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'drafting',
    "groups" JSONB NOT NULL,
    "post_ids" UUID[] DEFAULT ARRAY[]::UUID[],
    "requested_by_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "finished_at" TIMESTAMPTZ(3),

CONSTRAINT "brand_lesson_runs_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "brand_lesson_runs_brand_id_created_at_idx" ON "brand_lesson_runs"("brand_id", "created_at");

-- AddForeignKey
ALTER TABLE "brand_lesson_runs" ADD CONSTRAINT "brand_lesson_runs_brand_id_fkey" FOREIGN KEY ("brand_id") REFERENCES "brands"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
