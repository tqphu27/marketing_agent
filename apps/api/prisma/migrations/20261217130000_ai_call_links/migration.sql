-- AlterTable
ALTER TABLE "ai_calls" ADD COLUMN     "chat_message_id" UUID,
ADD COLUMN     "job_run_id" UUID;

-- CreateIndex
CREATE INDEX "ai_calls_job_run_id_idx" ON "ai_calls"("job_run_id");

-- CreateIndex
CREATE INDEX "ai_calls_chat_message_id_idx" ON "ai_calls"("chat_message_id");

