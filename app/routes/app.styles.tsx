import { useEffect, useMemo, useState } from "react";
import type {
  ActionFunctionArgs,
  HeadersFunction,
  LoaderFunctionArgs,
} from "react-router";
import { useFetcher, useLoaderData } from "react-router";
import { useAppBridge } from "@shopify/app-bridge-react";
import { boundary } from "@shopify/shopify-app-react-router/server";
import ui from "../styles/buying-ui.module.css";
import { authenticate } from "../shopify.server";
import { ensureShopRecord } from "../services/tenant.server";
import {
  assignProductBuyingProfile,
  listBuyingProfiles,
} from "../services/buying-profiles.server";
import { listStyleAnalysis } from "../services/buying-queries.server";

function riskBadgeTone(risk: string) {
  switch (risk) {
    case "CRITICAL":
      return "critical";
    case "LOW":
      return "warning";
    case "EXCESS":
      return "info";
    default:
      return "success";
  }
}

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
  const [search, setSearch] = useState("");

  useEffect(() => {
    if (fetcher.data?.ok) {
      shopify.toast.show(fetcher.data.message);
    }
  }, [fetcher.data, shopify]);

  const filteredStyles = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return styles;
    return styles.filter((s) =>
      [
        s.title,
        s.productType ?? "",
        s.shopifyCategoryName ?? "",
        s.vendor ?? "",
      ]
        .join(" ")
        .toLowerCase()
        .includes(q),
    );
  }, [styles, search]);

  return (
    <s-page heading="Product & Style Buying Analysis">
      <s-link slot="secondary-actions" href="/app/profiles">
        Buying profiles
      </s-link>

      {fetcher.data && !fetcher.data.ok && (
        <s-section>
          <s-banner tone="critical" heading="Error">
            <s-paragraph>{fetcher.data.error}</s-paragraph>
          </s-banner>
        </s-section>
      )}

      <s-section>
        <s-stack direction="block" gap="base">
          <div className={ui.toolbar}>
            <s-heading>Active products &amp; variant breakdown</s-heading>
            <input
              type="search"
              className={ui.searchInput}
              placeholder="Search styles, category, type, vendor..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </div>

          {filteredStyles.length === 0 ? (
            <s-box
              padding="base"
              borderWidth="base"
              borderRadius="base"
              background="subdued"
            >
              <s-paragraph>
                No active synced products match. Run Sync Shopify &amp; analyze
                on Overview.
              </s-paragraph>
            </s-box>
          ) : (
            <s-stack direction="block" gap="base">
              {filteredStyles.map((style) => {
                const isAmbiguous =
                  style.classificationNote?.startsWith("AMBIGUOUS:");

                return (
                  <div key={style.id} className={ui.card}>
                    <div className={ui.cardHeader}>
                      <div>
                        <s-stack direction="inline" gap="small">
                          <s-heading>{style.title}</s-heading>
                          <s-badge tone="success">{style.status}</s-badge>
                          {style.suggestedProfileType && (
                            <s-badge tone={isAmbiguous ? "warning" : "info"}>
                              {style.suggestedProfileType}
                              {isAmbiguous ? " (Confirm)" : ""}
                            </s-badge>
                          )}
                          {style.atRiskVariants > 0 && (
                            <s-badge tone="critical">
                              {style.atRiskVariants} at risk
                            </s-badge>
                          )}
                        </s-stack>
                        <div className={ui.subMeta}>
                          {style.shopifyCategoryName && (
                            <span className={ui.chip}>
                              {style.shopifyCategoryName}
                            </span>
                          )}
                          {style.productType && (
                            <span className={ui.chip}>
                              Type: {style.productType}
                            </span>
                          )}
                          <span>
                            Suggested style buy:{" "}
                            <strong>{style.totalSuggested} units</strong>
                          </span>
                        </div>
                      </div>

                      <label className={ui.field}>
                        <span>Profile override</span>
                        <select
                          className={ui.selectInput}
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
                    </div>

                    {style.classificationNote && (
                      <div
                        className={ui.cardBody}
                        style={{
                          paddingTop: 8,
                          paddingBottom: 8,
                          borderBottom: "1px solid #f1f1f1",
                        }}
                      >
                        <s-text>{style.classificationNote}</s-text>
                      </div>
                    )}

                    <table className={ui.table}>
                      <thead>
                        <tr>
                          <th>Variant</th>
                          <th>Options</th>
                          <th className={ui.numCell}>Available</th>
                          <th className={ui.numCell}>Incoming</th>
                          <th className={ui.numCell}>Velocity</th>
                          <th className={ui.numCell}>Suggested Buy</th>
                          <th>Risk</th>
                        </tr>
                      </thead>
                      <tbody>
                        {style.variants.map((v) => (
                          <tr key={v.id}>
                            <td>
                              <div className={ui.primaryTitle}>{v.title}</div>
                              {v.sku && (
                                <div className={ui.subMeta}>SKU: {v.sku}</div>
                              )}
                            </td>
                            <td>
                              <div className={ui.subMeta}>
                                {v.selectedOptions.length > 0 ? (
                                  v.selectedOptions.map((opt) => (
                                    <span
                                      key={`${opt.name}:${opt.value}`}
                                      className={ui.chip}
                                    >
                                      {opt.name}: {opt.value}
                                    </span>
                                  ))
                                ) : (
                                  <>
                                    {v.size && (
                                      <span className={ui.chip}>
                                        Size {v.size}
                                      </span>
                                    )}
                                    {v.colour && (
                                      <span className={ui.chip}>
                                        {v.colour}
                                      </span>
                                    )}
                                  </>
                                )}
                              </div>
                            </td>
                            <td className={ui.numCell}>{v.availableStock}</td>
                            <td className={ui.numCell}>{v.incomingStock}</td>
                            <td className={ui.numCell}>
                              {Number(v.dailyVelocity).toFixed(2)}/d
                            </td>
                            <td className={ui.numCell}>
                              {v.suggestedQty > 0 ? (
                                <span className={ui.buyPill}>
                                  +{v.suggestedQty}
                                </span>
                              ) : (
                                <span className={ui.buyPillZero}>0</span>
                              )}
                            </td>
                            <td>
                              <s-badge tone={riskBadgeTone(v.riskLevel)}>
                                {v.riskLevel}
                              </s-badge>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                );
              })}
            </s-stack>
          )}
        </s-stack>
      </s-section>
    </s-page>
  );
}

export const headers: HeadersFunction = (headersArgs) => {
  return boundary.headers(headersArgs);
};
