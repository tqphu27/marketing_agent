-- Keep what each attempt read and wrote, failed attempts included.
ALTER TABLE "job_attempts" ADD COLUMN "context_snapshot" JSONB,
ADD COLUMN "output" JSONB;
