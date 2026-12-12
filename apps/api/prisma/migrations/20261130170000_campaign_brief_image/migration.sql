-- AlterTable
ALTER TABLE "campaigns" ADD COLUMN     "brief_image_id" UUID;

-- AddForeignKey
ALTER TABLE "campaigns" ADD CONSTRAINT "campaigns_brief_image_id_fkey" FOREIGN KEY ("brief_image_id") REFERENCES "files"("id") ON DELETE SET NULL ON UPDATE CASCADE;

