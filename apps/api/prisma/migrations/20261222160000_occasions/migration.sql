-- Occasions and seasons staff enter once a year; idea picks and week plans read the ones ahead.
CREATE TABLE "occasions" (
    "id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,
    "name" TEXT NOT NULL,
    "year" INTEGER NOT NULL,
    "starts_on" DATE NOT NULL,
    "ends_on" DATE NOT NULL,
    "lead_days" INTEGER NOT NULL,
    "industries" TEXT[],
    "note" TEXT NOT NULL DEFAULT '',
    "source" TEXT NOT NULL DEFAULT '',

    CONSTRAINT "occasions_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "occasions_starts_on_idx" ON "occasions"("starts_on");
CREATE UNIQUE INDEX "occasions_year_name_key" ON "occasions"("year", "name");

-- An idea about an occasion is not used after it is over.
ALTER TABLE "idea_bank" ADD COLUMN "use_until" DATE;
