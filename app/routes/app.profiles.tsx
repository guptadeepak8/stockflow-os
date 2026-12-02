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
      matchProductType: String(formData.get("matchProductType") ?? "").trim() || null,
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
          <s-stack direction="block" gap="base">
            {groups.map((group) => (
              <s-box
                key={group.groupKey}
                padding="base"
                borderWidth="base"
                borderRadius="base"
              >
                <s-stack direction="inline" gap="base">
                  <s-heading>{group.groupKey}</s-heading>
                  <s-badge>{group.productCount} products</s-badge>
                  <s-badge
                    tone={
                      group.suggestedProfileType === "APPAREL_SIZE_CURVE"
                        ? "info"
                        : "neutral"
                    }
                  >
                    Suggested: {group.suggestedProfileType}
                  </s-badge>
                  {group.ambiguousCount > 0 && (
                    <s-badge tone="warning">
                      {group.ambiguousCount} ambiguous
                    </s-badge>
                  )}
                  {group.matchedProfile?.isConfirmed ? (
                    <s-badge tone="success">
                      Confirmed: {group.matchedProfile.name}
                    </s-badge>
                  ) : (
                    <s-badge tone="warning">Unconfirmed</s-badge>
                  )}
                  <s-button
                    variant="secondary"
                    onClick={() => loadGroupIntoForm(group)}
                  >
                    Configure &amp; confirm
                  </s-button>
                </s-stack>
              </s-box>
            ))}
          </s-stack>
        )}
      </s-section>

      <s-section heading="Confirm or edit buying profile">
        <s-stack direction="block" gap="base">
          <label>
            Profile name
            <br />
            <input
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              style={{ width: "100%", maxWidth: 360, padding: 8 }}
            />
          </label>
          <label>
            Match product type / Shopify category (blank for override-only)
            <br />
            <input
              type="text"
              value={matchProductType}
              onChange={(e) => setMatchProductType(e.target.value)}
              style={{ width: "100%", maxWidth: 360, padding: 8 }}
            />
          </label>
          <label>
            Profile rule type
            <br />
            <select
              value={profileType}
              onChange={(e) =>
                setProfileType(e.target.value as BuyingProfileType)
              }
              style={{ width: "100%", maxWidth: 360, padding: 8 }}
            >
              <option value="GENERIC">GENERIC (Standard reorder settings)</option>
              <option value="APPAREL_SIZE_CURVE">
                APPAREL_SIZE_CURVE (Generic settings + size curve)
              </option>
            </select>
          </label>

          <s-stack direction="inline" gap="base">
            <label>
              Demand window (1–60d)
              <br />
              <input
                type="number"
                min={1}
                max={60}
                value={demandWindowDays}
                onChange={(e) => setDemandWindowDays(e.target.value)}
                style={{ width: 120, padding: 8 }}
              />
            </label>
            <label>
              Lead time (days)
              <br />
              <input
                type="number"
                min={0}
                value={leadTimeDays}
                onChange={(e) => setLeadTimeDays(e.target.value)}
                style={{ width: 120, padding: 8 }}
              />
            </label>
            <label>
              Review period (days)
              <br />
              <input
                type="number"
                min={0}
                value={reviewPeriodDays}
                onChange={(e) => setReviewPeriodDays(e.target.value)}
                style={{ width: 120, padding: 8 }}
              />
            </label>
            <label>
              Safety stock (days)
              <br />
              <input
                type="number"
                min={0}
                value={safetyStockDays}
                onChange={(e) => setSafetyStockDays(e.target.value)}
                style={{ width: 120, padding: 8 }}
              />
            </label>
            <label>
              MOQ
              <br />
              <input
                type="number"
                min={0}
                value={moq}
                onChange={(e) => setMoq(e.target.value)}
                style={{ width: 100, padding: 8 }}
              />
            </label>
            <label>
              Case pack
              <br />
              <input
                type="number"
                min={1}
                value={casePack}
                onChange={(e) => setCasePack(e.target.value)}
                style={{ width: 100, padding: 8 }}
              />
            </label>
          </s-stack>

          {profileType === "APPAREL_SIZE_CURVE" && (
            <label>
              Specialized apparel size curve (optional)
              <br />
              <select
                value={sizeCurveId}
                onChange={(e) => setSizeCurveId(e.target.value)}
                style={{ width: "100%", maxWidth: 360, padding: 8 }}
              >
                <option value="">None</option>
                {curves.map((curve) => (
                  <option key={curve.id} value={curve.id}>
                    {curve.name}
                    {curve.category ? ` (${curve.category})` : ""}
                  </option>
                ))}
              </select>
            </label>
          )}

          <div>
            <s-button onClick={saveProfile}>Confirm &amp; save profile</s-button>
          </div>
        </s-stack>
      </s-section>

      <s-section heading="Saved buying profiles">
        {profiles.length === 0 ? (
          <s-paragraph>No buying profiles saved yet.</s-paragraph>
        ) : (
          <s-stack direction="block" gap="base">
            {profiles.map((p) => (
              <s-box
                key={p.id}
                padding="base"
                borderWidth="base"
                borderRadius="base"
              >
                <s-stack direction="inline" gap="base">
                  <s-heading>{p.name}</s-heading>
                  <s-badge>{p.profileType}</s-badge>
                  {p.matchProductType && (
                    <s-badge tone="info">Group: {p.matchProductType}</s-badge>
                  )}
                  <s-text>
                    {p.demandWindowDays}d window · {p.leadTimeDays}d lead ·{" "}
                    {p.reviewPeriodDays}d review · {p.safetyStockDays}d safety ·
                    MOQ {p.moq} · Pack {p.casePack}
                    {p.sizeCurve ? ` · Curve: ${p.sizeCurve.name}` : ""}
                  </s-text>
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
