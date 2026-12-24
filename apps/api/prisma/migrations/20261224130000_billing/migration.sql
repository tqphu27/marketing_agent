-- CreateTable
CREATE TABLE "billing_packages" (
    "id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT NOT NULL DEFAULT '',
    "interval" TEXT NOT NULL,
    "credits" INTEGER NOT NULL,
    "model_micro_usd" INTEGER NOT NULL,
    "price_vnd" INTEGER,
    "price_usd_cents" INTEGER,
    "dodo_product_id" TEXT,
    "active" BOOLEAN NOT NULL DEFAULT false,
    "sort_order" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "billing_packages_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "billing_orders" (
    "id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,
    "code" TEXT NOT NULL,
    "brand_id" UUID NOT NULL,
    "package_id" UUID NOT NULL,
    "created_by_id" UUID NOT NULL,
    "provider" TEXT NOT NULL,
    "currency" TEXT NOT NULL,
    "amount" INTEGER NOT NULL,
    "package_name" TEXT NOT NULL,
    "interval" TEXT NOT NULL,
    "credits" INTEGER NOT NULL,
    "model_micro_usd" INTEGER NOT NULL,
    "product_id" TEXT,
    "status" TEXT NOT NULL DEFAULT 'pending',
    "expires_at" TIMESTAMPTZ(3) NOT NULL,
    "paid_at" TIMESTAMPTZ(3),
    "checkout_ref" TEXT,
    "checkout_url" TEXT,
    "note" TEXT,

    CONSTRAINT "billing_orders_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "billing_subscriptions" (
    "id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,
    "brand_id" UUID NOT NULL,
    "order_id" UUID NOT NULL,
    "provider" TEXT NOT NULL,
    "provider_ref" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "cancel_at_period_end" BOOLEAN NOT NULL DEFAULT false,
    "current_period_end" TIMESTAMPTZ(3),
    "synced_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "billing_subscriptions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "billing_transactions" (
    "id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,
    "provider" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "provider_ref" TEXT NOT NULL,
    "source" TEXT NOT NULL,
    "payment_ref" TEXT,
    "bank_ref" TEXT,
    "account_number" TEXT,
    "content" TEXT,
    "amount" BIGINT NOT NULL,
    "currency" TEXT NOT NULL,
    "occurred_at" TIMESTAMPTZ(3) NOT NULL,
    "brand_id" UUID,
    "order_id" UUID,
    "subscription_id" UUID,
    "status" TEXT NOT NULL,
    "problem" TEXT,
    "renewal" BOOLEAN NOT NULL DEFAULT false,
    "credits" INTEGER NOT NULL DEFAULT 0,
    "model_micro_usd" INTEGER NOT NULL DEFAULT 0,
    "ledger_id" UUID,
    "resolution" TEXT,
    "resolved_by_id" UUID,
    "resolved_at" TIMESTAMPTZ(3),

    CONSTRAINT "billing_transactions_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "billing_orders_code_key" ON "billing_orders"("code");

-- CreateIndex
CREATE UNIQUE INDEX "billing_orders_checkout_ref_key" ON "billing_orders"("checkout_ref");

-- CreateIndex
CREATE INDEX "billing_orders_brand_id_created_at_idx" ON "billing_orders"("brand_id", "created_at");

-- CreateIndex
CREATE INDEX "billing_orders_status_expires_at_idx" ON "billing_orders"("status", "expires_at");

-- CreateIndex
CREATE UNIQUE INDEX "billing_subscriptions_order_id_key" ON "billing_subscriptions"("order_id");

-- CreateIndex
CREATE INDEX "billing_subscriptions_brand_id_idx" ON "billing_subscriptions"("brand_id");

-- CreateIndex
CREATE UNIQUE INDEX "billing_subscriptions_provider_provider_ref_key" ON "billing_subscriptions"("provider", "provider_ref");

-- CreateIndex
CREATE UNIQUE INDEX "billing_transactions_ledger_id_key" ON "billing_transactions"("ledger_id");

-- CreateIndex
CREATE INDEX "billing_transactions_status_created_at_idx" ON "billing_transactions"("status", "created_at");

-- CreateIndex
CREATE INDEX "billing_transactions_payment_ref_idx" ON "billing_transactions"("payment_ref");

-- CreateIndex
CREATE INDEX "billing_transactions_bank_ref_idx" ON "billing_transactions"("bank_ref");

-- CreateIndex
CREATE INDEX "billing_transactions_order_id_idx" ON "billing_transactions"("order_id");

-- CreateIndex
CREATE UNIQUE INDEX "billing_transactions_provider_kind_provider_ref_key" ON "billing_transactions"("provider", "kind", "provider_ref");

-- AddForeignKey
ALTER TABLE "billing_orders" ADD CONSTRAINT "billing_orders_brand_id_fkey" FOREIGN KEY ("brand_id") REFERENCES "brands"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "billing_orders" ADD CONSTRAINT "billing_orders_package_id_fkey" FOREIGN KEY ("package_id") REFERENCES "billing_packages"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "billing_orders" ADD CONSTRAINT "billing_orders_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "billing_subscriptions" ADD CONSTRAINT "billing_subscriptions_brand_id_fkey" FOREIGN KEY ("brand_id") REFERENCES "brands"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "billing_subscriptions" ADD CONSTRAINT "billing_subscriptions_order_id_fkey" FOREIGN KEY ("order_id") REFERENCES "billing_orders"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "billing_transactions" ADD CONSTRAINT "billing_transactions_brand_id_fkey" FOREIGN KEY ("brand_id") REFERENCES "brands"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "billing_transactions" ADD CONSTRAINT "billing_transactions_order_id_fkey" FOREIGN KEY ("order_id") REFERENCES "billing_orders"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "billing_transactions" ADD CONSTRAINT "billing_transactions_subscription_id_fkey" FOREIGN KEY ("subscription_id") REFERENCES "billing_subscriptions"("id") ON DELETE SET NULL ON UPDATE CASCADE;
