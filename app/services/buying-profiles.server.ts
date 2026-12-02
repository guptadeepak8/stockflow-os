import type { BuyingProfileType, BuyingSettings } from "@prisma/client";
import db from "../db.server";
import type { ShopifySelectedOption } from "./apparel-normalizer.server";
import { normalizeApparelOptions } from "./apparel-normalizer.server";
import { ELIGIBLE_PRODUCT_STATUSES } from "./products.server";
import {
  requireShopId,
  scopeByShop,
  validateDemandWindowDays,
} from "./tenant.server";

export interface ProfileClassificationResult {
  suggestedProfileType: BuyingProfileType;
  confidence: "HIGH" | "AMBIGUOUS";
  reason: string;
}

const APPAREL_KEYWORDS = [
  "apparel",
  "clothing",
  "shirt",
  "tee",
  "t-shirt",
  "hoodie",
  "sweatshirt",
  "jacket",
  "coat",
  "pant",
  "jean",
  "trouser",
  "short",
  "dress",
  "skirt",
  "activewear",
  "knitwear",
  "footwear",
  "shoe",
  "sneaker",
  "boot",
  "top",
  "bottom",
];

const NON_APPAREL_KEYWORDS = [
  "accessory",
  "accessories",
  "bag",
  "backpack",
  "jewelry",
  "watch",
  "candle",
  "home",
  "electronics",
  "bottle",
  "mug",
  "gift",
  "beauty",
  "cosmetic",
  "sticker",
  "poster",
];

function matchesKeyword(text: string, keywords: readonly string[]): boolean {
  const lower = text.toLowerCase();
  return keywords.some((kw) => lower.includes(kw));
}

/**
 * Returns true when a product's variant options include at least one
 * normalized apparel size (excluding "OS" / one-size).
 */
export function productSupportsSizeCurve(
  variantOptions: ReadonlyArray<readonly ShopifySelectedOption[]>,
): boolean {
  for (const opts of variantOptions) {
    const normalized = normalizeApparelOptions(opts);
    if (normalized.normalizedSize && normalized.normalizedSize !== "OS") {
      return true;
    }
  }
  return false;
}

/**
 * Classifies a Shopify product into GENERIC vs APPAREL_SIZE_CURVE using
 * Shopify category, merchant productType, and variant options, flagging
 * ambiguous cases for merchant confirmation.
 */
export function classifyProductProfile(input: {
  shopifyCategoryName?: string | null;
  productType?: string | null;
  variantOptions: ReadonlyArray<readonly ShopifySelectedOption[]>;
}): ProfileClassificationResult {
  const categoryText = input.shopifyCategoryName?.trim() ?? "";
  const categoryWithoutRoot = categoryText.replace(
    /^apparel\s*&\s*accessories\s*>\s*/i,
    "",
  );
  const typeText = input.productType?.trim() ?? "";
  const combinedText = `${categoryWithoutRoot} ${typeText}`.trim();

  const distinctSizes = new Set<string>();
  for (const opts of input.variantOptions) {
    const normalized = normalizeApparelOptions(opts);
    if (normalized.normalizedSize && normalized.normalizedSize !== "OS") {
      distinctSizes.add(normalized.normalizedSize);
    }
  }

  const hasMultipleSizes = distinctSizes.size >= 2;
  const hasAnySizedVariant = distinctSizes.size >= 1;
  const looksApparel = matchesKeyword(combinedText, APPAREL_KEYWORDS);
  const looksNonApparel = matchesKeyword(combinedText, NON_APPAREL_KEYWORDS);

  if (looksApparel && looksNonApparel) {
    return {
      suggestedProfileType: hasMultipleSizes ? "APPAREL_SIZE_CURVE" : "GENERIC",
      confidence: "AMBIGUOUS",
      reason: `Conflicting apparel and non-apparel signals in "${combinedText}" (${distinctSizes.size} size variants); confirm profile.`,
    };
  }

  if (looksApparel && hasMultipleSizes) {
    return {
      suggestedProfileType: "APPAREL_SIZE_CURVE",
      confidence: "HIGH",
      reason: `Matched apparel classification ("${combinedText}") with ${distinctSizes.size} size variants.`,
    };
  }

  if (looksNonApparel && !hasAnySizedVariant) {
    return {
      suggestedProfileType: "GENERIC",
      confidence: "HIGH",
      reason: `Matched non-apparel classification ("${combinedText}") without size-run variants.`,
    };
  }

  if (looksNonApparel && hasAnySizedVariant) {
    return {
      suggestedProfileType: "GENERIC",
      confidence: "AMBIGUOUS",
      reason: `Category/type looks non-apparel ("${combinedText}"), but ${distinctSizes.size} size-like options were found; confirm profile.`,
    };
  }

  if (looksApparel && !hasMultipleSizes) {
    return {
      suggestedProfileType: "GENERIC",
      confidence: "AMBIGUOUS",
      reason: `Category/type looks apparel ("${combinedText}"), but fewer than 2 distinct sizes were found.`,
    };
  }

  if (!looksApparel && hasMultipleSizes) {
    return {
      suggestedProfileType: "APPAREL_SIZE_CURVE",
      confidence: "AMBIGUOUS",
      reason: `Found ${distinctSizes.size} size variants without an explicit apparel category/type ("${combinedText || "unclassified"}").`,
    };
  }

  return {
    suggestedProfileType: "GENERIC",
    confidence: combinedText ? "HIGH" : "AMBIGUOUS",
    reason: combinedText
      ? `Standard reorder profile for "${combinedText}".`
      : "No Shopify category, product type, or size options detected; confirm profile.",
  };
}

export async function listBuyingProfiles(shopId: string) {
  const validShopId = requireShopId(shopId);
  return db.buyingProfile.findMany({
    where: scopeByShop(validShopId),
    orderBy: { name: "asc" },
    include: {
      sizeCurve: { select: { id: true, name: true } },
      _count: { select: { products: true } },
    },
  });
}

export async function upsertBuyingProfile(
  shopId: string,
  input: {
    name: string;
    profileType: BuyingProfileType;
    matchProductType?: string | null;
    demandWindowDays: number;
    leadTimeDays: number;
    reviewPeriodDays: number;
    safetyStockDays: number;
    moq: number;
    casePack: number;
    sizeCurveId?: string | null;
    isConfirmed?: boolean;
  },
) {
  const validShopId = requireShopId(shopId);
  const name = input.name.trim();
  if (!name) throw new Error("Profile name is required.");

  const demandWindowDays = validateDemandWindowDays(input.demandWindowDays);
  // Keep generic reorder settings separate from specialized apparel size curves.
  const sizeCurveId =
    input.profileType === "APPAREL_SIZE_CURVE"
      ? input.sizeCurveId?.trim() || null
      : null;

  if (sizeCurveId) {
    const curve = await db.sizeCurve.findFirst({
      where: scopeByShop(validShopId, { id: sizeCurveId }),
      select: { id: true },
    });
    if (!curve) {
      throw new Error("Selected size curve does not belong to this shop.");
    }
  }

  return db.buyingProfile.upsert({
    where: { shopId_name: { shopId: validShopId, name } },
    create: {
      shopId: validShopId,
      name,
      profileType: input.profileType,
      matchProductType: input.matchProductType?.trim() || null,
      demandWindowDays,
      leadTimeDays: Math.max(0, Math.trunc(input.leadTimeDays)),
      reviewPeriodDays: Math.max(0, Math.trunc(input.reviewPeriodDays)),
      safetyStockDays: Math.max(0, Math.trunc(input.safetyStockDays)),
      moq: Math.max(0, Math.trunc(input.moq)),
      casePack: Math.max(1, Math.trunc(input.casePack)),
      sizeCurveId,
      isConfirmed: Boolean(input.isConfirmed),
    },
    update: {
      profileType: input.profileType,
      matchProductType: input.matchProductType?.trim() || null,
      demandWindowDays,
      leadTimeDays: Math.max(0, Math.trunc(input.leadTimeDays)),
      reviewPeriodDays: Math.max(0, Math.trunc(input.reviewPeriodDays)),
      safetyStockDays: Math.max(0, Math.trunc(input.safetyStockDays)),
      moq: Math.max(0, Math.trunc(input.moq)),
      casePack: Math.max(1, Math.trunc(input.casePack)),
      sizeCurveId,
      isConfirmed: Boolean(input.isConfirmed),
    },
  });
}

/**
 * Assigns or clears a per-product BuyingProfile override within the same shop.
 */
export async function assignProductBuyingProfile(
  shopId: string,
  productId: string,
  buyingProfileId: string | null,
) {
  const validShopId = requireShopId(shopId);

  if (buyingProfileId) {
    const profile = await db.buyingProfile.findFirst({
      where: scopeByShop(validShopId, { id: buyingProfileId }),
      select: { id: true },
    });
    if (!profile) {
      throw new Error("Selected buying profile does not belong to this shop.");
    }
  }

  return db.product.updateMany({
    where: scopeByShop(validShopId, { id: productId }),
    data: { buyingProfileId: buyingProfileId || null },
  });
}

export interface BuyingProfileWithCurve {
  id: string;
  name: string;
  profileType: BuyingProfileType;
  matchProductType: string | null;
  demandWindowDays: number;
  leadTimeDays: number;
  reviewPeriodDays: number;
  safetyStockDays: number;
  moq: number;
  casePack: number;
  isConfirmed: boolean;
  sizeCurve: {
    id: string;
    name: string;
    allocations: unknown;
  } | null;
}

export interface EffectiveBuyingConfig {
  profileId: string | null;
  profileName: string;
  profileType: BuyingProfileType;
  source: "PRODUCT_OVERRIDE" | "GROUP_PROFILE" | "SHOP_DEFAULT";
  demandWindowDays: number;
  leadTimeDays: number;
  reviewPeriodDays: number;
  safetyStockDays: number;
  moq: number;
  casePack: number;
  sizeCurve: {
    id: string;
    name: string;
    allocations: Record<string, number>;
  } | null;
}

function toSizeCurveSummary(
  profile: BuyingProfileWithCurve,
): EffectiveBuyingConfig["sizeCurve"] {
  if (profile.profileType !== "APPAREL_SIZE_CURVE" || !profile.sizeCurve) {
    return null;
  }
  const raw = profile.sizeCurve.allocations;
  const allocations: Record<string, number> = {};
  if (raw && typeof raw === "object" && !Array.isArray(raw)) {
    for (const [k, v] of Object.entries(raw)) {
      if (typeof v === "number" && Number.isFinite(v)) {
        allocations[k] = v;
      }
    }
  }
  return {
    id: profile.sizeCurve.id,
    name: profile.sizeCurve.name,
    allocations,
  };
}

/**
 * Resolves effective buying parameters for a product:
 * 1) Explicit per-product BuyingProfile override
 * 2) Confirmed shop BuyingProfile matching productType or shopifyCategoryName
 * 3) Shop-wide BuyingSettings defaults (GENERIC)
 */
export function resolveProductBuyingProfile(
  product: {
    productType: string | null;
    shopifyCategoryName: string | null;
    buyingProfile?: BuyingProfileWithCurve | null;
    supportsSizeCurve?: boolean;
  },
  confirmedGroupProfiles: readonly BuyingProfileWithCurve[],
  settings: Pick<
    BuyingSettings,
    | "demandWindowDays"
    | "leadTimeDays"
    | "reviewPeriodDays"
    | "safetyStockDays"
    | "defaultMoq"
    | "defaultCasePack"
  >,
): EffectiveBuyingConfig {
  const allowSizeCurve = product.supportsSizeCurve ?? true;

  if (product.buyingProfile) {
    const p = product.buyingProfile;
    return {
      profileId: p.id,
      profileName: p.name,
      profileType: allowSizeCurve ? p.profileType : "GENERIC",
      source: "PRODUCT_OVERRIDE",
      demandWindowDays: p.demandWindowDays,
      leadTimeDays: p.leadTimeDays,
      reviewPeriodDays: p.reviewPeriodDays,
      safetyStockDays: p.safetyStockDays,
      moq: p.moq,
      casePack: p.casePack,
      sizeCurve: allowSizeCurve ? toSizeCurveSummary(p) : null,
    };
  }

  const candidates = [
    product.productType?.trim().toLowerCase(),
    product.shopifyCategoryName?.trim().toLowerCase(),
  ].filter((v): v is string => Boolean(v));

  const matched = confirmedGroupProfiles.find((profile) => {
    if (!profile.isConfirmed || !profile.matchProductType) return false;
    const matchKey = profile.matchProductType.trim().toLowerCase();
    return candidates.includes(matchKey);
  });

  if (matched) {
    return {
      profileId: matched.id,
      profileName: matched.name,
      profileType: allowSizeCurve ? matched.profileType : "GENERIC",
      source: "GROUP_PROFILE",
      demandWindowDays: matched.demandWindowDays,
      leadTimeDays: matched.leadTimeDays,
      reviewPeriodDays: matched.reviewPeriodDays,
      safetyStockDays: matched.safetyStockDays,
      moq: matched.moq,
      casePack: matched.casePack,
      sizeCurve: allowSizeCurve ? toSizeCurveSummary(matched) : null,
    };
  }

  return {
    profileId: null,
    profileName: "Shop Default (Generic)",
    profileType: "GENERIC",
    source: "SHOP_DEFAULT",
    demandWindowDays: settings.demandWindowDays,
    leadTimeDays: settings.leadTimeDays,
    reviewPeriodDays: settings.reviewPeriodDays,
    safetyStockDays: settings.safetyStockDays,
    moq: settings.defaultMoq,
    casePack: settings.defaultCasePack,
    sizeCurve: null,
  };
}

/**
 * Aggregates active products by merchant productType / Shopify category so the
 * merchant can confirm BuyingProfile settings per group.
 */
export async function listSuggestedProductGroups(shopId: string) {
  const validShopId = requireShopId(shopId);

  const [products, profiles] = await Promise.all([
    db.product.findMany({
      where: scopeByShop(validShopId, {
        deletedAt: null,
        status: { in: [...ELIGIBLE_PRODUCT_STATUSES] },
      }),
      select: {
        id: true,
        productType: true,
        shopifyCategoryName: true,
        suggestedProfileType: true,
        classificationNote: true,
        buyingProfileId: true,
        variants: {
          where: scopeByShop(validShopId, { deletedAt: null }),
          select: { normalizedSize: true },
        },
      },
    }),
    db.buyingProfile.findMany({
      where: scopeByShop(validShopId),
      include: { sizeCurve: { select: { id: true, name: true } } },
    }),
  ]);

  const groups = new Map<
    string,
    {
      groupKey: string;
      productCount: number;
      apparelCount: number;
      genericCount: number;
      ambiguousCount: number;
      overrideCount: number;
      sizedProductCount: number;
    }
  >();

  for (const p of products) {
    const groupKey =
      p.productType?.trim() || p.shopifyCategoryName?.trim() || "Unclassified";
    const entry = groups.get(groupKey) ?? {
      groupKey,
      productCount: 0,
      apparelCount: 0,
      genericCount: 0,
      ambiguousCount: 0,
      overrideCount: 0,
      sizedProductCount: 0,
    };
    entry.productCount += 1;
    if (p.suggestedProfileType === "APPAREL_SIZE_CURVE") {
      entry.apparelCount += 1;
    } else {
      entry.genericCount += 1;
    }
    if (p.classificationNote?.startsWith("AMBIGUOUS:")) {
      entry.ambiguousCount += 1;
    }
    if (p.buyingProfileId) {
      entry.overrideCount += 1;
    }
    if (
      p.variants.some((v) => v.normalizedSize && v.normalizedSize !== "OS")
    ) {
      entry.sizedProductCount += 1;
    }
    groups.set(groupKey, entry);
  }

  return Array.from(groups.values())
    .sort((a, b) => b.productCount - a.productCount)
    .map((g) => {
      const matchedProfile =
        profiles.find(
          (prof) =>
            prof.matchProductType?.trim().toLowerCase() ===
            g.groupKey.toLowerCase(),
        ) ?? null;

      return {
        ...g,
        confidence:
          g.ambiguousCount > 0 ? ("AMBIGUOUS" as const) : ("HIGH" as const),
        supportsSizeCurve: g.sizedProductCount > 0,
        suggestedProfileType:
          g.apparelCount >= g.genericCount && g.sizedProductCount > 0
            ? ("APPAREL_SIZE_CURVE" as const)
            : ("GENERIC" as const),
        matchedProfile,
      };
    });
}
