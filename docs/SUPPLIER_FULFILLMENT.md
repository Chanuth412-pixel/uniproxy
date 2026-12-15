# Supplier fulfillment rehearsal

The worker processes settled sandbox orders with the local simulator. `supplier-purchase.server.ts` provides the durable purchase protocol for rehearsals against a mock gateway. The worker has no purchase transport, and the purchase table accepts only completed sandbox simulations with supplier-backed pricing. Each order has one immutable purchase record, one stable `uniproxy-<order UUID>` request key and an explicitly supplied USD cost ceiling.

1. Prepare the immutable request from the accepted purchase snapshot. Concurrent preparations converge on one row. A changed cost ceiling conflicts with that row.
2. Claim `READY` as `DISPATCHING` and commit before contacting a gateway. Only the winner sends the request.
3. Record a confirmed, correlated supplier reference and cost within the ceiling, or a definitive rejection. Timeouts, invalid results, duplicate supplier references and ambiguous responses leave the outcome `UNKNOWN`.
4. Convert a `DISPATCHING` record older than five minutes to `UNKNOWN` after an interruption. Resolve it through the gateway's lookup by request key using positive evidence. Absence from an order list alone is insufficient. Both terminal states and `UNKNOWN` block a second purchase request.

Before adding a live transport, confirm the supplier supports a durable correlation key and reliable lookup after a lost response. Confirm the acquisition price, VAT, add-on and other charges, currency, a purchase price ceiling enforced by the gateway, and the mapping for Datacenter and IPv6 delivery. Configure separate least-privilege purchase credentials and require explicit operational activation. The read-only CatProxies catalog credentials serve the existing catalog path.
