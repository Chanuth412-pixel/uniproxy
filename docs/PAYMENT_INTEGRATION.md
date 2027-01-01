# NOWPayments integration

UniProxy uses hosted invoices for authenticated IPv6 and Datacenter order payments. The server freezes the confirmed USD quote in integer cents, checks fresh supplier pricing and checks Datacenter stock before creating a payable order. One order has one payment obligation. A repeated submission with the same checkout key uses the existing order and invoice attempt. An atomic claim prevents concurrent invoice creation for the same attempt. Payment History can reopen an existing pending invoice while checkout is enabled.

## Production configuration

| Setting | Value or purpose |
| --- | --- |
| `NOWPAYMENTS_PRODUCTION_API_KEY` | Dedicated production API key scoped to the approved NOWPayments account. |
| `NOWPAYMENTS_PRODUCTION_IPN_SECRET` | Matching production callback signing secret. Use separate credentials in sandbox and production. |
| `NOWPAYMENTS_PRODUCTION_IPN_CALLBACK_URL` | `https://<public-production-host>/api/payments/nowpayments/production/ipn`. Use the exact HTTPS path on port 443. |
| `NOWPAYMENTS_REQUEST_TIMEOUT_MS` | Optional request deadline. Defaults to `10000` milliseconds. |
| `UNIPROXY_CUSTOMER_MODE` | Set explicitly to `live` on the production host. |
| `NOWPAYMENTS_ENVIRONMENT` | Set to `production` on the production host. |
| `NOWPAYMENTS_ENABLED` | Keep `false` while staging. `true` enables production IPN reception and worker processing with valid production configuration. |
| `UNIPROXY_PRODUCTION_CHECKOUT_ENABLED` | Keep `false` until approved. `true` allows production invoices to be created and reopened when production processing is enabled. |
| `UNIPROXY_SANDBOX_CHECKOUT_ENABLED` | Keep `false` on the live host. |

The host also needs the existing restricted `DATABASE_URL`, server-side `CATPROXIES_API_KEY`, `UNIPROXY_CATALOG_SOURCE=catproxies`, `CATPROXIES_SELLING_PRICE_POLICY=listed-price-provisional`, and `PROXY_MARKUP_PERCENT=12` for the current checkout. Keep `AUTH_CLIENT_IP_HEADER=x-real-ip` and `AUTH_TRUSTED_PROXY_KEY` aligned with the deployed Caddy configuration. Qualify the selling basis before accepting funds. The integration uses the hosted invoice and individual payment-status endpoints with the API key. No merchant login password, bearer token or payout key is needed in UniProxy. Configure the settlement destination or custody setup in the merchant dashboard. [NOWPayments API](https://nowpayments.zendesk.com/hc/en-us/articles/21345824322717-API-and-endpoint-description)

`npm.cmd run payments:production:check` reports configuration problems by environment variable name and both production enablement states. It performs no provider or database requests. Test DNS, TLS and routing separately.

## Verification and settlement

- An IPN must pass the bounded request parser and the NOWPayments HMAC-SHA512 signature check before PostgreSQL accepts it. The callback is deduplicated by environment and canonical payload. A valid callback queues work. The browser return URL opens Payment History and has no settlement authority. [NOWPayments IPN guide](https://nowpayments.zendesk.com/hc/en-us/articles/21395546303389-IPN-and-how-to-setup)
- The worker obtains authoritative payment details using the matching environment's API key. It matches the provider payment ID, invoice ID, attempt reference, currency and exact USD quote. Before recording settlement, it checks fresh provider evidence again and requires a single `finished` payment with a positive, exact crypto amount in the payment currency. Partial, under, over, related and additional payments go to review. Disable NOWPayments automatic wrong-asset processing for this policy and confirm the account's fee and minimum-payment settings. [NOWPayments API integration guide](https://nowpayments.io/blog/nowpayments-api-explained-customize-your-payment-gateway)
- The PostgreSQL transaction locks the production payment, records settlement evidence and marks the associated order paid. Duplicate deliveries and subsequent deposits cannot mark the order paid twice. A confirmed refund of the settled provider payment records a delivery suspension and creates a review. Production settlement records receipt for the order. Supplier purchases, credential delivery, refunds and movement of funds from NOWPayments require separate operations.
- Sandbox settlement queues simulated fulfillment. Production paid orders with no recorded delivery appear on the live administrator page. Keep checkout closed until the owner approves how those orders will be fulfilled or refunded.

## Failure recovery

- Invoice requests advance from `PREPARED` to `REQUESTING` before dispatch. A validated response becomes `CREATED`. Failures known to precede dispatch become `REJECTED`. Timeouts, ambiguous provider responses and interrupted requests are held as `UNKNOWN`. A worker moves requests that have remained in `REQUESTING` for five minutes to `UNKNOWN`. Timeouts never authorize a replacement invoice.
- NOWPayments returns `pay_currency` as `null`, or omits it, when the customer chooses the currency on the hosted page. Both forms are accepted unless the request fixed a currency, in which case the response must confirm it. The invoice ID, trusted HTTPS invoice link, USD currency and exact price are always required.
- A rejected invoice response stores `invalid_response_<reason>` in `PaymentAttempt.lastErrorCode`, and `/admin` shows it under **Unconfirmed invoice attempts**. Reasons are `json_invalid`, `body_invalid`, `http_<status>` for an unexpected 2xx status, `invoice_url_untrusted`, or a field name (`id`, `invoice_url`, `price_amount`, `price_currency`, `pay_currency`) followed by `_missing`, `_invalid` or `_mismatch`. The codes contain no provider content. Attempts recorded by earlier releases show only `invalid_response`.
- A matching signed callback or an operator-queued lookup can recover an unknown production invoice if NOWPayments returns a payment ID, the saved attempt reference, invoice ID and expected USD price. The recovered attempt records the invoice ID. If the original response was lost, its checkout link remains unavailable. When there is no provider payment ID, use the merchant dashboard or NOWPayments support to locate the invoice by the saved attempt reference. Leave it under review until the provider can establish the outcome.
- Provider timeouts, network failures, upstream server errors, rate limits and missing payment lookups use persisted, bounded retries. The worker pauses the current scan on rate limiting and sends an event to review after six transient failures. An operator lookup can retry settlement evidence that exhausted transient retries. Configuration and database failures remain pending for operator intervention and a later worker pass.
- For missed IPNs, match the merchant Dashboard Payments entry to the stored invoice and attempt reference. On the authorized host, queue the numeric NOWPayments **payment ID** with `npm.cmd run payments:reconcile -- --recover-production <payment-id>`. The command persists a lookup job. The payment worker independently verifies the provider's result and applies the standard settlement rules. Compare `/admin` and the merchant dashboard on the agreed schedule, including when a payment has no callback. [NOWPayments payment history](https://nowpayments.io/help/dashboard/how-to-view-past-payments-and-purchases)

Use `npm.cmd run payments:reconcile -- --dry-run-production` to inspect queue counts without querying NOWPayments or updating records. For exact staging and authorized operation commands, see the [production RDP runbook](RDP_DEPLOYMENT.md#stage-production-payments-with-checkout-disabled).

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
