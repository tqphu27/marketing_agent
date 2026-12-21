ALTER TABLE "chat_messages" ADD COLUMN "reply_to_id" UUID;
CREATE INDEX "chat_messages_brand_id_reply_to_id_idx" ON "chat_messages"("brand_id", "reply_to_id");

CREATE TABLE "chat_model_contexts" (
    "id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "brand_id" UUID NOT NULL,
    "message_id" UUID NOT NULL,
    "inputs" JSONB NOT NULL,
    "memory_summary" TEXT,
    "first_text_ms" INTEGER,
    CONSTRAINT "chat_model_contexts_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "chat_model_contexts_brand_id_message_id_idx" ON "chat_model_contexts"("brand_id", "message_id");

CREATE TABLE "chat_eval_cases" (
    "name" TEXT NOT NULL,
    "category" TEXT NOT NULL,
    "fixture" JSONB NOT NULL,
    CONSTRAINT "chat_eval_cases_pkey" PRIMARY KEY ("name")
);
