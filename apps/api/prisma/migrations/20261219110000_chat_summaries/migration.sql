-- CreateTable
CREATE TABLE "chat_summaries" (
    "id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "brand_id" UUID NOT NULL,
    "covers_until" TIMESTAMPTZ(3) NOT NULL,
    "covers_until_message_id" UUID NOT NULL,
    "items" JSONB NOT NULL,
    "model" TEXT NOT NULL,
    "prompt_version" TEXT NOT NULL,

    CONSTRAINT "chat_summaries_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "chat_summaries_brand_id_covers_until_idx" ON "chat_summaries"("brand_id", "covers_until");

-- CreateIndex
CREATE UNIQUE INDEX "chat_summaries_brand_id_covers_until_message_id_key" ON "chat_summaries"("brand_id", "covers_until_message_id");
