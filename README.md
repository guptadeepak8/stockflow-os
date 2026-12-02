# StockFlow OS

StockFlow OS is a planned integrated Shopify application for apparel inventory and operations. Its long-term goal is to help apparel businesses manage the inventory lifecycle: deciding what to buy, ordering from factories, receiving goods, calculating landed costs, and understanding inventory profitability.

The product has five connected modules, delivered incrementally:

1. **Buying Intelligence** — demand, size curves, inventory position, and replenishment recommendations. First release.
2. **Purchase Orders** — suppliers, factory orders, MOQ/case-pack rules, and order lifecycle.
3. **Receiving** — partial deliveries, discrepancies, inventory updates, and audit history.
4. **Cost Intelligence** — freight, customs, and landed-cost allocation.
5. **Financial Intelligence** — valuation, ageing, profitability, and accounting exports.

### Prerequisites

- Node.js 22.12 or newer
- pnpm
- Shopify CLI and access to a Shopify development store

### Install and run

```sh
pnpm install
pnpm dev
```

Shopify CLI guides you through connecting a development store and opening the embedded app. The app includes the first-release **Buying Intelligence** workflow (Overview, Recommendations, Style Analysis, Buying Profiles, Size Curves, and Settings), triggered manually from the Overview page.

### Useful commands

| Command | Purpose |
| --- | --- |
| `pnpm dev` | Start local Shopify app development |
| `pnpm build` | Build the app |
| `pnpm start` | Serve the built app |
| `pnpm setup` | Generate Prisma client and apply migrations |
| `pnpm test` | Run deterministic Vitest domain tests |
| `pnpm typecheck` | Generate route types and run TypeScript checks |
| `pnpm lint` | Run ESLint |

## Current implementation vs. planned work

**Implemented (Buying Intelligence v1):**
- PostgreSQL Prisma schema (`Shop`, `Product`, `Variant`, `Location`, `InventorySnapshot`, `Order`, `OrderLineItem`, `RefundLineItem`, `BuyingSettings`, `BuyingProfile`, `SizeCurve`, `ReplenishmentRun`, `Recommendation`, `WebhookEvent`, `SyncJob`).
- Read-only Shopify Admin GraphQL sync (`read_products,read_inventory,read_locations,read_orders`) with retry/backoff, nested connection pagination, Bulk Operations for large catalogs, and deleted/archived product reconciliation.
- Shop-scoped Buying Profiles for mixed catalogs (Shopify category, merchant product type, and variant options) with group confirmation, per-product overrides, and separation of generic reorder settings from apparel size curves.
- Explainable replenishment calculations (`target stock`, `projected stock`, `suggested qty`, `risk level`) that never mutate Shopify inventory or place orders.

**Planned / future work:**
- Persistent background worker for automated `SyncJob` and `WebhookEvent` processing (currently `webhooks.products.update` only logs and syncs run manually from Overview).
- **Purchase Orders**, **Receiving**, **Cost Intelligence**, and **Financial Intelligence** modules.
- Production hosting, billing, onboarding, pilot hardening, and App Store readiness.

## Product and data principles

- Build and validate reliable data before presenting recommendations.
- Treat styles and sellable variants separately; normalize apparel size and colour.
- Isolate each merchant's data and avoid unnecessary customer personal data.
- A refund is not necessarily a physical return; track refund and restocking separately.
- Webhooks are notifications, not a source of truth. Processing must be deduplicated, retryable, and reconcilable.
- Recommendations are explainable proposals; they must not automatically mutate inventory or send purchase orders.
- Keep inventory changes idempotent and auditable.
- Add navigation only for implemented features; do not create empty pages for future modules.

Use the [Shopify AI Toolkit](https://shopify.dev/docs/apps/build/ai-toolkit) for Shopify API and platform work. Verify API versions, scopes, and mutation behavior against official Shopify documentation. See [Shopify app development](https://shopify.dev/docs/apps/build) and [Shopify deployment](https://shopify.dev/docs/apps/launch/deployment).

## Deployment note

The Prisma schema targets PostgreSQL (`DATABASE_URL`). Persistent background workers for scheduled syncs and webhook processing, production hosting, billing, onboarding, and App Store readiness remain future work.
