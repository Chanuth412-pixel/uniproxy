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

- Commit `395dff0`.
- Added `npm run fulfillment:worker` with read-only queue count, bounded `--once` mode and continuous `--watch` mode. Watch mode finishes its current transaction before disconnecting and backs off after database failures.
- Verified dry-run and one-batch execution against `uniproxy_order_test`, plus rejection of conflicting modes and out-of-range limits. Targeted ESLint and TypeScript checks passed.

## Supplier purchase tracking

- Commit `4acb81f`.
- Added durable sandbox rehearsal records with immutable requests and cost ceilings, one stable request key per order, a committed dispatch claim and read-only reconciliation for unknown outcomes.
- Applied the supplier migration to both local test databases. All 29 settlement database tests and TypeScript passed. The mocked gateway test checks duplicate dispatch, an interrupted claim, wrong correlation, a price over the ceiling and valid recovery.
- Live transport remains blocked on confirmed acquisition costs, spend caps and reliable reconciliation by request key. See `docs/SUPPLIER_FULFILLMENT.md`.

## Encrypted credential delivery

- Commit `b4a6fb8`.
- Added the credential migration to both isolated databases. The simulated worker writes a 24-hour `.invalid` credential atomically when an AES-256-GCM keyring is configured. A customer-only route decrypts it on demand and returns a private attachment. Prior simulations have no credential bundle.
- TypeScript and all 30 targeted tests passed. Coverage includes atomic rollback of credential writes, owner-only delivery, encrypted storage, key rotation, expiration, authentication of expiration metadata, cross-origin blocking and private response headers.

## Dashboards

- Commit `012c9e1`.
- Added fulfillment status, private download actions, sandbox traffic allowances and an admin queue with filters, payment review counters and supplier rehearsal state. Customer and admin queries use separate, minimal projections. Sandbox usage has no live telemetry.
- Dashboard TypeScript, targeted ESLint and the optimized Next.js build passed. The built HTTP smoke test passed with local customer and administrator sessions, owner-scoped order receipts, the proxy page and the disabled callback.

## Production payment preparation

- Commit `1af88c2`.
- Added an offline preflight for environment-specific credentials and callback configuration. Added a transport guard that rejects production invoice creation before any POST. Existing sandbox checkout, callback and settlement isolation remains in force.
- All 28 targeted mocked payment, invoice and callback tests passed. The full non-preview suites passed 242 tests, including native pricing and both local test databases.
- The production receiver and settlement workflow require confirmed costs, operational approval, a provider recovery process and independent verification before activation.

## Reliability and preview verification

- Commit `9b5edf2`.
- Added a PostgreSQL connection deadline and a loopback readiness endpoint that checks the credential schema. Simulated Datacenter purchases validate allowed add-ons and the high-concurrency IP minimum.
- Added `npm run test:preview:http`. The HTTP smoke test passes against the optimized build with synthetic customer and admin sessions. It uses an ephemeral loopback port, the isolated order database, disabled payments and the temporary catalog. It removes its own fixtures.
- Verified all 242 unit and database tests, full ESLint, Next.js production build and the HTTP smoke test. The fulfillment dry-run and offline production preflight also passed with isolated inputs.

## Windows Server deployment preparation

- Commit `012980d`.
- Added a Manual-mode WinSW service for simulated fulfillment, a staging script and a loopback readiness probe. The Caddy template blocks the readiness endpoint from public traffic. The runbook covers isolated rehearsal, service permissions, monitoring and rollback coordination.
- Locally parsed the PowerShell and XML files. Verified staging and refusal to overwrite an existing service configuration. Verified the readiness probe with both ready and unavailable loopback responses. Caddy validation and WinSW installation require the target binaries and an isolated Windows Server rehearsal environment.

## Remaining work and blockers

- Live supplier purchasing requires confirmed acquisition costs and fees, a supplier-enforced price ceiling, and durable provider correlation and lookup. The branch prepares the protocol using simulations and a mock gateway.
- Production checkout and settlement require a production callback receiver, a validated settlement and refund policy, and independent verification. Production invoice creation is locked in code.
- Proxy telemetry requires a live service data source. The sandbox dashboard displays the accepted allowance.
- Windows Server service installation and Caddy validation remain pending for a separate authorized rehearsal. Changes are local to this branch.

## Resume

Set `ORDER_TEST_DATABASE_URL` and `PAYMENT_TEST_DATABASE_URL` to `uniproxy_order_test` on `127.0.0.1:5433`. Set `SETTLEMENT_TEST_DATABASE_URL` to `uniproxy_settlement_test` on the same local server. Use the disposable database role. Both databases were verified up to date with 11 migrations.

```powershell
$env:DATABASE_URL = $env:SETTLEMENT_TEST_DATABASE_URL
npm.cmd run db:migrate
$env:DATABASE_URL = $env:ORDER_TEST_DATABASE_URL
npm.cmd run db:migrate
npm.cmd run db:generate
npm.cmd run test:orders:db
npm.cmd run test:orders:payable
npm.cmd run test:payments:settlement:db
npm.cmd run test:pricing
$env:UNIPROXY_CATALOG_SOURCE = 'temporary'
$env:NOWPAYMENTS_ENABLED = 'false'
$env:UNIPROXY_SANDBOX_CHECKOUT_ENABLED = 'false'
$env:NEXT_TELEMETRY_DISABLED = '1'
npm.cmd run build
npm.cmd run test:preview:http
npm.cmd run fulfillment:worker -- --dry-run
```

For the next integration milestone, review `docs/SUPPLIER_FULFILLMENT.md` to resolve supplier correlation and cost prerequisites. Keep external calls mocked during verification. For the isolated Windows rehearsal, follow `docs/RDP_DEPLOYMENT.md` and run `deploy/windows/Test-Preview.ps1` after launching the staged build.
