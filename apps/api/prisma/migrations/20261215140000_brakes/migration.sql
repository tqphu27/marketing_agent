-- Brakes on the brain: sample posts and trials of knowledge drafts, and staff pauses of the pipeline.
-- CreateTable
CREATE TABLE "eval_cases" (
    "id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "channel_type" TEXT NOT NULL,
    "industry" TEXT NOT NULL,
    "sub_industry" TEXT,
    "facts" JSONB NOT NULL,
    "idea" JSONB NOT NULL,
    "story" TEXT,
    "expected" JSONB NOT NULL,
    "source" TEXT NOT NULL DEFAULT 'manual',
    "created_by_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "archived_at" TIMESTAMPTZ(3),

    CONSTRAINT "eval_cases_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "eval_runs" (
    "id" UUID NOT NULL,
    "item_id" UUID,
    "item_version" INTEGER,
    "knowledge_refs" JSONB NOT NULL DEFAULT '[]',
    "results" JSONB NOT NULL,
    "baseline" JSONB NOT NULL,
    "total" INTEGER NOT NULL,
    "passed" INTEGER NOT NULL,
    "baseline_passed" INTEGER NOT NULL,
    "created_by_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "eval_runs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "pipeline_pauses" (
    "id" UUID NOT NULL,
    "scope" TEXT NOT NULL,
    "value" TEXT,
    "reason" TEXT NOT NULL,
    "paused_by_id" UUID NOT NULL,
    "paused_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "resumed_by_id" UUID,
    "resumed_at" TIMESTAMPTZ(3),

    CONSTRAINT "pipeline_pauses_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "eval_runs_item_id_created_at_idx" ON "eval_runs"("item_id", "created_at");

-- CreateIndex
CREATE INDEX "pipeline_pauses_resumed_at_idx" ON "pipeline_pauses"("resumed_at");


-- Brakes add one event and two alert rules.
ALTER TABLE "pipeline_events" DROP CONSTRAINT "pipeline_events_event_known";
ALTER TABLE "pipeline_events" ADD CONSTRAINT "pipeline_events_event_known" CHECK ("event" IN ('state_changed','plan_approved','story_answered','story_declined','credit_charged','bundle_approved','staff_retried','discarded','paused'));
ALTER TABLE "pipeline_alerts" DROP CONSTRAINT "pipeline_alerts_rule_known";
ALTER TABLE "pipeline_alerts" ADD CONSTRAINT "pipeline_alerts_rule_known" CHECK ("rule" IN ('double_charge','charge_without_bundle','bundle_without_charge','balance_mismatch','queue_stalled','queue_maintenance_stale','job_lost','overdue_wait','review_backlog','plan_waiting','story_expiring','credit_waiting','repeated_errors','release_regression','pause_long'));
