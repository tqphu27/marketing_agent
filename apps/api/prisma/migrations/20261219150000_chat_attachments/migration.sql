-- AlterTable
ALTER TABLE "chat_messages" ADD COLUMN     "attachments" JSONB NOT NULL DEFAULT '[]';
