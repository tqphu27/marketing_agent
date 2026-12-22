-- AlterTable
ALTER TABLE "idea_bank" ADD COLUMN     "occasion" TEXT;

-- AlterTable
ALTER TABLE "week_drafts" ADD COLUMN     "research_until" TIMESTAMPTZ(3),
ADD COLUMN     "started_at" TIMESTAMPTZ(3);

-- CreateTable
CREATE TABLE "brand_research" (
    "id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "brand_id" UUID NOT NULL,
    "scope" TEXT NOT NULL DEFAULT 'brand',
    "kind" TEXT NOT NULL,
    "tier" TEXT NOT NULL DEFAULT 'B',
    "question" TEXT NOT NULL,
    "findings" JSONB NOT NULL DEFAULT '[]',
    "status" TEXT NOT NULL DEFAULT 'running',
    "cost_micro_usd" INTEGER NOT NULL DEFAULT 0,
    "requested_by_id" UUID NOT NULL,
    "week_draft_id" UUID,
    "finished_at" TIMESTAMPTZ(3),
    "confirmed_at" TIMESTAMPTZ(3),
    "confirmed_by_id" UUID,
    "expires_at" TIMESTAMPTZ(3),
    "is_demo" BOOLEAN NOT NULL DEFAULT false,

    CONSTRAINT "brand_research_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "brand_research_brand_id_status_idx" ON "brand_research"("brand_id", "status");

-- CreateIndex
CREATE INDEX "brand_research_week_draft_id_idx" ON "brand_research"("week_draft_id");
