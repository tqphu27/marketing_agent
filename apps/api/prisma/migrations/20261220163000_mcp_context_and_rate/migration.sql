ALTER TABLE "mcp_tokens" ADD COLUMN "call_times" TIMESTAMPTZ(3)[] NOT NULL DEFAULT ARRAY[]::TIMESTAMPTZ(3)[];
CREATE TABLE "mcp_admin_contexts" (
    "audit_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "response" JSONB NOT NULL,
    CONSTRAINT "mcp_admin_contexts_pkey" PRIMARY KEY ("audit_id")
);
