-- "Tự soạn kế hoạch tuần" of a brand: null is off.
ALTER TABLE "brands" ADD COLUMN "auto_plan_weeks_at" TIMESTAMPTZ(3),
ADD COLUMN "auto_plan_weeks_by_id" UUID,
ADD COLUMN "auto_planned_week" DATE;

-- Reminders at a post's planned time.
ALTER TABLE "plan_items" ADD COLUMN "post_reminded_for" TIMESTAMPTZ(3),
ADD COLUMN "review_reminded_for" TIMESTAMPTZ(3),
ADD COLUMN "post_remind_at" TIMESTAMPTZ(3);

-- Posts whose time passed before reminders existed are left alone.
UPDATE "plan_items" SET "post_reminded_for" = "scheduled_at" WHERE "scheduled_at" < now();
