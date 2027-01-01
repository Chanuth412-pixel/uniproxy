# Testing

The production payment regression uses a disposable PostgreSQL database at `127.0.0.1:5433/uniproxy_production_test`. Apply all migrations there, set `PRODUCTION_PAYMENT_TEST_DATABASE_URL` to its connection URL, and run `npm.cmd run test:payments:production:db`. The test uses synthetic credentials, replaces all provider HTTP traffic, and checks concurrent checkout, signed callback deduplication, settlement, late payments, refund suspension, retry backoff and recovery of a lost invoice response. Use a disposable database because successful settlement records are protected by database triggers.

The project uses Node's test runner and tsx. `tests/tsconfig.orders.json` maps the server-only marker to Next.js's empty server implementation for isolated tests.

## Payment persistence

`tests/payment-store.test.mjs` covers invalid input, integer-cent boundaries, signature rejection, exact invoice amount comparison, transition validation and customer-scoped queries without a database.

`tests/payment-store.db.test.mjs` exercises PostgreSQL constraints and repository transactions. Coverage includes concurrent idempotent submissions, conflicting retries, transaction rollback, ownership, TEST protection, immutable order classification, payable amount matching, atomic attempt claims, uncertain outcomes, multiple provider records, callback deduplication, out-of-order observations, and environment isolation.

The database suite requires `PAYMENT_TEST_DATABASE_URL`. It uses generated customer records and removes its fixtures. Use a disposable database with all migrations applied. The suite neither loads dotenv configuration nor calls a provider API. The existing order database suite uses `ORDER_TEST_DATABASE_URL`.

Generate the Prisma client after schema changes, then run these commands in a configured environment.

```powershell
npm run db:generate
npm run test:payments
npm run test:payments:persistence
npm run test:payments:db
npm run test:orders
npm run test:orders:db
```

The existing payment client tests mock HTTP responses. The persistence tests use only local database operations and synthetic signed payloads.

## Simulated fulfillment

Set `PAYMENT_TEST_DATABASE_URL` and `ORDER_TEST_DATABASE_URL` to `uniproxy_order_test` and `SETTLEMENT_TEST_DATABASE_URL` to `uniproxy_settlement_test`. These settlement tests enforce `127.0.0.1:5433`. Apply all migrations to both databases and run `npm run test:payments:settlement:db`. The concurrency test commits a settlement fixture in the isolated settlement database. Other settlement cases roll back their fixtures.

With `DATABASE_URL` set to an isolated test database, use `npm run fulfillment:worker` to count queued jobs, `npm run fulfillment:worker -- --once --batch-size=20` to run one batch, or `npm run fulfillment:worker -- --watch` to process the queue continuously. The worker only runs the local simulator. It finishes the current transaction on shutdown, and reports aggregate counts. A terminated connection releases any uncommitted claim.

## Built preview smoke test

Run `npm run build` with payments disabled, then `npm run test:preview:http` with `ORDER_TEST_DATABASE_URL` set to the migrated local order database. The test starts the build in testing mode on an ephemeral loopback port and uses temporary PostgreSQL customer and admin sessions. It checks readiness, customer receipt ownership, admin authorization, the proxy page, the credential response headers and the disabled payment callback. The test deletes its own fixtures and stops the preview.

Run `npm.cmd run test:preview:browser` against the same build and database settings. The test requires Microsoft Edge by default and creates an isolated database for a checkout with provider fixtures. It also starts a customer-facing instance against that database with the original RDP settings and both payment flags disabled. It checks every dashboard route, catalog and account pages, order history and receipt isolation, and credential access while the simulated credentials are still valid. To verify callback routing through Basic Auth, set `UNIPROXY_TEST_CADDY` to the path of a local Caddy executable. The test starts a separate loopback Caddy process and checks its preview challenge, signature rejection and signed callback replay before reconciliation and simulated fulfillment.

The browser journey also changes a customer's password, checks that the old password and another session can no longer sign in, and opens a separate optimized server with live defaults against the same test database. The live checks verify that preview records, actions and credential downloads are excluded even when the database contains preview transactions.

Additional source verification commands are available after client generation.

```powershell
npx --no-install prisma validate
npx --no-install tsc --noEmit --incremental false
```

Prisma CLI commands load `prisma.config.ts`, which uses dotenv configuration. Configure the intended database before running them. See [database instructions](DATABASE.md) for migration deployment.
