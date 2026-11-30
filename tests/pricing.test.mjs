import assert from "node:assert/strict";
import test from "node:test";
import { availableProductIds, isProductAvailable } from "../app/lib/catalog/product-availability.ts";
import {
  calculateQuote, eligibleOffers, formatRate, formatTotal, getOfferChoices, priceWithMarkup, selectOffer,
} from "../app/lib/catalog/pricing.ts";

const sellingPrice = (cents) => priceWithMarkup(cents, 12);

test("applies a 12% markup once and rounds to the nearest selling cent", () => {
  assert.equal(sellingPrice(1800), 2016);
  assert.equal(sellingPrice(2125), 2380);
  assert.equal(sellingPrice(95), 106);
  assert.equal(sellingPrice(950 * 1.25), 1330);
});

test("filters using the rounded final price and includes exactly $10", () => {
  const offers = [892, 893, 900].map((cents) => ({ id: String(cents), choices: {}, totalCents: sellingPrice(cents) }));
  assert.equal(offers[0].totalCents, 999);
  assert.deepEqual(eligibleOffers(offers).map(({ id, totalCents }) => [id, totalCents]), [["893", 1000], ["900", 1008]]);
});

test("formats per-unit prices from the marked-up total, including fractional cents", () => {
  assert.equal(formatTotal(sellingPrice(1800)), "$20.16");
  assert.equal(formatRate(sellingPrice(4000), 250), "$0.1792");
  assert.equal(formatRate(sellingPrice(55000), 10000), "$0.0616");
  assert.equal(formatRate(sellingPrice(4500), 7, "day"), "$7.20");
});

test("only Datacenter and IPv6 are available for sale", () => {
  assert.deepEqual(availableProductIds, ["datacenter", "ipv6"]);
  for (const id of ["residential", "unlimited-residential", "isp", "dedicated", "mobile", "constructor", null]) {
    assert.equal(isProductAvailable(id), false);
  }
});

test("filters dependent choices and falls back to a compatible package when a duration changes", () => {
  const monthly = { id: "30.250", choices: { duration: "30", ips: "250" }, totalCents: sellingPrice(900) };
  const weekly = { id: "7.1000", choices: { duration: "7", ips: "1000" }, totalCents: sellingPrice(1100) };
  const variant = {
    groups: [
      { id: "duration", options: [{ id: "7" }, { id: "30" }] },
      { id: "ips", options: [{ id: "100" }, { id: "250" }, { id: "1000" }] },
    ],
    offers: [monthly, weekly],
  };

  assert.deepEqual(getOfferChoices(variant, monthly, 1).map(({ id }) => id), ["250"]);
  assert.equal(selectOffer(variant, monthly, 0, "7"), weekly);
  assert.equal(selectOffer(variant, monthly, 1, "100"), monthly);
});

test("uses eligible datacenter surcharge totals and ignores an unavailable option", () => {
  const variant = { extras: [
    { id: "concurrency", kind: "percentage", amount: 25, minimumIps: 250 },
    { id: "priority", kind: "percentage", amount: 25 },
  ] };
  const percentageTotals = [3700, 4625, 5550].map(sellingPrice);
  const quote = { totalCents: percentageTotals[0], percentageTotals, choices: { ips: "1000" } };
  assert.equal(calculateQuote(quote, variant, { concurrency: 1, priority: 1 }).totalCents, 6216);
  assert.equal(calculateQuote({ ...quote, choices: { ips: "100" } }, variant, { priority: 1, concurrency: 1 }).totalCents, 5180);
});

test("includes ISP carrier fees and the replacement charge for the selected term", () => {
  const variant = { extras: [
    { id: "carrier", kind: "per-ip", amount: sellingPrice(35) },
    { id: "udp", kind: "free", amount: 0 },
    { id: "replacements", kind: "quantity", amount: 0, maximum: 5 },
  ] };
  const offer = { choices: { ips: "10" }, totalCents: sellingPrice(4000), extraFees: { replacements: sellingPrice(110) } };
  assert.equal(calculateQuote(offer, variant, { carrier: 1, udp: 1, replacements: 2 }).totalCents, 5116);
  assert.equal(calculateQuote(offer, variant, { replacements: 6 }).totalCents, 4480);
});
