-- Lines of work (short video, photo posts, ads...) a knowledge item applies to; empty means all.
ALTER TABLE "knowledge_items" ADD COLUMN "applies_to_streams" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[];
