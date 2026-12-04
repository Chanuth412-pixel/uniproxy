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

The request snapshot stores integer cents, invoice options and the unique attempt reference intended for provider `order_id`. HTTP callback and return destinations must be added by a future delivery design before enabling invoice dispatch.

The current provider client supports status lookup by payment ID. Lookup by internal reference or invoice ID is unavailable in this client. An uncertain invoice request must await a correlated callback or verified operator/provider reconciliation. A new submission must not silently create a replacement invoice.

## Callbacks and reconciliation

Signature verification authenticates the payload before persistence. The existing verifier and repository share recursive key canonicalization. Event deduplication is scoped by environment and source, so reordered object keys produce the same event. Duplicate delivery returns the existing event with its original received timestamp.

The inbox retains out-of-order observations. Events start PENDING with no provider-record association. Future processing must check the attempt reference, invoice ID, payment ID, environment, expected USD price and received value before linking and settling. The composite foreign key additionally prevents incorrect environment or provider payment ID links.

Payment status, invoice creation status, provider status and provider verification status are separate. A recorded finished callback does not change the obligation's status. Future settlement must serialize on the payment, record its unique financial effect and maintain durable completion history. Supplier fulfillment should claim a funded order independently after payment verification commits.

## Environment configuration

Each record stores SANDBOX or PRODUCTION. Composite foreign keys prevent cross-environment relationships. Provider identifier uniqueness includes environment. Internal references are globally unique.

The existing API client remains server-only and disabled by default. It selects credentials using server environment configuration. Future reconciliation must explicitly match stored environment to the selected client configuration, and future callback handlers must choose an environment-specific secret from server configuration. A caller-supplied payload cannot establish its own environment.

## Remaining decisions

The business model, fee treatment, partial-payment policy, additional-payment handling, refund accounting and provider-supported recovery of lost invoice responses need review before activation. Wallet ledger entries, settlement operations, payment routes, callback endpoints and supplier purchases are subsequent work. The current live supplier catalog uses provisional acquisition pricing, as described in the README.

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

Eight automated tests cover invoice creation, concurrency, network failures, amount validation, URL validation, environment isolation, customer ownership and completed payments.

### Current limitations

- No customer-facing payment endpoint.
- No automatic payment settlement.
- No wallet accounting.
- No live provider verification yet.
- Production invoice creation and supplier purchasing remain disabled.

## Reconciliation Worker

The reconciliation worker retrieves pending sandbox IPN events from PostgreSQL and processes them using the existing reconciliation service.

It supports bounded batch sizes, cursor-based pagination, environment isolation and individual event failure handling.

The worker does not settle payments or change customer balances.

Run its automated tests using `npm.cmd run test:payments:worker`.

Periodic execution, retry scheduling and operational monitoring are not yet implemented.