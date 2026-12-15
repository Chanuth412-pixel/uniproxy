# UniProxy progress

Branch `feat/order-fulfillment`. Starting commit `83797d2`. Existing uncommitted work includes the simulated supplier, snapshot policy, worker, two result migrations and payable-order tests.

## Database baseline

- Ran `prisma migrate deploy` against `uniproxy_order_test` on `127.0.0.1:5433`. Prisma reported nine migrations and no pending work. Regenerated Prisma Client 7.10.1.
- Initial verification passed 27 rollback-only settlement checks and the concurrent settlement check on its separate `uniproxy_settlement_test` database. The order database cases passed. The pricing suite passed all seven cases with its native Node runner.
- The checkout authentication test now supplies its temporary catalog fixture explicitly. Settlement database tests use `PAYMENT_TEST_DATABASE_URL` for rollback-only checks and `SETTLEMENT_TEST_DATABASE_URL` for committed concurrency fixtures.

## Simulated fulfillment

- Commit `c0c3fd6`. The full baseline and TypeScript verification passed, including native pricing tests and both isolated databases.
- The worker claims jobs with PostgreSQL `FOR UPDATE SKIP LOCKED` and records the result in the same transaction. PostgreSQL releases the claim on rollback or disconnect. Invalid purchase snapshots move to `REVIEW_REQUIRED`. Terminal results and the original purchase snapshot are immutable.
- Settlement and simulated fulfillment tests exercise verified sandbox settlement, atomic enqueue, a forced worker rollback, a lost PostgreSQL connection, concurrent workers and review of a malformed snapshot. The committed concurrency fixture remains in the isolated settlement database because settled payment records are immutable.

## Worker CLI

- Added `npm run fulfillment:worker` with read-only queue count, bounded `--once` mode and continuous `--watch` mode. Watch mode finishes its current transaction before disconnecting and backs off after database failures.
- Verified dry-run and one-batch execution against `uniproxy_order_test`, plus rejection of conflicting modes and out-of-range limits. Targeted ESLint and TypeScript checks passed.

## Resume

1. Point `ORDER_TEST_DATABASE_URL` and `PAYMENT_TEST_DATABASE_URL` at `uniproxy_order_test` on `127.0.0.1:5433`. Point `SETTLEMENT_TEST_DATABASE_URL` at `uniproxy_settlement_test` on the same server. Use credentials for the disposable local databases.
2. Run `npm run test:auth`, `npm run test:orders:db`, `npm run test:orders:payable` and `npm run test:payments:settlement:db`. Run `npm run test:pricing` with Node's native TypeScript support.
3. Finish simulated fulfillment verification, add the worker CLI and background loop, then prepare supplier tracking, encrypted delivery, dashboards, production payment readiness and Windows Server deployment assets. Keep provider operations mocked during verification.
