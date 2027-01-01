# Commercial launch

## Release scope

The live customer mode supports account registration, login, password changes, current catalog browsing and quotes, and customer-scoped order and payment history. The public catalog still uses provisional prices from the CatProxies User API. Approval of the selling basis and supported products is required before collecting payments. Live checkout clearly reports that payments are unavailable.

Use `UNIPROXY_CUSTOMER_MODE=testing` only on an isolated acceptance instance. All other settings, including the old `preview` value and an unset value, select live customer mode. Testing mode supports NOWPayments sandbox checkout, signed callbacks, reconciliation, simulated fulfillment and private credential downloads. Live customer history selects production records. Administrators retain access to the sandbox operations queue for diagnosis.

## Configuration

Set these values in the existing restricted app `.env` for a commerce-disabled live release. Confirm the WinSW process has the same effective settings. The live catalog still requires its server-side supplier credential and provisional listed-price policy. Keep catalog credentials and any future purchasing credentials separate. Confirm permitted key scopes with the supplier because a User API key can spend the supplier balance. [CatProxies User API](https://catproxies.com/docs/api)

```dotenv
UNIPROXY_CUSTOMER_MODE=live
UNIPROXY_CATALOG_SOURCE=catproxies
UNIPROXY_SANDBOX_CHECKOUT_ENABLED=false
NOWPAYMENTS_ENABLED=false
CATPROXIES_SELLING_PRICE_POLICY=listed-price-provisional
```

Keep `DATABASE_URL`, `CATPROXIES_API_KEY`, `AUTH_CLIENT_IP_HEADER`, `AUTH_TRUSTED_PROXY_KEY` and any credential keyring server-side. Verify the app listens on loopback and Caddy overwrites the trusted IP and proxy-key headers. Keep the readiness route private. Verify TLS, admin account ownership, current backup retention, and an operator mailbox before exposing a live release.

## Client and provider decisions

| Area | Required before activation |
| --- | --- |
| Supply | Confirm the contracted CatProxies API and account, enabled Datacenter and IPv6 packages, resale permission, landed acquisition cost and currency, VAT, add-on and renewal prices, and acceptable spend limits enforced at purchase. The retail and reseller contracts use different catalog, credential and renewal endpoints. [Reseller API](https://catproxies.com/docs) |
| Purchase recovery | Confirm the reference uniqueness scope and retention, read-only lookup or the exact same-reference replay contract, how a charged and pending order is resolved, and what proves the balance was refunded. The rehearsal preserves the provider order reference and rejects an unrelated result. Confirm a fulfillment deadline and the customer remedy for a funded order when stock or supplier balance runs out. |
| Payment | Confirm the NOWPayments merchant account, permitted currencies and networks, fee payer, minimum payment, exchange-rate policy, settlement amounts, and handling of partial, duplicate, late and refunded payments. Confirm how operators recover a lost hosted invoice response. Implement and qualify the separate production checkout, receiver and settlement path after these decisions. [NOWPayments API](https://nowpayments.zendesk.com/hc/en-us/articles/21345824322717-API-and-endpoint-description) |
| Billing and service | Approve merchant identity, invoice numbering and tax rules, refund and dispute policy, terms, privacy and acceptable-use requirements. Approve renewal behavior, timing and customer consent, proxy credential formats and rotation, usage metrics, and the billing history retention policy. Existing order records and hosted invoice status do not issue tax invoices. |
| Account and support | Choose an authenticated email delivery provider and domain for verification and recovery. Confirm the support mailbox, escalation owner, response targets, and administrator MFA or access-gateway requirements. Account recovery currently routes to support. |
| Operations | Assign payment, supplier and escalation owners, retention targets, and monitoring thresholds. Agree on alert response and the maintenance window. Rehearse restore and the hosted provider sandbox before production approval. |

## Controlled Windows upgrade and rollback

Follow the [existing-service upgrade](RDP_DEPLOYMENT.md#upgrade-an-existing-acceptance-preview). Keep the installed Caddyfile, preview site, PostgreSQL database and other sites in place. Record the current app revision and migration status, stage a release without secrets, and retain the previous application files and build before replacing either. Stop only UniProxy services during replacement. Run `pg_dump` with the existing restricted database user and use `pg_restore --list` to verify the archive. Rehearse the restore into a separate database and verify its schema and representative records before the launch window. Maintain restricted, encrypted off-host backups and store credential keys separately.

Run `db:migrate` against the intended database after the backup. The purchase-recovery and callback-retry migrations add data and constraints without deleting orders, payments or credentials. After starting `UniProxyApp`, run `Test-Preview.ps1`, check the hosted storefront and sign-in, and verify the existing websites. Leave the simulated fulfillment service stopped on the live host. On the isolated acceptance host, verify the exact signed callback path through preview authentication and the complete [sandbox flow](PAYMENT_INTEGRATION.md#manual-sandbox-checkout-and-ipn-verification).

If an upgrade fails, stop only the UniProxy services, restore the previous app and build, and restart `UniProxyApp` with its original environment and permissions. Leave compatible additive columns installed. Restoring a database snapshot over a database with newer transactions can lose financial history. Escalate any database rollback, reconcile post-backup transactions, and validate a separate recovered copy before switching databases.

## Preflight and operating checks

These commands are safe with the corresponding read-only or offline configuration. The final command checks the shape of proposed payment settings and reports that invoice creation is locked. It works with synthetic credentials.

```powershell
npm.cmd run supplier:verify
npm.cmd run payments:reconcile -- --dry-run
npm.cmd run payments:production:check
```

Check `/admin` for uncertain invoice attempts, the age of the oldest pending callback, and purchase or fulfillment reviews. On the isolated preview, rerun the bounded reconciliation command on a schedule that meets the accepted provider limits. Six transient lookup failures move a callback to review. Investigate provider authentication errors and repeated worker failures from restricted service logs. Monitor database readiness, service errors, backups, and supplier balance and fulfillment with alerts delivered to the assigned operators. Keep payment payloads, credentials and buyer details out of general logs.

There is no payment activation command for this release. Release approval must include the production receiver and settlement implementation, tested supplier purchasing and renewal recovery, a delivery check with the chosen account, a restore rehearsal, and authorization for the first controlled real transaction. Changing `.env` alone cannot enable production invoices or supplier purchases.

The dashboard offers payment submission only in customer testing mode. The invoice service only loads `SANDBOX` attempts, and the NOWPayments transport rejects production `POST` requests before calling the provider. The production IPN endpoint is reserved, and reconciliation, settlement and fulfillment workers process sandbox records only. The supplier purchase integration is a simulator and the catalog client performs reads.

For the separately reviewed production release, provision the approved merchant account's `NOWPAYMENTS_PRODUCTION_API_KEY` and matching `NOWPAYMENTS_PRODUCTION_IPN_SECRET`. Set `NOWPAYMENTS_PRODUCTION_IPN_CALLBACK_URL` to the merchant hostname and exact `/api/payments/nowpayments/production/ipn` path once that receiver exists. Put the values in the restricted service environment. The activation release will use `NOWPAYMENTS_ENVIRONMENT=production` after verifying a signed delivery through the public HTTPS edge, provider-status reconciliation and settlement against the approved policies. Keep `NOWPAYMENTS_ENABLED=false` on the customer-facing deployment pending that approval.
