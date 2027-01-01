This is a [Next.js](https://nextjs.org) project bootstrapped with [`create-next-app`](https://nextjs.org/docs/app/api-reference/cli/create-next-app).

## Getting Started

First, run the development server:

```bash
npm run dev
# or
yarn dev
# or
pnpm dev
# or
bun dev
```

Open [http://localhost:3000](http://localhost:3000) with your browser to see the result.

You can start editing the page by modifying `app/(public)/page.tsx`. The page auto-updates as you edit the file.

This project uses [`next/font`](https://nextjs.org/docs/app/building-your-application/optimizing/fonts) to automatically optimize and load [Geist](https://vercel.com/font), a new font family for Vercel.

## CatProxies customer integration

The server-side supplier integration reads DatacenterP and Ipv6p packages and Datacenter country stock from `https://catproxies.com/api/v1/user`. Customer mode uses CatProxies. On an isolated instance with `UNIPROXY_CUSTOMER_MODE=testing`, `UNIPROXY_CATALOG_SOURCE` selects `temporary` or `catproxies` and defaults to `temporary`. Both catalog modes require validated country stock for Datacenter allocations. CatProxies browsing shows successfully mapped supplier packages and validated country stock, and shows a pricing unavailable state on supplier failures. Listed prices provide provisional customer estimates while acquisition costs are being confirmed. [CatProxies customer API reference](https://catproxies.com/docs/api)

`npm run supplier:verify` uses Node.js 20.12 or later to load the root `.env` file. Set `CATPROXIES_API_KEY` there. The script runs read-only requests and prints aggregate validation results.

Configure `CATPROXIES_API_KEY` for Datacenter country availability in either catalog mode, and also configure `CATPROXIES_SELLING_PRICE_POLICY=listed-price-provisional` when using live catalog mode. The provisional selling-price policy uses the listed customer API package price, applies applicable Datacenter add-ons before the existing 12% markup exactly once, rounds the final selling total to cents, and excludes totals below $10 while including $10 exactly. The live configurator and checkout preview revalidate against a fresh catalog snapshot; changed quotes require customer confirmation. Datacenter country checks use validated current supplier stock and are availability checks only, not reservations.

The account and package responses omit an effective new-purchase cost, VAT, and details on purchase discounts and additional balance charges. For eligible existing orders, the renewal-options endpoint reports VAT for renewals, not new purchases. Do not treat blank or unconfirmed VAT or additional supplier charges as zero, and do not use `CATPROXIES_PURCHASE_VAT_PERCENT` to calculate provisional selling prices. Keep actual supplier acquisition costs unconfirmed and real payments, supplier purchases, renewals, and fulfillment disabled until those costs and charges are confirmed. Dashboard test orders remain temporary-catalog-only, non-payable, and unfulfilled; a live catalog preview cannot create one. [Full customer API reference](https://catproxies.com/docs/api/llms-full.txt)

Live verification observed 69 Datacenter packages with positive bandwidth and 18 packages titled Unlimited with numeric `bandwidth: 0`, across 1-, 7- and 30-day terms. The live mapper requires the Unlimited title and zero-bandwidth value to agree. A supplier `speed: 0` value means no speed cap is provided; it is not interpreted as zero usable speed. The seven observed IPv6 packages have positive bandwidth and no IPv6 Unlimited packages were returned. Live catalogs contain only mapped supplier packages, so temporary IPv6 Unlimited offers are not copied into the live catalog. [Full customer API reference](https://catproxies.com/docs/api/llms-full.txt)

## Payment persistence

Phase 5.3 adds customer-owned payment obligations, invoice attempts, provider payment records and a deduplicated event inbox. PostgreSQL enforces USD integer cents, environment relationships, immutable order classification and payable-order ownership and price matching. Existing orders receive the `TEST` classification by default.

The migration is prepared at `prisma/migrations/20261202000000_add_payment_persistence/migration.sql`. Apply it through `npm run db:migrate` against the intended database, then regenerate the Prisma client with `npm run db:generate` before type checking. The migration includes SQL triggers, checks and a partial unique index that must be retained when changing the schema.

The sandbox flow supports hosted invoices, verified callbacks, settlement and simulated fulfillment. Production uses separate credentials and an explicitly enabled checkout and worker. Follow the [production RDP runbook](docs/RDP_DEPLOYMENT.md#stage-production-payments-with-checkout-disabled) to stage and verify the release with payment processing and checkout disabled.

See [database setup](docs/DATABASE.md), [payment integration](docs/PAYMENT_INTEGRATION.md), [testing](docs/TESTING.md) and [development status](docs/DEVELOPMENT_STATUS.md).

See [supplier fulfillment](docs/SUPPLIER_FULFILLMENT.md) for the purchase rehearsal and credential configuration, and [progress](PROGRESS.md) for the latest verification and resume commands.

See [commercial launch](docs/COMMERCIAL_LAUNCH.md) for live customer mode, launch prerequisites, and the Windows upgrade and rollback procedure.

## Learn More

To learn more about Next.js, take a look at the following resources:

- [Next.js Documentation](https://nextjs.org/docs) - learn about Next.js features and API.
- [Learn Next.js](https://nextjs.org/learn) - an interactive Next.js tutorial.

You can check out [the Next.js GitHub repository](https://github.com/vercel/next.js) - your feedback and contributions are welcome!

## Deploy on Vercel

The easiest way to deploy your Next.js app is to use the [Vercel Platform](https://vercel.com/new?utm_medium=default-template&filter=next.js&utm_source=create-next-app&utm_campaign=create-next-app-readme) from the creators of Next.js.

Check out our [Next.js deployment documentation](https://nextjs.org/docs/app/building-your-application/deploying) for more details.
