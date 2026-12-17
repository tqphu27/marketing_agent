-- Plan section 9.4 (9b): which provider and model run each task, replacing writer_settings.
CREATE TABLE "ai_routes" (
    "id" UUID NOT NULL,
    "task" TEXT NOT NULL,
    "scope_key" TEXT NOT NULL,
    "brand_id" UUID,
    "provider" TEXT NOT NULL,
    "model" TEXT NOT NULL,
    "effort" TEXT NOT NULL,
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "updated_by_id" UUID NOT NULL,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "ai_routes_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "ai_routes_provider_known" CHECK ("provider" IN ('anthropic', 'openai', 'google')),
    CONSTRAINT "ai_routes_effort_known" CHECK ("effort" IN ('low', 'medium', 'high')),
    CONSTRAINT "ai_routes_scope_matches" CHECK (("scope_key" = 'all' AND "brand_id" IS NULL) OR ("scope_key" = "brand_id"::text))
);

CREATE UNIQUE INDEX "ai_routes_task_scope_key_key" ON "ai_routes"("task", "scope_key");

-- A step set to the model ran on Claude Opus 5.5 at medium effort; one set to the template becomes a disabled row, so a
-- brand that opted out of the model stays out.
INSERT INTO "ai_routes" ("id", "task", "scope_key", "brand_id", "provider", "model", "effort", "enabled", "updated_by_id", "updated_at")
SELECT "id", "step", "scope_key", "brand_id", 'anthropic', 'claude-opus-5-5', 'medium', "writer" = 'model', "updated_by_id", "updated_at"
FROM "writer_settings";

DROP TABLE "writer_settings";
