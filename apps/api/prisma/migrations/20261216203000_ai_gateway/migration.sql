-- Plan section 9: one log for every model call, and model prices kept in the database.
CREATE TABLE "ai_calls" (
    "id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "task" TEXT NOT NULL,
    "brand_id" UUID,
    "provider" TEXT NOT NULL,
    "model" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "detail" TEXT,
    "input_tokens" INTEGER NOT NULL DEFAULT 0,
    "output_tokens" INTEGER NOT NULL DEFAULT 0,
    "cache_read_tokens" INTEGER NOT NULL DEFAULT 0,
    "cache_write_tokens" INTEGER NOT NULL DEFAULT 0,
    "cost_micro_usd" INTEGER NOT NULL DEFAULT 0,
    "latency_ms" INTEGER NOT NULL DEFAULT 0,
    CONSTRAINT "ai_calls_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "ai_calls_provider_known" CHECK ("provider" IN ('anthropic', 'openai', 'google')),
    CONSTRAINT "ai_calls_status_known" CHECK ("status" IN ('ok', 'error')),
    CONSTRAINT "ai_calls_not_negative" CHECK ("input_tokens" >= 0 AND "output_tokens" >= 0 AND "cache_read_tokens" >= 0
        AND "cache_write_tokens" >= 0 AND "cost_micro_usd" >= 0 AND "latency_ms" >= 0)
);
CREATE INDEX "ai_calls_created_at_idx" ON "ai_calls"("created_at");
CREATE INDEX "ai_calls_brand_id_created_at_idx" ON "ai_calls"("brand_id", "created_at");
CREATE INDEX "ai_calls_task_created_at_idx" ON "ai_calls"("task", "created_at");

CREATE TABLE "ai_model_prices" (
    "provider" TEXT NOT NULL,
    "model" TEXT NOT NULL,
    "input" DECIMAL(10,4) NOT NULL,
    "output" DECIMAL(10,4) NOT NULL,
    "cache_read" DECIMAL(10,4) NOT NULL,
    "cache_write" DECIMAL(10,4) NOT NULL,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "ai_model_prices_pkey" PRIMARY KEY ("provider", "model"),
    CONSTRAINT "ai_model_prices_provider_known" CHECK ("provider" IN ('anthropic', 'openai', 'google')),
    CONSTRAINT "ai_model_prices_not_negative" CHECK ("input" >= 0 AND "output" >= 0 AND "cache_read" >= 0 AND "cache_write" >= 0)
);

-- Starting prices, USD per million tokens. Anthropic: first-party prices 16/12/2026 (cache write = 1.25 x input, 5-minute cache).
-- OpenAI and Google: from the research notes of 16/12/2026, to check on their pricing pages before relying on them.
-- Gemini 3.8 Flash is listed at its 2026 price; it doubles on 2027-01-01.
INSERT INTO "ai_model_prices" ("provider", "model", "input", "output", "cache_read", "cache_write") VALUES
    ('anthropic', 'claude-opus-5-5', 4, 20, 0.2, 5),
    ('anthropic', 'claude-sonnet-5-5', 2, 10, 0.1, 2.5),
    ('anthropic', 'claude-haiku-5-5', 0.1, 0.5, 0.01, 0.125),
    ('anthropic', 'claude-opus-4-8', 5, 25, 0.5, 6.25),
    ('anthropic', 'claude-sonnet-5', 2, 10, 0.2, 2.5),
    ('openai', 'gpt-6.2-sol', 2, 10, 0.1, 2.5),
    ('openai', 'gpt-6.1-terra', 1, 5, 0.05, 1.25),
    ('openai', 'gpt-6-luna', 0.1, 0.5, 0.01, 0.125),
    ('openai', 'gpt-5.5', 5, 30, 0.5, 5),
    ('google', 'gemini-3.1-pro-preview', 2, 12, 0.2, 2),
    ('google', 'gemini-3.8-flash', 0.75, 3.75, 0.075, 0.75),
    ('google', 'gemini-3.5-flash-lite', 0.3, 2.5, 0.03, 0.3);
