-- CreateTable
CREATE TABLE "pipeline_alerts" (
    "id" UUID NOT NULL,
    "rule" TEXT NOT NULL,
    "severity" TEXT NOT NULL,
    "state" TEXT NOT NULL DEFAULT 'open',
    "dedup_key" TEXT NOT NULL,
    "brand_id" UUID,
    "idea_id" UUID,
    "job_run_id" UUID,
    "step" TEXT,
    "detail" TEXT,
    "first_seen_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "last_seen_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "resolved_at" TIMESTAMPTZ(3),
    "acknowledged_at" TIMESTAMPTZ(3),
    "acknowledged_by_id" UUID,

    CONSTRAINT "pipeline_alerts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "pipeline_sweeps" (
    "id" BIGSERIAL NOT NULL,
    "ran_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "duration_ms" INTEGER NOT NULL,
    "findings" INTEGER NOT NULL,

    CONSTRAINT "pipeline_sweeps_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "pipeline_alerts_state_severity_idx" ON "pipeline_alerts"("state", "severity");

-- CreateIndex
CREATE INDEX "pipeline_alerts_brand_id_state_idx" ON "pipeline_alerts"("brand_id", "state");

-- CreateIndex
CREATE INDEX "pipeline_sweeps_ran_at_idx" ON "pipeline_sweeps"("ran_at");


ALTER TABLE "pipeline_alerts"
  ADD CONSTRAINT "pipeline_alerts_severity_known" CHECK ("severity" IN ('critical','warning')),
  ADD CONSTRAINT "pipeline_alerts_state_known" CHECK ("state" IN ('open','acknowledged','resolved')),
  ADD CONSTRAINT "pipeline_alerts_resolved_has_time" CHECK (("state" = 'resolved') = ("resolved_at" IS NOT NULL));
-- At most one live alert per rule and subject; resolved ones are history.
CREATE UNIQUE INDEX "pipeline_alerts_live_key" ON "pipeline_alerts"("dedup_key") WHERE "state" <> 'resolved';
ALTER TABLE "pipeline_alerts" ADD CONSTRAINT "pipeline_alerts_rule_known" CHECK ("rule" IN ('double_charge','charge_without_bundle','bundle_without_charge','balance_mismatch','queue_stalled','queue_maintenance_stale','job_lost','overdue_wait','review_backlog','plan_waiting','story_expiring','credit_waiting','repeated_errors'));
