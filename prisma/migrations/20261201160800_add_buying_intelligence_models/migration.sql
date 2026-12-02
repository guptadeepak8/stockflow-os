-- CreateEnum
CREATE TYPE "RestockType" AS ENUM ('CANCEL', 'RETURN', 'NO_RESTOCK', 'LEGACY_RESTOCK');

-- CreateEnum
CREATE TYPE "RiskLevel" AS ENUM ('CRITICAL', 'LOW', 'HEALTHY', 'EXCESS');

-- AlterEnum
-- This migration adds more than one value to an enum.
-- With PostgreSQL versions 11 and earlier, this is not possible
-- in a single migration. This can be worked around by creating
-- multiple migrations, each migration adding only one value to
-- the enum.


ALTER TYPE "SyncJobType" ADD VALUE 'INVENTORY_BACKFILL';
ALTER TYPE "SyncJobType" ADD VALUE 'ORDER_BACKFILL';

-- CreateTable
CREATE TABLE "Location" (
    "id" TEXT NOT NULL,
    "shopId" TEXT NOT NULL,
    "shopifyLocationId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "isIncludedInBuying" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Location_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "InventorySnapshot" (
    "id" TEXT NOT NULL,
    "shopId" TEXT NOT NULL,
    "variantId" TEXT NOT NULL,
    "locationId" TEXT NOT NULL,
    "available" INTEGER NOT NULL DEFAULT 0,
    "committed" INTEGER NOT NULL DEFAULT 0,
    "incoming" INTEGER NOT NULL DEFAULT 0,
    "onHand" INTEGER NOT NULL DEFAULT 0,
    "shopifyUpdatedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "InventorySnapshot_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Order" (
    "id" TEXT NOT NULL,
    "shopId" TEXT NOT NULL,
    "shopifyOrderId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "processedAt" TIMESTAMP(3) NOT NULL,
    "cancelledAt" TIMESTAMP(3),
    "financialStatus" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Order_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "OrderLineItem" (
    "id" TEXT NOT NULL,
    "shopId" TEXT NOT NULL,
    "orderId" TEXT NOT NULL,
    "shopifyLineItemId" TEXT NOT NULL,
    "shopifyVariantId" TEXT,
    "quantity" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "OrderLineItem_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "RefundLineItem" (
    "id" TEXT NOT NULL,
    "shopId" TEXT NOT NULL,
    "orderId" TEXT NOT NULL,
    "shopifyRefundLineItemId" TEXT NOT NULL,
    "shopifyLineItemId" TEXT,
    "shopifyVariantId" TEXT,
    "shopifyLocationId" TEXT,
    "quantity" INTEGER NOT NULL,
    "restockType" "RestockType" NOT NULL,
    "refundedAt" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "RefundLineItem_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "BuyingSettings" (
    "id" TEXT NOT NULL,
    "shopId" TEXT NOT NULL,
    "demandWindowDays" INTEGER NOT NULL DEFAULT 30,
    "leadTimeDays" INTEGER NOT NULL DEFAULT 14,
    "reviewPeriodDays" INTEGER NOT NULL DEFAULT 7,
    "safetyStockDays" INTEGER NOT NULL DEFAULT 7,
    "defaultMoq" INTEGER NOT NULL DEFAULT 0,
    "defaultCasePack" INTEGER NOT NULL DEFAULT 1,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "BuyingSettings_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SizeCurve" (
    "id" TEXT NOT NULL,
    "shopId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "category" TEXT,
    "allocations" JSONB NOT NULL,
    "isDefault" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SizeCurve_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ReplenishmentRun" (
    "id" TEXT NOT NULL,
    "shopId" TEXT NOT NULL,
    "demandWindowDays" INTEGER NOT NULL,
    "leadTimeDays" INTEGER NOT NULL,
    "reviewPeriodDays" INTEGER NOT NULL,
    "safetyStockDays" INTEGER NOT NULL,
    "totalVariants" INTEGER NOT NULL DEFAULT 0,
    "atRiskCount" INTEGER NOT NULL DEFAULT 0,
    "totalSuggested" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ReplenishmentRun_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Recommendation" (
    "id" TEXT NOT NULL,
    "shopId" TEXT NOT NULL,
    "runId" TEXT NOT NULL,
    "productId" TEXT NOT NULL,
    "variantId" TEXT NOT NULL,
    "availableStock" INTEGER NOT NULL,
    "incomingStock" INTEGER NOT NULL,
    "projectedStock" INTEGER NOT NULL,
    "dailyVelocity" DECIMAL(12,4) NOT NULL,
    "targetStock" DECIMAL(12,2) NOT NULL,
    "baseReorderQty" INTEGER NOT NULL,
    "suggestedQty" INTEGER NOT NULL,
    "daysOfCover" DECIMAL(10,2),
    "riskLevel" "RiskLevel" NOT NULL,
    "explanation" JSONB NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Recommendation_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "Location_shopId_isIncludedInBuying_idx" ON "Location"("shopId", "isIncludedInBuying");

-- CreateIndex
CREATE UNIQUE INDEX "Location_shopId_id_key" ON "Location"("shopId", "id");

-- CreateIndex
CREATE UNIQUE INDEX "Location_shopId_shopifyLocationId_key" ON "Location"("shopId", "shopifyLocationId");

-- CreateIndex
CREATE INDEX "InventorySnapshot_shopId_locationId_idx" ON "InventorySnapshot"("shopId", "locationId");

-- CreateIndex
CREATE UNIQUE INDEX "InventorySnapshot_shopId_variantId_locationId_key" ON "InventorySnapshot"("shopId", "variantId", "locationId");

-- CreateIndex
CREATE INDEX "Order_shopId_processedAt_idx" ON "Order"("shopId", "processedAt");

-- CreateIndex
CREATE UNIQUE INDEX "Order_shopId_id_key" ON "Order"("shopId", "id");

-- CreateIndex
CREATE UNIQUE INDEX "Order_shopId_shopifyOrderId_key" ON "Order"("shopId", "shopifyOrderId");

-- CreateIndex
CREATE INDEX "OrderLineItem_shopId_shopifyVariantId_idx" ON "OrderLineItem"("shopId", "shopifyVariantId");

-- CreateIndex
CREATE UNIQUE INDEX "OrderLineItem_shopId_shopifyLineItemId_key" ON "OrderLineItem"("shopId", "shopifyLineItemId");

-- CreateIndex
CREATE INDEX "RefundLineItem_shopId_shopifyVariantId_refundedAt_idx" ON "RefundLineItem"("shopId", "shopifyVariantId", "refundedAt");

-- CreateIndex
CREATE UNIQUE INDEX "RefundLineItem_shopId_shopifyRefundLineItemId_key" ON "RefundLineItem"("shopId", "shopifyRefundLineItemId");

-- CreateIndex
CREATE UNIQUE INDEX "BuyingSettings_shopId_key" ON "BuyingSettings"("shopId");

-- CreateIndex
CREATE INDEX "SizeCurve_shopId_category_idx" ON "SizeCurve"("shopId", "category");

-- CreateIndex
CREATE UNIQUE INDEX "SizeCurve_shopId_name_key" ON "SizeCurve"("shopId", "name");

-- CreateIndex
CREATE INDEX "ReplenishmentRun_shopId_createdAt_idx" ON "ReplenishmentRun"("shopId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "ReplenishmentRun_shopId_id_key" ON "ReplenishmentRun"("shopId", "id");

-- CreateIndex
CREATE INDEX "Recommendation_shopId_runId_riskLevel_idx" ON "Recommendation"("shopId", "runId", "riskLevel");

-- CreateIndex
CREATE UNIQUE INDEX "Recommendation_shopId_runId_variantId_key" ON "Recommendation"("shopId", "runId", "variantId");

-- CreateIndex
CREATE UNIQUE INDEX "Variant_shopId_id_key" ON "Variant"("shopId", "id");

-- AddForeignKey
ALTER TABLE "Location" ADD CONSTRAINT "Location_shopId_fkey" FOREIGN KEY ("shopId") REFERENCES "Shop"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "InventorySnapshot" ADD CONSTRAINT "InventorySnapshot_shopId_fkey" FOREIGN KEY ("shopId") REFERENCES "Shop"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "InventorySnapshot" ADD CONSTRAINT "InventorySnapshot_shopId_variantId_fkey" FOREIGN KEY ("shopId", "variantId") REFERENCES "Variant"("shopId", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "InventorySnapshot" ADD CONSTRAINT "InventorySnapshot_shopId_locationId_fkey" FOREIGN KEY ("shopId", "locationId") REFERENCES "Location"("shopId", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Order" ADD CONSTRAINT "Order_shopId_fkey" FOREIGN KEY ("shopId") REFERENCES "Shop"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "OrderLineItem" ADD CONSTRAINT "OrderLineItem_shopId_fkey" FOREIGN KEY ("shopId") REFERENCES "Shop"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "OrderLineItem" ADD CONSTRAINT "OrderLineItem_shopId_orderId_fkey" FOREIGN KEY ("shopId", "orderId") REFERENCES "Order"("shopId", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RefundLineItem" ADD CONSTRAINT "RefundLineItem_shopId_fkey" FOREIGN KEY ("shopId") REFERENCES "Shop"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RefundLineItem" ADD CONSTRAINT "RefundLineItem_shopId_orderId_fkey" FOREIGN KEY ("shopId", "orderId") REFERENCES "Order"("shopId", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BuyingSettings" ADD CONSTRAINT "BuyingSettings_shopId_fkey" FOREIGN KEY ("shopId") REFERENCES "Shop"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SizeCurve" ADD CONSTRAINT "SizeCurve_shopId_fkey" FOREIGN KEY ("shopId") REFERENCES "Shop"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ReplenishmentRun" ADD CONSTRAINT "ReplenishmentRun_shopId_fkey" FOREIGN KEY ("shopId") REFERENCES "Shop"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Recommendation" ADD CONSTRAINT "Recommendation_shopId_fkey" FOREIGN KEY ("shopId") REFERENCES "Shop"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Recommendation" ADD CONSTRAINT "Recommendation_shopId_runId_fkey" FOREIGN KEY ("shopId", "runId") REFERENCES "ReplenishmentRun"("shopId", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Recommendation" ADD CONSTRAINT "Recommendation_shopId_productId_fkey" FOREIGN KEY ("shopId", "productId") REFERENCES "Product"("shopId", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Recommendation" ADD CONSTRAINT "Recommendation_shopId_variantId_fkey" FOREIGN KEY ("shopId", "variantId") REFERENCES "Variant"("shopId", "id") ON DELETE CASCADE ON UPDATE CASCADE;
