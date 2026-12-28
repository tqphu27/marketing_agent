-- AlterTable
ALTER TABLE "idea_bank" ADD COLUMN     "research_ids" UUID[] DEFAULT ARRAY[]::UUID[];
