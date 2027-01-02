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


test("understands natural invoice requests addressed to a teacher", () => {
  const parsed = parseTotiInvoiceRequest("محتاج أعمل فاتورة للمدرس محمد علي فيها عدد ٢ من كتاب العربي للصف الخامس، و٣ من كتاب الرياضيات للصف الخامس");
  assert.equal(parsed.customerName, "محمد علي");
  assert.deepEqual(parsed.items, [
    { quantity: 2, productQuery: "العربي للصف الخامس" },
    { quantity: 3, productQuery: "الرياضيات للصف الخامس" }
  ]);
});

test("asks for missing invoice details instead of sending the request to Gemini", () => {
  const parsed = parseTotiInvoiceRequest("عايز أعمل فاتورة");
  assert.equal(typeof parsed.error, "string");
  assert.match(parsed.error, /اسم العميل/);
});

test("supports a multi-turn invoice conversation", () => {
  const first = parseTotiInvoiceRequest("اعملي فاتورة");
  assert.equal(first.needs, "customer");
  const second = parseTotiInvoiceRequest("الأستاذ أحمد محمد", { stage: "customer" });
  assert.equal(second.needs, "items");
  assert.equal(second.customerName, "أحمد محمد");
  const third = parseTotiInvoiceRequest("عدد 2 من كتاب العربي للصف الخامس و3 من كتاب الرياضيات للصف الخامس", {
    stage: "items",
    customerName: second.customerName
  });
  assert.equal(third.customerName, "أحمد محمد");
  assert.deepEqual(third.items, [
    { quantity: 2, productQuery: "العربي للصف الخامس" },
    { quantity: 3, productQuery: "الرياضيات للصف الخامس" }
  ]);
});

test("accepts a customer-first invoice request using common Egyptian phrasing", () => {
  const parsed = parseTotiInvoiceRequest("ممكن تجهزي فاتورة باسم الأستاذة أمل محسن، عدد 4 من كتاب العربي للصف الرابع");
  assert.equal(parsed.customerName, "أمل محسن");
  assert.deepEqual(parsed.items, [
    { quantity: 4, productQuery: "العربي للصف الرابع" }
  ]);
});

test("parses compact requests without an explicit فيها connector", () => {
  const parsed = parseTotiInvoiceRequest("اعملي فاتورة باسم أحمد محمد 2 عربي و3 رياضيات");
  assert.equal(parsed.customerName, "أحمد محمد");
  assert.deepEqual(parsed.items, [
    { quantity: 2, productQuery: "عربي" },
    { quantity: 3, productQuery: "رياضيات" }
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
