import { useEffect } from "react";
import type {
  ActionFunctionArgs,
  HeadersFunction,
  LoaderFunctionArgs,
} from "react-router";
import { useFetcher, useLoaderData } from "react-router";
import { useAppBridge } from "@shopify/app-bridge-react";
import { boundary } from "@shopify/shopify-app-react-router/server";
import { authenticate } from "../shopify.server";
import { ensureShopRecord } from "../services/tenant.server";
import {
  assignProductBuyingProfile,
  listBuyingProfiles,
} from "../services/buying-profiles.server";
import { listStyleAnalysis } from "../services/buying-queries.server";

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const { session } = await authenticate.admin(request);
  const shop = await ensureShopRecord(session.shop);
  const [styles, profiles] = await Promise.all([
    listStyleAnalysis(shop.id),
    listBuyingProfiles(shop.id),
  ]);
  return { styles, profiles };
};

export const action = async ({ request }: ActionFunctionArgs) => {
  const { session } = await authenticate.admin(request);
  const shop = await ensureShopRecord(session.shop);
  const formData = await request.formData();

  try {
    const productId = String(formData.get("productId") ?? "");
    const buyingProfileId =
      String(formData.get("buyingProfileId") ?? "").trim() || null;
    await assignProductBuyingProfile(shop.id, productId, buyingProfileId);
    return {
      ok: true as const,
      message: buyingProfileId
        ? "Saved per-product buying profile override."
        : "Cleared per-product buying profile override.",
    };
  } catch (error) {
    return {
      ok: false as const,
      error:
        error instanceof Error
          ? error.message
          : "Failed to update product buying profile.",
    };
  }
};

export default function StyleAnalysisPage() {
  const { styles, profiles } = useLoaderData<typeof loader>();
  const fetcher = useFetcher<typeof action>();
  const shopify = useAppBridge();

  useEffect(() => {
    if (fetcher.data?.ok) {
      shopify.toast.show(fetcher.data.message);
    }
  }, [fetcher.data, shopify]);

  return (
    <s-page heading="Product & Style Buying Analysis">
      {fetcher.data && !fetcher.data.ok && (
        <s-section>
          <s-banner tone="critical" heading="Error">
            <s-paragraph>{fetcher.data.error}</s-paragraph>
          </s-banner>
        </s-section>
      )}

      <s-section heading="Active products, classification & variant breakdown">
        {styles.length === 0 ? (
          <s-paragraph>
            No active synced products yet. Run Sync Shopify &amp; analyze on
            Overview.
          </s-paragraph>
        ) : (
          <s-stack direction="block" gap="base">
            {styles.map((style) => (
              <s-box
                key={style.id}
                padding="base"
                borderWidth="base"
                borderRadius="base"
              >
                <s-stack direction="block" gap="small">
                  <s-stack direction="inline" gap="small">
                    <s-heading>{style.title}</s-heading>
                    <s-badge>{style.status}</s-badge>
                    {style.suggestedProfileType && (
                      <s-badge
                        tone={
                          style.classificationNote?.startsWith("AMBIGUOUS:")
                            ? "warning"
                            : "info"
                        }
                      >
                        Suggested: {style.suggestedProfileType}
                      </s-badge>
                    )}
                    {style.atRiskVariants > 0 && (
                      <s-badge tone="warning">
                        {style.atRiskVariants} at risk
                      </s-badge>
                    )}
                    <s-text>
                      Suggested buy: {style.totalSuggested} units
                    </s-text>
                  </s-stack>

                  <s-paragraph>
                    {style.shopifyCategoryName
                      ? `Category: ${style.shopifyCategoryName} · `
                      : ""}
                    {style.productType ? `Type: ${style.productType} · ` : ""}
                    {style.classificationNote ?? ""}
                  </s-paragraph>

                  <label>
                    Per-product buying profile override:{" "}
                    <select
                      value={style.buyingProfileId ?? ""}
                      onChange={(e) =>
                        fetcher.submit(
                          {
                            productId: style.id,
                            buyingProfileId: e.target.value,
                          },
                          { method: "POST" },
                        )
                      }
                      style={{ padding: 6 }}
                    >
                      <option value="">
                        Auto (Group profile or shop default)
                      </option>
                      {profiles.map((profile) => (
                        <option key={profile.id} value={profile.id}>
                          {profile.name} ({profile.profileType})
                        </option>
                      ))}
                    </select>
                  </label>

                  <s-unordered-list>
                    {style.variants.map((v) => (
                      <s-list-item key={v.id}>
                        <s-text>
                          {v.title}
                          {v.sku ? ` (${v.sku})` : ""}
                          {v.size ? ` · Size ${v.size}` : ""}
                          {v.colour ? ` · ${v.colour}` : ""}
                          {` · Avail: ${v.availableStock} · Incoming: ${v.incomingStock} · Vel: ${Number(v.dailyVelocity).toFixed(2)}/d · Suggest: ${v.suggestedQty} [${v.riskLevel}]`}
                        </s-text>
                      </s-list-item>
                    ))}
                  </s-unordered-list>
                </s-stack>
              </s-box>
            ))}
          </s-stack>
        )}
      </s-section>
    </s-page>
  );
}

export const headers: HeadersFunction = (headersArgs) => {
  return boundary.headers(headersArgs);
};
