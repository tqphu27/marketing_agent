-- Plan GĐ6a: daily chat usage per brand (token cap) and a log of every tool the chat ran.
CREATE TABLE "chat_usage_daily" (
    "brand_id" UUID NOT NULL,
    "day" DATE NOT NULL,
    "input_tokens" INTEGER NOT NULL DEFAULT 0,
    "output_tokens" INTEGER NOT NULL DEFAULT 0,
    "cache_tokens" INTEGER NOT NULL DEFAULT 0,
    "cost_micro_usd" INTEGER NOT NULL DEFAULT 0,
    "turns" INTEGER NOT NULL DEFAULT 0,
    CONSTRAINT "chat_usage_daily_pkey" PRIMARY KEY ("brand_id", "day"),
    CONSTRAINT "chat_usage_daily_not_negative" CHECK ("input_tokens" >= 0 AND "output_tokens" >= 0 AND "cache_tokens" >= 0
        AND "cost_micro_usd" >= 0 AND "turns" >= 0)
);

CREATE TABLE "chat_tool_calls" (
    "id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "brand_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "message_id" UUID,
    "tool" TEXT NOT NULL,
    "input" JSONB NOT NULL,
    "status" TEXT NOT NULL,
    "result" JSONB,
    "latency_ms" INTEGER NOT NULL DEFAULT 0,
    CONSTRAINT "chat_tool_calls_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "chat_tool_calls_status_known" CHECK ("status" IN ('ok', 'refused', 'error'))
);
CREATE INDEX "chat_tool_calls_brand_id_created_at_idx" ON "chat_tool_calls"("brand_id", "created_at");
