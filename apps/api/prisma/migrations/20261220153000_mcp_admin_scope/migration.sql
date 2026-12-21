ALTER TABLE "mcp_tokens" ADD COLUMN "scope" TEXT NOT NULL DEFAULT 'writer';
UPDATE "mcp_tokens" SET "scope" = 'brand' WHERE "brand_id" IS NOT NULL;
ALTER TABLE "mcp_tokens" ADD CONSTRAINT "mcp_tokens_scope_check"
    CHECK (("scope" = 'brand' AND "brand_id" IS NOT NULL)
        OR ("scope" IN ('admin', 'writer') AND "brand_id" IS NULL));
ALTER TABLE "oauth_codes" ADD COLUMN "scope" TEXT NOT NULL DEFAULT 'writer';
ALTER TABLE "oauth_codes" ADD CONSTRAINT "oauth_codes_scope_check" CHECK ("scope" IN ('admin', 'writer'));
