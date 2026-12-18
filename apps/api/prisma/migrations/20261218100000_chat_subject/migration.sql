-- AlterTable: what a chat message is about, and the button under it (plan 10.2, step 6b)
ALTER TABLE "chat_messages" ADD COLUMN     "action" JSONB,
ADD COLUMN     "subject_id" UUID,
ADD COLUMN     "subject_type" TEXT;
