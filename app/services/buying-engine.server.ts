import { Prisma, type BuyingProfileType, type RiskLevel } from "@prisma/client";
import db from "../db.server";
import { resolveProductBuyingProfile } from "./buying-profiles.server";
import { ELIGIBLE_PRODUCT_STATUSES } from "./products.server";
import {
  requireShopId,
  scopeByShop,
  validateDemandWindowDays,
} from "./tenant.server";

export interface VariantDemandInput {
  productId: string;
  variantId: string;
  availableStock: number;
  incomingStock: number;
  grossUnitsSold: number;
  returnedRestockUnits: number;
  noRestockRefundUnits: number;
}

export interface BuyingParameters {
  demandWindowDays: number;
  leadTimeDays: number;
  reviewPeriodDays: number;
  safetyStockDays: number;
  moq: number;
  casePack: number;
  profileName?: string;
  profileType?: BuyingProfileType;
  profileSource?: "PRODUCT_OVERRIDE" | "GROUP_PROFILE" | "SHOP_DEFAULT";
  sizeCurveName?: string | null;
  sizeCurveSharePct?: number | null;
}

export interface CalculatedRecommendation {
  productId: string;
  variantId: string;
  availableStock: number;
  incomingStock: number;
  projectedStock: number;
  netUnitsSold: number;
  dailyVelocity: number;
  targetStock: number;
  baseReorderQty: number;
  suggestedQty: number;
  daysOfCover: number | null;
  riskLevel: RiskLevel;
  explanation: {
    demandWindowDays: number;
    grossUnitsSold: number;
    returnedRestockUnits: number;
    noRestockRefundUnits: number;
    netUnitsSold: number;
    leadTimeDays: number;
    reviewPeriodDays: number;
    safetyStockDays: number;
    moq: number;
    casePack: number;
    profileName?: string;
    profileType?: BuyingProfileType;
    profileSource?: string;
    sizeCurveName?: string | null;
    sizeCurveSharePct?: number | null;
    summary: string;
  };
}

/**
 * Pure, deterministic Buying Intelligence calculation for a single variant.
 * Never mutates inventory or external state.
 */
export function calculateVariantRecommendation(
  input: VariantDemandInput,
  params: BuyingParameters,
): CalculatedRecommendation {
  const windowDays = validateDemandWindowDays(params.demandWindowDays);
  const coverageDays =
    params.leadTimeDays + params.reviewPeriodDays + params.safetyStockDays;

  // Refunds with NO_RESTOCK are financial-only and do not restore physical stock.
  const netUnitsSold = Math.max(
    0,
    input.grossUnitsSold - input.returnedRestockUnits,
  );
  const dailyVelocity = netUnitsSold / windowDays;

  // `availableStock` already excludes committed inventory; do not subtract committed twice.
  const projectedStock = input.availableStock + input.incomingStock;
  const targetStock = dailyVelocity * coverageDays;
  const rawNeed = Math.max(0, targetStock - projectedStock);
  const baseReorderQty = Math.ceil(rawNeed);

  let suggestedQty = 0;
  if (baseReorderQty > 0) {
    const withMoq = Math.max(baseReorderQty, Math.max(0, params.moq));
    const pack = Math.max(1, params.casePack);
    suggestedQty = Math.ceil(withMoq / pack) * pack;
  }

  const daysOfCover =
    dailyVelocity > 0 ? projectedStock / dailyVelocity : null;

  let riskLevel: RiskLevel;
  if (dailyVelocity === 0) {
    riskLevel = projectedStock > 0 ? "EXCESS" : "HEALTHY";
  } else if (daysOfCover !== null && daysOfCover < params.leadTimeDays) {
    riskLevel = "CRITICAL";
  } else if (
    daysOfCover !== null &&
    daysOfCover < params.leadTimeDays + params.safetyStockDays
  ) {
    riskLevel = "LOW";
  } else if (daysOfCover !== null && daysOfCover > coverageDays * 2) {
    riskLevel = "EXCESS";
  } else {
    riskLevel = "HEALTHY";
  }

  const sizeCurveNote =
    params.profileType === "APPAREL_SIZE_CURVE" && params.sizeCurveName
      ? ` Size curve "${params.sizeCurveName}"${
          params.sizeCurveSharePct !== null && params.sizeCurveSharePct !== undefined
            ? ` (${params.sizeCurveSharePct}% size share)`
            : ""
        }.`
      : "";

  const summary =
    suggestedQty > 0
      ? `Selling ${dailyVelocity.toFixed(2)}/day over ${windowDays}d (${netUnitsSold} net units). Projected stock ${projectedStock} (${input.availableStock} avail + ${input.incomingStock} incoming) is below ${coverageDays}d target (${targetStock.toFixed(1)}). Suggest ${suggestedQty} units.${sizeCurveNote}`
      : `Projected stock ${projectedStock} covers ${coverageDays}d target (${targetStock.toFixed(1)}) at ${dailyVelocity.toFixed(2)}/day over ${windowDays}d.${sizeCurveNote}`;

  return {
    productId: input.productId,
    variantId: input.variantId,
    availableStock: input.availableStock,
    incomingStock: input.incomingStock,
    projectedStock,
    netUnitsSold,
    dailyVelocity,
    targetStock,
    baseReorderQty,
    suggestedQty,
    daysOfCover,
    riskLevel,
    explanation: {
      demandWindowDays: windowDays,
      grossUnitsSold: input.grossUnitsSold,
      returnedRestockUnits: input.returnedRestockUnits,
      noRestockRefundUnits: input.noRestockRefundUnits,
      netUnitsSold,
      leadTimeDays: params.leadTimeDays,
      reviewPeriodDays: params.reviewPeriodDays,
      safetyStockDays: params.safetyStockDays,
      moq: params.moq,
      casePack: params.casePack,
      ...(params.profileName ? { profileName: params.profileName } : {}),
      ...(params.profileType ? { profileType: params.profileType } : {}),
      ...(params.profileSource ? { profileSource: params.profileSource } : {}),
      ...(params.sizeCurveName !== undefined
        ? { sizeCurveName: params.sizeCurveName }
        : {}),
      ...(params.sizeCurveSharePct !== undefined
        ? { sizeCurveSharePct: params.sizeCurveSharePct }
        : {}),
      summary,
    },
  };
}

/**
 * Ensures BuyingSettings exist for a shop and returns them.
 */
export async function getOrCreateBuyingSettings(shopId: string) {
  const validShopId = requireShopId(shopId);
  return db.buyingSettings.upsert({
    where: { shopId: validShopId },
    create: { shopId: validShopId },
    update: {},
  });
}

/**
 * Runs a full, reproducible ReplenishmentRun for a shop from persisted DB state.
 */
export async function runReplenishmentAnalysis(shopId: string) {
  const validShopId = requireShopId(shopId);
  const [settings, confirmedProfiles, variants, snapshots] = await Promise.all([
    getOrCreateBuyingSettings(validShopId),
    db.buyingProfile.findMany({
      where: scopeByShop(validShopId, { isConfirmed: true }),
      include: { sizeCurve: { select: { id: true, name: true, allocations: true } } },
    }),
    db.variant.findMany({
      where: scopeByShop(validShopId, {
        deletedAt: null,
        product: {
          deletedAt: null,
          status: { in: [...ELIGIBLE_PRODUCT_STATUSES] },
        },
      }),
      select: {
        id: true,
        productId: true,
        shopifyVariantId: true,
        normalizedSize: true,
        product: {
          select: {
            productType: true,
            shopifyCategoryName: true,
            buyingProfile: {
              include: {
                sizeCurve: { select: { id: true, name: true, allocations: true } },
              },
            },
          },
        },
      },
    }),
    db.inventorySnapshot.findMany({
      where: {
        shopId: validShopId,
        location: { isIncludedInBuying: true },
      },
      select: { variantId: true, available: true, incoming: true },
    }),
  ]);

  const defaultWindowDays = validateDemandWindowDays(settings.demandWindowDays);
  const sizedProductIds = new Set<string>();
  for (const v of variants) {
    if (v.normalizedSize && v.normalizedSize !== "OS") {
      sizedProductIds.add(v.productId);
    }
  }

  const configByVariantId = new Map(
    variants.map((v) => [
      v.id,
      resolveProductBuyingProfile(
        {
          ...v.product,
          supportsSizeCurve: sizedProductIds.has(v.productId),
        },
        confirmedProfiles,
        settings,
      ),
    ]),
  );

  let maxWindowDays = defaultWindowDays;
  for (const cfg of configByVariantId.values()) {
    const w = validateDemandWindowDays(cfg.demandWindowDays);
    if (w > maxWindowDays) maxWindowDays = w;
  }

  const nowMs = Date.now();
  const maxSince = new Date(nowMs - maxWindowDays * 24 * 60 * 60 * 1000);

  const [lineItems, refundItems] = await Promise.all([
    db.orderLineItem.findMany({
      where: {
        shopId: validShopId,
        order: {
          cancelledAt: null,
          processedAt: { gte: maxSince },
        },
      },
      select: {
        shopifyVariantId: true,
        quantity: true,
        order: { select: { processedAt: true } },
      },
    }),
    db.refundLineItem.findMany({
      where: {
        shopId: validShopId,
        refundedAt: { gte: maxSince },
      },
      select: {
        shopifyVariantId: true,
        quantity: true,
        restockType: true,
        refundedAt: true,
      },
    }),
  ]);

  const stockByVariant = new Map<
    string,
    { available: number; incoming: number }
  >();
  for (const snap of snapshots) {
    const curr = stockByVariant.get(snap.variantId) ?? {
      available: 0,
      incoming: 0,
    };
    curr.available += snap.available;
    curr.incoming += snap.incoming;
    stockByVariant.set(snap.variantId, curr);
  }

  const lineItemsByVariant = new Map<
    string,
    Array<{ quantity: number; atMs: number }>
  >();
  for (const li of lineItems) {
    if (!li.shopifyVariantId) continue;
    const list = lineItemsByVariant.get(li.shopifyVariantId) ?? [];
    list.push({ quantity: li.quantity, atMs: li.order.processedAt.getTime() });
    lineItemsByVariant.set(li.shopifyVariantId, list);
  }

  const refundsByVariant = new Map<
    string,
    Array<{ quantity: number; restockType: string; atMs: number }>
  >();
  for (const rli of refundItems) {
    if (!rli.shopifyVariantId) continue;
    const list = refundsByVariant.get(rli.shopifyVariantId) ?? [];
    list.push({
      quantity: rli.quantity,
      restockType: rli.restockType,
      atMs: rli.refundedAt.getTime(),
    });
    refundsByVariant.set(rli.shopifyVariantId, list);
  }

  const calculated = variants.map((v) => {
    const cfg = configByVariantId.get(v.id)!;
    const cutoffMs = nowMs - cfg.demandWindowDays * 24 * 60 * 60 * 1000;
    const stock = stockByVariant.get(v.id) ?? { available: 0, incoming: 0 };

    const grossUnitsSold = (lineItemsByVariant.get(v.shopifyVariantId) ?? [])
      .filter((item) => item.atMs >= cutoffMs)
      .reduce((sum, item) => sum + item.quantity, 0);

    let returnedRestockUnits = 0;
    let noRestockRefundUnits = 0;
    for (const rli of refundsByVariant.get(v.shopifyVariantId) ?? []) {
      if (rli.atMs < cutoffMs) continue;
      if (rli.restockType === "RETURN" || rli.restockType === "LEGACY_RESTOCK") {
        returnedRestockUnits += rli.quantity;
      } else if (rli.restockType === "NO_RESTOCK") {
        noRestockRefundUnits += rli.quantity;
      }
    }

    const sizeCurveSharePct =
      cfg.profileType === "APPAREL_SIZE_CURVE" &&
      cfg.sizeCurve &&
      v.normalizedSize
        ? (cfg.sizeCurve.allocations[v.normalizedSize] ?? null)
        : null;

    return calculateVariantRecommendation(
      {
        productId: v.productId,
        variantId: v.id,
        availableStock: stock.available,
        incomingStock: stock.incoming,
        grossUnitsSold,
        returnedRestockUnits,
        noRestockRefundUnits,
      },
      {
        demandWindowDays: cfg.demandWindowDays,
        leadTimeDays: cfg.leadTimeDays,
        reviewPeriodDays: cfg.reviewPeriodDays,
        safetyStockDays: cfg.safetyStockDays,
        moq: cfg.moq,
        casePack: cfg.casePack,
        profileName: cfg.profileName,
        profileType: cfg.profileType,
        profileSource: cfg.source,
        sizeCurveName: cfg.sizeCurve?.name ?? null,
        sizeCurveSharePct,
      },
    );
  });

  const atRiskCount = calculated.filter(
    (c) => c.riskLevel === "CRITICAL" || c.riskLevel === "LOW",
  ).length;
  const totalSuggested = calculated.reduce((acc, c) => acc + c.suggestedQty, 0);

  return db.$transaction(async (tx) => {
    const run = await tx.replenishmentRun.create({
      data: {
        shopId: validShopId,
        demandWindowDays: defaultWindowDays,
        leadTimeDays: settings.leadTimeDays,
        reviewPeriodDays: settings.reviewPeriodDays,
        safetyStockDays: settings.safetyStockDays,
        totalVariants: calculated.length,
        atRiskCount,
        totalSuggested,
      },
    });

    if (calculated.length > 0) {
      await tx.recommendation.createMany({
        data: calculated.map((c) => ({
          shopId: validShopId,
          runId: run.id,
          productId: c.productId,
          variantId: c.variantId,
          availableStock: c.availableStock,
          incomingStock: c.incomingStock,
          projectedStock: c.projectedStock,
          dailyVelocity: new Prisma.Decimal(c.dailyVelocity.toFixed(4)),
          targetStock: new Prisma.Decimal(c.targetStock.toFixed(2)),
          baseReorderQty: c.baseReorderQty,
          suggestedQty: c.suggestedQty,
          daysOfCover:
            c.daysOfCover !== null
              ? new Prisma.Decimal(c.daysOfCover.toFixed(2))
              : null,
          riskLevel: c.riskLevel,
          explanation: c.explanation as unknown as Prisma.InputJsonValue,
        })),
      });
    }

    return run;
  });
}
