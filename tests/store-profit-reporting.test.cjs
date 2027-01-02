const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");

const source = fs.readFileSync("admin.js", "utf8");
const start = source.indexOf("function salePrice(");
const end = source.indexOf("\nfunction renderStats(", start);
assert.notEqual(start, -1, "costPrice helper must exist");
assert.notEqual(end, -1, "profit summary must precede renderStats");

const sandbox = { Map, Number, Array };
vm.runInNewContext(
  source.slice(start, end) +
    "\nglobalThis.buildStoreProfitSummary = buildStoreProfitSummary;",
  sandbox
);

const costs = new Map([[1, 60], [2, 80]]);
const summary = sandbox.buildStoreProfitSummary(
  [
    { id: 1, stock: 10, originalPrice: 100, customerPrice: 79, costPrice: 60 },
    { id: 2, stock: 5, originalPrice: 200, customerPrice: 152, costPrice: 80 }
  ],
  [
    { status: "delivered", items: [
      { item_type: "book", product_id: "1", quantity: 2, unit_price: 79 },
      { item_type: "coupon", product_id: "2", quantity: 1, unit_price: 25 }
    ] }
  ],
  costs
);
assert.equal(summary.inventoryCost, 1000);
assert.equal(summary.coverSale, 2000);
assert.equal(summary.inventorySale, 1550);
assert.equal(summary.expectedProfit, 550);
assert.equal(summary.expectedMarginPercent, 550 / 1550 * 100);
assert.equal(summary.deliveredRevenue, 158);
assert.equal(summary.deliveredCost, 120);
assert.equal(summary.deliveredProfit, 38);

const incomplete = sandbox.buildStoreProfitSummary(
  [{ id: 3, stock: 4, originalPrice: 100, customerPrice: 79, costPrice: 0 }],
  [],
  new Map([[3, 0]])
);
assert.equal(incomplete.inventoryCost, 0, "show only the recorded cost subtotal when a cost is missing");
assert.equal(incomplete.inventoryCostComplete, false);
assert.equal(incomplete.expectedProfit, null);
assert.equal(incomplete.missingInventoryCosts, 1);

const approvedMarginSummary = sandbox.buildStoreProfitSummary(
  [
    { id: 1, stock: 10, originalPrice: 185, customerPrice: 146.15, costPrice: null },
    { id: 2, stock: 5, originalPrice: 175, customerPrice: 138.25, costPrice: null }
  ],
  [],
  new Map(),
  { 1: { marginPerCopy: 1.16 }, 2: { marginPerCopy: 5.60 } }
);
assert.equal(approvedMarginSummary.expectedProfit, 39.6, "expected profit must use approved per-copy margins multiplied by stock");
assert.equal(approvedMarginSummary.expectedMarginQuantity, 15);
assert.equal(approvedMarginSummary.inventoryCost, 2113.15, "purchase cost must use discounted sale price minus the approved per-copy margin");
assert.equal(approvedMarginSummary.inventoryCostComplete, true, "approved margins provide a complete report-only purchase cost");
assert.equal(approvedMarginSummary.missingInventoryCosts, 0);

const missingApprovedMargin = sandbox.buildStoreProfitSummary(
  [{ id: 99, stock: 3, originalPrice: 100, customerPrice: 79, costPrice: null }],
  [],
  new Map(),
  { 1: { marginPerCopy: 1.16 } }
);
assert.equal(missingApprovedMargin.expectedProfit, null, "do not claim a complete expected profit when a stocked book lacks an approved margin");
assert.equal(missingApprovedMargin.missingExpectedProfitProducts, 1);

const outlier = sandbox.buildStoreProfitSummary(
  [{ id: 4, stock: 10, originalPrice: 200, customerPrice: 152, costPrice: 15 }],
  [],
  new Map([[4, 15]])
);
assert.equal(outlier.unusualInventoryMargins, 1, "implausibly high margin should be flagged for review");
assert.equal(outlier.expectedProfit, null, "outlier supplier cost must not be used in a final expected-profit total");

process.stdout.write("Store profit reporting tests passed.\n");
