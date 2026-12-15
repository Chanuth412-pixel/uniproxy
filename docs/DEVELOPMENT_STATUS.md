# Development status

See [current branch progress](../PROGRESS.md) for implementation and verification after Phase 5.3.

## Phase 5.3

Payment persistence source, a PostgreSQL migration, repository functions and automated tests are prepared. The schema includes Payment, PaymentAttempt, ProviderPayment and PaymentEvent, with environment-aware relationships and integer USD cents.

Order mode defaults to TEST and is immutable. Database triggers protect payment ownership, accepted order amounts and test-order exclusion. Repository creation is transactional and idempotent. Invoice attempts have atomic transitions and an explicit UNKNOWN outcome. Verified callbacks enter a deduplicated event inbox for later reconciliation.

The requested database and payment integration documents were absent when this phase began. They have been created alongside testing documentation.

## Verification status

Source inspection was performed. Tests, type checking, lint, builds, migrations and Prisma client generation have not been executed for this phase. The checked-in migration must be applied and the client regenerated before application type checking. Verification commands are listed in [testing](TESTING.md) and [database setup](DATABASE.md).

## Subsequent work

Future phases need invoice delivery, environment-bound provider access, reconciliation processing, settlement effects and independent supplier fulfillment. Wallet accounting depends on the final business model. Replacement of an already-created invoice needs a reconciled closure state before extending the current attempt retry rule.

Real payment activation also requires the existing supplier acquisition-cost questions to be resolved. The storefront and buyer checkout continue to expose the existing preview and test-order flows.
