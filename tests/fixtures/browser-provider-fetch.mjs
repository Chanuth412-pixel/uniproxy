// Loaded by test child processes only. All provider traffic stays on loopback.
const fixture = new URL(process.env.UNIPROXY_BROWSER_PROVIDER_ORIGIN);
if (fixture.protocol !== "http:" || fixture.hostname !== "127.0.0.1" || !fixture.port) {
  throw new Error("Browser provider fixture must use an explicit loopback port");
}

const nativeFetch = globalThis.fetch;
globalThis.fetch = (input, options) => {
  const url = new URL(input instanceof Request ? input.url : input);
  if (url.protocol === "http:" && url.hostname === "127.0.0.1") return nativeFetch(input, options);
  if (url.origin !== "https://api-sandbox.nowpayments.io" && url.origin !== "https://catproxies.com") {
    throw new Error("Unexpected external request in browser test");
  }
  const target = new URL(url.pathname + url.search, fixture.origin);
  return nativeFetch(input instanceof Request ? new Request(target, input) : target, options);
};
