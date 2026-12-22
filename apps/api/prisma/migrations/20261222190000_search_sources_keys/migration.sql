-- AlterTable
ALTER TABLE "ai_calls" ADD COLUMN     "paid_by" TEXT NOT NULL DEFAULT 'system',
ADD COLUMN     "search_calls" INTEGER NOT NULL DEFAULT 0;

-- CreateTable
CREATE TABLE "ai_tool_prices" (
    "provider" TEXT NOT NULL,
    "tool" TEXT NOT NULL,
    "micro_usd_per_call" INTEGER NOT NULL,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ai_tool_prices_pkey" PRIMARY KEY ("provider","tool")
);

-- CreateTable
CREATE TABLE "external_calls" (
    "id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "provider" TEXT NOT NULL,
    "actor" TEXT NOT NULL,
    "brand_id" UUID NOT NULL,
    "research_id" UUID NOT NULL,
    "run_id" TEXT,
    "items" INTEGER NOT NULL DEFAULT 0,
    "cost_micro_usd" INTEGER NOT NULL DEFAULT 0,
    "charged" BOOLEAN NOT NULL DEFAULT false,
    "status" TEXT NOT NULL DEFAULT 'running',
    "detail" TEXT,
    "latency_ms" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "external_calls_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "brand_provider_keys" (
    "id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "brand_id" UUID NOT NULL,
    "provider" TEXT NOT NULL,
    "ciphertext" TEXT NOT NULL,
    "key_id" TEXT NOT NULL,
    "last4" TEXT NOT NULL,
    "created_by_id" UUID NOT NULL,
    "revoked_at" TIMESTAMPTZ(3),
    "last_used_at" TIMESTAMPTZ(3),
    "last_error" TEXT,

    CONSTRAINT "brand_provider_keys_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "external_calls_created_at_idx" ON "external_calls"("created_at");

-- CreateIndex
CREATE INDEX "external_calls_brand_id_created_at_idx" ON "external_calls"("brand_id", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "external_calls_research_id_actor_key" ON "external_calls"("research_id", "actor");

-- CreateIndex
CREATE INDEX "brand_provider_keys_brand_id_provider_idx" ON "brand_provider_keys"("brand_id", "provider");

-- The providers' published prices for one web search on 22/12/2026, not checked against a bill yet.
INSERT INTO "ai_tool_prices" ("provider", "tool", "micro_usd_per_call") VALUES
    ('anthropic', 'web_search', 10000),
    ('openai', 'web_search', 10000),
    ('google', 'web_search', 14000);
