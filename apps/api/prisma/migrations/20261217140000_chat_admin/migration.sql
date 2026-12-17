-- CreateTable
CREATE TABLE "chat_limits" (
    "id" UUID NOT NULL,
    "scope_key" TEXT NOT NULL,
    "brand_id" UUID,
    "daily_token_cap" INTEGER NOT NULL,
    "max_tool_steps" INTEGER NOT NULL,
    "updated_by_id" UUID NOT NULL,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "chat_limits_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "chat_limits_cap_check" CHECK ("daily_token_cap" > 0),
    CONSTRAINT "chat_limits_steps_check" CHECK ("max_tool_steps" BETWEEN 1 AND 20)
);

-- CreateTable
CREATE TABLE "chat_reply_blocks" (
    "id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "brand_id" UUID NOT NULL,
    "message_id" UUID NOT NULL,
    "reason" TEXT NOT NULL,
    "text" TEXT NOT NULL,
    "final" BOOLEAN NOT NULL DEFAULT false,

    CONSTRAINT "chat_reply_blocks_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "chat_limits_scope_key_key" ON "chat_limits"("scope_key");

-- CreateIndex
CREATE INDEX "chat_reply_blocks_brand_id_created_at_idx" ON "chat_reply_blocks"("brand_id", "created_at");
