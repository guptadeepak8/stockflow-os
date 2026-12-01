import { describe, expect, it } from "vitest";
import {
  DemandWindowError,
  PRESET_DEMAND_WINDOWS,
  TenantScopeError,
  requireShopId,
  scopeByShop,
  validateDemandWindowDays,
} from "../tenant.server";
import { normalizeApparelOptions } from "../apparel-normalizer.server";
import { isStaleShopifyEvent } from "../webhooks.server";

describe("Tenant isolation & configurable demand windows", () => {
  it("requires a non-empty shopId", () => {
    expect(() => requireShopId("")).toThrow(TenantScopeError);
    expect(() => requireShopId("   ")).toThrow(TenantScopeError);
    expect(() => requireShopId(null)).toThrow(TenantScopeError);
    expect(requireShopId("shop_123")).toBe("shop_123");
  });

  it("injects shopId into query filters without allowing omission", () => {
    const filter = scopeByShop("shop_a", { status: "ACTIVE" });
    expect(filter).toEqual({ status: "ACTIVE", shopId: "shop_a" });

    // Even if a caller passes a different shopId in `where`, scopeByShop overrides it.
    const overridden = scopeByShop("shop_a", { shopId: "shop_b", status: "ACTIVE" });
    expect(overridden.shopId).toBe("shop_a");
  });

  it("supports preset (7, 14, 30) and custom demand windows up to 60 days", () => {
    for (const preset of PRESET_DEMAND_WINDOWS) {
      expect(validateDemandWindowDays(preset)).toBe(preset);
    }
    expect(validateDemandWindowDays(1)).toBe(1);
    expect(validateDemandWindowDays(45)).toBe(45);
    expect(validateDemandWindowDays(60)).toBe(60);

    expect(() => validateDemandWindowDays(0)).toThrow(DemandWindowError);
    expect(() => validateDemandWindowDays(61)).toThrow(DemandWindowError);
    expect(() => validateDemandWindowDays(14.5)).toThrow(DemandWindowError);
  });
});

describe("Apparel option normalization", () => {
  it("normalizes common size aliases and colour while preserving raw values", () => {
    const result = normalizeApparelOptions([
      { name: "Size", value: "Extra Large" },
      { name: "Colour", value: "  Midnight  Navy " },
    ]);

    expect(result).toEqual({
      rawSize: "Extra Large",
      normalizedSize: "XL",
      rawColour: "Midnight  Navy",
      normalizedColour: "midnight navy",
    });
  });

  it("preserves numeric sizes and handles missing options gracefully", () => {
    expect(
      normalizeApparelOptions([
        { name: "Waist", value: "32" },
        { name: "Color", value: "Indigo" },
      ]),
    ).toEqual({
      rawSize: "32",
      normalizedSize: "32",
      rawColour: "Indigo",
      normalizedColour: "indigo",
    });

    expect(normalizeApparelOptions([{ name: "Material", value: "Cotton" }])).toEqual({
      rawSize: null,
      normalizedSize: null,
      rawColour: null,
      normalizedColour: null,
    });
  });
});

describe("Webhook out-of-order guard", () => {
  it("flags older Shopify timestamps as stale", () => {
    const older = new Date("2026-12-01T10:00:00Z");
    const newer = new Date("2026-12-01T10:05:00Z");

    expect(isStaleShopifyEvent(older, newer)).toBe(true);
    expect(isStaleShopifyEvent(newer, older)).toBe(false);
    expect(isStaleShopifyEvent(newer, newer)).toBe(false);
    expect(isStaleShopifyEvent(null, newer)).toBe(false);
  });
});
