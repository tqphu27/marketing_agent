-- CreateTable
CREATE TABLE "brand_answers" (
    "id" UUID NOT NULL,
    "brand_id" UUID NOT NULL,
    "field" TEXT NOT NULL,
    "text" TEXT NOT NULL,
    "source" TEXT NOT NULL DEFAULT 'owner',
    "status" TEXT NOT NULL DEFAULT 'proposed',
    "source_message_id" UUID,
    "confirmed_at" TIMESTAMPTZ(3),
    "confirmed_by_id" UUID,
    "created_by_id" UUID,
    "is_demo" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "brand_answers_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "brand_answers_brand_id_status_idx" ON "brand_answers"("brand_id", "status");
CREATE UNIQUE INDEX "brand_answers_one_confirmed" ON "brand_answers"("brand_id", "field") WHERE "status" = 'confirmed';
CREATE UNIQUE INDEX "brand_answers_one_proposed" ON "brand_answers"("brand_id", "field") WHERE "status" = 'proposed';

-- AddForeignKey
ALTER TABLE "brand_answers" ADD CONSTRAINT "brand_answers_brand_id_fkey" FOREIGN KEY ("brand_id") REFERENCES "brands"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Confirmed notes on opening hours, things to avoid and the audience now live in the profile, one answer per field.
INSERT INTO "brand_answers" ("id", "brand_id", "field", "text", "source", "status", "confirmed_at", "confirmed_by_id", "created_by_id", "is_demo")
SELECT gen_random_uuid(), "brand_id",
       CASE "topic" WHEN 'hours' THEN 'facts.hours' WHEN 'avoid' THEN 'facts.avoid' ELSE 'audience.target' END,
       string_agg("text", E'\n' ORDER BY "last_confirmed_at", "id"), 'staff', 'confirmed', max("last_confirmed_at"),
       (array_agg("confirmed_by_id" ORDER BY "last_confirmed_at" DESC, "id"))[1],
       (array_agg("created_by_id" ORDER BY "last_confirmed_at" DESC, "id"))[1], bool_and("is_demo")
FROM "brand_facts"
WHERE "topic" IN ('hours', 'avoid', 'audience') AND "scope" = 'brand' AND "status" = 'confirmed' AND "invalidated_at" IS NULL AND "superseded_by_id" IS NULL
GROUP BY "brand_id", "topic";

UPDATE "brand_facts" SET "invalidated_at" = CURRENT_TIMESTAMP
WHERE "topic" IN ('hours', 'avoid', 'audience') AND "scope" = 'brand' AND "status" = 'confirmed' AND "invalidated_at" IS NULL AND "superseded_by_id" IS NULL;
