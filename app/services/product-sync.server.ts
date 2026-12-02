import db from "../db.server";
import {
  reconcileMissingProducts,
  upsertSyncedProduct,
  type SyncProductInput,
  type SyncVariantInput,
} from "./products.server";
import {
  executeShopifyGraphQL,
  type AdminGraphQLClient,
  type GraphQLResponseBase,
} from "./shopify-graphql.server";
import { requireShopId } from "./tenant.server";

export type { AdminGraphQLClient };

interface GraphQLVariantNode {
  id: string;
  sku: string | null;
  barcode: string | null;
  title: string;
  price: string | null;
  updatedAt: string | null;
  selectedOptions: Array<{ name: string; value: string }>;
  inventoryItem?: { id: string } | null;
}

interface GraphQLVariantConnection {
  pageInfo?: {
    hasNextPage: boolean;
    endCursor: string | null;
  };
  nodes: GraphQLVariantNode[];
}

interface GraphQLProductNode {
  id: string;
  title: string;
  handle: string | null;
  vendor: string | null;
  productType: string | null;
  category?: { id: string; fullName: string } | null;
  status: string;
  updatedAt: string | null;
  variants: GraphQLVariantConnection;
}

type ProductsBackfillResponse = GraphQLResponseBase<{
  products: {
    pageInfo: {
      hasNextPage: boolean;
      endCursor: string | null;
    };
    nodes: GraphQLProductNode[];
  };
}>;

type ProductVariantsPageResponse = GraphQLResponseBase<{
  product: {
    variants: GraphQLVariantConnection;
  } | null;
}>;

type BulkRunResponse = GraphQLResponseBase<{
  bulkOperationRunQuery: {
    bulkOperation: { id: string; status: string } | null;
    userErrors: Array<{ field?: string[]; message: string }>;
  };
}>;

type CurrentBulkOpResponse = GraphQLResponseBase<{
  currentBulkOperation: {
    id: string;
    status: string;
    url: string | null;
    errorCode: string | null;
  } | null;
}>;

const VARIANT_FIELDS_FRAGMENT = `
  pageInfo {
    hasNextPage
    endCursor
  }
  nodes {
    id
    sku
    barcode
    title
    price
    updatedAt
    selectedOptions {
      name
      value
    }
    inventoryItem {
      id
    }
  }
`;

// Kept at 25x25 to stay well within Shopify GraphQL query-cost budgets.
const PRODUCTS_BACKFILL_QUERY = `#graphql
  query StockFlowProductsBackfill($cursor: String) {
    products(first: 25, after: $cursor) {
      pageInfo {
        hasNextPage
        endCursor
      }
      nodes {
        id
        title
        handle
        vendor
        productType
        category {
          id
          fullName
        }
        status
        updatedAt
        variants(first: 25) {
          ${VARIANT_FIELDS_FRAGMENT}
        }
      }
    }
  }
`;

const PRODUCT_VARIANTS_PAGE_QUERY = `#graphql
  query StockFlowProductVariantsPage($productId: ID!, $cursor: String) {
    product(id: $productId) {
      variants(first: 50, after: $cursor) {
        ${VARIANT_FIELDS_FRAGMENT}
      }
    }
  }
`;

const BULK_PRODUCTS_MUTATION = `#graphql
  mutation StockFlowBulkProductsRun {
    bulkOperationRunQuery(
      query: """
      {
        products {
          edges {
            node {
              id
              title
              handle
              vendor
              productType
              category {
                id
                fullName
              }
              status
              updatedAt
              variants {
                edges {
                  node {
                    id
                    sku
                    barcode
                    title
                    price
                    updatedAt
                    selectedOptions {
                      name
                      value
                    }
                    inventoryItem {
                      id
                    }
                  }
                }
              }
            }
          }
        }
      }
      """
    ) {
      bulkOperation {
        id
        status
      }
      userErrors {
        field
        message
      }
    }
  }
`;

const CURRENT_BULK_OPERATION_QUERY = `#graphql
  query StockFlowCurrentBulkOp {
    currentBulkOperation {
      id
      status
      url
      errorCode
    }
  }
`;

function mapGraphQLVariant(v: GraphQLVariantNode): SyncVariantInput {
  return {
    shopifyVariantId: v.id,
    shopifyInventoryItemId: v.inventoryItem?.id ?? null,
    sku: v.sku,
    barcode: v.barcode,
    title: v.title,
    price: v.price,
    selectedOptions: v.selectedOptions,
    shopifyUpdatedAt: v.updatedAt ? new Date(v.updatedAt) : null,
  };
}

/**
 * Pure mapper from a Shopify Admin GraphQL product node to SyncProductInput.
 */
export function mapGraphQLProductToSyncInput(
  node: GraphQLProductNode,
): SyncProductInput {
  return {
    shopifyProductId: node.id,
    title: node.title,
    handle: node.handle,
    vendor: node.vendor,
    productType: node.productType,
    shopifyCategoryId: node.category?.id ?? null,
    shopifyCategoryName: node.category?.fullName ?? null,
    status: node.status,
    shopifyUpdatedAt: node.updatedAt ? new Date(node.updatedAt) : null,
    variants: node.variants.nodes.map(mapGraphQLVariant),
  };
}

/**
 * Parses Shopify Bulk Operations JSONL lines into SyncProductInput records.
 */
export function parseBulkProductsJsonl(jsonlText: string): SyncProductInput[] {
  const productsById = new Map<string, SyncProductInput>();
  const orphanVariants: Array<{ parentId: string; variant: SyncVariantInput }> =
    [];

  for (const rawLine of jsonlText.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) continue;

    const record = JSON.parse(line) as Record<string, unknown>;
    const id = typeof record.id === "string" ? record.id : "";
    const parentId =
      typeof record.__parentId === "string" ? record.__parentId : null;

    if (id.startsWith("gid://shopify/Product/")) {
      const category = record.category as
        | { id?: string; fullName?: string }
        | null
        | undefined;
      productsById.set(id, {
        shopifyProductId: id,
        title: String(record.title ?? ""),
        handle: (record.handle as string | null) ?? null,
        vendor: (record.vendor as string | null) ?? null,
        productType: (record.productType as string | null) ?? null,
        shopifyCategoryId: category?.id ?? null,
        shopifyCategoryName: category?.fullName ?? null,
        status: String(record.status ?? "ACTIVE"),
        shopifyUpdatedAt:
          typeof record.updatedAt === "string"
            ? new Date(record.updatedAt)
            : null,
        variants: [],
      });
    } else if (id.startsWith("gid://shopify/ProductVariant/") && parentId) {
      const inventoryItem = record.inventoryItem as
        | { id?: string }
        | null
        | undefined;
      const variant: SyncVariantInput = {
        shopifyVariantId: id,
        shopifyInventoryItemId: inventoryItem?.id ?? null,
        sku: (record.sku as string | null) ?? null,
        barcode: (record.barcode as string | null) ?? null,
        title: String(record.title ?? ""),
        price: (record.price as string | null) ?? null,
        selectedOptions: Array.isArray(record.selectedOptions)
          ? (record.selectedOptions as Array<{ name: string; value: string }>)
          : [],
        shopifyUpdatedAt:
          typeof record.updatedAt === "string"
            ? new Date(record.updatedAt)
            : null,
      };
      const parent = productsById.get(parentId);
      if (parent) {
        parent.variants.push(variant);
      } else {
        orphanVariants.push({ parentId, variant });
      }
    }
  }

  for (const orphan of orphanVariants) {
    const parent = productsById.get(orphan.parentId);
    if (parent) {
      parent.variants.push(orphan.variant);
    }
  }

  return Array.from(productsById.values());
}

async function fetchRemainingProductVariants(
  admin: AdminGraphQLClient,
  productId: string,
  initialPageInfo: GraphQLVariantConnection["pageInfo"],
): Promise<SyncVariantInput[]> {
  const extraVariants: SyncVariantInput[] = [];
  let hasNextPage = initialPageInfo?.hasNextPage ?? false;
  let cursor = initialPageInfo?.endCursor ?? null;

  while (hasNextPage) {
    const payload: ProductVariantsPageResponse = await executeShopifyGraphQL(
      admin,
      PRODUCT_VARIANTS_PAGE_QUERY,
      { productId, cursor },
    );
    const connection = payload.data?.product?.variants;
    if (!connection) {
      throw new Error(
        `Shopify Admin GraphQL returned no variants page for product ${productId}.`,
      );
    }

    for (const variantNode of connection.nodes) {
      extraVariants.push(mapGraphQLVariant(variantNode));
    }

    hasNextPage = connection.pageInfo?.hasNextPage ?? false;
    cursor = connection.pageInfo?.endCursor ?? null;
  }

  return extraVariants;
}

export interface ProductSyncResult {
  jobId: string;
  productsSynced: number;
  variantsSynced: number;
  reconciledDeleted: number;
}

/**
 * Runs a resumable product & variant backfill from Shopify Admin GraphQL,
 * paginating both products and all variants per product, and reconciling
 * deleted products after a complete scan.
 */
export async function syncProductsFromShopify(params: {
  shopId: string;
  admin: AdminGraphQLClient;
}): Promise<ProductSyncResult> {
  const shopId = requireShopId(params.shopId);

  const job = await db.syncJob.create({
    data: {
      shopId,
      jobType: "PRODUCT_BACKFILL",
      status: "RUNNING",
      attempts: 1,
      startedAt: new Date(),
    },
    select: { id: true },
  });

  let cursor: string | null = null;
  let productsSynced = 0;
  let variantsSynced = 0;
  const seenShopifyProductIds: string[] = [];

  try {
    let hasNextPage = true;

    while (hasNextPage) {
      const payload: ProductsBackfillResponse = await executeShopifyGraphQL(
        params.admin,
        PRODUCTS_BACKFILL_QUERY,
        { cursor },
      );
      const connection = payload.data?.products;
      if (!connection) {
        throw new Error("Shopify Admin GraphQL returned an empty products payload.");
      }

      for (const productNode of connection.nodes) {
        const mapped = mapGraphQLProductToSyncInput(productNode);
        if (productNode.variants.pageInfo?.hasNextPage) {
          const extraVariants = await fetchRemainingProductVariants(
            params.admin,
            productNode.id,
            productNode.variants.pageInfo,
          );
          mapped.variants.push(...extraVariants);
        }

        const { variantCount } = await upsertSyncedProduct(shopId, mapped);
        seenShopifyProductIds.push(productNode.id);
        productsSynced += 1;
        variantsSynced += variantCount;
      }

      hasNextPage = connection.pageInfo.hasNextPage;
      cursor = connection.pageInfo.endCursor;

      await db.syncJob.update({
        where: { id: job.id },
        data: { cursor },
      });
    }

    const reconciledDeleted = await reconcileMissingProducts(
      shopId,
      seenShopifyProductIds,
    );

    const completedAt = new Date();
    await db.$transaction([
      db.syncJob.update({
        where: { id: job.id },
        data: {
          status: "COMPLETED",
          completedAt,
          metadata: { productsSynced, variantsSynced, reconciledDeleted },
        },
      }),
      db.shop.update({
        where: { id: shopId },
        data: { lastProductSyncAt: completedAt },
      }),
    ]);

    return { jobId: job.id, productsSynced, variantsSynced, reconciledDeleted };
  } catch (error) {
    const message = error instanceof Error ? error.message : "Unknown sync error";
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

const PRODUCTS_COUNT_QUERY = `#graphql
  query StockFlowProductsCount {
    productsCount {
      count
    }
  }
`;

export const DEFAULT_BULK_CATALOG_THRESHOLD = 250;

/**
 * Selects paginated GraphQL sync for small catalogs or Shopify Bulk Operations
 * when the shop's catalog exceeds `bulkThreshold` products.
 */
export async function syncCatalogProductsForShop(params: {
  shopId: string;
  admin: AdminGraphQLClient;
  bulkThreshold?: number;
}): Promise<ProductSyncResult & { mode: "paginated" | "bulk" }> {
  const threshold = params.bulkThreshold ?? DEFAULT_BULK_CATALOG_THRESHOLD;
  let useBulk = false;

  try {
    const countRes = await executeShopifyGraphQL<{
      productsCount?: { count: number } | null;
    }>(params.admin, PRODUCTS_COUNT_QUERY);
    const count = countRes.data?.productsCount?.count ?? 0;
    if (count > threshold) {
      useBulk = true;
    }
  } catch {
    // Fall back to paginated sync if productsCount is unavailable.
    useBulk = false;
  }

  if (useBulk) {
    const res = await syncProductsViaBulkOperation({
      shopId: params.shopId,
      admin: params.admin,
    });
    return { ...res, mode: "bulk" };
  }

  const res = await syncProductsFromShopify({
    shopId: params.shopId,
    admin: params.admin,
  });
  return { ...res, mode: "paginated" };
}

/**
 * Runs a large-catalog product & variant import via Shopify Bulk Operations
 * (`bulkOperationRunQuery`), polling completion and reconciling deleted products.
 */
export async function syncProductsViaBulkOperation(params: {
  shopId: string;
  admin: AdminGraphQLClient;
  fetchImpl?: typeof fetch;
  pollIntervalMs?: number;
  maxPolls?: number;
}): Promise<ProductSyncResult> {
  const shopId = requireShopId(params.shopId);
  const fetchFn = params.fetchImpl ?? fetch;
  const pollIntervalMs = params.pollIntervalMs ?? 2000;
  const maxPolls = params.maxPolls ?? 30;

  const job = await db.syncJob.create({
    data: {
      shopId,
      jobType: "PRODUCT_BACKFILL",
      status: "RUNNING",
      attempts: 1,
      startedAt: new Date(),
      metadata: { mode: "bulk" },
    },
    select: { id: true },
  });

  try {
    const runRes: BulkRunResponse = await executeShopifyGraphQL(
      params.admin,
      BULK_PRODUCTS_MUTATION,
    );
    const runErrors = runRes.data?.bulkOperationRunQuery.userErrors ?? [];
    if (runErrors.length > 0) {
      throw new Error(runErrors.map((e) => e.message).join("; "));
    }

    let completed = false;
    let resultUrl: string | null = null;
    for (let poll = 0; poll < maxPolls; poll += 1) {
      const statusRes: CurrentBulkOpResponse = await executeShopifyGraphQL(
        params.admin,
        CURRENT_BULK_OPERATION_QUERY,
      );
      const op = statusRes.data?.currentBulkOperation;
      if (!op) {
        throw new Error("Shopify Bulk Operation status returned null.");
      }
      if (op.status === "COMPLETED") {
        completed = true;
        resultUrl = op.url;
        break;
      }
      if (op.status === "FAILED" || op.status === "CANCELED") {
        throw new Error(
          `Shopify Bulk Operation ${op.status}: ${op.errorCode ?? "unknown error"}`,
        );
      }
      await new Promise((resolve) => setTimeout(resolve, pollIntervalMs));
    }

    if (!completed) {
      throw new Error(
        `Shopify Bulk Operation timed out after ${maxPolls} polls without completing.`,
      );
    }

    const products: SyncProductInput[] = resultUrl
      ? parseBulkProductsJsonl(await (await fetchFn(resultUrl)).text())
      : [];

    let productsSynced = 0;
    let variantsSynced = 0;
    const seenIds: string[] = [];

    for (const product of products) {
      const { variantCount } = await upsertSyncedProduct(shopId, product);
      seenIds.push(product.shopifyProductId);
      productsSynced += 1;
      variantsSynced += variantCount;
    }

    const reconciledDeleted = await reconcileMissingProducts(shopId, seenIds);
    const completedAt = new Date();
    await db.$transaction([
      db.syncJob.update({
        where: { id: job.id },
        data: {
          status: "COMPLETED",
          completedAt,
          metadata: {
            mode: "bulk",
            productsSynced,
            variantsSynced,
            reconciledDeleted,
          },
        },
      }),
      db.shop.update({
        where: { id: shopId },
        data: { lastProductSyncAt: completedAt },
      }),
    ]);

    return { jobId: job.id, productsSynced, variantsSynced, reconciledDeleted };
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "Unknown bulk sync error";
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
