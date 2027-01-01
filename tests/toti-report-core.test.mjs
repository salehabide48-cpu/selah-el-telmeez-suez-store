import assert from "node:assert/strict";
import { getCairoDayBounds, summarizeOrders, summarizeInventory, summarizeDebts } from "../toti-report-core.mjs";

const bounds = getCairoDayBounds(new Date("2027-01-01T12:00:00.000Z"));
assert.equal(bounds.date, "2027-01-01");
assert.equal(bounds.start, "2026-12-31T22:00:00.000Z");
assert.equal(bounds.end, "2027-01-01T22:00:00.000Z");

const orders = summarizeOrders([
  { status: "pending_approval", total: "100", book_quantity: 2 },
  { status: "postponed", total: 50, book_quantity: 1 },
  { status: "delivered", total: 250, total_quantity: 5 },
  { status: "cancelled", total: 40, book_quantity: 1 },
  { status: "rejected", total: 60, book_quantity: 2 },
]);
assert.deepEqual(
  { count: orders.count, pending: orders.pending, postponed: orders.postponed, delivered: orders.delivered, cancelled: orders.cancelled, rejected: orders.rejected, value: orders.value, cancelledValue: orders.cancelledValue, deliveredValue: orders.deliveredValue, copies: orders.copies, cancelledCopies: orders.cancelledCopies, deliveredCopies: orders.deliveredCopies },
  { count: 5, pending: 1, postponed: 1, delivered: 1, cancelled: 1, rejected: 1, value: 400, cancelledValue: 100, deliveredValue: 250, copies: 8, cancelledCopies: 3, deliveredCopies: 5 },
);

const inventory = summarizeInventory([
  { id: 1, Stock: 0, education: "ابتدائي" },
  { id: 2, Stock: 5, education: "ابتدائي" },
  { id: 3, Stock: 12, education: "إعدادي" },
], [
  { product_id: 1, threshold: 0 },
  { product_id: 2, threshold: 3 },
  { product_id: 3, threshold: 15 },
]);
assert.equal(inventory.titles, 3);
assert.equal(inventory.units, 17);
assert.equal(inventory.lowStockTitles, 2);
assert.equal(inventory.emptyTitles, 1);
assert.deepEqual(inventory.byEducation["ابتدائي"], { titles: 2, units: 5 });

const debts = summarizeDebts([
  { teacher_id: "a", amount: 100, paid_amount: 25, status: "open" },
  { teacher_id: "a", amount: 50, paid_amount: 50, status: "open" },
  { teacher_id: "b", amount: 200, paid_amount: 0, status: "settled" },
  { teacher_id: "c", amount: 70, paid_amount: 20, status: "open" },
  { teacher_id: "inactive", amount: 500, paid_amount: 0, status: "open" },
  { teacher_id: "placeholder", amount: 800, paid_amount: 0, status: "open" },
], [
  { id: "a", is_active: true, is_placeholder: false },
  { id: "b", is_active: true, is_placeholder: false },
  { id: "c", is_active: true, is_placeholder: false },
  { id: "inactive", is_active: false, is_placeholder: false },
  { id: "placeholder", is_active: true, is_placeholder: true },
]);
assert.deepEqual(debts, { entries: 2, teachers: 2, remaining: 125 });
console.log("Toti daily report core tests passed.");
