const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");

const adminSource = fs.readFileSync("admin.js", "utf8");
const start = adminSource.indexOf("async function fetchAllSupabaseRows(");
const end = adminSource.indexOf("\nfunction renderRemoteOrders(", start);
assert.notEqual(start, -1, "fetchAllSupabaseRows must exist in admin.js");
assert.notEqual(end, -1, "renderRemoteOrders must follow the finance helpers");

const sandbox = {};
vm.runInNewContext(
  adminSource.slice(start, end) +
    "\nglobalThis.fetchAllSupabaseRows = fetchAllSupabaseRows;" +
    "\nglobalThis.buildOrderOutstandingMap = buildOrderOutstandingMap;" +
    "\nglobalThis.getOrderOutstandingAmount = getOrderOutstandingAmount;",
  sandbox
);

async function testPagination() {
  const rows = [1, 2, 3, 4, 5];
  const requestedRanges = [];
  const query = {
    async range(from, to) {
      requestedRanges.push([from, to]);
      return { data: rows.slice(from, to + 1), error: null };
    }
  };

  const result = await sandbox.fetchAllSupabaseRows(query, 2);
  assert.equal(JSON.stringify(result), JSON.stringify(rows));
  assert.deepEqual(requestedRanges, [[0, 1], [2, 3], [4, 5]]);
}

async function testPaginationError() {
  const expected = new Error("database page failed");
  const query = { async range() { return { data: null, error: expected }; } };
  await assert.rejects(sandbox.fetchAllSupabaseRows(query, 2), error => error === expected);
}

function testInvoiceOutstandingBalances() {
  const orders = [
    { id: "cash", total: 100, cash_received_total: 20 },
    { id: "electronic", total: 200, cash_received_total: 0 },
    { id: "unpaid", total: 75, cash_received_total: 0 }
  ];
  // Shape returned by store_payment_receipt_order_totals(): the database
  // aggregates all confirmed electronic collections and completed refunds.
  const receiptTotals = [
    { order_id: "cash", electronic_collections: 0, refunds: 10 },
    { order_id: "electronic", electronic_collections: 50, refunds: 20 }
  ];

  const balances = sandbox.buildOrderOutstandingMap(orders, receiptTotals);
  assert.equal(balances.get("cash"), 90, "cash refund must reduce the net amount paid");
  assert.equal(balances.get("electronic"), 170, "pending claims and COD ledger rows must not be counted as electronic receipts");
  assert.equal(balances.get("unpaid"), 75);
  const cashOrder = orders[0];
  assert.equal(
    sandbox.getOrderOutstandingAmount(cashOrder, balances),
    90,
    "cash receipt prompt must include refunded cash in the outstanding balance"
  );
}

(async () => {
  await testPagination();
  await testPaginationError();
  testInvoiceOutstandingBalances();
  process.stdout.write("Finance ledger UI helper tests passed.\\n");
})().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
