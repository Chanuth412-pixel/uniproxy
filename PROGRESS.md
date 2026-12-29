# UniProxy progress

## Commercial launch preparation

- Added a live customer mode that uses the read-only supplier catalog and excludes preview records, checkout, usage and credential downloads. Production money movement remains locked.
- Added authenticated password changes with session rotation and revocation of other sessions. Added bounded provider-status retries and administrator visibility into the callback queue.
- Extended supplier recovery to retain a correlated order reference while provisioning is uncertain, prevent resubmission, and record definitive stock and balance rejections. The purchase transport remains a rehearsal.
- The two additive migrations applied to both isolated databases. A restore into a separate PostgreSQL database successfully recovered all 14 migrations. Read-only CatProxies verification mapped 94 packages and found stock in six countries. The offline NOWPayments preflight with synthetic settings confirmed the invoice lock.
- All 248 unit and PostgreSQL tests passed, as did ESLint, TypeScript, the optimized build and the built HTTP smoke test. Edge and loopback Caddy verified the fixture payment-to-fulfillment flow, callback replay, credential isolation, password change and session revocation. The optimized server with its default live mode excluded those fixture records and blocked the sandbox callback and credential routes. Both sandbox worker commands also refused live-mode execution. The RDP, its PostgreSQL database and its existing Caddy configuration were untouched.
- The [commercial launch runbook](docs/COMMERCIAL_LAUNCH.md) records the release scope, client and provider decisions, backup and rollback procedures, and activation gate. The CatProxies documentation now describes same-reference replay for purchases. Confirm its account-specific scope and retention, the available cost data and an enforceable spend limit before installing a live adapter. The retail and reseller contracts differ, including renewal recovery and the credential response.

## Client acceptance preparation

- A build staged in temporary mode rendered live IPv6 prices and Datacenter country stock when started in CatProxies mode. The read-only supplier check authenticated, mapped 87 Datacenter and seven IPv6 packages, and found six countries with stock. Seventy-eight packages met the existing price minimum and 16 fell below it. The provisional selling-price policy is unchanged.
- Checkout distinguishes unavailable stock data from sold-out pools. Customers can allocate only in countries with stock, and a stock-check result applies to the allocation that was submitted.
- Sandbox invoices return customers to Payment history. Repeated checkout submissions and Payment history use the same verified payment progress to decide whether an invoice can be reopened. Order history and receipts label sandbox orders and show reported refunds when delivery is suspended. Customer receipts omit supplier pricing details.
- Passed 244 unit and database tests, the built HTTP smoke test, full ESLint, standalone TypeScript and the optimized Next.js build. Prisma reported all 12 migrations applied on both local test databases.
- The Edge journey used an isolated PostgreSQL database and provider fixtures. It covered Datacenter availability, IPv6 checkout, callback replay, reconciliation, settlement, simulated fulfillment, private credential download, refund suspension and customer/admin isolation. It checked public pages and customer dashboard pages at 1440 and 390 pixels in dark and light themes, plus the admin tables at mobile width.
- Loopback Caddy challenged preview requests, forwarded the exact sandbox IPN POST for signature validation, and passed signed fixture callbacks and replays. The RDP and its existing Caddy configuration were left untouched.

### Acceptance and production blockers

- The local environment lacks NOWPayments sandbox API and IPN credentials and a public HTTPS callback. Hosted acceptance needs those settings, a signed provider delivery through the deployed preview authentication, and a payment-to-fulfillment run on the isolated acceptance database. [Sandbox runbook](docs/PAYMENT_INTEGRATION.md#manual-sandbox-checkout-and-ipn-verification)
- Apply the release with the existing Windows service and restricted environment. Verify the read-only catalog on the host, run the loopback readiness probe, and check the public callback from outside the preview network. [Windows upgrade and callback checks](docs/RDP_DEPLOYMENT.md#upgrade-an-existing-acceptance-preview)
- Production invoice creation remains locked. Confirm supplier acquisition cost, VAT, fees and add-on charges, a supplier-enforced spend ceiling, reliable purchase lookup after interruption, and fulfillment and renewal guarantees. Confirm payment requirements and approve the production callback, settlement, refunds, reconciliation schedule and lost-invoice recovery before activation.
- Live proxy usage requires a telemetry source. Sandbox usage displays the recorded traffic allowance.

## Previous milestones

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

Set `ORDER_TEST_DATABASE_URL` and `PAYMENT_TEST_DATABASE_URL` to `uniproxy_order_test` on `127.0.0.1:5433`. Set `SETTLEMENT_TEST_DATABASE_URL` to `uniproxy_settlement_test` on the same local server. Use a disposable database role. All 12 migrations applied cleanly to both isolated databases during acceptance preparation.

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
