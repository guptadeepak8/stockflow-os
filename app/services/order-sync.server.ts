import type { RestockType } from "@prisma/client";
import db from "../db.server";
import {
  executeShopifyGraphQL,
  type AdminGraphQLClient,
  type GraphQLResponseBase,
} from "./shopify-graphql.server";
import { requireShopId, validateDemandWindowDays } from "./tenant.server";

interface OrderLineItemNode {
  id: string;
  quantity: number;
  variant: { id: string } | null;
}

interface RefundLineItemNode {
  id: string;
  quantity: number;
  restockType: RestockType;
  location: { id: string } | null;
  lineItem: {
    id: string;
    variant: { id: string } | null;
  };
}

interface OrderLineItemConnection {
  pageInfo?: { hasNextPage: boolean; endCursor: string | null };
  nodes: OrderLineItemNode[];
}

interface RefundLineItemConnection {
  pageInfo?: { hasNextPage: boolean; endCursor: string | null };
  nodes: RefundLineItemNode[];
}

interface OrderRefundNode {
  id: string;
  createdAt: string;
  refundLineItems: RefundLineItemConnection;
}

interface OrdersQueryData {
  orders: {
    pageInfo: { hasNextPage: boolean; endCursor: string | null };
    nodes: Array<{
      id: string;
      name: string;
      processedAt: string;
      cancelledAt: string | null;
      displayFinancialStatus: string | null;
      lineItems: OrderLineItemConnection;
      refunds: OrderRefundNode[];
    }>;
  };
}

interface OrderRefundsPageData {
  order: {
    refunds: OrderRefundNode[];
  } | null;
}

interface OrderLineItemsPageData {
  order: {
    lineItems: OrderLineItemConnection;
  } | null;
}

interface RefundLineItemsPageData {
  node: {
    refundLineItems: RefundLineItemConnection;
  } | null;
}

const LINE_ITEM_FIELDS = `
  pageInfo {
    hasNextPage
    endCursor
  }
  nodes {
    id
    quantity
    variant {
      id
    }
  }
`;

const REFUND_LINE_ITEM_FIELDS = `
  pageInfo {
    hasNextPage
    endCursor
  }
  nodes {
    id
    quantity
    restockType
    location {
      id
    }
    lineItem {
      id
      variant {
        id
      }
    }
  }
`;

// Reduced page sizes (20 orders, 25 lineItems, 10 refunds, 25 refundLineItems) + nested pagination.
const ORDERS_BACKFILL_QUERY = `#graphql
  query StockFlowOrdersBackfill($cursor: String, $query: String) {
    orders(first: 20, after: $cursor, query: $query) {
      pageInfo {
        hasNextPage
        endCursor
      }
      nodes {
        id
        name
        processedAt
        cancelledAt
        displayFinancialStatus
        lineItems(first: 25) {
          ${LINE_ITEM_FIELDS}
        }
        refunds(first: 10) {
          id
          createdAt
          refundLineItems(first: 25) {
            ${REFUND_LINE_ITEM_FIELDS}
          }
        }
      }
    }
  }
`;

const ORDER_LINE_ITEMS_PAGE_QUERY = `#graphql
  query StockFlowOrderLineItemsPage($orderId: ID!, $cursor: String) {
    order(id: $orderId) {
      lineItems(first: 50, after: $cursor) {
        ${LINE_ITEM_FIELDS}
      }
    }
  }
`;

const REFUND_LINE_ITEMS_PAGE_QUERY = `#graphql
  query StockFlowRefundLineItemsPage($refundId: ID!, $cursor: String) {
    node(id: $refundId) {
      ... on Refund {
        refundLineItems(first: 50, after: $cursor) {
          ${REFUND_LINE_ITEM_FIELDS}
        }
      }
    }
  }
`;

const ORDER_REFUNDS_PAGE_QUERY = `#graphql
  query StockFlowOrderRefunds($orderId: ID!) {
    order(id: $orderId) {
      refunds(first: 250) {
        id
        createdAt
        refundLineItems(first: 10) {
          ${REFUND_LINE_ITEM_FIELDS}
        }
      }
    }
  }
`;

async function fetchAllOrderRefunds(
  admin: AdminGraphQLClient,
  orderId: string,
  initialRefunds: OrderRefundNode[],
): Promise<OrderRefundNode[]> {
  if (initialRefunds.length < 10) {
    return initialRefunds;
  }

  const payload: GraphQLResponseBase<OrderRefundsPageData> =
    await executeShopifyGraphQL<OrderRefundsPageData>(
      admin,
      ORDER_REFUNDS_PAGE_QUERY,
      { orderId },
    );
  const refunds = payload.data?.order?.refunds;
  if (!refunds) {
    throw new Error(`No refunds list returned for order ${orderId}.`);
  }
  return refunds;
}

async function fetchRemainingOrderLineItems(
  admin: AdminGraphQLClient,
  orderId: string,
  initialPageInfo: OrderLineItemConnection["pageInfo"],
): Promise<OrderLineItemNode[]> {
  const extra: OrderLineItemNode[] = [];
  let hasNextPage = initialPageInfo?.hasNextPage ?? false;
  let cursor = initialPageInfo?.endCursor ?? null;

  while (hasNextPage) {
    const payload: GraphQLResponseBase<OrderLineItemsPageData> =
      await executeShopifyGraphQL<OrderLineItemsPageData>(
        admin,
        ORDER_LINE_ITEMS_PAGE_QUERY,
        { orderId, cursor },
      );
    const connection = payload.data?.order?.lineItems;
    if (!connection) {
      throw new Error(`No lineItems page returned for order ${orderId}.`);
    }
    extra.push(...connection.nodes);
    hasNextPage = connection.pageInfo?.hasNextPage ?? false;
    cursor = connection.pageInfo?.endCursor ?? null;
  }

  return extra;
}

async function fetchRemainingRefundLineItems(
  admin: AdminGraphQLClient,
  refundId: string,
  initialPageInfo: RefundLineItemConnection["pageInfo"],
): Promise<RefundLineItemNode[]> {
  const extra: RefundLineItemNode[] = [];
  let hasNextPage = initialPageInfo?.hasNextPage ?? false;
  let cursor = initialPageInfo?.endCursor ?? null;

  while (hasNextPage) {
    const payload: GraphQLResponseBase<RefundLineItemsPageData> =
      await executeShopifyGraphQL<RefundLineItemsPageData>(
        admin,
        REFUND_LINE_ITEMS_PAGE_QUERY,
        { refundId, cursor },
      );
    const connection = payload.data?.node?.refundLineItems;
    if (!connection) {
      throw new Error(`No refundLineItems page returned for refund ${refundId}.`);
    }
    extra.push(...connection.nodes);
    hasNextPage = connection.pageInfo?.hasNextPage ?? false;
    cursor = connection.pageInfo?.endCursor ?? null;
  }

  return extra;
}

export interface OrderSyncResult {
  jobId: string;
  ordersSynced: number;
  refundItemsSynced: number;
}

/**
 * Syncs orders, line items, and refund restock events within the configured
 * demand window (up to 60 days under `read_orders`), paginating nested
 * lineItems and refundLineItems and avoiding customer PII.
 */
export async function syncOrdersFromShopify(params: {
  shopId: string;
  admin: AdminGraphQLClient;
  windowDays?: number;
}): Promise<OrderSyncResult> {
  const shopId = requireShopId(params.shopId);
  const windowDays = validateDemandWindowDays(params.windowDays ?? 60);

  const since = new Date(Date.now() - windowDays * 24 * 60 * 60 * 1000);
  const queryFilter = `processed_at:>='${since.toISOString()}'`;

  const job = await db.syncJob.create({
    data: {
      shopId,
      jobType: "ORDER_BACKFILL",
      status: "RUNNING",
      attempts: 1,
      startedAt: new Date(),
    },
    select: { id: true },
  });

  let cursor: string | null = null;
  let ordersSynced = 0;
  let refundItemsSynced = 0;

  try {
    let hasNextPage = true;

    while (hasNextPage) {
      const payload: GraphQLResponseBase<OrdersQueryData> =
        await executeShopifyGraphQL<OrdersQueryData>(
          params.admin,
          ORDERS_BACKFILL_QUERY,
          { cursor, query: queryFilter },
        );
      const connection = payload.data?.orders;
      if (!connection) {
        throw new Error("Shopify Admin GraphQL returned no orders payload.");
      }

      for (const orderNode of connection.nodes) {
        const allLineItems = [...orderNode.lineItems.nodes];
        if (orderNode.lineItems.pageInfo?.hasNextPage) {
          const extra = await fetchRemainingOrderLineItems(
            params.admin,
            orderNode.id,
            orderNode.lineItems.pageInfo,
          );
          allLineItems.push(...extra);
        }

        const orderRefunds = await fetchAllOrderRefunds(
          params.admin,
          orderNode.id,
          orderNode.refunds,
        );

        const allRefunds: Array<{
          createdAt: string;
          items: RefundLineItemNode[];
        }> = [];
        for (const refund of orderRefunds) {
          const items = [...refund.refundLineItems.nodes];
          if (refund.refundLineItems.pageInfo?.hasNextPage) {
            const extra = await fetchRemainingRefundLineItems(
              params.admin,
              refund.id,
              refund.refundLineItems.pageInfo,
            );
            items.push(...extra);
          }
          allRefunds.push({ createdAt: refund.createdAt, items });
        }

        await db.$transaction(async (tx) => {
          const order = await tx.order.upsert({
            where: {
              shopId_shopifyOrderId: {
                shopId,
                shopifyOrderId: orderNode.id,
              },
            },
            create: {
              shopId,
              shopifyOrderId: orderNode.id,
              name: orderNode.name,
              processedAt: new Date(orderNode.processedAt),
              cancelledAt: orderNode.cancelledAt
                ? new Date(orderNode.cancelledAt)
                : null,
              financialStatus: orderNode.displayFinancialStatus,
            },
            update: {
              name: orderNode.name,
              processedAt: new Date(orderNode.processedAt),
              cancelledAt: orderNode.cancelledAt
                ? new Date(orderNode.cancelledAt)
                : null,
              financialStatus: orderNode.displayFinancialStatus,
            },
            select: { id: true },
          });

          for (const item of allLineItems) {
            await tx.orderLineItem.upsert({
              where: {
                shopId_shopifyLineItemId: {
                  shopId,
                  shopifyLineItemId: item.id,
                },
              },
              create: {
                shopId,
                orderId: order.id,
                shopifyLineItemId: item.id,
                shopifyVariantId: item.variant?.id ?? null,
                quantity: item.quantity,
              },
              update: {
                shopifyVariantId: item.variant?.id ?? null,
                quantity: item.quantity,
              },
            });
          }

          for (const refund of allRefunds) {
            const refundedAt = new Date(refund.createdAt);
            for (const rli of refund.items) {
              await tx.refundLineItem.upsert({
                where: {
                  shopId_shopifyRefundLineItemId: {
                    shopId,
                    shopifyRefundLineItemId: rli.id,
                  },
                },
                create: {
                  shopId,
                  orderId: order.id,
                  shopifyRefundLineItemId: rli.id,
                  shopifyLineItemId: rli.lineItem.id,
                  shopifyVariantId: rli.lineItem.variant?.id ?? null,
                  shopifyLocationId: rli.location?.id ?? null,
                  quantity: rli.quantity,
                  restockType: rli.restockType,
                  refundedAt,
                },
                update: {
                  quantity: rli.quantity,
                  restockType: rli.restockType,
                  shopifyLocationId: rli.location?.id ?? null,
                  refundedAt,
                },
              });
              refundItemsSynced += 1;
            }
          }
        });

        ordersSynced += 1;
      }

      hasNextPage = connection.pageInfo.hasNextPage;
      cursor = connection.pageInfo.endCursor;

      await db.syncJob.update({
        where: { id: job.id },
        data: { cursor },
      });
    }

    await db.syncJob.update({
      where: { id: job.id },
      data: {
        status: "COMPLETED",
        completedAt: new Date(),
        metadata: { ordersSynced, refundItemsSynced, windowDays },
      },
    });

    return { jobId: job.id, ordersSynced, refundItemsSynced };
  } catch (error) {
    const message = error instanceof Error ? error.message : "Unknown order sync error";
    await db.syncJob.update({
      where: { id: job.id },
      data: {
        status: "FAILED",
        lastError: message,
        nextRunAt: new Date(Date.now() + 60_000),
      },
    });
    throw error;
  }
}
