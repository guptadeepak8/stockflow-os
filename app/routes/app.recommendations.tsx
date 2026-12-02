import { Fragment, useMemo, useState } from "react";
import type { RiskLevel } from "@prisma/client";
import type { HeadersFunction, LoaderFunctionArgs } from "react-router";
import { useLoaderData, useSearchParams } from "react-router";
import { boundary } from "@shopify/shopify-app-react-router/server";
import ui from "../styles/buying-ui.module.css";
import { authenticate } from "../shopify.server";
import { ensureShopRecord } from "../services/tenant.server";
import { listLatestRecommendations } from "../services/buying-queries.server";

const RISK_OPTIONS: Array<RiskLevel | "ALL"> = [
  "ALL",
  "CRITICAL",
  "LOW",
  "HEALTHY",
  "EXCESS",
];

type SortKey = "suggested" | "cover" | "velocity";

function riskBadgeTone(risk: RiskLevel) {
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

function stockBarColor(risk: RiskLevel) {
  switch (risk) {
    case "CRITICAL":
      return "#d72c0d";
    case "LOW":
      return "#b98900";
    case "EXCESS":
      return "#005bd3";
    default:
      return "#008060";
  }
}

function profileSourceLabel(source?: string) {
  switch (source) {
    case "PRODUCT_OVERRIDE":
      return "Product override";
    case "GROUP_PROFILE":
      return "Group profile";
    default:
      return "Shop default";
  }
}

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const { session } = await authenticate.admin(request);
  const shop = await ensureShopRecord(session.shop);

  const url = new URL(request.url);
  const rawRisk = url.searchParams.get("risk") ?? "ALL";
  const riskFilter = RISK_OPTIONS.includes(rawRisk as RiskLevel | "ALL")
    ? (rawRisk as RiskLevel | "ALL")
    : "ALL";

  const data = await listLatestRecommendations(shop.id, riskFilter);
  return { ...data, riskFilter };
};

export default function RecommendationsPage() {
  const { run, riskCounts, items, riskFilter } = useLoaderData<typeof loader>();
  const [, setSearchParams] = useSearchParams();
  const [search, setSearch] = useState("");
  const [sortBy, setSortBy] = useState<SortKey>("suggested");
  const [expandedId, setExpandedId] = useState<string | null>(null);

  const filteredItems = useMemo(() => {
    const q = search.trim().toLowerCase();
    const matched = q
      ? items.filter((item) =>
          [
            item.productTitle,
            item.variantTitle,
            item.sku ?? "",
            item.size ?? "",
            item.colour ?? "",
            item.explanation?.profileName ?? "",
          ]
            .join(" ")
            .toLowerCase()
            .includes(q),
        )
      : items;

    return [...matched].sort((a, b) => {
      if (sortBy === "cover") {
        const aCov = a.daysOfCover !== null ? Number(a.daysOfCover) : Infinity;
        const bCov = b.daysOfCover !== null ? Number(b.daysOfCover) : Infinity;
        return aCov - bCov;
      }
      if (sortBy === "velocity") {
        return Number(b.dailyVelocity) - Number(a.dailyVelocity);
      }
      return b.suggestedQty - a.suggestedQty;
    });
  }, [items, search, sortBy]);

  return (
    <s-page heading="Buying Recommendations">
      <s-link slot="secondary-actions" href="/app/profiles">
        Manage buying profiles
      </s-link>

      {!run ? (
        <s-section heading="No replenishment run yet">
          <s-banner tone="info" heading="Ready when you are">
            <s-paragraph>
              Go to Overview and run <strong>Sync Shopify &amp; analyze</strong>{" "}
              to import your active catalog, inventory levels, and recent orders
              and generate explainable reorder proposals.
            </s-paragraph>
          </s-banner>
        </s-section>
      ) : (
        <>
          <s-section>
            <div className={ui.kpiGrid}>
              <div className={ui.kpiCard}>
                <span className={ui.kpiLabel}>Active variants analyzed</span>
                <strong className={ui.kpiValue}>{run.totalVariants}</strong>
                <span className={ui.kpiSub}>
                  Run {new Date(run.createdAt).toLocaleString()}
                </span>
              </div>
              <div className={`${ui.kpiCard} ${ui.kpiCardCritical}`}>
                <span className={ui.kpiLabel}>At-risk SKUs</span>
                <strong className={ui.kpiValue}>{run.atRiskCount}</strong>
                <span className={ui.kpiSub}>
                  {riskCounts.CRITICAL} critical · {riskCounts.LOW} low cover
                </span>
              </div>
              <div className={`${ui.kpiCard} ${ui.kpiCardInfo}`}>
                <span className={ui.kpiLabel}>Total suggested buy</span>
                <strong className={ui.kpiValue}>{run.totalSuggested}</strong>
                <span className={ui.kpiSub}>
                  Units across all active variants
                </span>
              </div>
              <div className={`${ui.kpiCard} ${ui.kpiCardSuccess}`}>
                <span className={ui.kpiLabel}>Baseline parameters</span>
                <strong className={ui.kpiValue}>{run.demandWindowDays}d</strong>
                <span className={ui.kpiSub}>
                  {run.leadTimeDays}d lead · {run.reviewPeriodDays}d review ·{" "}
                  {run.safetyStockDays}d safety
                </span>
              </div>
            </div>
          </s-section>

          <s-section>
            <s-stack direction="block" gap="base">
              <div className={ui.toolbar}>
                <div className={ui.filterGroup}>
                  {RISK_OPTIONS.map((option) => (
                    <s-button
                      key={option}
                      variant={riskFilter === option ? "primary" : "secondary"}
                      onClick={() =>
                        setSearchParams(
                          option === "ALL" ? {} : { risk: option },
                        )
                      }
                    >
                      {option} ({riskCounts[option]})
                    </s-button>
                  ))}
                </div>

                <div className={ui.controlsGroup}>
                  <input
                    type="search"
                    className={ui.searchInput}
                    placeholder="Filter by product, SKU, size, profile..."
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                  />
                  <select
                    className={ui.selectInput}
                    aria-label="Sort recommendations"
                    value={sortBy}
                    onChange={(e) => setSortBy(e.target.value as SortKey)}
                  >
                    <option value="suggested">Sort: Highest suggested buy</option>
                    <option value="cover">Sort: Lowest days of cover</option>
                    <option value="velocity">Sort: Highest daily velocity</option>
                  </select>
                </div>
              </div>

              {filteredItems.length === 0 ? (
                <s-box
                  padding="base"
                  borderWidth="base"
                  borderRadius="base"
                  background="subdued"
                >
                  <s-paragraph>
                    No active recommendations match the current filter or
                    search query.
                  </s-paragraph>
                </s-box>
              ) : (
                <div className={ui.tableWrap}>
                  <table className={ui.table}>
                    <thead>
                      <tr>
                        <th>Product &amp; Variant</th>
                        <th>Buying Profile</th>
                        <th>Stock vs. Target</th>
                        <th className={ui.numCell}>Velocity</th>
                        <th className={ui.numCell}>Cover</th>
                        <th>Risk</th>
                        <th className={ui.numCell}>Suggested Buy</th>
                        <th>Math</th>
                      </tr>
                    </thead>
                    <tbody>
                      {filteredItems.map((item) => {
                        const isExpanded = expandedId === item.id;
                        const targetNum = Number(item.targetStock);
                        const fillPct =
                          targetNum > 0
                            ? Math.min(
                                100,
                                Math.round(
                                  (item.projectedStock / targetNum) * 100,
                                ),
                              )
                            : item.projectedStock > 0
                              ? 100
                              : 0;
                        const exp = item.explanation;

                        return (
                          <Fragment key={item.id}>
                            <tr>
                              <td>
                                <div className={ui.primaryTitle}>
                                  {item.productTitle}
                                </div>
                                <div className={ui.subMeta}>
                                  <span>{item.variantTitle}</span>
                                  {item.sku && (
                                    <span className={ui.chip}>
                                      SKU: {item.sku}
                                    </span>
                                  )}
                                  {item.size && (
                                    <span className={ui.chip}>
                                      Size {item.size}
                                    </span>
                                  )}
                                  {item.colour && (
                                    <span className={ui.chip}>
                                      {item.colour}
                                    </span>
                                  )}
                                </div>
                              </td>

                              <td>
                                <div className={ui.primaryTitle}>
                                  {exp?.profileName ?? "Shop Default (Generic)"}
                                </div>
                                <div className={ui.subMeta}>
                                  <span className={ui.chip}>
                                    {profileSourceLabel(exp?.profileSource)}
                                  </span>
                                  {exp?.profileType === "APPAREL_SIZE_CURVE" &&
                                    exp?.sizeCurveSharePct !== null &&
                                    exp?.sizeCurveSharePct !== undefined && (
                                      <span className={ui.chip}>
                                        Curve {exp.sizeCurveSharePct}%
                                      </span>
                                    )}
                                </div>
                              </td>

                              <td>
                                <div className={ui.primaryTitle}>
                                  {item.projectedStock} /{" "}
                                  {Number(item.targetStock).toFixed(0)} target
                                </div>
                                <div className={ui.subMeta}>
                                  {item.availableStock} avail ·{" "}
                                  {item.incomingStock} incoming
                                </div>
                                <div className={ui.stockBarTrack}>
                                  <div
                                    className={ui.stockBarFill}
                                    style={{
                                      width: `${fillPct}%`,
                                      backgroundColor: stockBarColor(
                                        item.riskLevel,
                                      ),
                                    }}
                                  />
                                </div>
                              </td>

                              <td className={ui.numCell}>
                                <strong>
                                  {Number(item.dailyVelocity).toFixed(2)}
                                </strong>
                                /day
                              </td>

                              <td className={ui.numCell}>
                                {item.daysOfCover !== null
                                  ? `${Number(item.daysOfCover).toFixed(1)}d`
                                  : "—"}
                              </td>

                              <td>
                                <s-badge tone={riskBadgeTone(item.riskLevel)}>
                                  {item.riskLevel}
                                </s-badge>
                              </td>

                              <td className={ui.numCell}>
                                {item.suggestedQty > 0 ? (
                                  <span className={ui.buyPill}>
                                    +{item.suggestedQty} units
                                  </span>
                                ) : (
                                  <span className={ui.buyPillZero}>0</span>
                                )}
                                {item.suggestedQty > 0 &&
                                  item.suggestedQty !== item.baseReorderQty && (
                                    <div className={ui.subMeta}>
                                      Base {item.baseReorderQty} → MOQ/pack
                                    </div>
                                  )}
                              </td>

                              <td>
                                <s-button
                                  variant="tertiary"
                                  onClick={() =>
                                    setExpandedId(isExpanded ? null : item.id)
                                  }
                                >
                                  {isExpanded ? "Hide" : "Why?"}
                                </s-button>
                              </td>
                            </tr>

                            {isExpanded && (
                              <tr className={ui.explainRow}>
                                <td colSpan={8}>
                                  <div className={ui.explainGrid}>
                                    <div className={ui.explainStat}>
                                      <span className={ui.explainStatLabel}>
                                        Demand ({exp?.demandWindowDays ?? 30}d)
                                      </span>
                                      <span className={ui.explainStatVal}>
                                        {exp?.grossUnitsSold ?? 0} sold −{" "}
                                        {exp?.returnedRestockUnits ?? 0}{" "}
                                        restocked = {exp?.netUnitsSold ?? 0} net
                                      </span>
                                    </div>
                                    <div className={ui.explainStat}>
                                      <span className={ui.explainStatLabel}>
                                        No-restock refunds
                                      </span>
                                      <span className={ui.explainStatVal}>
                                        {exp?.noRestockRefundUnits ?? 0} (not
                                        subtracted)
                                      </span>
                                    </div>
                                    <div className={ui.explainStat}>
                                      <span className={ui.explainStatLabel}>
                                        Coverage horizon
                                      </span>
                                      <span className={ui.explainStatVal}>
                                        {(exp?.leadTimeDays ?? 0) +
                                          (exp?.reviewPeriodDays ?? 0) +
                                          (exp?.safetyStockDays ?? 0)}
                                        d ({exp?.leadTimeDays ?? 0}L +{" "}
                                        {exp?.reviewPeriodDays ?? 0}R +{" "}
                                        {exp?.safetyStockDays ?? 0}S)
                                      </span>
                                    </div>
                                    <div className={ui.explainStat}>
                                      <span className={ui.explainStatLabel}>
                                        Order constraints
                                      </span>
                                      <span className={ui.explainStatVal}>
                                        MOQ {exp?.moq ?? 0} · Pack{" "}
                                        {exp?.casePack ?? 1}
                                      </span>
                                    </div>
                                  </div>
                                  {exp?.summary && (
                                    <s-text>{exp.summary}</s-text>
                                  )}
                                </td>
                              </tr>
                            )}
                          </Fragment>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}

              <s-text>
                Recommendations are read-only proposals. StockFlow never
                auto-modifies Shopify inventory or places factory orders.
              </s-text>
            </s-stack>
          </s-section>
        </>
      )}
    </s-page>
  );
}

export const headers: HeadersFunction = (headersArgs) => {
  return boundary.headers(headersArgs);
};
