-- AlterTable
ALTER TABLE "job_runs" ADD COLUMN     "attempt_count" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "state_entered_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;

-- CreateTable
CREATE TABLE "pipeline_events" (
    "id" BIGSERIAL NOT NULL,
    "occurred_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "brand_id" UUID NOT NULL,
    "idea_id" UUID NOT NULL,
    "job_run_id" UUID,
    "kind" "GenerationJobKind",
    "step" TEXT NOT NULL,
    "event" TEXT NOT NULL,
    "from_state" TEXT,
    "to_state" TEXT,
    "actor" TEXT NOT NULL,
    "actor_id" UUID,
    "detail" JSONB NOT NULL DEFAULT '{}',

    CONSTRAINT "pipeline_events_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "job_attempts" (
    "id" UUID NOT NULL,
    "job_run_id" UUID NOT NULL,
    "brand_id" UUID NOT NULL,
    "idea_id" UUID NOT NULL,
    "kind" "GenerationJobKind" NOT NULL,
    "attempt" INTEGER NOT NULL,
    "started_at" TIMESTAMPTZ(3) NOT NULL,
    "finished_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "outcome" TEXT NOT NULL,
    "rule" TEXT,
    "detail" TEXT,
    "context_hash" TEXT,
    "prompt_version" TEXT NOT NULL,
    "knowledge_refs" JSONB NOT NULL DEFAULT '[]',
    "input_tokens" INTEGER NOT NULL DEFAULT 0,
    "output_tokens" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "job_attempts_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "pipeline_events_idea_id_occurred_at_id_idx" ON "pipeline_events"("idea_id", "occurred_at", "id");

-- CreateIndex
CREATE INDEX "pipeline_events_step_event_occurred_at_idx" ON "pipeline_events"("step", "event", "occurred_at");

-- CreateIndex
CREATE INDEX "pipeline_events_brand_id_occurred_at_idx" ON "pipeline_events"("brand_id", "occurred_at");

-- CreateIndex
CREATE INDEX "pipeline_events_job_run_id_idx" ON "pipeline_events"("job_run_id");

-- CreateIndex
CREATE INDEX "job_attempts_kind_finished_at_idx" ON "job_attempts"("kind", "finished_at");

-- CreateIndex
CREATE INDEX "job_attempts_brand_id_finished_at_idx" ON "job_attempts"("brand_id", "finished_at");

-- CreateIndex
CREATE INDEX "job_attempts_idea_id_idx" ON "job_attempts"("idea_id");

-- CreateIndex
CREATE UNIQUE INDEX "job_attempts_job_run_id_attempt_key" ON "job_attempts"("job_run_id", "attempt");

-- AddForeignKey
ALTER TABLE "pipeline_events" ADD CONSTRAINT "pipeline_events_brand_id_fkey" FOREIGN KEY ("brand_id") REFERENCES "brands"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pipeline_events" ADD CONSTRAINT "pipeline_events_idea_id_fkey" FOREIGN KEY ("idea_id") REFERENCES "content_ideas"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "job_attempts" ADD CONSTRAINT "job_attempts_brand_id_fkey" FOREIGN KEY ("brand_id") REFERENCES "brands"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "job_attempts" ADD CONSTRAINT "job_attempts_idea_id_fkey" FOREIGN KEY ("idea_id") REFERENCES "content_ideas"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- The log only holds names the code knows; a typo would otherwise vanish from every chart.
ALTER TABLE "pipeline_events"
  ADD CONSTRAINT "pipeline_events_step_known" CHECK ("step" IN ('plan_draft','plan_approval','script_write','caption_write','edit_spec_write','bundle','bundle_approval')),
  ADD CONSTRAINT "pipeline_events_event_known" CHECK ("event" IN ('state_changed','plan_approved','story_answered','story_declined','credit_charged','bundle_approved','staff_retried','discarded')),
  ADD CONSTRAINT "pipeline_events_actor_known" CHECK ("actor" IN ('system','owner','staff')),
  ADD CONSTRAINT "pipeline_events_state_change_has_target" CHECK ("event" <> 'state_changed' OR "to_state" IS NOT NULL);
ALTER TABLE "job_attempts"
  ADD CONSTRAINT "job_attempts_outcome_known" CHECK ("outcome" IN ('passed','failed','needs_input','error')),
  ADD CONSTRAINT "job_attempts_attempt_positive" CHECK ("attempt" > 0),
  ADD CONSTRAINT "job_attempts_finished_after_start" CHECK ("finished_at" >= "started_at");

-- Jobs made before this log: what can be known is when each was created and its state at its last update.
UPDATE "job_runs" SET "state_entered_at" = "updated_at", "attempt_count" = jsonb_array_length("check_results");

INSERT INTO "pipeline_events" ("occurred_at","brand_id","idea_id","job_run_id","kind","step","event","from_state","to_state","actor","detail")
SELECT "created_at","brand_id","idea_id","id","kind","kind"::text,'state_changed',NULL,'queued','system','{"backfilled":true}'::jsonb FROM "job_runs";

INSERT INTO "pipeline_events" ("occurred_at","brand_id","idea_id","job_run_id","kind","step","event","from_state","to_state","actor","detail")
SELECT "updated_at","brand_id","idea_id","id","kind","kind"::text,'state_changed',NULL,"state"::text,'system','{"backfilled":true}'::jsonb
FROM "job_runs" WHERE "state" <> 'queued';

INSERT INTO "job_attempts" ("id","job_run_id","brand_id","idea_id","kind","attempt","started_at","finished_at","outcome","rule","detail","context_hash","prompt_version","knowledge_refs")
SELECT gen_random_uuid(), r."id", r."brand_id", r."idea_id", r."kind", c.n::int, r."updated_at", r."updated_at",
       c.v->>'status', c.v->>'rule', c.v->>'detail', c.v->>'contextHash', r."prompt_version", r."knowledge_refs"
FROM "job_runs" r CROSS JOIN LATERAL jsonb_array_elements(r."check_results") WITH ORDINALITY AS c(v, n)
WHERE c.v->>'status' IN ('passed','failed','needs_input');
