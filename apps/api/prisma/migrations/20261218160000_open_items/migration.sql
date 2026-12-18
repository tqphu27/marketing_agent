-- Posts may be about a dish, a product, a service or a topic; a price and an address are no longer required (plan 14.5).
ALTER TABLE "menu_items" ADD COLUMN "kind" TEXT NOT NULL DEFAULT 'dish',
ADD COLUMN "note" TEXT,
ALTER COLUMN "price_vnd" DROP NOT NULL;

ALTER TABLE "content_ideas" ALTER COLUMN "branch_id" DROP NOT NULL;
