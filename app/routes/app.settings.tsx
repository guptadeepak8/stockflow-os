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
  getSettingsPageData,
  updateBuyingSettings,
} from "../services/buying-queries.server";

const PRESET_DEMAND_WINDOWS = [7, 14, 30] as const;

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const { session } = await authenticate.admin(request);
  const shop = await ensureShopRecord(session.shop);
  return getSettingsPageData(shop.id);
};

export const action = async ({ request }: ActionFunctionArgs) => {
  const { session } = await authenticate.admin(request);
  const shop = await ensureShopRecord(session.shop);
  const formData = await request.formData();

  try {
    await updateBuyingSettings(shop.id, {
      demandWindowDays: Number(formData.get("demandWindowDays") ?? 30),
      leadTimeDays: Number(formData.get("leadTimeDays") ?? 14),
      reviewPeriodDays: Number(formData.get("reviewPeriodDays") ?? 7),
      safetyStockDays: Number(formData.get("safetyStockDays") ?? 7),
      defaultMoq: Number(formData.get("defaultMoq") ?? 0),
      defaultCasePack: Number(formData.get("defaultCasePack") ?? 1),
      includedLocationIds: formData.getAll("includedLocationIds").map(String),
    });

    return { ok: true as const, message: "Buying settings saved." };
  } catch (error) {
    return {
      ok: false as const,
      error:
        error instanceof Error ? error.message : "Failed to save settings.",
    };
  }
};

export default function BuyingSettingsPage() {
  const { settings, locations } = useLoaderData<typeof loader>();
  const fetcher = useFetcher<typeof action>();
  const shopify = useAppBridge();

  const [demandWindowDays, setDemandWindowDays] = useState(
    String(settings.demandWindowDays),
  );
  const [leadTimeDays, setLeadTimeDays] = useState(String(settings.leadTimeDays));
  const [reviewPeriodDays, setReviewPeriodDays] = useState(
    String(settings.reviewPeriodDays),
  );
  const [safetyStockDays, setSafetyStockDays] = useState(
    String(settings.safetyStockDays),
  );
  const [defaultMoq, setDefaultMoq] = useState(String(settings.defaultMoq));
  const [defaultCasePack, setDefaultCasePack] = useState(
    String(settings.defaultCasePack),
  );
  const [selectedLocations, setSelectedLocations] = useState<string[]>(
    locations.filter((l) => l.isIncludedInBuying).map((l) => l.id),
  );

  useEffect(() => {
    if (fetcher.data?.ok) {
      shopify.toast.show(fetcher.data.message);
    }
  }, [fetcher.data, shopify]);

  const toggleLocation = (id: string) => {
    setSelectedLocations((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id],
    );
  };

  const save = () => {
    const fd = new FormData();
    fd.set("demandWindowDays", demandWindowDays);
    fd.set("leadTimeDays", leadTimeDays);
    fd.set("reviewPeriodDays", reviewPeriodDays);
    fd.set("safetyStockDays", safetyStockDays);
    fd.set("defaultMoq", defaultMoq);
    fd.set("defaultCasePack", defaultCasePack);
    for (const id of selectedLocations) {
      fd.append("includedLocationIds", id);
    }
    fetcher.submit(fd, { method: "POST" });
  };

  return (
    <s-page heading="Buying Intelligence Settings">
      <s-button slot="primary-action" onClick={save}>
        Save settings
      </s-button>

      {fetcher.data && !fetcher.data.ok && (
        <s-section>
          <s-banner tone="critical" heading="Error">
            <s-paragraph>{fetcher.data.error}</s-paragraph>
          </s-banner>
        </s-section>
      )}

      <s-section heading="Shop default demand window (1–60 days)">
        <div className={ui.card}>
          <div className={ui.cardBody}>
            <s-stack direction="block" gap="base">
              <div className={ui.filterGroup}>
                {PRESET_DEMAND_WINDOWS.map((preset) => (
                  <s-button
                    key={preset}
                    variant={
                      Number(demandWindowDays) === preset
                        ? "primary"
                        : "secondary"
                    }
                    onClick={() => setDemandWindowDays(String(preset))}
                  >
                    {preset} days
                  </s-button>
                ))}
              </div>
              <label className={ui.field}>
                <span>Custom demand window (days, max 60)</span>
                <input
                  type="number"
                  min={1}
                  max={60}
                  className={ui.numberInput}
                  value={demandWindowDays}
                  onChange={(e) => setDemandWindowDays(e.target.value)}
                />
              </label>
            </s-stack>
          </div>
        </div>
      </s-section>

      <s-section heading="Shop default replenishment parameters">
        <div className={ui.card}>
          <div className={ui.cardBody}>
            <div className={ui.formGrid}>
              <label className={ui.field}>
                <span>Supplier lead time (days)</span>
                <input
                  type="number"
                  min={0}
                  className={ui.numberInput}
                  value={leadTimeDays}
                  onChange={(e) => setLeadTimeDays(e.target.value)}
                />
              </label>
              <label className={ui.field}>
                <span>Review period (days)</span>
                <input
                  type="number"
                  min={0}
                  className={ui.numberInput}
                  value={reviewPeriodDays}
                  onChange={(e) => setReviewPeriodDays(e.target.value)}
                />
              </label>
              <label className={ui.field}>
                <span>Safety stock (days)</span>
                <input
                  type="number"
                  min={0}
                  className={ui.numberInput}
                  value={safetyStockDays}
                  onChange={(e) => setSafetyStockDays(e.target.value)}
                />
              </label>
              <label className={ui.field}>
                <span>Default MOQ (units)</span>
                <input
                  type="number"
                  min={0}
                  className={ui.numberInput}
                  value={defaultMoq}
                  onChange={(e) => setDefaultMoq(e.target.value)}
                />
              </label>
              <label className={ui.field}>
                <span>Default case pack multiple</span>
                <input
                  type="number"
                  min={1}
                  className={ui.numberInput}
                  value={defaultCasePack}
                  onChange={(e) => setDefaultCasePack(e.target.value)}
                />
              </label>
            </div>
          </div>
        </div>
      </s-section>

      <s-section heading="Included Shopify locations">
        <div className={ui.card}>
          <div className={ui.cardBody}>
            {locations.length === 0 ? (
              <s-paragraph>
                No locations synced yet. Run Sync Shopify &amp; analyze on
                Overview.
              </s-paragraph>
            ) : (
              <s-stack direction="block" gap="small">
                {locations.map((loc) => (
                  <label
                    key={loc.id}
                    style={{
                      display: "flex",
                      alignItems: "center",
                      gap: 10,
                      fontSize: "0.9rem",
                    }}
                  >
                    <input
                      type="checkbox"
                      checked={selectedLocations.includes(loc.id)}
                      onChange={() => toggleLocation(loc.id)}
                    />
                    <span>
                      <strong>{loc.name}</strong>{" "}
                      {!loc.isActive ? "(Inactive)" : ""}
                    </span>
                  </label>
                ))}
              </s-stack>
            )}
          </div>
        </div>
      </s-section>
    </s-page>
  );
}

export const headers: HeadersFunction = (headersArgs) => {
  return boundary.headers(headersArgs);
};
