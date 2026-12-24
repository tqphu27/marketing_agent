-- AlterTable
ALTER TABLE "billing_packages" ADD COLUMN "highlights" TEXT[] DEFAULT ARRAY[]::TEXT[],
ADD COLUMN "recommended" BOOLEAN NOT NULL DEFAULT false;
