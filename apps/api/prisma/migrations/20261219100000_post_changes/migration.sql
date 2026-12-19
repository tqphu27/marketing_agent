-- The owner can move a planned post to another day, or cancel it.
ALTER TABLE "pipeline_events" DROP CONSTRAINT "pipeline_events_event_known";
ALTER TABLE "pipeline_events" ADD CONSTRAINT "pipeline_events_event_known" CHECK ("event" IN ('state_changed','plan_approved','story_answered','story_declined','credit_charged','bundle_approved','staff_retried','discarded','paused','revision_requested','revision_stopped','post_moved','post_cancelled'));
