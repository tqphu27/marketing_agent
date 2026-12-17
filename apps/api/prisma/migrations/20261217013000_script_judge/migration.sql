-- The judge's score of a passed script (plan 8.4, 5c), recorded only.
ALTER TABLE "job_attempts" ADD COLUMN "judge" JSONB,
ADD COLUMN "judge_score" INTEGER;
ALTER TABLE "job_attempts" ADD CONSTRAINT "job_attempts_judge_score_check" CHECK ("judge_score" IS NULL OR ("judge_score" BETWEEN 0 AND 100));
