# Testing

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

Additional source verification commands are available after client generation.

```powershell
npx --no-install prisma validate
npx --no-install tsc --noEmit --incremental false
```

Prisma CLI commands load `prisma.config.ts`, which uses dotenv configuration. Configure the intended database before running them. See [database instructions](DATABASE.md) for migration deployment.
