import { beforeEach, describe, expect, it, vi } from "vitest";
import { syncInventoryFromShopify } from "../inventory-sync.server";
import { syncOrdersFromShopify } from "../order-sync.server";
import type { AdminGraphQLClient } from "../shopify-graphql.server";

const { mockTx, mockDb } = vi.hoisted(() => {
  const tx = {
    order: { upsert: vi.fn() },
    orderLineItem: { upsert: vi.fn() },
    refundLineItem: { upsert: vi.fn() },
  };
  return {
    mockTx: tx,
    mockDb: {
      $transaction: vi.fn(async (arg: unknown) => {
        if (typeof arg === "function") return arg(tx);
        return arg;
      }),
      syncJob: {
        create: vi.fn(async () => ({ id: "job_sync_1" })),
        update: vi.fn(async () => ({})),
      },
      location: {
        upsert: vi.fn(async ({ create }: { create: { shopifyLocationId: string } }) => ({
          id: `loc_${create.shopifyLocationId.split("/").pop()}`,
          shopifyLocationId: create.shopifyLocationId,
        })),
      },
      variant: {
        findMany: vi.fn(async () => [
          {
            id: "var_internal_1",
            shopifyVariantId: "gid://shopify/ProductVariant/2001",
          },
        ]),
      },
      inventorySnapshot: {
        upsert: vi.fn(async () => ({})),
      },
    },
  };
});

vi.mock("../../db.server", () => ({
  default: mockDb,
}));

describe("Inventory & Order nested pagination and query failure handling", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockTx.order.upsert.mockResolvedValue({ id: "ord_internal_1" });
    mockTx.orderLineItem.upsert.mockResolvedValue({});
    mockTx.refundLineItem.upsert.mockResolvedValue({});
  });

  it("paginates nested inventoryLevels across pages and filters variants to ACTIVE non-deleted products", async () => {
    const admin: AdminGraphQLClient = {
      graphql: vi.fn(async (query: string) => {
        if (query.includes("StockFlowLocations")) {
          return new Response(
            JSON.stringify({
              data: {
                locations: {
                  pageInfo: { hasNextPage: false, endCursor: null },
                  nodes: [
                    { id: "gid://shopify/Location/1", name: "WH-1", isActive: true },
                    { id: "gid://shopify/Location/2", name: "WH-2", isActive: true },
                  ],
                },
              },
            }),
            { status: 200 },
          );
        }

        if (query.includes("StockFlowVariantInventory")) {
          return new Response(
            JSON.stringify({
              data: {
                productVariants: {
                  pageInfo: { hasNextPage: false, endCursor: null },
                  nodes: [
                    {
                      id: "gid://shopify/ProductVariant/2001",
                      inventoryItem: {
                        id: "gid://shopify/InventoryItem/3001",
                        inventoryLevels: {
                          pageInfo: { hasNextPage: true, endCursor: "lvl_cursor_1" },
                          nodes: [
                            {
                              updatedAt: "2026-12-01T10:00:00Z",
                              location: { id: "gid://shopify/Location/1" },
                              quantities: [
                                { name: "available", quantity: 12 },
                                { name: "committed", quantity: 2 },
                                { name: "incoming", quantity: 5 },
                                { name: "on_hand", quantity: 14 },
                              ],
                            },
                          ],
                        },
                      },
                    },
                  ],
                },
              },
            }),
            { status: 200 },
          );
        }

        return new Response(
          JSON.stringify({
            data: {
              inventoryItem: {
                inventoryLevels: {
                  pageInfo: { hasNextPage: false, endCursor: null },
                  nodes: [
                    {
                      updatedAt: "2026-12-01T10:00:00Z",
                      location: { id: "gid://shopify/Location/2" },
                      quantities: [
                        { name: "available", quantity: 8 },
                        { name: "committed", quantity: 0 },
                        { name: "incoming", quantity: 10 },
                        { name: "on_hand", quantity: 8 },
                      ],
                    },
                  ],
                },
              },
            },
          }),
          { status: 200 },
        );
      }),
    };

    const result = await syncInventoryFromShopify({
      shopId: "shop_A",
      admin,
    });

    expect(result.locationsSynced).toBe(2);
    expect(result.snapshotsSynced).toBe(2);
    expect(mockDb.variant.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          shopId: "shop_A",
          deletedAt: null,
          product: { deletedAt: null, status: "ACTIVE" },
        }),
      }),
    );
    expect(mockDb.inventorySnapshot.upsert).toHaveBeenCalledTimes(2);
  });

  it("paginates nested order lineItems, >10 refunds, and nested refundLineItems", async () => {
    const tenRefunds = Array.from({ length: 10 }, (_, i) => ({
      id: `gid://shopify/Refund/${i + 1}`,
      createdAt: "2026-12-01T12:00:00Z",
      refundLineItems: {
        pageInfo: { hasNextPage: false, endCursor: null },
        nodes: [],
      },
    }));

    const elevenRefunds = [
      ...tenRefunds,
      {
        id: "gid://shopify/Refund/11",
        createdAt: "2026-12-01T12:00:00Z",
        refundLineItems: {
          pageInfo: { hasNextPage: true, endCursor: "rli_cursor_1" },
          nodes: [
            {
              id: "gid://shopify/RefundLineItem/901",
              quantity: 1,
              restockType: "RETURN",
              location: null,
              lineItem: {
                id: "gid://shopify/LineItem/501",
                variant: { id: "gid://shopify/ProductVariant/2001" },
              },
            },
          ],
        },
      },
    ];

    const admin: AdminGraphQLClient = {
      graphql: vi.fn(async (query: string) => {
        if (query.includes("StockFlowOrdersBackfill")) {
          return new Response(
            JSON.stringify({
              data: {
                orders: {
                  pageInfo: { hasNextPage: false, endCursor: null },
                  nodes: [
                    {
                      id: "gid://shopify/Order/100",
                      name: "#1001",
                      processedAt: "2026-12-01T10:00:00Z",
                      cancelledAt: null,
                      displayFinancialStatus: "PARTIALLY_REFUNDED",
                      lineItems: {
                        pageInfo: { hasNextPage: true, endCursor: "li_cursor_1" },
                        nodes: [
                          {
                            id: "gid://shopify/LineItem/501",
                            quantity: 3,
                            variant: { id: "gid://shopify/ProductVariant/2001" },
                          },
                        ],
                      },
                      refunds: tenRefunds,
                    },
                  ],
                },
              },
            }),
            { status: 200 },
          );
        }

        if (query.includes("StockFlowOrderLineItemsPage")) {
          return new Response(
            JSON.stringify({
              data: {
                order: {
                  lineItems: {
                    pageInfo: { hasNextPage: false, endCursor: null },
                    nodes: [
                      {
                        id: "gid://shopify/LineItem/502",
                        quantity: 2,
                        variant: { id: "gid://shopify/ProductVariant/2002" },
                      },
                    ],
                  },
                },
              },
            }),
            { status: 200 },
          );
        }

        if (query.includes("StockFlowOrderRefunds")) {
          return new Response(
            JSON.stringify({
              data: {
                order: { refunds: elevenRefunds },
              },
            }),
            { status: 200 },
          );
        }

        return new Response(
          JSON.stringify({
            data: {
              node: {
                refundLineItems: {
                  pageInfo: { hasNextPage: false, endCursor: null },
                  nodes: [
                    {
                      id: "gid://shopify/RefundLineItem/902",
                      quantity: 1,
                      restockType: "NO_RESTOCK",
                      location: null,
                      lineItem: {
                        id: "gid://shopify/LineItem/502",
                        variant: { id: "gid://shopify/ProductVariant/2002" },
                      },
                    },
                  ],
                },
              },
            },
          }),
          { status: 200 },
        );
      }),
    };

    const result = await syncOrdersFromShopify({
      shopId: "shop_A",
      admin,
      windowDays: 30,
    });

    expect(result.ordersSynced).toBe(1);
    expect(result.refundItemsSynced).toBe(2);
    expect(mockTx.orderLineItem.upsert).toHaveBeenCalledTimes(2);
    expect(mockTx.refundLineItem.upsert).toHaveBeenCalledTimes(2);
  });

  it("marks SyncJob as FAILED when a GraphQL order sync query fails", async () => {
    const admin: AdminGraphQLClient = {
      graphql: vi.fn(async () =>
        new Response(JSON.stringify({ errors: [{ message: "Query cost exceeded" }] }), {
          status: 200,
        }),
      ),
    };

    await expect(
      syncOrdersFromShopify({ shopId: "shop_A", admin, windowDays: 30 }),
    ).rejects.toThrow("Query cost exceeded");

    expect(mockDb.syncJob.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          status: "FAILED",
          lastError: "Query cost exceeded",
        }),
      }),
    );
  });
});
