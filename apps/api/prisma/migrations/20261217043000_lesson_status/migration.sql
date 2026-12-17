-- Lessons are proposed until the owner or an admin confirms them; writers read only confirmed ones (plan 7.2, 4b).
ALTER TABLE "brand_lessons" ADD COLUMN "status" TEXT NOT NULL DEFAULT 'proposed',
ADD COLUMN "confirmed_by_id" UUID,
ADD COLUMN "confirmed_at" TIMESTAMPTZ(3),
ADD COLUMN "promoted_item_id" UUID;
ALTER TABLE "brand_lessons" ADD CONSTRAINT "brand_lessons_status_check" CHECK ("status" IN ('proposed', 'confirmed'));
-- Lessons already shown to owners stand as they were seen: confirmed.
UPDATE "brand_lessons" SET "status" = 'confirmed', "confirmed_at" = "created_at";
