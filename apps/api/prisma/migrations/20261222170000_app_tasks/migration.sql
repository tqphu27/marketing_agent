-- Work outside a post's pipeline that waits for an outside app over MCP.
-- CreateTable
CREATE TABLE "app_tasks" (
    "id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "task" TEXT NOT NULL,
    "brand_id" UUID NOT NULL,
    "subject_id" UUID NOT NULL,
    "state" TEXT NOT NULL DEFAULT 'waiting',
    "wait_until" TIMESTAMPTZ(3) NOT NULL,
    "user_id" UUID,
    "token_id" UUID,
    "app" TEXT,
    "model" TEXT,
    "held_at" TIMESTAMPTZ(3),
    "held_until" TIMESTAMPTZ(3),
    "context" JSONB,
    "prompt_version" TEXT,
    "context_reads" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "tries" INTEGER NOT NULL DEFAULT 0,
    "answer" JSONB,
    "detail" TEXT,
    "finished_at" TIMESTAMPTZ(3),

    CONSTRAINT "app_tasks_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "app_tasks_state_created_at_idx" ON "app_tasks"("state", "created_at");

-- CreateIndex
CREATE INDEX "app_tasks_subject_id_idx" ON "app_tasks"("subject_id");
