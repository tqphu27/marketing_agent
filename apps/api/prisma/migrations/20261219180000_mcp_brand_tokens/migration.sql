-- AlterTable
ALTER TABLE "mcp_tokens" ADD COLUMN "brand_id" UUID;

-- CreateIndex
CREATE INDEX "mcp_tokens_brand_id_idx" ON "mcp_tokens"("brand_id");
