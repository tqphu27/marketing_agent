-- Searching old chat messages ignores Vietnamese marks (plan 10.7).
CREATE EXTENSION IF NOT EXISTS unaccent;

-- CreateTable
CREATE TABLE "chat_turns" (
    "brand_id" UUID NOT NULL,
    "holder" UUID NOT NULL,
    "until" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "chat_turns_pkey" PRIMARY KEY ("brand_id")
);
