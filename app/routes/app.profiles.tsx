import { useEffect, useState } from "react";
import type { BuyingProfileType } from "@prisma/client";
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
import { getOrCreateBuyingSettings } from "../services/buying-engine.server";
import {
  listBuyingProfiles,
  listSuggestedProductGroups,
  upsertBuyingProfile,
} from "../services/buying-profiles.server";
import { listSizeCurves } from "../services/buying-queries.server";

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const { session } = await authenticate.admin(request);
  const shop = await ensureShopRecord(session.shop);

  const [groups, profiles, curves, settings] = await Promise.all([
    listSuggestedProductGroups(shop.id),
    listBuyingProfiles(shop.id),
    listSizeCurves(shop.id),
    getOrCreateBuyingSettings(shop.id),
  ]);

  return { groups, profiles, curves, settings };
};

export const action = async ({ request }: ActionFunctionArgs) => {
  const { session } = await authenticate.admin(request);
  const shop = await ensureShopRecord(session.shop);
  const formData = await request.formData();

  try {
    const profileType =
      String(formData.get("profileType") ?? "GENERIC") === "APPAREL_SIZE_CURVE"
        ? ("APPAREL_SIZE_CURVE" as BuyingProfileType)
        : ("GENERIC" as BuyingProfileType);

    const name = String(formData.get("name") ?? "").trim();
    await upsertBuyingProfile(shop.id, {
      name,
      profileType,
      matchProductType:
        String(formData.get("matchProductType") ?? "").trim() || null,
      demandWindowDays: Number(formData.get("demandWindowDays") ?? 30),
      leadTimeDays: Number(formData.get("leadTimeDays") ?? 14),
      reviewPeriodDays: Number(formData.get("reviewPeriodDays") ?? 7),
      safetyStockDays: Number(formData.get("safetyStockDays") ?? 7),
      moq: Number(formData.get("moq") ?? 0),
      casePack: Number(formData.get("casePack") ?? 1),
      sizeCurveId:
        profileType === "APPAREL_SIZE_CURVE"
          ? String(formData.get("sizeCurveId") ?? "").trim() || null
          : null,
      isConfirmed: true,
    });

    return { ok: true as const, message: `Confirmed buying profile "${name}".` };
  } catch (error) {
    return {
      ok: false as const,
      error:
        error instanceof Error ? error.message : "Failed to save buying profile.",
    };
  }
};

export default function BuyingProfilesPage() {
  const { groups, profiles, curves, settings } = useLoaderData<typeof loader>();
  const fetcher = useFetcher<typeof action>();
  const shopify = useAppBridge();

  const [name, setName] = useState("Core Apparel");
  const [matchProductType, setMatchProductType] = useState("");
  const [profileType, setProfileType] = useState<BuyingProfileType>("GENERIC");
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
  const [moq, setMoq] = useState(String(settings.defaultMoq));
  const [casePack, setCasePack] = useState(String(settings.defaultCasePack));
  const [sizeCurveId, setSizeCurveId] = useState("");

  useEffect(() => {
    if (fetcher.data?.ok) {
      shopify.toast.show(fetcher.data.message);
    }
  }, [fetcher.data, shopify]);

  const loadGroupIntoForm = (group: (typeof groups)[number]) => {
    const existing = group.matchedProfile;
    setMatchProductType(group.groupKey === "Unclassified" ? "" : group.groupKey);
    setName(existing?.name ?? `${group.groupKey} Profile`);
    setProfileType(existing?.profileType ?? group.suggestedProfileType);
    setDemandWindowDays(
      String(existing?.demandWindowDays ?? settings.demandWindowDays),
    );
    setLeadTimeDays(String(existing?.leadTimeDays ?? settings.leadTimeDays));
    setReviewPeriodDays(
      String(existing?.reviewPeriodDays ?? settings.reviewPeriodDays),
    );
    setSafetyStockDays(
      String(existing?.safetyStockDays ?? settings.safetyStockDays),
    );
    setMoq(String(existing?.moq ?? settings.defaultMoq));
    setCasePack(String(existing?.casePack ?? settings.defaultCasePack));
    setSizeCurveId(existing?.sizeCurveId ?? "");
  };

  const saveProfile = () => {
    const fd = new FormData();
    fd.set("name", name);
    fd.set("matchProductType", matchProductType);
    fd.set("profileType", profileType);
    fd.set("demandWindowDays", demandWindowDays);
    fd.set("leadTimeDays", leadTimeDays);
    fd.set("reviewPeriodDays", reviewPeriodDays);
    fd.set("safetyStockDays", safetyStockDays);
    fd.set("moq", moq);
    fd.set("casePack", casePack);
    if (profileType === "APPAREL_SIZE_CURVE" && sizeCurveId) {
      fd.set("sizeCurveId", sizeCurveId);
    }
    fetcher.submit(fd, { method: "POST" });
  };

  return (
    <s-page heading="Buying Profiles & Product Classification">
      <s-link slot="secondary-actions" href="/app/styles">
        Per-product overrides
      </s-link>

      {fetcher.data && !fetcher.data.ok && (
        <s-section>
          <s-banner tone="critical" heading="Error">
            <s-paragraph>{fetcher.data.error}</s-paragraph>
          </s-banner>
        </s-section>
      )}

      <s-section heading="Suggested product groups">
        {groups.length === 0 ? (
          <s-paragraph>
            No active products synced yet. Run Sync Shopify &amp; analyze on
            Overview first.
          </s-paragraph>
        ) : (
          <div className={ui.tableWrap}>
            <table className={ui.table}>
              <thead>
                <tr>
                  <th>Product Group (Type / Category)</th>
                  <th className={ui.numCell}>Products</th>
                  <th>Suggested Rule</th>
                  <th>Confidence</th>
                  <th>Status</th>
                  <th>Action</th>
                </tr>
              </thead>
              <tbody>
                {groups.map((group) => (
                  <tr key={group.groupKey}>
                    <td>
                      <div className={ui.primaryTitle}>{group.groupKey}</div>
                      <div className={ui.subMeta}>
                        <span className={ui.chip}>
                          {group.supportsSizeCurve
                            ? "Size options detected"
                            : "Generic options only"}
                        </span>
                        {group.ambiguousCount > 0 && (
                          <span>
                            {group.ambiguousCount} ambiguous product(s)
                          </span>
                        )}
                      </div>
                    </td>
                    <td className={ui.numCell}>{group.productCount}</td>
                    <td>
                      <s-badge
                        tone={
                          group.suggestedProfileType === "APPAREL_SIZE_CURVE"
                            ? "info"
                            : "neutral"
                        }
                      >
                        {group.suggestedProfileType}
                      </s-badge>
                    </td>
                    <td>
                      <s-badge
                        tone={
                          group.confidence === "AMBIGUOUS"
                            ? "warning"
                            : "success"
                        }
                      >
                        {group.confidence}
                      </s-badge>
                    </td>
                    <td>
                      {group.matchedProfile?.isConfirmed ? (
                        <s-badge tone="success">
                          Confirmed: {group.matchedProfile.name}
                        </s-badge>
                      ) : (
                        <s-badge tone="warning">Needs confirmation</s-badge>
                      )}
                    </td>
                    <td>
                      <s-button
                        variant="secondary"
                        onClick={() => loadGroupIntoForm(group)}
                      >
                        Configure &amp; confirm
                      </s-button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </s-section>

      <s-section heading="Confirm or edit buying profile">
        <div className={ui.card}>
          <div className={ui.cardBody}>
            <s-stack direction="block" gap="base">
              <div className={ui.formGrid}>
                <label className={ui.field}>
                  <span>Profile name</span>
                  <input
                    type="text"
                    className={ui.textInput}
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                  />
                </label>

                <label className={ui.field}>
                  <span>Match product type / Shopify category</span>
                  <input
                    type="text"
                    className={ui.textInput}
                    placeholder="Leave blank for override-only profile"
                    value={matchProductType}
                    onChange={(e) => setMatchProductType(e.target.value)}
                  />
                </label>

                <label className={ui.field}>
                  <span>Profile rule type</span>
                  <select
                    className={ui.selectInput}
                    value={profileType}
                    onChange={(e) =>
                      setProfileType(e.target.value as BuyingProfileType)
                    }
                  >
                    <option value="GENERIC">
                      GENERIC (Standard reorder settings)
                    </option>
                    <option value="APPAREL_SIZE_CURVE">
                      APPAREL_SIZE_CURVE (Generic settings + size curve)
                    </option>
                  </select>
                </label>
              </div>

              <div className={ui.formGrid}>
                <label className={ui.field}>
                  <span>Demand window (1–60 days)</span>
                  <input
                    type="number"
                    min={1}
                    max={60}
                    className={ui.numberInput}
                    value={demandWindowDays}
                    onChange={(e) => setDemandWindowDays(e.target.value)}
                  />
                </label>
                <label className={ui.field}>
                  <span>Lead time (days)</span>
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
                  <span>MOQ (units)</span>
                  <input
                    type="number"
                    min={0}
                    className={ui.numberInput}
                    value={moq}
                    onChange={(e) => setMoq(e.target.value)}
                  />
                </label>
                <label className={ui.field}>
                  <span>Case pack multiple</span>
                  <input
                    type="number"
                    min={1}
                    className={ui.numberInput}
                    value={casePack}
                    onChange={(e) => setCasePack(e.target.value)}
                  />
                </label>
              </div>

              {profileType === "APPAREL_SIZE_CURVE" && (
                <label className={ui.field}>
                  <span>Specialized apparel size curve (optional)</span>
                  <select
                    className={ui.selectInput}
                    value={sizeCurveId}
                    onChange={(e) => setSizeCurveId(e.target.value)}
                  >
                    <option value="">None</option>
                    {curves.map((curve) => (
                      <option key={curve.id} value={curve.id}>
                        {curve.name}
                        {curve.category ? ` (${curve.category})` : ""}
                      </option>
                    ))}
                  </select>
                  <span className={ui.fieldHelp}>
                    Size curves apply only to APPAREL_SIZE_CURVE profiles;
                    generic reorder settings stay independent.
                  </span>
                </label>
              )}

              <div>
                <s-button variant="primary" onClick={saveProfile}>
                  Confirm &amp; save profile
                </s-button>
              </div>
            </s-stack>
          </div>
        </div>
      </s-section>

      <s-section heading="Saved buying profiles">
        {profiles.length === 0 ? (
          <s-paragraph>No buying profiles saved yet.</s-paragraph>
        ) : (
          <div className={ui.tableWrap}>
            <table className={ui.table}>
              <thead>
                <tr>
                  <th>Profile</th>
                  <th>Rule Type</th>
                  <th>Group Match</th>
                  <th>Reorder Parameters</th>
                  <th>Size Curve</th>
                </tr>
              </thead>
              <tbody>
                {profiles.map((p) => (
                  <tr key={p.id}>
                    <td className={ui.primaryTitle}>{p.name}</td>
                    <td>
                      <s-badge>{p.profileType}</s-badge>
                    </td>
                    <td>{p.matchProductType ?? "Override only"}</td>
                    <td>
                      {p.demandWindowDays}d · {p.leadTimeDays}L /{" "}
                      {p.reviewPeriodDays}R / {p.safetyStockDays}S · MOQ {p.moq}{" "}
                      · Pack {p.casePack}
                    </td>
                    <td>{p.sizeCurve?.name ?? "—"}</td>
                  </tr>
                ))}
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
