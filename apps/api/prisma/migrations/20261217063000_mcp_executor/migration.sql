-- Jobs worked by an outside app over MCP (plan 9.9).
ALTER TABLE "ai_routes" ADD COLUMN "executor" TEXT NOT NULL DEFAULT 'api';
ALTER TABLE "ai_routes" ADD CONSTRAINT "ai_routes_executor_known" CHECK ("executor" IN ('api', 'mcp'));

ALTER TABLE "job_attempts" ADD COLUMN "executor_app" TEXT;
ALTER TABLE "job_attempts" DROP CONSTRAINT "job_attempts_writer_known";
ALTER TABLE "job_attempts" ADD CONSTRAINT "job_attempts_writer_known" CHECK ("writer" IN ('template', 'model', 'mcp'));

CREATE TABLE "mcp_tokens" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "token_hash" TEXT NOT NULL,
    "prefix" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "last_used_at" TIMESTAMPTZ(3),
    "revoked_at" TIMESTAMPTZ(3),

    CONSTRAINT "mcp_tokens_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "mcp_tokens_token_hash_key" ON "mcp_tokens"("token_hash");
CREATE INDEX "mcp_tokens_user_id_idx" ON "mcp_tokens"("user_id");

CREATE TABLE "executor_holds" (
    "id" UUID NOT NULL,
    "job_run_id" UUID NOT NULL,
    "brand_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "token_id" UUID NOT NULL,
    "app" TEXT NOT NULL,
    "model" TEXT,
    "context" JSONB NOT NULL,
    "held_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expires_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "executor_holds_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "executor_holds_job_run_id_key" ON "executor_holds"("job_run_id");
CREATE INDEX "executor_holds_expires_at_idx" ON "executor_holds"("expires_at");
