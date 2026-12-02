import { useEffect } from "react";
import type {
  ActionFunctionArgs,
  HeadersFunction,
  LoaderFunctionArgs,
} from "react-router";
import { useFetcher, useLoaderData } from "react-router";
import { useAppBridge } from "@shopify/app-bridge-react";
import { boundary } from "@shopify/shopify-app-react-router/server";
import styles from "./styles.module.css";
import { authenticate } from "../../shopify.server";
import { ensureShopRecord } from "../../services/tenant.server";
import { syncCatalogProductsForShop } from "../../services/product-sync.server";
import { syncInventoryFromShopify } from "../../services/inventory-sync.server";
import { syncOrdersFromShopify } from "../../services/order-sync.server";
import {
  getOrCreateBuyingSettings,
  runReplenishmentAnalysis,
} from "../../services/buying-engine.server";
import { getBuyingOverview } from "../../services/buying-queries.server";

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const { session } = await authenticate.admin(request);
  const shop = await ensureShopRecord(session.shop);
  const overview = await getBuyingOverview(shop.id);

  return {
    shopDomain: shop.shopDomain,
    overview,
  };
};

export const action = async ({ request }: ActionFunctionArgs) => {
  const { admin, session } = await authenticate.admin(request);
  const shop = await ensureShopRecord(session.shop);
  const formData = await request.formData();
  const intent = String(formData.get("intent") ?? "sync_all");

  try {
    if (intent === "run_analysis") {
      const run = await runReplenishmentAnalysis(shop.id);
      return {
        ok: true as const,
        intent: "run_analysis" as const,
        message: `Analyzed ${run.totalVariants} variants (${run.atRiskCount} at risk, ${run.totalSuggested} units suggested).`,
      };
    }

    const settings = await getOrCreateBuyingSettings(shop.id);
    const prod = await syncCatalogProductsForShop({ shopId: shop.id, admin });
    const inv = await syncInventoryFromShopify({ shopId: shop.id, admin });
    const ord = await syncOrdersFromShopify({
      shopId: shop.id,
      admin,
      windowDays: settings.demandWindowDays,
    });
    const run = await runReplenishmentAnalysis(shop.id);

    return {
      ok: true as const,
      intent: "sync_all" as const,
      message: `Synced ${prod.productsSynced} styles, ${inv.snapshotsSynced} stock levels, ${ord.ordersSynced} orders, and generated ${run.totalSuggested} suggested reorder units.`,
    };
  } catch (error) {
    return {
      ok: false as const,
      error:
        error instanceof Error
          ? error.message
          : "Failed to complete StockFlow operation.",
    };
  }
};

export default function BuyingOverviewPage() {
  const { shopDomain, overview } = useLoaderData<typeof loader>();
  const fetcher = useFetcher<typeof action>();
  const shopify = useAppBridge();

  const isWorking =
    ["loading", "submitting"].includes(fetcher.state) &&
    fetcher.formMethod === "POST";

  useEffect(() => {
    if (fetcher.data?.ok) {
      shopify.toast.show(fetcher.data.message);
    }
  }, [fetcher.data, shopify]);

  const runSyncAll = () =>
    fetcher.submit({ intent: "sync_all" }, { method: "POST" });
  const runAnalysis = () =>
    fetcher.submit({ intent: "run_analysis" }, { method: "POST" });

  return (
    <s-page heading="StockFlow OS — Buying Intelligence">
      <s-button
        slot="primary-action"
        onClick={runSyncAll}
        {...(isWorking ? { loading: true } : {})}
      >
        Sync Shopify &amp; analyze
      </s-button>
      <s-button
        slot="secondary-actions"
        onClick={runAnalysis}
        {...(isWorking ? { loading: true } : {})}
      >
        Recalculate recommendations
      </s-button>

      {fetcher.data && !fetcher.data.ok && (
        <s-section>
          <s-banner tone="critical" heading="Operation failed">
            <s-paragraph>{fetcher.data.error}</s-paragraph>
          </s-banner>
        </s-section>
      )}

      <s-section heading={`Store overview (${shopDomain})`}>
        <s-stack direction="block" gap="base">
          <div className={styles.summary}>
            <div className={styles.metric}>
              <span className={styles.metricLabel}>Active variants</span>
              <strong className={styles.metricValue}>
                {overview.activeVariantCount}
              </strong>
            </div>
            <div className={styles.metric}>
              <span className={styles.metricLabel}>Variants at risk</span>
              <strong className={styles.metricValue}>
                {overview.latestRun?.atRiskCount ?? 0}
              </strong>
            </div>
            <div className={styles.metric}>
              <span className={styles.metricLabel}>Suggested reorder units</span>
              <strong className={styles.metricValue}>
                {overview.latestRun?.totalSuggested ?? 0}
              </strong>
            </div>
            <div className={styles.metric}>
              <span className={styles.metricLabel}>Incoming stock</span>
              <strong className={styles.metricValue}>
                {overview.totalIncoming}
              </strong>
            </div>
            <div className={styles.metric}>
              <span className={styles.metricLabel}>Excess variants</span>
              <strong className={styles.metricValue}>
                {overview.excessCount}
              </strong>
            </div>
          </div>
          <s-paragraph>
            Demand window: {overview.demandWindowDays} days · Locations synced:{" "}
            {overview.locationCount} · Orders synced: {overview.orderCount} ·
            Last catalog sync:{" "}
            {overview.lastProductSyncAt
              ? new Date(overview.lastProductSyncAt).toLocaleString()
              : "Not synced yet"}
          </s-paragraph>
        </s-stack>
      </s-section>

      <s-section heading="Buying workflow">
        {!overview.latestRun ? (
          <s-box
            padding="base"
            borderWidth="base"
            borderRadius="base"
            background="subdued"
          >
            <s-stack direction="block" gap="base">
              <s-paragraph>
                Run your first Shopify sync &amp; buying analysis to import
                products, locations, inventory levels, and recent orders, and
                generate explainable reorder recommendations.
              </s-paragraph>
              <s-button
                onClick={runSyncAll}
                {...(isWorking ? { loading: true } : {})}
              >
                Sync Shopify &amp; analyze
              </s-button>
            </s-stack>
          </s-box>
        ) : (
          <s-stack direction="inline" gap="base">
            <s-link href="/app/recommendations">
              View buying recommendations ({overview.latestRun.atRiskCount} at risk)
            </s-link>
            <s-link href="/app/styles">
              Inspect style &amp; size performance ({overview.activeProductCount} styles)
            </s-link>
            <s-link href="/app/profiles">Buying profiles</s-link>
            <s-link href="/app/size-curves">Configure size curves</s-link>
            <s-link href="/app/settings">Buying settings</s-link>
          </s-stack>
        )}
      </s-section>
    </s-page>
  );
}

export const headers: HeadersFunction = (headersArgs) => {
  return boundary.headers(headersArgs);
};
