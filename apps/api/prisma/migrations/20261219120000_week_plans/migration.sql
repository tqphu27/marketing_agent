-- AlterTable
ALTER TABLE "content_ideas" ADD COLUMN     "week_draft_id" UUID;

-- CreateTable
CREATE TABLE "idea_bank" (
    "id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,
    "brand_id" UUID NOT NULL,
    "menu_item_id" UUID NOT NULL,
    "topic" TEXT NOT NULL,
    "key_message" TEXT NOT NULL,
    "angle" TEXT,
    "material_key" TEXT,
    "status" TEXT NOT NULL DEFAULT 'new',
    "idea_id" UUID,

    CONSTRAINT "idea_bank_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "week_drafts" (
    "id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "brand_id" UUID NOT NULL,
    "week_start" DATE NOT NULL,
    "count" INTEGER NOT NULL,
    "note" TEXT,
    "note_read" BOOLEAN NOT NULL DEFAULT true,
    "status" TEXT NOT NULL DEFAULT 'drafting',
    "card_id" UUID,
    "requested_by_id" UUID NOT NULL,

    CONSTRAINT "week_drafts_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "idea_bank_brand_id_status_idx" ON "idea_bank"("brand_id", "status");

-- CreateIndex
CREATE INDEX "week_drafts_brand_id_week_start_idx" ON "week_drafts"("brand_id", "week_start");

-- CreateIndex
CREATE INDEX "content_ideas_week_draft_id_idx" ON "content_ideas"("week_draft_id");

-- AddForeignKey
ALTER TABLE "content_ideas" ADD CONSTRAINT "content_ideas_week_draft_id_fkey" FOREIGN KEY ("week_draft_id") REFERENCES "week_drafts"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "idea_bank" ADD CONSTRAINT "idea_bank_menu_item_id_fkey" FOREIGN KEY ("menu_item_id") REFERENCES "menu_items"("id") ON DELETE CASCADE ON UPDATE CASCADE;

