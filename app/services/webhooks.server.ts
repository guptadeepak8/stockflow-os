import type { Prisma } from "@prisma/client";
import db from "../db.server";
import { requireShopId } from "./tenant.server";

export interface RecordWebhookInput {
  shopId: string;
  webhookId: string;
  eventId?: string | null;
  topic: string;
  triggeredAt?: Date | null;
  payload: Prisma.InputJsonValue;
}

export type RecordWebhookResult =
  | { duplicate: true }
  | { duplicate: false; id: string };

/**
 * Atomically records a Shopify webhook delivery using `X-Shopify-Webhook-Id`
 * for idempotent deduplication.
 */
export async function recordWebhookDelivery(
  input: RecordWebhookInput,
): Promise<RecordWebhookResult> {
  const shopId = requireShopId(input.shopId);
  const webhookId = input.webhookId.trim();
  if (!webhookId) {
    throw new Error("webhookId (X-Shopify-Webhook-Id) is required.");
  }

  try {
    const created = await db.webhookEvent.create({
      data: {
        shopId,
        webhookId,
        eventId: input.eventId ?? null,
        topic: input.topic,
        triggeredAt: input.triggeredAt ?? null,
        payload: input.payload,
      },
      select: { id: true },
    });
    return { duplicate: false, id: created.id };
  } catch (error) {
    if (
      typeof error === "object" &&
      error !== null &&
      "code" in error &&
      error.code === "P2002"
    ) {
      return { duplicate: true };
    }
    throw error;
  }
}

/**
 * Returns true when an incoming webhook payload is older than the already-persisted
 * Shopify resource timestamp, preventing out-of-order overwrites.
 */
export function isStaleShopifyEvent(
  incomingUpdatedAt: Date | null | undefined,
  existingUpdatedAt: Date | null | undefined,
): boolean {
  if (!incomingUpdatedAt || !existingUpdatedAt) {
    return false;
  }
  return incomingUpdatedAt.getTime() < existingUpdatedAt.getTime();
}
