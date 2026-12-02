import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  assignProductBuyingProfile,
  classifyProductProfile,
  resolveProductBuyingProfile,
  upsertBuyingProfile,
} from "../buying-profiles.server";
import { runReplenishmentAnalysis } from "../buying-engine.server";
import { ELIGIBLE_PRODUCT_STATUSES } from "../products.server";

const { mockTx, mockDb } = vi.hoisted(() => {
  const tx = {
    replenishmentRun: { create: vi.fn() },
    recommendation: { createMany: vi.fn() },
  };
  return {
    mockTx: tx,
    mockDb: {
      $transaction: vi.fn(async (arg: unknown) => {
        if (typeof arg === "function") return arg(tx);
        return arg;
      }),
      buyingSettings: {
        upsert: vi.fn(),
      },
      buyingProfile: {
        findMany: vi.fn(),
        findFirst: vi.fn(),
        upsert: vi.fn(),
      },
      sizeCurve: {
        findFirst: vi.fn(),
      },
      product: {
        updateMany: vi.fn(),
      },
      variant: {
        findMany: vi.fn(),
      },
      inventorySnapshot: {
        findMany: vi.fn(),
      },
      orderLineItem: {
        findMany: vi.fn(),
      },
      refundLineItem: {
        findMany: vi.fn(),
      },
    },
  };
});

vi.mock("../../db.server", () => ({
  default: mockDb,
}));

describe("Buying profiles, mixed product types, ambiguous classifications & tenant isolation", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("classifies clear apparel, clear non-apparel, and ambiguous mixed products", () => {
    const apparel = classifyProductProfile({
      shopifyCategoryName: "Apparel & Accessories > Clothing > Shirts & Tops",
      productType: "T-Shirts",
      variantOptions: [
        [{ name: "Size", value: "Small" }],
        [{ name: "Size", value: "Medium" }],
        [{ name: "Size", value: "Large" }],
      ],
    });
    expect(apparel.suggestedProfileType).toBe("APPAREL_SIZE_CURVE");
    expect(apparel.confidence).toBe("HIGH");

    const candle = classifyProductProfile({
      shopifyCategoryName: "Home & Garden > Decor > Candles",
      productType: "Candle",
      variantOptions: [[{ name: "Scent", value: "Cedarwood" }]],
    });
    expect(candle.suggestedProfileType).toBe("GENERIC");
    expect(candle.confidence).toBe("HIGH");

    const conflicting = classifyProductProfile({
      shopifyCategoryName: "Apparel & Accessories",
      productType: "T-Shirt Gift Bag",
      variantOptions: [[{ name: "Size", value: "Medium" }]],
    });
    expect(conflicting.confidence).toBe("AMBIGUOUS");

    const sizedNonApparel = classifyProductProfile({
      shopifyCategoryName: "Home & Garden > Kitchen",
      productType: "Mug",
      variantOptions: [
        [{ name: "Size", value: "Small" }],
        [{ name: "Size", value: "Large" }],
      ],
    });
    expect(sizedNonApparel.suggestedProfileType).toBe("GENERIC");
    expect(sizedNonApparel.confidence).toBe("AMBIGUOUS");

    const unclassified = classifyProductProfile({
      shopifyCategoryName: null,
      productType: null,
      variantOptions: [[{ name: "Title", value: "Default Title" }]],
    });
    expect(unclassified.suggestedProfileType).toBe("GENERIC");
    expect(unclassified.confidence).toBe("AMBIGUOUS");
  });

  it("resolves per-product override > confirmed group profile > shop default and separates size curves from generic profiles", () => {
    const shopSettings = {
      demandWindowDays: 30,
      leadTimeDays: 14,
      reviewPeriodDays: 7,
      safetyStockDays: 7,
      defaultMoq: 0,
      defaultCasePack: 1,
    };

    const groupProfiles = [
      {
        id: "prof_tops",
        name: "Core Tops",
        profileType: "APPAREL_SIZE_CURVE" as const,
        matchProductType: "Tops",
        demandWindowDays: 28,
        leadTimeDays: 10,
        reviewPeriodDays: 7,
        safetyStockDays: 5,
        moq: 24,
        casePack: 6,
        isConfirmed: true,
        sizeCurve: {
          id: "curve_1",
          name: "Tops Curve",
          allocations: { S: 25, M: 50, L: 25 },
        },
      },
      {
        id: "prof_candles",
        name: "Candles",
        profileType: "GENERIC" as const,
        matchProductType: "Candle",
        demandWindowDays: 14,
        leadTimeDays: 21,
        reviewPeriodDays: 7,
        safetyStockDays: 7,
        moq: 12,
        casePack: 12,
        isConfirmed: true,
        sizeCurve: {
          id: "curve_ignored",
          name: "Should Be Ignored",
          allocations: { M: 100 },
        },
      },
    ];

    const candleResolved = resolveProductBuyingProfile(
      { productType: "Candle", shopifyCategoryName: null, buyingProfile: null },
      groupProfiles,
      shopSettings,
    );
    expect(candleResolved.source).toBe("GROUP_PROFILE");
    expect(candleResolved.profileType).toBe("GENERIC");
    expect(candleResolved.moq).toBe(12);
    expect(candleResolved.sizeCurve).toBeNull();

    const overrideResolved = resolveProductBuyingProfile(
      {
        productType: "Candle",
        shopifyCategoryName: null,
        supportsSizeCurve: false,
        buyingProfile: {
          id: "prof_override",
          name: "VIP Override",
          profileType: "APPAREL_SIZE_CURVE",
          matchProductType: null,
          demandWindowDays: 7,
          leadTimeDays: 5,
          reviewPeriodDays: 2,
          safetyStockDays: 3,
          moq: 5,
          casePack: 5,
          isConfirmed: true,
          sizeCurve: {
            id: "curve_1",
            name: "Should Be Disabled",
            allocations: { M: 100 },
          },
        },
      },
      groupProfiles,
      shopSettings,
    );
    expect(overrideResolved.source).toBe("PRODUCT_OVERRIDE");
    expect(overrideResolved.profileName).toBe("VIP Override");
    expect(overrideResolved.moq).toBe(5);
    // Size curves are disabled when product options do not support them
    expect(overrideResolved.profileType).toBe("GENERIC");
    expect(overrideResolved.sizeCurve).toBeNull();
  });

  it("runs replenishment analysis with mixed profiles and filters out archived/deleted products", async () => {
    const now = new Date();
    mockDb.buyingSettings.upsert.mockResolvedValue({
      demandWindowDays: 30,
      leadTimeDays: 14,
      reviewPeriodDays: 7,
      safetyStockDays: 7,
      defaultMoq: 0,
      defaultCasePack: 1,
    });
    mockDb.buyingProfile.findMany.mockResolvedValue([
      {
        id: "prof_candles",
        name: "Candles",
        profileType: "GENERIC",
        matchProductType: "Candle",
        demandWindowDays: 14,
        leadTimeDays: 10,
        reviewPeriodDays: 0,
        safetyStockDays: 0,
        moq: 10,
        casePack: 5,
        isConfirmed: true,
        sizeCurve: null,
      },
    ]);
    mockDb.variant.findMany.mockResolvedValue([
      {
        id: "var_tee",
        productId: "prod_tee",
        shopifyVariantId: "gid://shopify/ProductVariant/1",
        normalizedSize: "M",
        product: {
          productType: "Tops",
          shopifyCategoryName: "Apparel",
          buyingProfile: {
            id: "prof_tee_override",
            name: "Core Tee Curve",
            profileType: "APPAREL_SIZE_CURVE",
            matchProductType: null,
            demandWindowDays: 30,
            leadTimeDays: 10,
            reviewPeriodDays: 7,
            safetyStockDays: 3,
            moq: 0,
            casePack: 1,
            isConfirmed: true,
            sizeCurve: {
              id: "curve_1",
              name: "Standard Tops",
              allocations: { M: 35 },
            },
          },
        },
      },
      {
        id: "var_candle",
        productId: "prod_candle",
        shopifyVariantId: "gid://shopify/ProductVariant/2",
        normalizedSize: null,
        product: {
          productType: "Candle",
          shopifyCategoryName: "Home",
          buyingProfile: null,
        },
      },
    ]);
    mockDb.inventorySnapshot.findMany.mockResolvedValue([
      { variantId: "var_tee", available: 5, incoming: 0 },
      { variantId: "var_candle", available: 2, incoming: 0 },
    ]);
    mockDb.orderLineItem.findMany.mockResolvedValue([
      {
        shopifyVariantId: "gid://shopify/ProductVariant/1",
        quantity: 30,
        order: { processedAt: now },
      },
      {
        shopifyVariantId: "gid://shopify/ProductVariant/2",
        quantity: 14,
        order: { processedAt: now },
      },
    ]);
    mockDb.refundLineItem.findMany.mockResolvedValue([]);
    mockTx.replenishmentRun.create.mockResolvedValue({ id: "run_1" });
    mockTx.recommendation.createMany.mockResolvedValue({ count: 2 });

    const run = await runReplenishmentAnalysis("shop_A");
    expect(run.id).toBe("run_1");

    // Verifies active status filter is enforced on variant query
    expect(mockDb.variant.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          shopId: "shop_A",
          deletedAt: null,
          product: {
            deletedAt: null,
            status: { in: [...ELIGIBLE_PRODUCT_STATUSES] },
          },
        }),
      }),
    );

    const createdRecs = mockTx.recommendation.createMany.mock.calls[0][0].data;
    expect(createdRecs).toHaveLength(2);
    // Tee: 1/day * 20d = 20 target - 5 avail = 15, with sizeCurve explanation
    expect(createdRecs[0].suggestedQty).toBe(15);
    expect(createdRecs[0].explanation).toMatchObject({
      profileName: "Core Tee Curve",
      profileType: "APPAREL_SIZE_CURVE",
      profileSource: "PRODUCT_OVERRIDE",
      sizeCurveName: "Standard Tops",
      sizeCurveSharePct: 35,
    });
    // Candle: 14/14d = 1/day * 10d = 10 target - 2 avail = 8 -> MOQ 10 -> casePack 5 = 10
    expect(createdRecs[1].suggestedQty).toBe(10);
    expect(createdRecs[1].explanation).toMatchObject({
      profileName: "Candles",
      profileType: "GENERIC",
      profileSource: "GROUP_PROFILE",
    });
  });

  it("enforces tenant isolation on buying profile and size curve assignments", async () => {
    mockDb.buyingProfile.findFirst.mockResolvedValueOnce(null);
    await expect(
      assignProductBuyingProfile("shop_A", "prod_1", "prof_from_shop_B"),
    ).rejects.toThrow("does not belong to this shop");

    mockDb.sizeCurve.findFirst.mockResolvedValueOnce(null);
    await expect(
      upsertBuyingProfile("shop_A", {
        name: "Tops",
        profileType: "APPAREL_SIZE_CURVE",
        demandWindowDays: 30,
        leadTimeDays: 14,
        reviewPeriodDays: 7,
        safetyStockDays: 7,
        moq: 0,
        casePack: 1,
        sizeCurveId: "curve_from_shop_B",
      }),
    ).rejects.toThrow("does not belong to this shop");
  });
});
