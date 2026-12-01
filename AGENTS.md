# StockFlow OS: agent instructions

## Product

StockFlow OS is one integrated Shopify application for apparel inventory and operations. Its long-term purpose is to help apparel businesses manage the inventory lifecycle: deciding what to buy, ordering from factories, receiving goods, calculating costs, and understanding inventory profitability.

Build the shared foundation early, but ship workflows incrementally. The first module is **Apparel Buying Intelligence**. The five connected modules are:

1. **Buying Intelligence** — demand, size curves, replenishment.
2. **Purchase Orders** — suppliers, factory orders, MOQ and case packs.
3. **Receiving** — partial deliveries, discrepancies, and inventory commits.
4. **Cost Intelligence** — freight, customs, and landed costs.
5. **Financial Intelligence** — inventory valuation, profitability, and accounting exports.

These are parts of one app and merchant experience. Do not create separate apps or show empty pages for future modules. See `design.md` for the complete product and launch plan.

## Initial customer and discovery

The current customer hypothesis is a growing Shopify apparel brand with about 1,000–5,000 active SKUs. Likely users are founders, operations managers, and inventory managers. Shopify is the first data source; CSV/Excel is a proposed fallback. These assumptions require validation. Before buying calculations, interview 10–15 merchants, collect 3–5 anonymized inventory/order datasets, review their buying spreadsheets and tools, and validate willingness to pay. Exit discovery only when a real buying decision they struggle with is clear.

## Current project status

This checkout is still the Shopify React Router starter scaffold. It contains starter authentication/session wiring, a Prisma `Session` model using SQLite, a sample-product/custom-data demo, and starter webhook routes. The product webhook only logs events. There are no StockFlow modules, operational data models, product/order/inventory synchronization, background workers, buying calculations, recommendation screens, or domain tests yet. Do not describe starter wiring as a verified production-ready foundation.

## Product and data rules

- Establish reliable apparel data before building buying calculations or a dashboard.
- Distinguish a style from its sellable variants. Normalize size and colour while preserving Shopify IDs and original values.
- Shopify is authoritative for Shopify inventory quantities. StockFlow will own supplier workflows, purchase orders, receiving history, demand calculations, and recommendations; reconcile the two systems.
- Scope every merchant-owned record by shop and enforce tenant isolation. Avoid unnecessary customer personal data.
- A refund does not prove a physical return. Track sales, refunds, and restocking as separate events.
- Webhooks are notifications, not the database. Processing must be deduplicated, retryable, resumable, and periodically reconciled.
- Recommendations must be explainable and reproducible. Persist relevant inputs and calculation history.
- A recommendation must not automatically mutate Shopify inventory or send a factory order.
- Make inventory writes idempotent and auditable. Do not promise literal undo after an external mutation; use a compensating adjustment and a new audit record.

## Architecture direction

Use a modular monolith: one app, backend, database, and merchant experience with explicit boundaries for Buying, Purchasing, Receiving, Costing, and Finance. The proposed target is React Router, TypeScript, Shopify Admin GraphQL, Prisma, PostgreSQL, and persistent database-backed jobs with a worker. The current checkout only uses SQLite for sessions and has no operational schema or worker. Treat PostgreSQL and background processing as planned work, not current implementation.

Architecture rules:

1. Enforce shop isolation in every query and test.
2. Keep each module's domain logic behind explicit service interfaces.
3. Make Shopify sync deduplicated, retryable, resumable, and reconcilable.
4. Make external inventory writes idempotent and auditable.
5. Do not calculate recommendations from an unverified live API response.
6. Store historical calculation inputs/results for reproducibility.
7. Avoid microservices, Redis/Kafka, AI/ML forecasts, supplier portals, and full accounting integrations in the initial release.

## Buying Intelligence baseline

Start with transparent calculations, not machine learning. Calculate variant sales velocity over multiple windows (for example 14, 28, and 56 days), inventory position by location, configurable lead time/review period/safety stock, and size curves. Apply MOQ, case-pack multiples, open orders, and supplier lead times. Explain every recommendation, including at-risk variants, projected stock, demand window, size allocation, and incoming-order impact.

```text
target stock = daily demand × (lead time + review period + safety days)
projected stock = available stock + open incoming stock
reorder quantity = max(0, target stock − projected stock)
```

Do not double-subtract committed stock if the selected available quantity already excludes it. Recommendations are proposals; never mutate inventory as a calculation side effect. Cover zero/sparse sales, missing sizes, MOQ/case-pack rounding, and concurrent stock changes with deterministic tests.

## Delivery sequence

1. Discovery and foundation: validate the customer/problem and establish the app/database direction.
2. Reliable Shopify data ingestion: catalogue, variants, locations, inventory, orders, normalization, webhook deduplication, retries, and reconciliation.
3. Buying engine: velocity, inventory position, lead times, size curves, constraints, explainable recommendations.
4. Buying experience: overview, recommendations, style analysis, and settings. Show only implemented features.
5. Pilot hardening against merchant datasets, edge cases, security, and operational reliability.
6. Later releases: Purchase Orders, Receiving, Cost Intelligence, then Financial Intelligence.

The proposed 8–12 week schedule is an estimate, not a guarantee. Cost and Financial Intelligence are beyond the first 12 weeks. The first engineering priority after discovery is reliable product/variant synchronization; do not skip the data foundation for a polished dashboard.

## Testing and development guidance

Test duplicate events, cancelled/refunded orders, refund without restocking, concurrent inventory changes, zero/sparse sales, size-curve gaps, MOQ/case-pack rounding, tenant isolation, receive retries, API timeouts/rate limits, and uninstall/session lifecycle. Use deterministic datasets so calculations can be reproduced.

- Read `README.md` for setup and commands and `design.md` for the full product plan.
- Use the [Shopify AI Toolkit](https://shopify.dev/docs/apps/build/ai-toolkit) for all Shopify API and platform work. If unavailable, install it in the agent host per Shopify instructions; do not add it to this repository.
- Verify scopes, API versions, webhook behavior, mutation requirements, and capabilities against current official Shopify documentation.
- Do not assume Shopify purchase-order APIs meet StockFlow's supplier workflow needs.
- Preserve secure authentication and webhook verification. Request only scopes needed by implemented features.
- Keep credentials and store-specific configuration out of source control.
