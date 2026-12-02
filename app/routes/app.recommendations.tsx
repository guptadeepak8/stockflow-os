import type { RiskLevel } from "@prisma/client";
import type { HeadersFunction, LoaderFunctionArgs } from "react-router";
import { useLoaderData, useSearchParams } from "react-router";
import { boundary } from "@shopify/shopify-app-react-router/server";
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
  const { run, items, riskFilter } = useLoaderData<typeof loader>();
  const [, setSearchParams] = useSearchParams();

  return (
    <s-page heading="Buying Recommendations">
      <s-section heading="Filter by risk">
        <s-stack direction="inline" gap="small">
          {RISK_OPTIONS.map((option) => (
            <s-button
              key={option}
              variant={riskFilter === option ? "primary" : "secondary"}
              onClick={() =>
                setSearchParams(option === "ALL" ? {} : { risk: option })
              }
            >
              {option}
            </s-button>
          ))}
        </s-stack>
      </s-section>

      <s-section
        heading={
          run
            ? `Run from ${new Date(run.createdAt).toLocaleString()} (${run.demandWindowDays}d window · ${run.leadTimeDays}d lead · ${run.reviewPeriodDays}d review · ${run.safetyStockDays}d safety)`
            : "Latest recommendations"
        }
      >
        {!run ? (
          <s-paragraph>
            No replenishment run yet. Go to Overview and run Sync Shopify &amp;
            analyze first.
          </s-paragraph>
        ) : items.length === 0 ? (
          <s-paragraph>No variants match the selected risk filter.</s-paragraph>
        ) : (
          <s-stack direction="block" gap="base">
            {items.map((item) => (
              <s-box
                key={item.id}
                padding="base"
                borderWidth="base"
                borderRadius="base"
              >
                <s-stack direction="block" gap="small">
                  <s-stack direction="inline" gap="small">
                    <s-heading>
                      {item.productTitle} — {item.variantTitle}
                    </s-heading>
                    <s-badge tone={riskBadgeTone(item.riskLevel)}>
                      {item.riskLevel}
                    </s-badge>
                  </s-stack>
                  <s-paragraph>
                    {item.sku ? `SKU: ${item.sku} · ` : ""}
                    {item.size ? `Size: ${item.size} · ` : ""}
                    {item.colour ? `Colour: ${item.colour} · ` : ""}
                    Available: {item.availableStock} · Incoming:{" "}
                    {item.incomingStock} · Projected: {item.projectedStock} ·
                    Daily velocity: {Number(item.dailyVelocity).toFixed(2)}/day
                    · Suggested buy: <strong>{item.suggestedQty}</strong>
                    {item.daysOfCover !== null
                      ? ` (${Number(item.daysOfCover).toFixed(1)}d cover)`
                      : ""}
                  </s-paragraph>
                  {item.explanation?.summary && (
                    <s-text>{item.explanation.summary}</s-text>
                  )}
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
