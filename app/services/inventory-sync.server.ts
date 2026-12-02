import db from "../db.server";
import {
  executeShopifyGraphQL,
  type AdminGraphQLClient,
  type GraphQLResponseBase,
} from "./shopify-graphql.server";
import { requireShopId } from "./tenant.server";

interface InventoryLevelNode {
  updatedAt: string | null;
  location: { id: string };
  quantities: Array<{ name: string; quantity: number }>;
}

interface InventoryLevelConnection {
  pageInfo?: { hasNextPage: boolean; endCursor: string | null };
  nodes: InventoryLevelNode[];
}

interface LocationsQueryData {
  locations: {
    pageInfo: { hasNextPage: boolean; endCursor: string | null };
    nodes: Array<{
      id: string;
      name: string;
      isActive: boolean;
    }>;
  };
}

interface VariantInventoryQueryData {
  productVariants: {
    pageInfo: { hasNextPage: boolean; endCursor: string | null };
    nodes: Array<{
      id: string;
      inventoryItem: {
        id: string;
        inventoryLevels: InventoryLevelConnection;
      } | null;
    }>;
  };
}

interface InventoryItemLevelsQueryData {
  inventoryItem: {
    inventoryLevels: InventoryLevelConnection;
  } | null;
}

const INVENTORY_LEVEL_FIELDS = `
  pageInfo {
    hasNextPage
    endCursor
  }
  nodes {
    updatedAt
    location {
      id
    }
    quantities(names: ["available", "committed", "incoming", "on_hand"]) {
      name
      quantity
    }
  }
`;

const LOCATIONS_QUERY = `#graphql
  query StockFlowLocations($cursor: String) {
    locations(first: 25, after: $cursor, includeInactive: true) {
      pageInfo {
        hasNextPage
        endCursor
      }
      nodes {
        id
        name
        isActive
      }
    }
  }
`;

// Reduced page sizes (25 variants x 10 levels) + nested pagination to control query cost.
const VARIANT_INVENTORY_QUERY = `#graphql
  query StockFlowVariantInventory($cursor: String) {
    productVariants(first: 25, after: $cursor) {
      pageInfo {
        hasNextPage
        endCursor
      }
      nodes {
        id
        inventoryItem {
          id
          inventoryLevels(first: 10) {
            ${INVENTORY_LEVEL_FIELDS}
          }
        }
      }
    }
  }
`;

const INVENTORY_ITEM_LEVELS_QUERY = `#graphql
  query StockFlowInventoryItemLevels($inventoryItemId: ID!, $cursor: String) {
    inventoryItem(id: $inventoryItemId) {
      inventoryLevels(first: 25, after: $cursor) {
        ${INVENTORY_LEVEL_FIELDS}
      }
    }
  }
`;

async function fetchRemainingInventoryLevels(
  admin: AdminGraphQLClient,
  inventoryItemId: string,
  initialPageInfo: InventoryLevelConnection["pageInfo"],
): Promise<InventoryLevelNode[]> {
  const extraLevels: InventoryLevelNode[] = [];
  let hasNextPage = initialPageInfo?.hasNextPage ?? false;
  let cursor = initialPageInfo?.endCursor ?? null;

  while (hasNextPage) {
    const payload: GraphQLResponseBase<InventoryItemLevelsQueryData> =
      await executeShopifyGraphQL<InventoryItemLevelsQueryData>(
        admin,
        INVENTORY_ITEM_LEVELS_QUERY,
        { inventoryItemId, cursor },
      );
    const connection = payload.data?.inventoryItem?.inventoryLevels;
    if (!connection) {
      throw new Error(
        `Shopify Admin GraphQL returned no inventoryLevels page for ${inventoryItemId}.`,
      );
    }
    extraLevels.push(...connection.nodes);
    hasNextPage = connection.pageInfo?.hasNextPage ?? false;
    cursor = connection.pageInfo?.endCursor ?? null;
  }

  return extraLevels;
}

export interface InventorySyncResult {
  jobId: string;
  locationsSynced: number;
  snapshotsSynced: number;
}

/**
 * Syncs Shopify locations and all variant inventory levels (available, committed,
 * incoming, on_hand) for a single shop, paginating nested inventoryLevels.
 */
export async function syncInventoryFromShopify(params: {
  shopId: string;
  admin: AdminGraphQLClient;
}): Promise<InventorySyncResult> {
  const shopId = requireShopId(params.shopId);

  const job = await db.syncJob.create({
    data: {
      shopId,
      jobType: "INVENTORY_BACKFILL",
      status: "RUNNING",
      attempts: 1,
      startedAt: new Date(),
    },
    select: { id: true },
  });

  try {
    let locationsSynced = 0;
    let locCursor: string | null = null;
    let hasMoreLocations = true;
    const locationMap = new Map<string, string>();

    while (hasMoreLocations) {
      const payload: GraphQLResponseBase<LocationsQueryData> =
        await executeShopifyGraphQL<LocationsQueryData>(
          params.admin,
          LOCATIONS_QUERY,
          { cursor: locCursor },
        );
      const connection = payload.data?.locations;
      if (!connection) {
        throw new Error("Shopify Admin GraphQL returned no locations payload.");
      }

      for (const loc of connection.nodes) {
        const upserted = await db.location.upsert({
          where: {
            shopId_shopifyLocationId: {
              shopId,
              shopifyLocationId: loc.id,
            },
          },
          create: {
            shopId,
            shopifyLocationId: loc.id,
            name: loc.name,
            isActive: loc.isActive,
          },
          update: {
            name: loc.name,
            isActive: loc.isActive,
          },
          select: { id: true, shopifyLocationId: true },
        });
        locationMap.set(upserted.shopifyLocationId, upserted.id);
        locationsSynced += 1;
      }

      hasMoreLocations = connection.pageInfo.hasNextPage;
      locCursor = connection.pageInfo.endCursor;
    }

    const variants = await db.variant.findMany({
      where: {
        shopId,
        deletedAt: null,
        product: { deletedAt: null, status: "ACTIVE" },
      },
      select: { id: true, shopifyVariantId: true },
    });
    const variantMap = new Map(variants.map((v) => [v.shopifyVariantId, v.id]));

    let snapshotsSynced = 0;
    let invCursor: string | null = null;
    let hasMoreVariants = true;

    while (hasMoreVariants) {
      const payload: GraphQLResponseBase<VariantInventoryQueryData> =
        await executeShopifyGraphQL<VariantInventoryQueryData>(
          params.admin,
          VARIANT_INVENTORY_QUERY,
          { cursor: invCursor },
        );
      const connection = payload.data?.productVariants;
      if (!connection) {
        throw new Error("Shopify Admin GraphQL returned no inventory payload.");
      }

      for (const node of connection.nodes) {
        const variantId = variantMap.get(node.id);
        if (!variantId || !node.inventoryItem) continue;

        const allLevels = [...node.inventoryItem.inventoryLevels.nodes];
        if (node.inventoryItem.inventoryLevels.pageInfo?.hasNextPage) {
          const extra = await fetchRemainingInventoryLevels(
            params.admin,
            node.inventoryItem.id,
            node.inventoryItem.inventoryLevels.pageInfo,
          );
          allLevels.push(...extra);
        }

        for (const level of allLevels) {
          const locationId = locationMap.get(level.location.id);
          if (!locationId) continue;

          const qtyByName = new Map(
            level.quantities.map((q) => [q.name, q.quantity]),
          );

          await db.inventorySnapshot.upsert({
            where: {
              shopId_variantId_locationId: {
                shopId,
                variantId,
                locationId,
              },
            },
            create: {
              shopId,
              variantId,
              locationId,
              available: qtyByName.get("available") ?? 0,
              committed: qtyByName.get("committed") ?? 0,
              incoming: qtyByName.get("incoming") ?? 0,
              onHand: qtyByName.get("on_hand") ?? 0,
              shopifyUpdatedAt: level.updatedAt ? new Date(level.updatedAt) : null,
            },
            update: {
              available: qtyByName.get("available") ?? 0,
              committed: qtyByName.get("committed") ?? 0,
              incoming: qtyByName.get("incoming") ?? 0,
              onHand: qtyByName.get("on_hand") ?? 0,
              shopifyUpdatedAt: level.updatedAt ? new Date(level.updatedAt) : null,
            },
          });
          snapshotsSynced += 1;
        }
      }

      hasMoreVariants = connection.pageInfo.hasNextPage;
      invCursor = connection.pageInfo.endCursor;

      await db.syncJob.update({
        where: { id: job.id },
        data: { cursor: invCursor },
      });
    }

    await db.syncJob.update({
      where: { id: job.id },
      data: {
        status: "COMPLETED",
        completedAt: new Date(),
        metadata: { locationsSynced, snapshotsSynced },
      },
    });

    return { jobId: job.id, locationsSynced, snapshotsSynced };
  } catch (error) {
    const message = error instanceof Error ? error.message : "Unknown inventory sync error";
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
