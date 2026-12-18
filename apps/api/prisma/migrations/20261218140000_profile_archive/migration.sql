-- Dishes and addresses that already have posts are hidden instead of deleted.
ALTER TABLE "branches" ADD COLUMN "archived_at" TIMESTAMPTZ(3);
ALTER TABLE "menu_items" ADD COLUMN "archived_at" TIMESTAMPTZ(3);
