ALTER TABLE "pipeline_events" DROP CONSTRAINT "pipeline_events_event_known";
ALTER TABLE "pipeline_events" ADD CONSTRAINT "pipeline_events_event_known" CHECK ("event" IN ('state_changed','plan_approved','story_answered','story_declined','credit_charged','bundle_approved','staff_retried','discarded','paused','revision_requested','revision_stopped'));
ALTER TABLE "content_versions" ADD CONSTRAINT "content_versions_state_known" CHECK ("state" IN ('making', 'ready', 'cancelled'));
ALTER TABLE "content_versions" ADD CONSTRAINT "content_versions_credits_not_negative" CHECK ("credits" >= 0);
-- A post has at most one change in the works.
CREATE UNIQUE INDEX "content_versions_one_making" ON "content_versions"("content_id") WHERE "state" = 'making';
