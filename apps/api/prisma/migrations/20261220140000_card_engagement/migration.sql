CREATE TABLE "card_engagement_events" (
    "card_id" UUID NOT NULL,
    "brand_id" UUID NOT NULL,
    "kind" TEXT NOT NULL,
    "outcome" TEXT NOT NULL,
    "actor_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "card_engagement_events_pkey" PRIMARY KEY ("card_id"),
    CONSTRAINT "card_engagement_events_outcome" CHECK ("outcome" IN ('skipped', 'declined', 'expired'))
);

CREATE INDEX "card_engagement_events_brand_id_outcome_created_at_idx"
    ON "card_engagement_events"("brand_id", "outcome", "created_at");

INSERT INTO "card_engagement_events" ("card_id", "brand_id", "kind", "outcome", "actor_id", "created_at")
SELECT id, brand_id, kind::TEXT,
    CASE WHEN state = 'expired' THEN 'expired'
         WHEN kind IN ('fact_review', 'post_change') THEN 'declined'
         ELSE 'skipped' END,
    CASE WHEN state = 'expired' THEN NULL ELSE acted_by_id END,
    CASE WHEN state = 'expired' THEN expires_at ELSE COALESCE(confirmed_at, created_at) END
FROM "action_cards"
WHERE state = 'expired' OR (state = 'confirmed' AND result->>'action' = 'secondary'
    AND kind IN ('fact_review', 'post_change', 'link_input', 'question', 'link_review', 'metrics_request', 'budget_raise', 'weekly_report', 'publish_pack'));
