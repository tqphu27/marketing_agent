-- CreateTable
CREATE TABLE "brand_strategy_sections" (
    "id" UUID NOT NULL,
    "brand_id" UUID NOT NULL,
    "section" TEXT NOT NULL,
    "body" TEXT NOT NULL,
    "data" JSONB,
    "status" TEXT NOT NULL DEFAULT 'proposed',
    "sources" JSONB NOT NULL DEFAULT '[]',
    "reason" TEXT,
    "proposed_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "confirmed_at" TIMESTAMPTZ(3),
    "confirmed_by_id" UUID,
    "replaces_id" UUID,
    "is_demo" BOOLEAN NOT NULL DEFAULT false,

CONSTRAINT "brand_strategy_sections_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "brand_strategy_runs" (
    "id" UUID NOT NULL,
    "brand_id" UUID NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'drafting',
    "requested_by_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "finished_at" TIMESTAMPTZ(3),

CONSTRAINT "brand_strategy_runs_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "brand_strategy_sections_brand_id_status_idx" ON "brand_strategy_sections"("brand_id", "status");
CREATE UNIQUE INDEX "brand_strategy_sections_one_confirmed" ON "brand_strategy_sections"("brand_id", "section") WHERE "status" = 'confirmed';
CREATE UNIQUE INDEX "brand_strategy_sections_one_proposed" ON "brand_strategy_sections"("brand_id", "section") WHERE "status" = 'proposed';

-- CreateIndex
CREATE INDEX "brand_strategy_runs_brand_id_created_at_idx" ON "brand_strategy_runs"("brand_id", "created_at");

-- AddForeignKey
ALTER TABLE "brand_strategy_sections" ADD CONSTRAINT "brand_strategy_sections_brand_id_fkey" FOREIGN KEY ("brand_id") REFERENCES "brands"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "brand_strategy_runs" ADD CONSTRAINT "brand_strategy_runs_brand_id_fkey" FOREIGN KEY ("brand_id") REFERENCES "brands"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
