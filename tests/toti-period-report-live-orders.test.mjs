import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { buildStorePeriodReport } from "../toti-reporting.mjs";

const orders = [
  { status: "delivered", total: "1292.00", book_quantity: 10, created_at: "2027-01-01T15:04:09.942Z", delivered_at: "2027-01-01T15:05:49.483Z" },
  { status: "delivered", total: "2736.00", book_quantity: 20, created_at: "2027-01-01T15:00:50.980Z", delivered_at: "2027-01-01T15:05:52.804Z" },
  { status: "delivered", total: "5320.00", book_quantity: 40, created_at: "2027-01-01T14:59:41.599Z", delivered_at: "2027-01-01T15:05:57.095Z" },
  { status: "delivered", total: "16644.00", book_quantity: 105, created_at: "2027-01-01T14:58:17.095Z", delivered_at: "2027-01-01T15:05:59.844Z" },
  { status: "delivered", total: "3154.00", book_quantity: 20, created_at: "2027-01-01T14:52:14.800Z", delivered_at: "2027-01-01T15:06:02.388Z" }
];
const report = buildStorePeriodReport(orders, "day", new Date("2027-01-01T20:00:00.000Z"));
assert.equal(report.orders_created, 5);
assert.equal(report.delivered_orders, 5);
assert.equal(report.delivered_value, 29146);
assert.equal(report.delivered_copies, 195);

const source = readFileSync(new URL("../toti-admin.js", import.meta.url), "utf8");
const handler = source.slice(source.indexOf("const periodMatch"), source.indexOf("if(/(مخزون", source.indexOf("const periodMatch")));
assert.match(handler, /from\("store_orders"\)/);
assert.match(handler, /\.limit\(5000\)/);
assert.doesNotMatch(handler, /fetchAllTotiRows/);
console.log("Toti daily report regression passed: 5 delivered invoices, EGP 29,146, 195 copies.");
