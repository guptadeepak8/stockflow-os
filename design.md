# StockFlow OS — Product Development & Launch Plan

## Product vision

StockFlow OS is one integrated Shopify application for apparel inventory and operations. It helps apparel businesses manage the inventory lifecycle: decide what to buy, order from factories, receive goods, calculate true landed costs, and understand inventory profitability.

Build one application, backend, database, and merchant experience. Establish shared foundations early, then implement only the workflows needed for each release. Start with **Apparel Buying Intelligence**.

## Product modules and release order

| Module | Scope | Release |
| --- | --- | --- |
| Buying Intelligence | Demand, size curves, inventory position, replenishment recommendations | First release |
| Purchase Orders | Suppliers, factory orders, MOQ/case packs, expected dates, order lifecycle | Release 2 |
| Receiving | Partial shipments, discrepancies, damaged/missing quantities, inventory commits, audit trail | Release 3 |
| Cost Intelligence | Freight, customs, other charges, configurable landed-cost allocation | Release 4 |
| Financial Intelligence | Valuation, ageing, dead stock, cost variance, exports, margin analysis | Release 5 |

Do not show empty pages for future modules. Avoid AI forecasts, machine learning, supplier portals, automatic PO sending, full accounting integration, and multi-channel support in the initial release.

## Initial customer and validation

The initial target is a hypothesis: a growing Shopify apparel brand with approximately 1,000–5,000 active SKUs. Likely users are founders, operations managers, and inventory managers. Shopify is the first channel; CSV/Excel is a proposed fallback. Validate before treating these assumptions as facts.

Before buying calculations:

1. Interview 10–15 merchants.
2. Collect 3–5 anonymized inventory/order datasets.
3. Review current buying spreadsheets and inventory tools.
4. Validate willingness to pay for improved buying decisions.

The discovery exit criterion is a concrete buying decision that a merchant currently struggles with. Test problems such as uncertainty about sizes to reorder, late stockout discovery, intuition-based buying, accounting for incoming factory orders, and capital tied up in slow-moving sizes.

## Current repository status

The repository is still the Shopify React Router starter scaffold. It includes starter authentication/session wiring, a Prisma `Session` model using SQLite, a sample-product/custom-data demo, and starter webhook routes. The product webhook only logs the event. There are no StockFlow operational models, product/order/inventory sync, background worker, Buying Intelligence calculation, recommendation interface, or module implementation.

The app configuration contains starter scopes and custom data definitions, not a finalized feature permission model. Starter auth and webhook code do not mean production installation, synchronization reliability, tenant isolation, or launch readiness has been validated.

## First customer experience

Design around merchant decisions, not a generic analytics dashboard. A merchant should understand a style and its variants, identify at-risk sizes, inspect demand and inventory inputs, and evaluate a suggested buy.

### Planned first-release screens

1. **Overview:** active SKUs, variants at risk, suggested reorder value, excess stock, incoming stock, and latest sync status.
2. **Buying Recommendations:** variant availability, daily sales, suggested quantity, and an explanation for every recommendation.
3. **Product Buying Analysis:** style, colour, and size performance; distribution; stockout risks; suggested replenishment.
4. **Size Curve Configuration:** create/edit curves, save by category, compare historical demand with configured allocation.
5. **Settings:** lead times, safety-stock days, review period, locations, demand windows, recommendation exclusions.

Build screens only when their supporting data and behavior exist. Include useful loading, empty, success, error, and sync states. Follow Shopify embedded app conventions and Polaris components, with accessible labels, readable contrast, and responsive admin layouts.

## Data foundation

Buying Intelligence depends on accurate, normalized data:

| Shopify data | Purpose |
| --- | --- |
| Products and variants | Identify styles and sellable size/colour combinations |
| Inventory levels and locations | Understand stock by location |
| Orders and line items | Calculate sales velocity |
| Refunds and restocking events | Separate refunded quantities from returned stock |
| Inventory adjustments | Explain stock changes |
| Incoming purchase orders | Avoid duplicate reorder recommendations |

Use Shopify Admin GraphQL for initial import and ongoing sync. Evaluate Bulk Operations for large histories. Use webhooks to signal changes, then process asynchronously. Webhooks are notifications, not the database: handle duplicates, delays, retries, and periodic reconciliation.

Expected first operational schema concepts: shops, sessions, products, variants, locations, inventory snapshots, orders, order line items, daily sales aggregates, refund line items, sync jobs, webhook-event deduplication, buying rules, size curves, replenishment runs, and recommendations. Scope every merchant-owned row by `shop_id`.

Avoid collecting personal data when quantities are sufficient. A refund does not prove a physical return. Model sales, refunds, and restocking separately; do not restore stock based only on a refund.

## Buying Intelligence calculations

Start with transparent, deterministic logic, not AI/ML forecasts. Distinguish a style from its sellable variants. Normalize size and colour while preserving Shopify identities and original merchant values.

Calculate variant velocity over multiple windows (for example 14, 28, and 56 days):

```text
daily velocity = net units sold / days in window
```

Track inventory by location. Initial calculation model:

```text
projected stock = available stock + open incoming stock
target stock = daily demand × (lead time + review period + safety days)
reorder quantity = max(0, target stock − projected stock)
```

Do not subtract committed stock twice if it is already excluded from the selected available quantity. Apply MOQ, case-pack multiples, size curves, open orders, and supplier lead times after the base need. Curves must be configurable; different product categories/styles may have different distributions.

Every recommendation is a proposal, not an automatic inventory mutation. Explain risk, demand window, projected stock, incoming orders, lead-time/safety assumptions, size allocation, MOQ, and case-pack effects. Persist enough inputs and outputs to reproduce and evaluate each calculation.

## Technical architecture direction

Use a modular monolith: one deployable embedded app with clear boundaries for Buying, Purchasing, Receiving, Costing, and Finance.

| Area | Proposed direction |
| --- | --- |
| App | Shopify CLI, React Router, TypeScript, App Bridge, Polaris/web components |
| Backend | React Router loaders/actions, Shopify Admin GraphQL, verified webhooks |
| Database | PostgreSQL and Prisma migrations |
| Processing | Persistent PostgreSQL job table and worker for sync, retries, reconciliation |
| Infrastructure | Shopify Partner/Dev Dashboard, development store, hosting with persistent worker support |

This is the target, not the current setup: the checkout presently uses SQLite for sessions and has no operational schema or worker. Migrate deliberately as the foundation is built.

Architecture rules:

1. Scope every merchant's records by `shop_id` and test tenant isolation.
2. Each module owns its domain logic and exposes explicit service interfaces.
3. Shopify sync is retryable, deduplicated, resumable, and reconcilable.
4. Inventory writes are idempotent; important inventory/receiving events are auditable.
5. Do not calculate recommendations from unverified live API responses.
6. Keep historical calculation inputs/results for reproducibility.
7. Shopify owns Shopify inventory quantities; StockFlow owns POs, suppliers, receiving history, demand calculations, and recommendations. Reconcile the records.
8. Avoid microservices and Redis/Kafka initially.

Never promise literal undo after a successful inventory mutation. Use a compensating adjustment with a new audit record. Verify the current Shopify API version and mutation/idempotency requirements before implementing inventory writes.

## Delivery roadmap

The 8–12 week estimate assumes a solo developer, customer discovery, and representative Shopify data. It is a planning estimate, not a guarantee.

1. **Week 1 — Discovery and foundation:** interviews, app setup, auth, dev store, PostgreSQL direction.
2. **Week 2 — Data ingestion:** catalogue, variants, inventory, orders, webhooks, validation, normalization.
3. **Week 3 — Buying engine:** velocity, inventory position, lead times, size curves, reorder calculations.
4. **Week 4 — Buying interface:** overview, recommendations, analysis, configuration.
5. **Weeks 5–6 — Pilot hardening:** merchant data, accuracy, edge cases, security, reliability; first paid pilot target.
6. **Weeks 7–8 — Purchasing:** suppliers, POs, factory documents, order lifecycle.
7. **Weeks 9–10 — Receiving:** partial receipts, discrepancies, previews, inventory commits.
8. **Weeks 11–12 — Launch preparation:** billing, onboarding, support, docs, App Store readiness.

Cost Intelligence and Financial Intelligence are subsequent releases, not first-12-week commitments.

## Testing and safety

Build deterministic test datasets early. Cover duplicate events, cancelled/refunded orders, refunds without restocking, concurrent sales during receiving, zero/sparse sales, missing/inconsistent sizes, MOQ/case-pack rounding, tenant isolation, receiving retries, API timeouts/rate limits, and uninstall/session lifecycle.

Example: 2 units/day × (10-day lead time + 7-day review period + 3 safety days) gives target stock of 40. With projected stock of 15, the base reorder need is 25 before MOQ and case-pack rules.

## Launch and monetization hypotheses

Make Buying useful by itself; do not wait for five modules before piloting. Experimental price hypotheses are Buying at $29/month, Operations (Buying + Purchasing + Receiving) at $79/month, and Complete at $149/month as modules become available. Validate prices with customers. Centrally control entitlements such as `buying.enabled`, `purchasing.enabled`, `receiving.enabled`, `costing.enabled`, and `finance.enabled`. Prioritize learning and retention in pilots; add Shopify subscription billing after the paid offer is validated.

Hosting, PostgreSQL, workers, email, and distribution may create ongoing costs. Development stores are not a production hosting plan.

## Shopify development instructions

- Use the [Shopify AI Toolkit](https://shopify.dev/docs/apps/build/ai-toolkit) for Shopify API and platform work. If unavailable, install it in the agent host per Shopify instructions; do not add it to this repository.
- Verify scopes, API version, Bulk Operations limits, webhook behavior, mutation semantics, and capabilities against current official Shopify documentation.
- Do not assume Shopify purchase-order APIs cover StockFlow's supplier workflow.
- Read `README.md` for current checkout setup and commands.
