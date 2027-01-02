import test from "node:test";
import assert from "node:assert/strict";
import {
  parseTotiInvoiceRequest,
  resolveTotiInvoiceItems,
  formatTotiInvoiceDraft
} from "../toti-invoice-draft.mjs";

test("parses Arabic customer name and multiple item quantities", () => {
  const parsed = parseTotiInvoiceRequest("اعملي فاتورة باسم الأستاذ أحمد محمد فيها عدد ١٠ من كتاب العربي للصف الخامس، وعدد 5 من كتاب الرياضيات للصف الخامس");
  assert.equal(parsed.customerName, "أحمد محمد");
  assert.deepEqual(parsed.items, [
    { quantity: 10, productQuery: "العربي للصف الخامس" },
    { quantity: 5, productQuery: "الرياضيات للصف الخامس" }
  ]);
});

test("requires an unambiguous exact product match and checks stock", () => {
  const parsed = parseTotiInvoiceRequest("اعملي فاتورة باسم أحمد فيها عدد 3 من كتاب العربي للصف الخامس");
  const products = [
    { id: 1, Name: "كتاب العربي للصف الخامس", Price: 100, Stock: 8 },
    { id: 2, Name: "كتاب العربي للصف السادس", Price: 105, Stock: 8 }
  ];
  const result = resolveTotiInvoiceItems(parsed, products);
  assert.equal(result.issues.length, 0);
  assert.equal(result.resolved[0].product_id, "1");
  assert.equal(result.resolved[0].line_total, 300);
  const shortStock = resolveTotiInvoiceItems(parsed, [{ ...products[0], Stock: 2 }]);
  assert.equal(shortStock.issues[0].reason, "insufficient_stock");
});

test("does not guess between similar products", () => {
  const parsed = parseTotiInvoiceRequest("اعملي فاتورة باسم أحمد فيها عدد 3 من العربي");
  const result = resolveTotiInvoiceItems(parsed, [
    { id: 1, Name: "كتاب العربي للصف الخامس", Price: 100, Stock: 8 },
    { id: 2, Name: "كتاب العربي للصف السادس", Price: 105, Stock: 8 }
  ]);
  assert.equal(result.issues[0].reason, "ambiguous");
});

test("formats an invoice total without persisting or deducting stock", () => {
  const draft = formatTotiInvoiceDraft("أحمد", [
    { product_name: "كتاب العربي", quantity: 2, unit_price: 100, line_total: 200 },
    { product_name: "كتاب الرياضيات", quantity: 1, unit_price: 150, line_total: 150 }
  ]);
  assert.equal(draft.total, 350);
  assert.equal(draft.quantity, 3);
  assert.match(draft.invoice, /إجمالي عدد الكتب: 3/);
  assert.match(draft.invoice, /فاتورة مبدئية/);
});
