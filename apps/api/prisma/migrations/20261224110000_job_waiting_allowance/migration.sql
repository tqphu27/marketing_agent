-- A step that ran out of the brand's model allowance waits here and goes on by itself once more is granted.
ALTER TYPE "GenerationJobState" ADD VALUE 'waiting_allowance' BEFORE 'committed';

-- What the pipeline now does by itself, and the owner's "Thử lại", as events of a post.
ALTER TABLE "pipeline_events" DROP CONSTRAINT "pipeline_events_event_known";
ALTER TABLE "pipeline_events" ADD CONSTRAINT "pipeline_events_event_known" CHECK ("event" IN (
  'state_changed', 'plan_approved', 'story_answered', 'story_declined', 'credit_charged', 'bundle_approved', 'staff_retried', 'discarded',
  'paused', 'revision_requested', 'revision_stopped', 'post_moved', 'post_cancelled', 'owner_retried', 'auto_rewrite', 'requeued'
));
