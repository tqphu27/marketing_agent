-- CreateEnum
CREATE TYPE "GenerationJobKind" AS ENUM ('plan_draft', 'script_write', 'caption_write', 'edit_spec_write');

-- CreateEnum
CREATE TYPE "GenerationJobState" AS ENUM ('queued', 'waiting_user', 'needs_review', 'waiting_credit', 'committed', 'cancelled_no_charge');

-- AlterTable
ALTER TABLE "contents" ADD COLUMN     "edit_spec" JSONB,
ADD COLUMN     "script" JSONB;

-- AlterTable
ALTER TABLE "plan_items" ADD COLUMN     "idea_id" UUID;

-- CreateTable
CREATE TABLE "menu_items" (
    "id" UUID NOT NULL,
    "brand_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "price_vnd" INTEGER NOT NULL,

    CONSTRAINT "menu_items_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "content_ideas" (
    "id" UUID NOT NULL,
    "brand_id" UUID NOT NULL,
    "menu_item_id" UUID NOT NULL,
    "branch_id" UUID NOT NULL,
    "topic" TEXT NOT NULL,
    "key_message" TEXT NOT NULL,
    "persona_name" TEXT NOT NULL,
    "material_key" TEXT NOT NULL,
    "scheduled_at" TIMESTAMPTZ(3) NOT NULL,
    "credits" INTEGER NOT NULL,

    CONSTRAINT "content_ideas_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "brand_materials" (
    "id" UUID NOT NULL,
    "brand_id" UUID NOT NULL,
    "key" TEXT NOT NULL,
    "text" TEXT NOT NULL,
    "confirmed_by_id" UUID NOT NULL,

    CONSTRAINT "brand_materials_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "job_runs" (
    "id" UUID NOT NULL,
    "brand_id" UUID NOT NULL,
    "idea_id" UUID NOT NULL,
    "parent_run_id" UUID,
    "kind" "GenerationJobKind" NOT NULL,
    "state" "GenerationJobState" NOT NULL DEFAULT 'queued',
    "prompt_version" TEXT NOT NULL,
    "playbook_version" TEXT NOT NULL,
    "input_tokens" INTEGER NOT NULL DEFAULT 0,
    "output_tokens" INTEGER NOT NULL DEFAULT 0,
    "wait_until" TIMESTAMPTZ(3),
    "check_results" JSONB NOT NULL DEFAULT '[]',
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "job_runs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "generation_artifacts" (
    "id" UUID NOT NULL,
    "job_run_id" UUID NOT NULL,
    "schema_version" INTEGER NOT NULL,
    "context_snapshot" JSONB NOT NULL,
    "context_hash" TEXT NOT NULL,
    "output" JSONB NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "generation_artifacts_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "menu_items_brand_id_name_key" ON "menu_items"("brand_id", "name");

-- CreateIndex
CREATE INDEX "content_ideas_brand_id_idx" ON "content_ideas"("brand_id");

-- CreateIndex
CREATE UNIQUE INDEX "brand_materials_brand_id_key_key" ON "brand_materials"("brand_id", "key");

-- CreateIndex
CREATE INDEX "job_runs_state_wait_until_idx" ON "job_runs"("state", "wait_until");

-- CreateIndex
CREATE UNIQUE INDEX "job_runs_idea_id_kind_key" ON "job_runs"("idea_id", "kind");

-- CreateIndex
CREATE UNIQUE INDEX "generation_artifacts_job_run_id_key" ON "generation_artifacts"("job_run_id");

-- CreateIndex
CREATE UNIQUE INDEX "plan_items_idea_id_key" ON "plan_items"("idea_id");

-- AddForeignKey
ALTER TABLE "plan_items" ADD CONSTRAINT "plan_items_idea_id_fkey" FOREIGN KEY ("idea_id") REFERENCES "content_ideas"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "menu_items" ADD CONSTRAINT "menu_items_brand_id_fkey" FOREIGN KEY ("brand_id") REFERENCES "brands"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "content_ideas" ADD CONSTRAINT "content_ideas_brand_id_fkey" FOREIGN KEY ("brand_id") REFERENCES "brands"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "content_ideas" ADD CONSTRAINT "content_ideas_menu_item_id_fkey" FOREIGN KEY ("menu_item_id") REFERENCES "menu_items"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "content_ideas" ADD CONSTRAINT "content_ideas_branch_id_fkey" FOREIGN KEY ("branch_id") REFERENCES "branches"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "brand_materials" ADD CONSTRAINT "brand_materials_brand_id_fkey" FOREIGN KEY ("brand_id") REFERENCES "brands"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "job_runs" ADD CONSTRAINT "job_runs_brand_id_fkey" FOREIGN KEY ("brand_id") REFERENCES "brands"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "job_runs" ADD CONSTRAINT "job_runs_idea_id_fkey" FOREIGN KEY ("idea_id") REFERENCES "content_ideas"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "job_runs" ADD CONSTRAINT "job_runs_parent_run_id_fkey" FOREIGN KEY ("parent_run_id") REFERENCES "job_runs"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "generation_artifacts" ADD CONSTRAINT "generation_artifacts_job_run_id_fkey" FOREIGN KEY ("job_run_id") REFERENCES "job_runs"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Holds, releases, and refunds can refer to the same job. A successful bundle can only be charged once.
CREATE UNIQUE INDEX "credit_ledger_charge_job_id_key" ON "credit_ledger"("job_id")
WHERE "type" = 'charge' AND "job_id" IS NOT NULL;

ALTER TABLE "menu_items" ADD CONSTRAINT "menu_items_price_positive" CHECK ("price_vnd" > 0);
ALTER TABLE "content_ideas" ADD CONSTRAINT "content_ideas_credits_positive" CHECK ("credits" > 0);

