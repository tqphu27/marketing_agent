-- Plan GĐ5a: who wrote each attempt and what the model cost; who writes each step.
ALTER TABLE "job_attempts" ADD COLUMN     "cache_read_tokens" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "cache_write_tokens" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "cost_micro_usd" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "latency_ms" INTEGER,
ADD COLUMN     "model" TEXT,
ADD COLUMN     "writer" TEXT NOT NULL DEFAULT 'template';

ALTER TABLE "job_attempts" ADD CONSTRAINT "job_attempts_writer_known" CHECK ("writer" IN ('template', 'model'));
ALTER TABLE "job_attempts" ADD CONSTRAINT "job_attempts_cost_not_negative" CHECK ("cost_micro_usd" >= 0);

CREATE TABLE "writer_settings" (
    "id" UUID NOT NULL,
    "step" TEXT NOT NULL,
    "scope_key" TEXT NOT NULL,
    "brand_id" UUID,
    "writer" TEXT NOT NULL,
    "updated_by_id" UUID NOT NULL,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "writer_settings_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "writer_settings_writer_known" CHECK ("writer" IN ('template', 'model')),
    CONSTRAINT "writer_settings_scope_matches" CHECK (("scope_key" = 'all' AND "brand_id" IS NULL) OR ("scope_key" = "brand_id"::text))
);

CREATE UNIQUE INDEX "writer_settings_step_scope_key_key" ON "writer_settings"("step", "scope_key");
