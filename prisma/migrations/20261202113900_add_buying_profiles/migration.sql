-- CreateEnum
CREATE TYPE "BuyingProfileType" AS ENUM ('GENERIC', 'APPAREL_SIZE_CURVE');

-- AlterTable
ALTER TABLE "Product" ADD COLUMN     "buyingProfileId" TEXT,
ADD COLUMN     "classificationNote" TEXT,
ADD COLUMN     "shopifyCategoryId" TEXT,
ADD COLUMN     "shopifyCategoryName" TEXT,
ADD COLUMN     "suggestedProfileType" "BuyingProfileType";

-- CreateTable
CREATE TABLE "BuyingProfile" (
    "id" TEXT NOT NULL,
    "shopId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "profileType" "BuyingProfileType" NOT NULL DEFAULT 'GENERIC',
    "matchProductType" TEXT,
    "demandWindowDays" INTEGER NOT NULL DEFAULT 30,
    "leadTimeDays" INTEGER NOT NULL DEFAULT 14,
    "reviewPeriodDays" INTEGER NOT NULL DEFAULT 7,
    "safetyStockDays" INTEGER NOT NULL DEFAULT 7,
    "moq" INTEGER NOT NULL DEFAULT 0,
    "casePack" INTEGER NOT NULL DEFAULT 1,
    "sizeCurveId" TEXT,
    "isConfirmed" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "BuyingProfile_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "BuyingProfile_shopId_matchProductType_idx" ON "BuyingProfile"("shopId", "matchProductType");

-- CreateIndex
CREATE UNIQUE INDEX "BuyingProfile_shopId_id_key" ON "BuyingProfile"("shopId", "id");

-- CreateIndex
CREATE UNIQUE INDEX "BuyingProfile_shopId_name_key" ON "BuyingProfile"("shopId", "name");

-- CreateIndex
CREATE INDEX "Product_shopId_deletedAt_idx" ON "Product"("shopId", "deletedAt");

-- CreateIndex
CREATE UNIQUE INDEX "SizeCurve_shopId_id_key" ON "SizeCurve"("shopId", "id");

-- AddForeignKey
ALTER TABLE "Product" ADD CONSTRAINT "Product_shopId_buyingProfileId_fkey" FOREIGN KEY ("shopId", "buyingProfileId") REFERENCES "BuyingProfile"("shopId", "id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BuyingProfile" ADD CONSTRAINT "BuyingProfile_shopId_fkey" FOREIGN KEY ("shopId") REFERENCES "Shop"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BuyingProfile" ADD CONSTRAINT "BuyingProfile_shopId_sizeCurveId_fkey" FOREIGN KEY ("shopId", "sizeCurveId") REFERENCES "SizeCurve"("shopId", "id") ON DELETE SET NULL ON UPDATE CASCADE;
