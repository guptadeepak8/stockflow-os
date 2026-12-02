import { useEffect, useState } from "react";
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
  deleteSizeCurve,
  listSizeCurves,
  upsertSizeCurve,
} from "../services/buying-queries.server";

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const { session } = await authenticate.admin(request);
  const shop = await ensureShopRecord(session.shop);
  const curves = await listSizeCurves(shop.id);
  return { curves };
};

export const action = async ({ request }: ActionFunctionArgs) => {
  const { session } = await authenticate.admin(request);
  const shop = await ensureShopRecord(session.shop);
  const formData = await request.formData();
  const intent = String(formData.get("intent") ?? "save");

  try {
    if (intent === "delete") {
      await deleteSizeCurve(shop.id, String(formData.get("curveId") ?? ""));
      return { ok: true as const, message: "Size curve deleted." };
    }

    const name = String(formData.get("name") ?? "");
    const category = String(formData.get("category") ?? "");
    const rawJson = String(formData.get("allocationsJson") ?? "{}");
    const parsed = JSON.parse(rawJson) as Record<string, number>;

    await upsertSizeCurve(shop.id, {
      name,
      category,
      allocations: parsed,
    });
    return { ok: true as const, message: `Saved size curve "${name}".` };
  } catch (error) {
    return {
      ok: false as const,
      error:
        error instanceof Error ? error.message : "Failed to update size curve.",
    };
  }
};

export default function SizeCurvesPage() {
  const { curves } = useLoaderData<typeof loader>();
  const fetcher = useFetcher<typeof action>();
  const shopify = useAppBridge();

  const [name, setName] = useState("Core Tops");
  const [category, setCategory] = useState("Tops");
  const [allocationsJson, setAllocationsJson] = useState(
    '{"XS": 10, "S": 20, "M": 35, "L": 25, "XL": 10}',
  );

  useEffect(() => {
    if (fetcher.data?.ok) {
      shopify.toast.show(fetcher.data.message);
    }
  }, [fetcher.data, shopify]);

  const saveCurve = () =>
    fetcher.submit(
      { intent: "save", name, category, allocationsJson },
      { method: "POST" },
    );

  return (
    <s-page heading="Size Curve Configuration">
      {fetcher.data && !fetcher.data.ok && (
        <s-section>
          <s-banner tone="critical" heading="Error">
            <s-paragraph>{fetcher.data.error}</s-paragraph>
          </s-banner>
        </s-section>
      )}

      <s-section heading="Create or update size curve">
        <div className={ui.card}>
          <div className={ui.cardBody}>
            <s-stack direction="block" gap="base">
              <div className={ui.formGrid}>
                <label className={ui.field}>
                  <span>Curve name</span>
                  <input
                    type="text"
                    className={ui.textInput}
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                  />
                </label>
                <label className={ui.field}>
                  <span>Product category / type</span>
                  <input
                    type="text"
                    className={ui.textInput}
                    value={category}
                    onChange={(e) => setCategory(e.target.value)}
                  />
                </label>
              </div>
              <label className={ui.field}>
                <span>Size allocations (% JSON)</span>
                <input
                  type="text"
                  className={ui.textInput}
                  value={allocationsJson}
                  onChange={(e) => setAllocationsJson(e.target.value)}
                />
                <span className={ui.fieldHelp}>
                  Map normalized sizes (e.g. XS, S, M, L, XL) to percentage
                  shares totaling 100.
                </span>
              </label>
              <div>
                <s-button variant="primary" onClick={saveCurve}>
                  Save size curve
                </s-button>
              </div>
            </s-stack>
          </div>
        </div>
      </s-section>

      <s-section heading="Saved size curves">
        {curves.length === 0 ? (
          <s-paragraph>No size curves configured yet.</s-paragraph>
        ) : (
          <div className={ui.tableWrap}>
            <table className={ui.table}>
              <thead>
                <tr>
                  <th>Name</th>
                  <th>Category</th>
                  <th>Size Allocations</th>
                  <th className={ui.numCell}>Total %</th>
                  <th>Action</th>
                </tr>
              </thead>
              <tbody>
                {curves.map((curve) => {
                  const entries =
                    curve.allocations &&
                    typeof curve.allocations === "object" &&
                    !Array.isArray(curve.allocations)
                      ? Object.entries(
                          curve.allocations as Record<string, number>,
                        )
                      : [];
                  const totalPct = entries.reduce(
                    (sum, [, val]) => sum + (Number(val) || 0),
                    0,
                  );

                  return (
                    <tr key={curve.id}>
                      <td className={ui.primaryTitle}>{curve.name}</td>
                      <td>
                        {curve.category ? (
                          <s-badge>{curve.category}</s-badge>
                        ) : (
                          "—"
                        )}
                      </td>
                      <td>
                        <div className={ui.curveBar}>
                          {entries.map(([size, pct]) => (
                            <span key={size} className={ui.curveChip}>
                              <strong>{size}</strong> {pct}%
                            </span>
                          ))}
                        </div>
                      </td>
                      <td className={ui.numCell}>
                        <s-badge tone={totalPct === 100 ? "success" : "warning"}>
                          {totalPct}%
                        </s-badge>
                      </td>
                      <td>
                        <s-button
                          tone="critical"
                          variant="tertiary"
                          onClick={() =>
                            fetcher.submit(
                              { intent: "delete", curveId: curve.id },
                              { method: "POST" },
                            )
                          }
                        >
                          Delete
                        </s-button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </s-section>
    </s-page>
  );
}

export const headers: HeadersFunction = (headersArgs) => {
  return boundary.headers(headersArgs);
};
