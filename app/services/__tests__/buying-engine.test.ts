import { describe, expect, it } from "vitest";
import { calculateVariantRecommendation } from "../buying-engine.server";

describe("Buying Intelligence calculations", () => {
  it("computes target stock, projected stock, and base reorder per design.md baseline", () => {
    // 2 units/day over 30d = 60 units; coverage = 10 + 7 + 3 = 20d -> target = 40.
    // Projected = 10 available + 5 incoming = 15 -> base reorder = 25.
    const rec = calculateVariantRecommendation(
      {
        productId: "p1",
        variantId: "v1",
        availableStock: 10,
        incomingStock: 5,
        grossUnitsSold: 60,
        returnedRestockUnits: 0,
        noRestockRefundUnits: 0,
      },
      {
        demandWindowDays: 30,
        leadTimeDays: 10,
        reviewPeriodDays: 7,
        safetyStockDays: 3,
        moq: 0,
        casePack: 1,
      },
    );

    expect(rec.dailyVelocity).toBe(2);
    expect(rec.projectedStock).toBe(15);
    expect(rec.targetStock).toBe(40);
    expect(rec.baseReorderQty).toBe(25);
    expect(rec.suggestedQty).toBe(25);
    expect(rec.daysOfCover).toBe(7.5);
    expect(rec.riskLevel).toBe("CRITICAL");
  });

  it("subtracts RETURN restocked units but never NO_RESTOCK financial refunds", () => {
    const rec = calculateVariantRecommendation(
      {
        productId: "p1",
        variantId: "v2",
        availableStock: 20,
        incomingStock: 0,
        grossUnitsSold: 20,
        returnedRestockUnits: 6,
        noRestockRefundUnits: 4,
      },
      {
        demandWindowDays: 14,
        leadTimeDays: 14,
        reviewPeriodDays: 7,
        safetyStockDays: 7,
        moq: 0,
        casePack: 1,
      },
    );

    // Net units = 20 - 6 = 14 -> 1.0/day; NO_RESTOCK (4) is NOT subtracted.
    expect(rec.netUnitsSold).toBe(14);
    expect(rec.dailyVelocity).toBe(1);
    expect(rec.targetStock).toBe(28);
    expect(rec.suggestedQty).toBe(8);
    expect(rec.riskLevel).toBe("LOW");
  });

  it("applies MOQ and case-pack rounding only when baseReorderQty > 0", () => {
    const needOrder = calculateVariantRecommendation(
      {
        productId: "p1",
        variantId: "v3",
        availableStock: 2,
        incomingStock: 0,
        grossUnitsSold: 7,
        returnedRestockUnits: 0,
        noRestockRefundUnits: 0,
      },
      {
        demandWindowDays: 7,
        leadTimeDays: 10,
        reviewPeriodDays: 0,
        safetyStockDays: 0,
        moq: 15,
        casePack: 6,
      },
    );

    // Base need = 10 - 2 = 8 -> MOQ bumps to 15 -> casePack 6 rounds up to 18.
    expect(needOrder.baseReorderQty).toBe(8);
    expect(needOrder.suggestedQty).toBe(18);

    const zeroSales = calculateVariantRecommendation(
      {
        productId: "p1",
        variantId: "v4",
        availableStock: 12,
        incomingStock: 0,
        grossUnitsSold: 0,
        returnedRestockUnits: 0,
        noRestockRefundUnits: 0,
      },
      {
        demandWindowDays: 30,
        leadTimeDays: 14,
        reviewPeriodDays: 7,
        safetyStockDays: 7,
        moq: 20,
        casePack: 6,
      },
    );

    expect(zeroSales.suggestedQty).toBe(0);
    expect(zeroSales.riskLevel).toBe("EXCESS");
  });
});
