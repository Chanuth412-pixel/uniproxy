# Database

UniProxy uses PostgreSQL through Prisma and `@prisma/adapter-pg`. Runtime database access is server-only. `prisma.config.ts` reads `DATABASE_URL` for CLI operations and loads dotenv configuration. Repository tests use their dedicated test database environment variables directly.

## Phase 5.3 migration

`prisma/migrations/20261202000000_add_payment_persistence/migration.sql` follows the existing transaction-wrapped migration convention. It adds payment enums and four tables, and extends orders with `mode` and `paymentEnvironment`.

Every existing order receives `mode = TEST`. TEST remains the default, requires the existing TEST lifecycle status, has no payment environment and cannot have a supplier order ID. PAYABLE orders require an explicit environment and a non-TEST lifecycle status. `AWAITING_PAYMENT` is available for future order creation.

Order classification, customer, accepted selling price, currency and payment environment are immutable. The payment insertion trigger requires a CUSTOMER account. An order payment must reference a PAYABLE order with the same customer, environment, expected cents and currency. These guards also cover direct SQL writes and serialize validation with row locks. The current test-order creation action continues to use the TEST defaults.

## Payment tables

| Table | Relationships and guarantees |
| --- | --- |
| Payment | Owned by User. Optional unique Order relation. One obligation per order. Positive PostgreSQL INTEGER cents and USD currency. Customer/environment/idempotency key uniqueness. Immutable request identity and completion timestamp once set. |
| PaymentAttempt | Many attempts per Payment. Composite foreign key binds payment and environment. Unique attempt number and idempotency key within the payment. Unique invoice ID within an environment. Immutable request snapshot and reference. |
| ProviderPayment | Many provider records per attempt. Composite foreign key binds attempt and environment. Provider IDs are strings and unique within an environment. Separate provider and verification statuses. |
| PaymentEvent | Durable IPN or reconciliation evidence. Environment/source/canonical payload hash uniqueness. Optional composite link checks the provider record's environment and payment ID. Evidence and original receipt timestamps are immutable. |

Foreign keys use restrictive deletes for financial relationships. Application repositories expose no financial deletion operation. Database tests remove only their generated fixtures in reverse relationship order.

`PaymentAttempt_one_unresolved_invoice` permits only one attempt whose creation status differs from REJECTED per payment. This prevents concurrent replacement invoices while an outcome is unknown or an invoice exists. Preparing another attempt is currently supported after confirmed rejection. Retrying an expired, already-created invoice requires a future explicit reconciliation and closure design.

The migration's checks, triggers and partial index are maintained in SQL. Prisma schema edits alone do not reproduce these protections. Review future migration SQL to preserve them. Updates to completion timestamps are write-once, while reconciliation timestamps can advance.

## Applying and verifying

Point `DATABASE_URL` at the intended database. Review and back up that database before deployment. Apply the checked-in migrations and generate the local Prisma client.

```powershell
npm run db:migrate
npm run db:generate
```

For automated database verification, use disposable PostgreSQL databases. Set `DATABASE_URL` to each target when preparing it. The regular order and payment suites insert and remove their own fixtures.

The current settlement suite uses two isolated databases on `127.0.0.1:5433`. Apply the full migration chain once to `uniproxy_order_test` and once to `uniproxy_settlement_test`, using `DATABASE_URL` for the target each time. Point `PAYMENT_TEST_DATABASE_URL` and `ORDER_TEST_DATABASE_URL` at the first and `SETTLEMENT_TEST_DATABASE_URL` at the second. The concurrent settlement case retains a committed fixture in `uniproxy_settlement_test` because settlement records are durable.

```powershell
npm run db:migrate
npm run db:generate
npm run test:payments:db
npm run test:orders:db
```

The Phase 5.3 migration and Prisma generation were prepared for operator execution. See the verification status in [development status](DEVELOPMENT_STATUS.md).
