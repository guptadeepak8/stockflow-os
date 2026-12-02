import { RiskLevel, type Prisma } from "@prisma/client";
import db from "../db.server";
import { getOrCreateBuyingSettings } from "./buying-engine.server";
import { ELIGIBLE_PRODUCT_STATUSES } from "./products.server";
import {
  requireShopId,
  scopeByShop,
  validateDemandWindowDays,
} from "./tenant.server";

/**
 * Returns Buying Intelligence Overview metrics for a shop.
 */
export async function getBuyingOverview(shopId: string) {
  const validShopId = requireShopId(shopId);

  const [
    settings,
    activeVariantCount,
    activeProductCount,
    locationCount,
    orderCount,
    snapshots,
    latestRun,
    shop,
  ] = await Promise.all([
    getOrCreateBuyingSettings(validShopId),
    db.variant.count({
      where: scopeByShop(validShopId, {
        deletedAt: null,
        product: {
          deletedAt: null,
          status: { in: [...ELIGIBLE_PRODUCT_STATUSES] },
        },
      }),
    }),
    db.product.count({
      where: scopeByShop(validShopId, {
        deletedAt: null,
        status: { in: [...ELIGIBLE_PRODUCT_STATUSES] },
      }),
    }),
    db.location.count({ where: scopeByShop(validShopId, { isActive: true }) }),
    db.order.count({ where: scopeByShop(validShopId) }),
    db.inventorySnapshot.findMany({
      where: {
        shopId: validShopId,
        location: { isIncludedInBuying: true },
        variant: {
          deletedAt: null,
          product: {
            deletedAt: null,
            status: { in: [...ELIGIBLE_PRODUCT_STATUSES] },
          },
        },
      },
      select: { available: true, incoming: true },
    }),
    db.replenishmentRun.findFirst({
      where: scopeByShop(validShopId),
      orderBy: { createdAt: "desc" },
    }),
    db.shop.findUnique({
      where: { id: validShopId },
      select: { lastProductSyncAt: true },
    }),
  ]);

  let excessCount = 0;
  if (latestRun) {
    excessCount = await db.recommendation.count({
      where: scopeByShop(validShopId, {
        runId: latestRun.id,
        riskLevel: RiskLevel.EXCESS,
      }),
    });
  }

  const totalAvailable = snapshots.reduce((sum, s) => sum + s.available, 0);
  const totalIncoming = snapshots.reduce((sum, s) => sum + s.incoming, 0);

  return {
    activeProductCount,
    activeVariantCount,
    locationCount,
    orderCount,
    totalAvailable,
    totalIncoming,
    excessCount,
    demandWindowDays: settings.demandWindowDays,
    lastProductSyncAt: shop?.lastProductSyncAt?.toISOString() ?? null,
    latestRun: latestRun
      ? {
          id: latestRun.id,
          createdAt: latestRun.createdAt.toISOString(),
          totalVariants: latestRun.totalVariants,
          atRiskCount: latestRun.atRiskCount,
          totalSuggested: latestRun.totalSuggested,
          demandWindowDays: latestRun.demandWindowDays,
        }
      : null,
  };
}

/**
 * Lists recommendations from the latest ReplenishmentRun for a shop.
 */
export async function listLatestRecommendations(
  shopId: string,
  riskFilter?: RiskLevel | "ALL",
) {
  const validShopId = requireShopId(shopId);

  const latestRun = await db.replenishmentRun.findFirst({
    where: scopeByShop(validShopId),
    orderBy: { createdAt: "desc" },
  });

  if (!latestRun) {
    return {
      run: null,
      riskCounts: { ALL: 0, CRITICAL: 0, LOW: 0, HEALTHY: 0, EXCESS: 0 },
      items: [],
    };
  }

  const baseActiveWhere: Prisma.RecommendationWhereInput = {
    runId: latestRun.id,
    variant: { deletedAt: null },
    product: {
      deletedAt: null,
      status: { in: [...ELIGIBLE_PRODUCT_STATUSES] },
    },
  };

  const whereFilter: Prisma.RecommendationWhereInput =
    riskFilter && riskFilter !== "ALL"
      ? scopeByShop(validShopId, { ...baseActiveWhere, riskLevel: riskFilter })
      : scopeByShop(validShopId, baseActiveWhere);

  const [recs, groupedCounts] = await Promise.all([
    db.recommendation.findMany({
      where: whereFilter,
      orderBy: [{ suggestedQty: "desc" }, { createdAt: "asc" }],
      take: 100,
      include: {
        product: { select: { title: true, vendor: true, productType: true } },
        variant: {
          select: {
            title: true,
            sku: true,
            normalizedSize: true,
            rawSize: true,
            normalizedColour: true,
          },
        },
      },
    }),
    db.recommendation.groupBy({
      by: ["riskLevel"],
      where: scopeByShop(validShopId, baseActiveWhere),
      _count: { _all: true },
    }),
  ]);

  const riskCounts = { ALL: 0, CRITICAL: 0, LOW: 0, HEALTHY: 0, EXCESS: 0 };
  for (const row of groupedCounts) {
    riskCounts[row.riskLevel] = row._count._all;
    riskCounts.ALL += row._count._all;
  }

  return {
    run: {
      id: latestRun.id,
      createdAt: latestRun.createdAt.toISOString(),
      demandWindowDays: latestRun.demandWindowDays,
      leadTimeDays: latestRun.leadTimeDays,
      reviewPeriodDays: latestRun.reviewPeriodDays,
      safetyStockDays: latestRun.safetyStockDays,
      totalVariants: latestRun.totalVariants,
      atRiskCount: latestRun.atRiskCount,
      totalSuggested: latestRun.totalSuggested,
    },
    riskCounts,
    items: recs.map((r) => ({
      id: r.id,
      productTitle: r.product.title,
      vendor: r.product.vendor,
      productType: r.product.productType,
      variantTitle: r.variant.title,
      sku: r.variant.sku,
      size: r.variant.normalizedSize ?? r.variant.rawSize,
      colour: r.variant.normalizedColour,
      availableStock: r.availableStock,
      incomingStock: r.incomingStock,
      projectedStock: r.projectedStock,
      dailyVelocity: r.dailyVelocity.toString(),
      targetStock: r.targetStock.toString(),
      baseReorderQty: r.baseReorderQty,
      suggestedQty: r.suggestedQty,
      daysOfCover: r.daysOfCover?.toString() ?? null,
      riskLevel: r.riskLevel,
      explanation: r.explanation as {
        demandWindowDays?: number;
        grossUnitsSold?: number;
        returnedRestockUnits?: number;
        noRestockRefundUnits?: number;
        netUnitsSold?: number;
        leadTimeDays?: number;
        reviewPeriodDays?: number;
        safetyStockDays?: number;
        moq?: number;
        casePack?: number;
        profileName?: string;
        profileType?: string;
        profileSource?: string;
        sizeCurveName?: string | null;
        sizeCurveSharePct?: number | null;
        summary?: string;
      },
    })),
  };
}

/**
 * Lists style-level buying performance grouped by Product.
 */
export async function listStyleAnalysis(shopId: string) {
  const validShopId = requireShopId(shopId);
  const latestRun = await db.replenishmentRun.findFirst({
    where: scopeByShop(validShopId),
    orderBy: { createdAt: "desc" },
    select: { id: true },
  });

  const products = await db.product.findMany({
    where: scopeByShop(validShopId, {
      deletedAt: null,
      status: { in: [...ELIGIBLE_PRODUCT_STATUSES] },
    }),
    orderBy: { title: "asc" },
    take: 40,
    include: {
      buyingProfile: {
        select: { id: true, name: true, profileType: true },
      },
      variants: {
        where: scopeByShop(validShopId, { deletedAt: null }),
        orderBy: { title: "asc" },
      },
      ...(latestRun
        ? {
            recommendations: {
              where: scopeByShop(validShopId, { runId: latestRun.id }),
            },
          }
        : {}),
    },
  });

  return products.map((p) => {
    const recByVariant = new Map(
      ("recommendations" in p && Array.isArray(p.recommendations)
        ? p.recommendations
        : []
      ).map((r) => [r.variantId, r]),
    );

    const variantRows = p.variants.map((v) => {
      const rec = recByVariant.get(v.id);
      const selectedOptions = Array.isArray(v.selectedOptions)
        ? (v.selectedOptions as Array<{ name: string; value: string }>)
        : [];
      return {
        id: v.id,
        title: v.title,
        sku: v.sku,
        size: v.normalizedSize ?? v.rawSize,
        colour: v.normalizedColour,
        selectedOptions,
        availableStock: rec?.availableStock ?? 0,
        incomingStock: rec?.incomingStock ?? 0,
        dailyVelocity: rec ? rec.dailyVelocity.toString() : "0.0000",
        suggestedQty: rec?.suggestedQty ?? 0,
        riskLevel: rec?.riskLevel ?? "HEALTHY",
      };
    });

    return {
      id: p.id,
      title: p.title,
      vendor: p.vendor,
      productType: p.productType,
      shopifyCategoryName: p.shopifyCategoryName,
      suggestedProfileType: p.suggestedProfileType,
      classificationNote: p.classificationNote,
      buyingProfileId: p.buyingProfileId,
      buyingProfileName: p.buyingProfile?.name ?? null,
      buyingProfileType: p.buyingProfile?.profileType ?? null,
      status: p.status,
      totalSuggested: variantRows.reduce((s, v) => s + v.suggestedQty, 0),
      atRiskVariants: variantRows.filter(
        (v) => v.riskLevel === "CRITICAL" || v.riskLevel === "LOW",
      ).length,
      variants: variantRows,
    };
  });
}

export async function listSizeCurves(shopId: string) {
  const validShopId = requireShopId(shopId);
  return db.sizeCurve.findMany({
    where: scopeByShop(validShopId),
    orderBy: { name: "asc" },
  });
}

export async function upsertSizeCurve(
  shopId: string,
  input: {
    name: string;
    category?: string | null;
    allocations: Record<string, number>;
    isDefault?: boolean;
  },
) {
  const validShopId = requireShopId(shopId);
  const name = input.name.trim();
  if (!name) throw new Error("Size curve name is required.");

  return db.sizeCurve.upsert({
    where: { shopId_name: { shopId: validShopId, name } },
    create: {
      shopId: validShopId,
      name,
      category: input.category?.trim() || null,
      allocations: input.allocations as unknown as Prisma.InputJsonValue,
      isDefault: Boolean(input.isDefault),
    },
    update: {
      category: input.category?.trim() || null,
      allocations: input.allocations as unknown as Prisma.InputJsonValue,
      isDefault: Boolean(input.isDefault),
    },
  });
}

export async function deleteSizeCurve(shopId: string, curveId: string) {
  const validShopId = requireShopId(shopId);
  return db.sizeCurve.deleteMany({
    where: scopeByShop(validShopId, { id: curveId }),
  });
}

export async function getSettingsPageData(shopId: string) {
  const validShopId = requireShopId(shopId);
  const [settings, locations] = await Promise.all([
    getOrCreateBuyingSettings(validShopId),
    db.location.findMany({
      where: scopeByShop(validShopId),
      orderBy: { name: "asc" },
    }),
  ]);
  return { settings, locations };
}

export async function updateBuyingSettings(
  shopId: string,
  input: {
    demandWindowDays: number;
    leadTimeDays: number;
    reviewPeriodDays: number;
    safetyStockDays: number;
    defaultMoq: number;
    defaultCasePack: number;
    includedLocationIds: string[];
  },
) {
  const validShopId = requireShopId(shopId);
  const demandWindowDays = validateDemandWindowDays(input.demandWindowDays);

  await db.$transaction([
    db.buyingSettings.upsert({
      where: { shopId: validShopId },
      create: {
        shopId: validShopId,
        demandWindowDays,
        leadTimeDays: Math.max(0, Math.trunc(input.leadTimeDays)),
        reviewPeriodDays: Math.max(0, Math.trunc(input.reviewPeriodDays)),
        safetyStockDays: Math.max(0, Math.trunc(input.safetyStockDays)),
        defaultMoq: Math.max(0, Math.trunc(input.defaultMoq)),
        defaultCasePack: Math.max(1, Math.trunc(input.defaultCasePack)),
      },
      update: {
        demandWindowDays,
        leadTimeDays: Math.max(0, Math.trunc(input.leadTimeDays)),
        reviewPeriodDays: Math.max(0, Math.trunc(input.reviewPeriodDays)),
        safetyStockDays: Math.max(0, Math.trunc(input.safetyStockDays)),
        defaultMoq: Math.max(0, Math.trunc(input.defaultMoq)),
        defaultCasePack: Math.max(1, Math.trunc(input.defaultCasePack)),
      },
    }),
    db.shop.update({
      where: { id: validShopId },
      data: { defaultDemandWindowDays: demandWindowDays },
    }),
    db.location.updateMany({
      where: scopeByShop(validShopId),
      data: { isIncludedInBuying: false },
    }),
    ...(input.includedLocationIds.length > 0
      ? [
          db.location.updateMany({
            where: scopeByShop(validShopId, {
              id: { in: input.includedLocationIds },
            }),
            data: { isIncludedInBuying: true },
          }),
        ]
      : []),
  ]);
}
