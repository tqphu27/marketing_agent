-- Plan 9d: a trial of a model route on the sample posts is an eval run with the route instead of a knowledge draft.
ALTER TABLE "eval_runs" ADD COLUMN     "cost_micro_usd" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "route" JSONB,
ADD COLUMN     "route_scope_key" TEXT,
ADD COLUMN     "route_task" TEXT;

ALTER TABLE "eval_runs" ADD CONSTRAINT "eval_runs_cost_not_negative" CHECK ("cost_micro_usd" >= 0);

CREATE INDEX "eval_runs_route_task_route_scope_key_created_at_idx" ON "eval_runs"("route_task", "route_scope_key", "created_at");
