# Payment integration

## Phase 5.3 foundation

The server-only repository is `app/lib/payments/payment-store.server.ts`. It persists customer payment obligations, invoice creation attempts, provider payment observations and signature-verified callback events.

The supported purposes are WALLET_DEPOSIT and ORDER_PAYMENT. A wallet deposit has no order relation. An order payment requires a newly created PAYABLE order with matching ownership, USD amount and environment. Existing test orders retain their immutable TEST classification.

Expected USD amounts use positive integer cents with PostgreSQL INTEGER bounds. Provider IDs use strings. Crypto values remain in JSON observations in the representation supplied by the validated provider client. Future settlement verification must perform exact monetary validation before granting value.

## Repository entry points

| Function | Contract |
| --- | --- |
| createPaymentWithAttempt | Takes the customer returned by server authentication and a server-calculated amount. Creates the obligation and initial attempt in one transaction. Reuses an equal idempotent submission and rejects changed fingerprints. |
| preparePaymentAttempt | Locks the owned payment, deduplicates attempt submissions and allocates the next attempt number. Requires a pending obligation and confirmed rejection of all earlier invoice attempts. |
| transitionInvoiceAttempt | Atomically compares the expected creation status and environment before applying a transition. Returns false if another caller already changed the state. Validates invoice USD price and HTTPS URL before recording a created invoice. |
| findCustomerPayment / listCustomerPayments | Scope reads to authenticated customer and environment. List retrieval returns the latest 50 records. Customer projections omit raw provider payloads and request fingerprints. |
| recordProviderPayment | Requires validated server-side observation and matching invoice ID and attempt reference. Inserts or returns the existing provider identity without overwriting a newer observation. |
| recordVerifiedPaymentIpn | Verifies the signature, canonicalizes the JSON and inserts a deduplicated pending event. Unmatched callbacks can be retained before invoice response persistence. |

Customer repository arguments must originate from `requireUser()` and require the CUSTOMER role. Creation additionally checks the persisted user role. Provider persistence functions are trusted server operations. Future routes must enforce their own authentication boundary before calling them. Amounts, environments, customer IDs and provider IDs must be resolved from trusted server data.

## Invoice creation state

The initial attempt is PREPARED. A caller claims it with PREPARED to REQUESTING before dispatching any future provider request. A confirmed response moves REQUESTING to CREATED. A confirmed rejection moves it to REJECTED. Timeouts, network failures, malformed success responses and uncertain server failures move it to UNKNOWN.

A future reconciliation worker may resolve UNKNOWN to CREATED or REJECTED using provider evidence. A timed-out REQUESTING record also needs reconciliation. Rejection must establish that the request created no invoice. A local timeout cannot establish rejection. Existing invoice creation and request-start timestamps are immutable.

The request snapshot stores integer cents, invoice options and the unique attempt reference sent as `order_id`. At dispatch, the invoice service reads the server-configured sandbox endpoint and sends it as `ipn_callback_url`.

The current provider client supports status lookup by payment ID. Lookup by internal reference or invoice ID is unavailable in this client. An uncertain invoice request must await a correlated callback or verified operator/provider reconciliation. A new submission must not silently create a replacement invoice.

## Callbacks and reconciliation

Signature verification authenticates the payload before persistence. The existing verifier and repository share recursive key canonicalization. Event deduplication is scoped by environment and source, so reordered object keys produce the same event. Duplicate delivery returns the existing event with its original received timestamp.

The inbox retains out-of-order observations. Events start PENDING with no provider-record association. Future processing must check the attempt reference, invoice ID, payment ID, environment, expected USD price and received value before linking and settling. The composite foreign key additionally prevents incorrect environment or provider payment ID links.

Payment status, invoice creation status, provider status and provider verification status are separate. A recorded finished callback does not change the obligation's status. Future settlement must serialize on the payment, record its unique financial effect and maintain durable completion history. Supplier fulfillment should claim a funded order independently after payment verification commits.

## Environment configuration

Each record stores SANDBOX or PRODUCTION. Composite foreign keys prevent cross-environment relationships. Provider identifier uniqueness includes environment. Internal references are globally unique.

The API client is server-only and disabled by default. Sandbox reconciliation matches stored records to the sandbox API configuration. The sandbox callback route checks the selected environment and verifies each request with the sandbox signing secret.

## Production preparation

Run `npm run payments:production:check` with synthetic configuration to validate the dedicated API key, IPN signing secret and reserved HTTPS callback path `/api/payments/nowpayments/production/ipn`. The command prints field identifiers and the invoice lock status. It performs no provider requests or database operations. The callback path is reserved for a future receiver.

The payment client refuses production invoice creation even when production credentials and environment settings are supplied. Checkout, callback processing and settlement run in the sandbox environment. Before a future release can enable production, confirm supplier acquisition and tax costs, fee and refund policies, provider recovery by payment reference, and exact settlement values. Add a separately configured production callback, independent settlement tests and a reviewed enablement procedure. Keep the production credentials out of sandbox fixtures.

## Remaining decisions

The business model, fee treatment, partial-payment policy, additional-payment handling, refund accounting and provider-supported recovery of lost invoice responses need review before activation. Wallet ledger entries and supplier purchases are subsequent work. The current live supplier catalog uses provisional listed-price pricing, as described in the README.

## Invoice Creation Service — Phase 5.4

Implemented in `app/lib/payments/invoice-service.server.ts`.

The invoice service connects the payment persistence layer to the NOWPayments API client.

### Responsibilities

- Validate customer ownership.
- Retrieve an existing prepared payment attempt.
- Construct invoices using stored payment amounts.
- Prevent duplicate invoice creation through atomic state transitions.
- Validate and persist invoice responses.
- Return existing invoices for repeated requests.
- Block automatic retries when invoice creation outcomes are uncertain.
- Restrict invoice creation to the sandbox environment.

### Verification

Run `npm.cmd run test:payments:invoice`.

Automated tests cover callback configuration, invoice creation, concurrency, network failures, amount validation, URL validation, environment isolation, customer ownership and completed payments.

### Current limitations

- No wallet accounting.
- No live provider verification yet.
- Production invoice creation and supplier purchasing remain disabled.

## Reconciliation Worker

The reconciliation worker retrieves pending sandbox IPN events from PostgreSQL and processes them using the existing reconciliation service.

It supports bounded batch sizes, cursor-based pagination, environment isolation and individual event failure handling.

The worker does not settle payments or change customer balances.

Run its automated tests using `npm.cmd run test:payments:worker`.

Transient provider lookups retry on subsequent runs. Each callback keeps its attempt count and next eligible lookup in PostgreSQL. A rate limit ends the current scan, and six transient failures move the event to administrator review. Run the bounded command on an operator-managed schedule on the isolated acceptance host. The administrator queue shows pending count and oldest receipt time.

## Manual sandbox checkout and IPN verification

1. Use an isolated UniProxy instance with a migrated test database and a customer account. Route a publicly reachable HTTPS hostname to that instance. Allow NOWPayments to POST directly to `/api/payments/nowpayments/sandbox/ipn`. Use the preview site's hostname for the callback URL. The hosted invoice also uses that origin to return customers to Payment History after they finish or cancel. Payment History shows the status recorded by UniProxy after verification.
2. Set the following in the instance's server environment. For local testing, put the same settings and `DATABASE_URL` in the project `.env` used by the worker command. Use the sandbox API key and matching sandbox IPN signing secret. The callback URL must use HTTPS and the exact route, without credentials, a query string or a fragment. Replace the example hostname with yours.

   ```dotenv
   UNIPROXY_CUSTOMER_MODE=testing
   NOWPAYMENTS_ENABLED=true
   NOWPAYMENTS_ENVIRONMENT=sandbox
   NOWPAYMENTS_SANDBOX_API_KEY=
   NOWPAYMENTS_SANDBOX_IPN_SECRET=
   NOWPAYMENTS_SANDBOX_IPN_CALLBACK_URL=https://sandbox.example.com/api/payments/nowpayments/sandbox/ipn
   UNIPROXY_SANDBOX_CHECKOUT_ENABLED=true
   UNIPROXY_CATALOG_SOURCE=catproxies
   CATPROXIES_API_KEY=
   CATPROXIES_SELLING_PRICE_POLICY=listed-price-provisional
   ```

3. Run `npm.cmd run payments:sandbox:check` from the app working directory. The command reports missing or invalid setting names. Use `npm.cmd run supplier:verify`, the loopback readiness probe and the public unsigned callback probe to check the services themselves. Start or restart the isolated instance. As a customer, start a fresh IPv6 or Datacenter checkout and confirm the price. For Datacenter, allocate the full package across the available countries. Select **Pay in sandbox** and confirm Payment History shows a created invoice at the quoted USD total. Each invoice stores its own callback URL.
4. Complete the hosted invoice only if NOWPayments offers a sandbox simulation for it. The documented sandbox invoice URL may be on `nowpayments.io`, so use the sandbox API test case below if the hosted page asks for a transfer. Verify a successful signed IPN POST and a pending callback in the dry run. Use the reconciliation worker to fetch the provider observation, then the settlement worker to evaluate verified finished payments.

   ```powershell
   npm.cmd run payments:reconcile -- --dry-run
   npm.cmd run payments:reconcile -- --run-sandbox
   npm.cmd run payments:reconcile -- --run-settlement-sandbox
   ```

5. Verify that successful settlement shows **Paid** in Orders and Payments. Run `npm.cmd run fulfillment:worker -- --once` against the same isolated environment. Verify the result in My Proxies and verify an available sandbox credential download with the owning account. If settlement requires review, inspect the worker summary and persisted evidence. New provider lookups preserve numeric amounts as exact decimal strings from the HTTP response. Previously recorded evidence containing numeric payment amounts still requires review with `amount_precision_unconfirmed`.

### Simulate payment by invoice through the sandbox API

When a sandbox-hosted invoice offers no test completion control, the provider documents `POST /v1/invoice-payment` with `case` set to `success`. Use the numeric `iid` from the saved invoice link and a test currency enabled in the sandbox account. Run this once per fresh invoice. If the request times out, inspect the sandbox dashboard before trying again. This exercises the provider's API simulation and signed callback. Report hosted browser completion separately. [NOWPayments sandbox API documentation](https://documenter.getpostman.com/view/7907941/T1LSCRHC?version=latest)

```powershell
$invoiceId = Read-Host 'Numeric iid from the new sandbox invoice URL'
if ($invoiceId -notmatch '^[1-9][0-9]{0,17}$') { throw 'Use a valid sandbox invoice ID.' }
$apiKey = Read-Host 'NOWPayments sandbox API key' -AsSecureString
try {
    $headers = @{ 'x-api-key' = [System.Net.NetworkCredential]::new('', $apiKey).Password }
    $body = @{ iid = [long]$invoiceId; pay_currency = 'btc'; case = 'success' } | ConvertTo-Json -Compress
    Invoke-RestMethod -Uri 'https://api-sandbox.nowpayments.io/v1/invoice-payment' -Method Post `
        -Headers $headers -ContentType 'application/json' -Body $body -TimeoutSec 15 -MaximumRedirection 0 |
        Select-Object payment_id, payment_status
} finally {
    Remove-Variable headers -ErrorAction SilentlyContinue
    $apiKey.Dispose()
}
```

NOWPayments documents the sandbox as available as-is and no longer synchronized with production. Obtain provider confirmation if the hosted invoice or its documented simulation is unavailable. [NOWPayments sandbox environment notice](https://documenter.getpostman.com/view/7907941/T1LSCRHC?version=latest)
