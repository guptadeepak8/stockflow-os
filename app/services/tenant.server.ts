import db from "../db.server";

export const MAX_STANDARD_ORDER_WINDOW_DAYS = 60;
export const PRESET_DEMAND_WINDOWS = [7, 14, 30] as const;

export class TenantScopeError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "TenantScopeError";
  }
}

export class DemandWindowError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "DemandWindowError";
  }
}

/**
 * Ensures a non-empty shopId is provided before executing any tenant-scoped query.
 */
export function requireShopId(shopId: string | null | undefined): string {
  const trimmed = shopId?.trim();
  if (!trimmed) {
    throw new TenantScopeError("A valid shopId is required for tenant-scoped queries.");
  }
  return trimmed;
}

/**
 * Attaches shopId to a Prisma `where` filter so tenant isolation cannot be omitted.
 */
export function scopeByShop<T extends Record<string, unknown>>(
  shopId: string,
  where?: T,
): T & { shopId: string } {
  const validShopId = requireShopId(shopId);
  return {
    ...(where ?? ({} as T)),
    shopId: validShopId,
  };
}

/**
 * Validates configurable demand windows (e.g. 7, 14, 30, or custom 1..60 days)
 * within Shopify's standard `read_orders` 60-day history limit.
 */
export function validateDemandWindowDays(days: number): number {
  if (!Number.isInteger(days) || days < 1 || days > MAX_STANDARD_ORDER_WINDOW_DAYS) {
    throw new DemandWindowError(
      `Demand window must be an integer between 1 and ${MAX_STANDARD_ORDER_WINDOW_DAYS} days.`,
    );
  }
  return days;
}

/**
 * Upserts a Shop record by Shopify domain and clears uninstalledAt on install/reinstall.
 */
export async function ensureShopRecord(shopDomain: string) {
  const normalizedDomain = shopDomain.trim().toLowerCase();
  if (!normalizedDomain) {
    throw new TenantScopeError("shopDomain is required.");
  }

  return db.shop.upsert({
    where: { shopDomain: normalizedDomain },
    create: {
      shopDomain: normalizedDomain,
      installedAt: new Date(),
      uninstalledAt: null,
    },
    update: {
      uninstalledAt: null,
    },
  });
}

/**
 * Marks a Shop as uninstalled without deleting historical operational data.
 */
export async function markShopUninstalled(shopDomain: string) {
  const normalizedDomain = shopDomain.trim().toLowerCase();
  if (!normalizedDomain) return null;

  return db.shop.updateMany({
    where: { shopDomain: normalizedDomain },
    data: { uninstalledAt: new Date() },
  });
}
