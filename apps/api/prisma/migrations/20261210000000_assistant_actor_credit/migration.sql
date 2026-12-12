-- AlterTable
ALTER TABLE "action_cards" ADD COLUMN "acted_by_id" UUID;

-- AlterTable
ALTER TABLE "chat_messages" ADD COLUMN "author_id" UUID,
ADD COLUMN "client_id" TEXT;

-- CreateTable
CREATE TABLE "credit_ledger" (
    "id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,
    "account_id" UUID NOT NULL,
    "type" TEXT NOT NULL,
    "credits" INTEGER NOT NULL,
    "balance_after" INTEGER NOT NULL,
    "job_id" UUID,
    "note" TEXT,
    "is_demo" BOOLEAN NOT NULL DEFAULT false,

    CONSTRAINT "credit_ledger_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "credit_ledger_account_id_created_at_idx" ON "credit_ledger"("account_id", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "chat_messages_brand_id_client_id_key" ON "chat_messages"("brand_id", "client_id");

-- AddForeignKey
ALTER TABLE "credit_ledger" ADD CONSTRAINT "credit_ledger_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "brands"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
