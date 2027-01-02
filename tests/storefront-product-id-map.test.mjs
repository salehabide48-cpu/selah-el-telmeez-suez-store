import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const products = JSON.parse(readFileSync(new URL("../data/products.json", import.meta.url), "utf8"));
const appSource = readFileSync(new URL("../app.js", import.meta.url), "utf8");
assert.match(appSource, /const \{ costPrice: _privateCostPrice, cost: _legacyPrivateCost, \.\.\.customerSafeCachedProduct \} = cachedProduct;\s*return \{\s*\.\.\.customerSafeCachedProduct,\s*\.\.\.product\s*\}/,
  "Canonical catalog fields must override stale cached fields without retaining private costs");
const expectedIds = new Map([
  ["ابتدائي|عربي|الأول", 19], ["ابتدائي|عربي|الثاني", 8],
  ["ابتدائي|عربي|الثالث", 30], ["ابتدائي|عربي|الرابع", 12],
  ["ابتدائي|عربي|الخامس", 9], ["ابتدائي|عربي|السادس", 13],
  ["ابتدائي|رياضيات|الأول", 2], ["ابتدائي|رياضيات|الثاني", 1],
  ["ابتدائي|رياضيات|الثالث", 21], ["ابتدائي|رياضيات|الرابع", 3],
  ["ابتدائي|رياضيات|الخامس", 22], ["ابتدائي|رياضيات|السادس", 4],
  ["ابتدائي|إنجليزي|الأول", 20], ["ابتدائي|إنجليزي|الثاني", 11],
  ["ابتدائي|إنجليزي|الثالث", 5], ["ابتدائي|إنجليزي|الرابع", 25],
  ["ابتدائي|إنجليزي|الخامس", 16], ["ابتدائي|إنجليزي|السادس", 17],
  ["ابتدائي|علوم|الرابع", 26], ["ابتدائي|علوم|الخامس", 15],
  ["ابتدائي|علوم|السادس", 32], ["ابتدائي|دراسات|الرابع", 29],
  ["ابتدائي|دراسات|الخامس", 6], ["ابتدائي|دراسات|السادس", 14],
  ["إعدادي|عربي|الأول", 31], ["إعدادي|عربي|الثاني", 24],
  ["إعدادي|عربي|الثالث", 18], ["إعدادي|رياضيات|الأول", 28],
  ["إعدادي|رياضيات|الثاني", 10], ["إعدادي|رياضيات|الثالث", 23],
  ["إعدادي|دراسات|الأول", 27], ["إعدادي|دراسات|الثاني", 7],
  ["إعدادي|دراسات|الثالث", 33]
]);

assert.equal(products.length, expectedIds.size, "Catalog product count changed unexpectedly");
const seenIds = new Set();
for (const product of products) {
  const key = [product.stage, product.subject, product.grade].join("|");
  assert.equal(expectedIds.has(key), true, `Unexpected catalog item: ${key}`);
  assert.equal(product.id, expectedIds.get(key), `Wrong Supabase ID for ${key}`);
  assert.equal(seenIds.has(product.id), false, `Duplicate product ID: ${product.id}`);
  seenIds.add(product.id);
  const expectedRate = product.subject === "إنجليزي" && product.stage === "ابتدائي" ? 0.30
    : product.stage === "إعدادي" ? 0.24 : 0.215;
  const expectedPrice = Math.round(product.originalPrice * (1 - expectedRate) * 100) / 100;
  assert.equal(product.discountRate, expectedRate, `Wrong discount rate for ${key}`);
  assert.equal(product.price, expectedPrice, `Wrong displayed price for ${key}`);
  assert.equal(product.customerPrice, expectedPrice, `Wrong checkout price for ${key}`);
}
console.log(`Validated ${products.length} storefront product IDs and sale prices against the approved catalog rules.`);
