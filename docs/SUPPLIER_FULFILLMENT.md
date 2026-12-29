# Supplier fulfillment rehearsal

The worker processes settled sandbox orders with the local simulator. `supplier-purchase.server.ts` provides the durable purchase protocol for rehearsals against a mock gateway. The worker has no purchase transport, and the purchase table accepts only completed sandbox simulations with supplier-backed pricing. Each order has one immutable purchase record, one stable `uniproxy-<order UUID>` request key and an explicitly supplied USD cost ceiling.

1. Prepare the immutable request from the accepted purchase snapshot. Concurrent preparations converge on one row. A changed cost ceiling conflicts with that row.
2. Claim `READY` as `DISPATCHING` and commit before contacting a gateway. Only the winner sends the request.
3. Record a confirmed, correlated supplier reference and cost within the ceiling, or a definitive rejection such as insufficient balance or unavailable stock. A correlated order that is still provisioning or has unverified cost retains its supplier reference under `UNKNOWN`. Once recorded, that reference cannot be changed or assigned to another order.
4. Convert a `DISPATCHING` record older than five minutes to `UNKNOWN` after an interruption. Resolve it through the gateway's lookup using the request key and any stored supplier reference. Absence from an order list alone is insufficient. Both terminal states and `UNKNOWN` block a second purchase request.

Before adding a live transport, confirm the supplier supports a durable correlation key and reliable lookup after a lost response. Confirm the acquisition price, VAT, add-on and other charges, currency, a purchase price ceiling enforced by the gateway, and the mapping for Datacenter and IPv6 delivery. Configure separate least-privilege purchase credentials and require explicit operational activation. The read-only CatProxies catalog credentials serve the existing catalog path.

## Sandbox credential delivery

With `UNIPROXY_PROXY_CREDENTIAL_KEY_ID` and `UNIPROXY_PROXY_CREDENTIAL_KEYS` configured, a newly completed simulated job creates an encrypted credential in its completion transaction. The `.invalid` host is reserved for the simulation. The credential expires after 24 hours. Simulations processed before configuration have no credential bundle.

Supply a different randomly generated 32-byte key for each key ID and encode it as 64 hexadecimal characters in the server-only JSON keyring. Use the same keyring on the worker and web app. Rotate by adding a new key ID and switching the active ID on both processes. Keep the previous key available through expiry of its last bundle. Back up the keyring separately from PostgreSQL and restrict its filesystem access.

The customer download requires a current session, customer ownership and a paid order with completed simulated fulfillment. The server authenticates the encrypted payload against the order ID, key ID and expiration. The attachment is private and uncached. Keep decrypted files private and delete them when finished.
