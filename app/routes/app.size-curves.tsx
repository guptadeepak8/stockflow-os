import { useEffect, useState } from "react";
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
        <s-stack direction="block" gap="base">
          <label>
            Curve name
            <br />
            <input
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              style={{ width: "100%", maxWidth: 360, padding: 8 }}
            />
          </label>
          <label>
            Product category / type
            <br />
            <input
              type="text"
              value={category}
              onChange={(e) => setCategory(e.target.value)}
              style={{ width: "100%", maxWidth: 360, padding: 8 }}
            />
          </label>
          <label>
            Size allocations (% JSON)
            <br />
            <input
              type="text"
              value={allocationsJson}
              onChange={(e) => setAllocationsJson(e.target.value)}
              style={{ width: "100%", maxWidth: 480, padding: 8 }}
            />
          </label>
          <div>
            <s-button onClick={saveCurve}>Save size curve</s-button>
          </div>
        </s-stack>
      </s-section>

      <s-section heading="Saved size curves">
        {curves.length === 0 ? (
          <s-paragraph>No size curves configured yet.</s-paragraph>
        ) : (
          <s-stack direction="block" gap="base">
            {curves.map((curve) => (
              <s-box
                key={curve.id}
                padding="base"
                borderWidth="base"
                borderRadius="base"
              >
                <s-stack direction="inline" gap="base">
                  <s-heading>{curve.name}</s-heading>
                  {curve.category && <s-badge>{curve.category}</s-badge>}
                  <s-text>{JSON.stringify(curve.allocations)}</s-text>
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
