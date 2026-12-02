import { Prisma, SyncJobType, type BuyingProfileType } from "@prisma/client";
import db from "../db.server";
import {
  normalizeApparelOptions,
  type ShopifySelectedOption,
} from "./apparel-normalizer.server";
import { classifyProductProfile } from "./buying-profiles.server";
import { requireShopId, scopeByShop } from "./tenant.server";

export const ELIGIBLE_PRODUCT_STATUSES = ["ACTIVE"] as const;

export interface SyncVariantInput {
  shopifyVariantId: string;
  shopifyInventoryItemId?: string | null;
  sku?: string | null;
  barcode?: string | null;
  title: string;
  price?: string | null;
  selectedOptions: ShopifySelectedOption[];
  shopifyUpdatedAt?: Date | null;
}

export interface SyncProductInput {
  shopifyProductId: string;
  title: string;
  handle?: string | null;
  vendor?: string | null;
  productType?: string | null;
  shopifyCategoryId?: string | null;
  shopifyCategoryName?: string | null;
  status: string;
  shopifyUpdatedAt?: Date | null;
  variants: SyncVariantInput[];
}

export interface UpsertSyncedProductOptions {
  /** Set true when updating from a partial variant slice so remaining variants are not soft-deleted. */
  isPartialVariantList?: boolean;
}

/**
 * Upserts a Shopify product (style) and its sellable variants for a single shop,
 * normalizing apparel size/colour while preserving raw Shopify values and GIDs.
 */
export async function upsertSyncedProduct(
  shopId: string,
  input: SyncProductInput,
  options: UpsertSyncedProductOptions = {},
): Promise<{ productId: string; variantCount: number }> {
  const validShopId = requireShopId(shopId);
  const classification = classifyProductProfile({
    shopifyCategoryName: input.shopifyCategoryName,
    productType: input.productType,
    variantOptions: input.variants.map((v) => v.selectedOptions),
  });

  return db.$transaction(async (tx) => {
    const product = await tx.product.upsert({
      where: {
        shopId_shopifyProductId: {
          shopId: validShopId,
          shopifyProductId: input.shopifyProductId,
        },
      },
      create: {
        shopId: validShopId,
        shopifyProductId: input.shopifyProductId,
        title: input.title,
        handle: input.handle ?? null,
        vendor: input.vendor ?? null,
        productType: input.productType ?? null,
        shopifyCategoryId: input.shopifyCategoryId ?? null,
        shopifyCategoryName: input.shopifyCategoryName ?? null,
        status: input.status,
        suggestedProfileType: classification.suggestedProfileType as BuyingProfileType,
        classificationNote: `${classification.confidence}: ${classification.reason}`,
        shopifyUpdatedAt: input.shopifyUpdatedAt ?? null,
        deletedAt: null,
      },
      update: {
        title: input.title,
        handle: input.handle ?? null,
        vendor: input.vendor ?? null,
        productType: input.productType ?? null,
        shopifyCategoryId: input.shopifyCategoryId ?? null,
        shopifyCategoryName: input.shopifyCategoryName ?? null,
        status: input.status,
        suggestedProfileType: classification.suggestedProfileType as BuyingProfileType,
        classificationNote: `${classification.confidence}: ${classification.reason}`,
        shopifyUpdatedAt: input.shopifyUpdatedAt ?? null,
        deletedAt: null,
      },
      select: { id: true },
    });

    const activeVariantIds: string[] = [];

    for (const v of input.variants) {
      const normalized = normalizeApparelOptions(v.selectedOptions);
      const priceDecimal =
        v.price !== null && v.price !== undefined && v.price !== ""
          ? new Prisma.Decimal(v.price)
          : null;

      await tx.variant.upsert({
        where: {
          shopId_shopifyVariantId: {
            shopId: validShopId,
            shopifyVariantId: v.shopifyVariantId,
          },
        },
        create: {
          shopId: validShopId,
          productId: product.id,
          shopifyVariantId: v.shopifyVariantId,
          shopifyInventoryItemId: v.shopifyInventoryItemId ?? null,
          sku: v.sku ?? null,
          barcode: v.barcode ?? null,
          title: v.title,
          rawSize: normalized.rawSize,
          normalizedSize: normalized.normalizedSize,
          rawColour: normalized.rawColour,
          normalizedColour: normalized.normalizedColour,
          selectedOptions: v.selectedOptions as unknown as Prisma.InputJsonValue,
          price: priceDecimal,
          shopifyUpdatedAt: v.shopifyUpdatedAt ?? null,
          deletedAt: null,
        },
        update: {
          productId: product.id,
          shopifyInventoryItemId: v.shopifyInventoryItemId ?? null,
          sku: v.sku ?? null,
          barcode: v.barcode ?? null,
          title: v.title,
          rawSize: normalized.rawSize,
          normalizedSize: normalized.normalizedSize,
          rawColour: normalized.rawColour,
          normalizedColour: normalized.normalizedColour,
          selectedOptions: v.selectedOptions as unknown as Prisma.InputJsonValue,
          price: priceDecimal,
          shopifyUpdatedAt: v.shopifyUpdatedAt ?? null,
          deletedAt: null,
        },
      });

      activeVariantIds.push(v.shopifyVariantId);
    }

    // Soft-delete variants removed from Shopify only when we have the complete variant list.
    if (!options.isPartialVariantList) {
      await tx.variant.updateMany({
        where: scopeByShop(validShopId, {
          productId: product.id,
          deletedAt: null,
          ...(activeVariantIds.length > 0
            ? { shopifyVariantId: { notIn: activeVariantIds } }
            : {}),
        }),
        data: { deletedAt: new Date() },
      });
    }

    return { productId: product.id, variantCount: input.variants.length };
  });
}

/**
 * Returns tenant-scoped product/variant counts and latest sync status for a shop.
 */
export async function getShopCatalogSummary(shopId: string) {
  const validShopId = requireShopId(shopId);

  const [productCount, variantCount, normalizedSizeCount, latestJob, shop] =
    await Promise.all([
      db.product.count({
        where: scopeByShop(validShopId, { deletedAt: null, status: "ACTIVE" }),
      }),
      db.variant.count({
        where: {
          shopId: validShopId,
          deletedAt: null,
          product: { deletedAt: null, status: "ACTIVE" },
        },
      }),
      db.variant.count({
        where: {
          shopId: validShopId,
          deletedAt: null,
          normalizedSize: { not: null },
          product: { deletedAt: null, status: "ACTIVE" },
        },
      }),
      db.syncJob.findFirst({
        where: scopeByShop(validShopId, { jobType: SyncJobType.PRODUCT_BACKFILL }),
        orderBy: { createdAt: "desc" },
      }),
      db.shop.findUnique({
        where: { id: validShopId },
        select: {
          lastProductSyncAt: true,
          defaultDemandWindowDays: true,
        },
      }),
    ]);

  return {
    productCount,
    variantCount,
    normalizedSizeCount,
    lastProductSyncAt: shop?.lastProductSyncAt?.toISOString() ?? null,
    defaultDemandWindowDays: shop?.defaultDemandWindowDays ?? 30,
    latestJob: latestJob
      ? {
          id: latestJob.id,
          status: latestJob.status,
          attempts: latestJob.attempts,
          lastError: latestJob.lastError,
          completedAt: latestJob.completedAt?.toISOString() ?? null,
        }
      : null,
  };
}

/**
 * Soft-deletes any local products (and their variants) for a shop that were
 * not present in a complete Shopify catalog reconciliation scan.
 */
export async function reconcileMissingProducts(
  shopId: string,
  seenShopifyProductIds: readonly string[],
): Promise<number> {
  const validShopId = requireShopId(shopId);
  const now = new Date();

  return db.$transaction(async (tx) => {
    const missingProducts = await tx.product.findMany({
      where: scopeByShop(validShopId, {
        deletedAt: null,
        ...(seenShopifyProductIds.length > 0
          ? { shopifyProductId: { notIn: [...seenShopifyProductIds] } }
          : {}),
      }),
      select: { id: true },
    });

    if (missingProducts.length === 0) {
      return 0;
    }

    const missingIds = missingProducts.map((p) => p.id);
    await tx.product.updateMany({
      where: scopeByShop(validShopId, { id: { in: missingIds } }),
      data: { deletedAt: now },
    });
    await tx.variant.updateMany({
      where: scopeByShop(validShopId, {
        productId: { in: missingIds },
        deletedAt: null,
      }),
      data: { deletedAt: now },
    });

    return missingIds.length;
  });
}

/**
 * Lists active synced products and their variants for a shop.
 */
export async function listShopProducts(shopId: string, limit = 25) {
  const validShopId = requireShopId(shopId);

  const products = await db.product.findMany({
    where: scopeByShop(validShopId, {
      deletedAt: null,
      status: { in: [...ELIGIBLE_PRODUCT_STATUSES] },
    }),
    orderBy: { updatedAt: "desc" },
    take: limit,
    include: {
      variants: {
        where: scopeByShop(validShopId, { deletedAt: null }),
        orderBy: { title: "asc" },
        take: 12,
      },
    },
  });

  return products.map((p) => ({
    id: p.id,
    shopifyProductId: p.shopifyProductId,
    title: p.title,
    vendor: p.vendor,
    productType: p.productType,
    status: p.status,
    variants: p.variants.map((v) => ({
      id: v.id,
      shopifyVariantId: v.shopifyVariantId,
      sku: v.sku,
      title: v.title,
      rawSize: v.rawSize,
      normalizedSize: v.normalizedSize,
      rawColour: v.rawColour,
      normalizedColour: v.normalizedColour,
      price: v.price ? v.price.toString() : null,
    })),
  }));
}
