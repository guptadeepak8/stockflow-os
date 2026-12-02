import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  mapGraphQLProductToSyncInput,
  parseBulkProductsJsonl,
  syncCatalogProductsForShop,
  syncProductsFromShopify,
  syncProductsViaBulkOperation,
  type AdminGraphQLClient,
} from "../product-sync.server";
import {
  reconcileMissingProducts,
  upsertSyncedProduct,
} from "../products.server";
import { executeShopifyGraphQL } from "../shopify-graphql.server";

const mockTx = {
  product: {
    upsert: vi.fn(),
    findMany: vi.fn(),
    updateMany: vi.fn(),
  },
  variant: {
    upsert: vi.fn(),
    updateMany: vi.fn(),
  },
};

const mockSyncJob = {
  create: vi.fn(async () => ({ id: "job_1" })),
  update: vi.fn(async () => ({})),
};

vi.mock("../../db.server", () => ({
  default: {
    $transaction: vi.fn(async (arg: unknown) => {
      if (typeof arg === "function") {
        return arg(mockTx);
      }
      return arg;
    }),
    syncJob: {
      create: () => mockSyncJob.create(),
      update: (arg: unknown) => mockSyncJob.update.apply(null, [arg] as never),
    },
    shop: {
      update: vi.fn(async () => ({})),
    },
  },
}));

function makeVariantNode(index: number) {
  return {
    id: `gid://shopify/ProductVariant/${2000 + index}`,
    sku: `TEE-${index}`,
    barcode: null,
    title: `Color ${index} / M`,
    price: "29.00",
    updatedAt: "2026-12-01T12:00:00Z",
    selectedOptions: [
      { name: "Color", value: `Color ${index}` },
      { name: "Size", value: "Medium" },
    ],
    inventoryItem: { id: `gid://shopify/InventoryItem/${3000 + index}` },
  };
}

describe("Product sync, nested pagination, bulk ops, reconciliation & retries", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockTx.product.upsert.mockResolvedValue({ id: "prod_internal_1" });
    mockTx.product.findMany.mockResolvedValue([]);
    mockTx.product.updateMany.mockResolvedValue({ count: 0 });
    mockTx.variant.upsert.mockResolvedValue({});
    mockTx.variant.updateMany.mockResolvedValue({ count: 0 });
  });

  it("maps Shopify GraphQL product, category, and variant fields while preserving GIDs", () => {
    const mapped = mapGraphQLProductToSyncInput({
      id: "gid://shopify/Product/1001",
      title: "Merino Crewneck Tee",
      handle: "merino-crewneck-tee",
      vendor: "StockFlow Apparel",
      productType: "Tops",
      category: {
        id: "gid://shopify/TaxonomyCategory/aa-1-1",
        fullName: "Apparel & Accessories > Clothing > Shirts & Tops",
      },
      status: "ACTIVE",
      updatedAt: "2026-12-01T12:00:00Z",
      variants: {
        nodes: [
          {
            id: "gid://shopify/ProductVariant/2001",
            sku: "MCT-NAV-XL",
            barcode: "1234567890",
            title: "Navy / Extra Large",
            price: "48.00",
            updatedAt: "2026-12-01T12:00:00Z",
            selectedOptions: [
              { name: "Color", value: "Navy" },
              { name: "Size", value: "Extra Large" },
            ],
            inventoryItem: { id: "gid://shopify/InventoryItem/3001" },
          },
        ],
      },
    });

    expect(mapped.shopifyProductId).toBe("gid://shopify/Product/1001");
    expect(mapped.shopifyCategoryName).toBe(
      "Apparel & Accessories > Clothing > Shirts & Tops",
    );
    expect(mapped.variants).toHaveLength(1);
    expect(mapped.variants[0]).toMatchObject({
      shopifyVariantId: "gid://shopify/ProductVariant/2001",
      shopifyInventoryItemId: "gid://shopify/InventoryItem/3001",
      sku: "MCT-NAV-XL",
    });
  });

  it("paginates nested product variants across multiple pages and preserves tenant scoping", async () => {
    const first25 = Array.from({ length: 25 }, (_, i) => makeVariantNode(i + 1));
    const next5 = Array.from({ length: 5 }, (_, i) => makeVariantNode(i + 26));

    const admin: AdminGraphQLClient = {
      graphql: vi.fn(async (query: string) => {
        if (query.includes("StockFlowProductsBackfill")) {
          return new Response(
            JSON.stringify({
              data: {
                products: {
                  pageInfo: { hasNextPage: false, endCursor: null },
                  nodes: [
                    {
                      id: "gid://shopify/Product/999",
                      title: "Multi-Colorway Hoodie",
                      handle: "multi-colorway-hoodie",
                      vendor: "StockFlow Apparel",
                      productType: "Hoodies",
                      status: "ACTIVE",
                      updatedAt: "2026-12-01T12:00:00Z",
                      variants: {
                        pageInfo: { hasNextPage: true, endCursor: "var_cursor_25" },
                        nodes: first25,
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
              product: {
                variants: {
                  pageInfo: { hasNextPage: false, endCursor: null },
                  nodes: next5,
                },
              },
            },
          }),
          { status: 200 },
        );
      }),
    };

    const result = await syncProductsFromShopify({
      shopId: "shop_test_1",
      admin,
    });

    expect(result.productsSynced).toBe(1);
    expect(result.variantsSynced).toBe(30);
    expect(mockTx.variant.upsert).toHaveBeenCalledTimes(30);

    for (const call of mockTx.variant.upsert.mock.calls) {
      expect(call[0].where.shopId_shopifyVariantId.shopId).toBe("shop_test_1");
      expect(call[0].create.shopId).toBe("shop_test_1");
    }

    const updateManyWhere = mockTx.variant.updateMany.mock.calls[0][0].where;
    expect(updateManyWhere.shopId).toBe("shop_test_1");
    expect(updateManyWhere.shopifyVariantId.notIn).toHaveLength(30);
    expect(updateManyWhere.shopifyVariantId.notIn).toContain(
      "gid://shopify/ProductVariant/2030",
    );
  });

  it("skips soft-deleting missing variants when isPartialVariantList is true", async () => {
    await upsertSyncedProduct(
      "shop_test_1",
      {
        shopifyProductId: "gid://shopify/Product/999",
        title: "Partial Update Product",
        status: "ACTIVE",
        variants: [
          {
            shopifyVariantId: "gid://shopify/ProductVariant/2001",
            title: "Black / S",
            selectedOptions: [{ name: "Size", value: "Small" }],
          },
        ],
      },
      { isPartialVariantList: true },
    );

    expect(mockTx.variant.upsert).toHaveBeenCalledTimes(1);
    expect(mockTx.variant.updateMany).not.toHaveBeenCalled();
  });

  it("reconciles deleted Shopify products by soft-deleting missing products and their variants", async () => {
    mockTx.product.findMany.mockResolvedValueOnce([
      { id: "prod_stale_1" },
      { id: "prod_stale_2" },
    ]);

    const count = await reconcileMissingProducts("shop_test_1", [
      "gid://shopify/Product/1001",
    ]);

    expect(count).toBe(2);
    expect(mockTx.product.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          shopId: "shop_test_1",
          deletedAt: null,
          shopifyProductId: { notIn: ["gid://shopify/Product/1001"] },
        }),
      }),
    );
    expect(mockTx.product.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          shopId: "shop_test_1",
          id: { in: ["prod_stale_1", "prod_stale_2"] },
        }),
      }),
    );
    expect(mockTx.variant.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          shopId: "shop_test_1",
          productId: { in: ["prod_stale_1", "prod_stale_2"] },
        }),
      }),
    );
  });

  it("is idempotent on repeat syncs and clears deletedAt if a product reappears", async () => {
    const input = {
      shopifyProductId: "gid://shopify/Product/1001",
      title: "Merino Tee",
      productType: "Tops",
      shopifyCategoryName: "Apparel & Accessories > Clothing",
      status: "ACTIVE",
      variants: [
        {
          shopifyVariantId: "gid://shopify/ProductVariant/2001",
          title: "Navy / M",
          selectedOptions: [
            { name: "Color", value: "Navy" },
            { name: "Size", value: "M" },
          ],
        },
      ],
    };

    await upsertSyncedProduct("shop_test_1", input);
    await upsertSyncedProduct("shop_test_1", input);

    expect(mockTx.product.upsert).toHaveBeenCalledTimes(2);
    expect(mockTx.product.upsert.mock.calls[0][0].update.deletedAt).toBeNull();
    expect(mockTx.variant.upsert).toHaveBeenCalledTimes(2);
    expect(mockTx.variant.upsert.mock.calls[0][0].update.deletedAt).toBeNull();
  });

  it("parses Bulk Operations JSONL even when variant lines precede parent product lines", () => {
    const jsonl = [
      JSON.stringify({
        id: "gid://shopify/ProductVariant/2001",
        __parentId: "gid://shopify/Product/1001",
        sku: "TEE-M",
        title: "Black / M",
        price: "35.00",
        selectedOptions: [{ name: "Size", value: "M" }],
        inventoryItem: { id: "gid://shopify/InventoryItem/3001" },
      }),
      JSON.stringify({
        id: "gid://shopify/Product/1001",
        title: "Bulk Tee",
        productType: "Tops",
        category: { id: "cat_1", fullName: "Apparel > Tops" },
        status: "ACTIVE",
      }),
    ].join("\n");

    const parsed = parseBulkProductsJsonl(jsonl);
    expect(parsed).toHaveLength(1);
    expect(parsed[0].shopifyProductId).toBe("gid://shopify/Product/1001");
    expect(parsed[0].variants).toHaveLength(1);
    expect(parsed[0].variants[0].shopifyVariantId).toBe(
      "gid://shopify/ProductVariant/2001",
    );
  });

  it("uses Bulk Operations for large catalogs above threshold", async () => {
    const admin: AdminGraphQLClient = {
      graphql: vi.fn(async (query: string) => {
        if (query.includes("StockFlowProductsCount")) {
          return new Response(
            JSON.stringify({ data: { productsCount: { count: 500 } } }),
            { status: 200 },
          );
        }
        if (query.includes("StockFlowBulkProductsRun")) {
          return new Response(
            JSON.stringify({
              data: {
                bulkOperationRunQuery: {
                  bulkOperation: { id: "gid://shopify/BulkOperation/1", status: "CREATED" },
                  userErrors: [],
                },
              },
            }),
            { status: 200 },
          );
        }
        return new Response(
          JSON.stringify({
            data: {
              currentBulkOperation: {
                id: "gid://shopify/BulkOperation/1",
                status: "COMPLETED",
                url: null,
                errorCode: null,
              },
            },
          }),
          { status: 200 },
        );
      }),
    };

    const result = await syncCatalogProductsForShop({
      shopId: "shop_test_1",
      admin,
      bulkThreshold: 250,
    });

    expect(result.mode).toBe("bulk");
  });

  it("throws on Bulk Operation timeout without reconciling/wiping existing products", async () => {
    const admin: AdminGraphQLClient = {
      graphql: vi.fn(async (query: string) => {
        if (query.includes("StockFlowBulkProductsRun")) {
          return new Response(
            JSON.stringify({
              data: {
                bulkOperationRunQuery: {
                  bulkOperation: { id: "gid://shopify/BulkOperation/1", status: "CREATED" },
                  userErrors: [],
                },
              },
            }),
            { status: 200 },
          );
        }
        return new Response(
          JSON.stringify({
            data: {
              currentBulkOperation: {
                id: "gid://shopify/BulkOperation/1",
                status: "RUNNING",
                url: null,
                errorCode: null,
              },
            },
          }),
          { status: 200 },
        );
      }),
    };

    await expect(
      syncProductsViaBulkOperation({
        shopId: "shop_test_1",
        admin,
        pollIntervalMs: 1,
        maxPolls: 2,
      }),
    ).rejects.toThrow("timed out");

    expect(mockTx.product.findMany).not.toHaveBeenCalled();
    expect(mockSyncJob.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ status: "FAILED" }),
      }),
    );
  });

  it("retries GraphQL HTTP 429 and THROTTLED errors and surfaces permanent GraphQL errors", async () => {
    let calls = 0;
    const flakyAdmin: AdminGraphQLClient = {
      graphql: vi.fn(async () => {
        calls += 1;
        if (calls === 1) {
          return new Response("Rate limited", { status: 429 });
        }
        if (calls === 2) {
          return new Response(
            JSON.stringify({
              errors: [{ message: "Throttled", extensions: { code: "THROTTLED" } }],
            }),
            { status: 200 },
          );
        }
        return new Response(JSON.stringify({ data: { ok: true } }), {
          status: 200,
        });
      }),
    };

    const res = await executeShopifyGraphQL<{ ok: boolean }>(
      flakyAdmin,
      "query { ok }",
      {},
      3,
    );
    expect(res.data?.ok).toBe(true);
    expect(calls).toBe(3);

    const failingAdmin: AdminGraphQLClient = {
      graphql: vi.fn(async () =>
        new Response(
          JSON.stringify({ errors: [{ message: "Access denied" }] }),
          { status: 200 },
        ),
      ),
    };

    await expect(
      executeShopifyGraphQL(failingAdmin, "query { fail }", {}, 2),
    ).rejects.toThrow("Access denied");
  });
});
