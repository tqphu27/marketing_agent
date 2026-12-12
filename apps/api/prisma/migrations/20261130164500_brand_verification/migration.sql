-- AlterTable
ALTER TABLE "brands" ADD COLUMN     "verification_file_ids" UUID[] DEFAULT ARRAY[]::UUID[];

