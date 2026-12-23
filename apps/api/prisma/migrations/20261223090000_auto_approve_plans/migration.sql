-- "Tự duyệt kế hoạch" of a brand: null is off.
ALTER TABLE "brands" ADD COLUMN "auto_approve_plans_at" TIMESTAMPTZ(3),
ADD COLUMN "auto_approve_plans_by_id" UUID;
