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

Shopify CLI guides you through connecting a development store and opening the embedded app. The current home page is a template demo that can create a sample product; it is not a StockFlow buying workflow.

### Useful commands

| Command | Purpose |
| --- | --- |
| `pnpm dev` | Start local Shopify app development |
| `pnpm build` | Build the app |
| `pnpm start` | Serve the built app |
| `pnpm setup` | Generate Prisma client and apply migrations |
| `pnpm typecheck` | Generate route types and run TypeScript checks |
| `pnpm lint` | Run ESLint |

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

The current Prisma configuration uses SQLite for starter session storage. The planned operational architecture uses PostgreSQL and persistent worker support. Production hosting, database migration, background processing, billing, onboarding, and App Store readiness remain future work.
