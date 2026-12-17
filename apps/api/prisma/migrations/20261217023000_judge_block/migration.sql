-- The judge may hold scripts scored below a threshold (plan 8.4, 5e). Null: it only records.
ALTER TABLE "ai_routes" ADD COLUMN "block_below" INTEGER;
ALTER TABLE "ai_routes" ADD CONSTRAINT "ai_routes_block_below_check" CHECK ("block_below" IS NULL OR ("task" = 'script_judge' AND "block_below" BETWEEN 1 AND 100));
