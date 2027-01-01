import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { buildDailyPriorities } from "../toti-task-priorities.mjs";

const report = buildDailyPriorities({
  generatedAt: "2027-01-01T12:00:00.000Z",
  pendingApprovalOrders: 2,
  approvedWaitingDeliveryOrders: 3,
  pendingReceiptReviews: 1,
  dueDebtReminders: 4,
  lowStockBooks: 6,
  emptyStockBooks: 2,
});
assert.equal(report.tasks.length, 6);
assert.equal(report.totalItems, 18);
assert.equal(report.tasks[0].key, "pending-orders");
assert.equal(report.tasks[1].key, "out-of-stock");
assert.equal(report.tasks.find(task => task.key === "debt-reminders").count, 4);
assert.match(report.tasks.find(task => task.key === "debt-reminders").description, /لا يتم إرسال أي رسالة تلقائيًا/);

const empty = buildDailyPriorities({
  pendingApprovalOrders: 0, approvedWaitingDeliveryOrders: 0,
  pendingReceiptReviews: 0, dueDebtReminders: 0, lowStockBooks: 0, emptyStockBooks: 0,
});
assert.equal(empty.isClear, true);
assert.equal(empty.tasks.length, 0);

const ui = readFileSync(new URL("../toti-tasks.js", import.meta.url), "utf8");
assert.match(ui, /has_store_admin_mfa/);
assert.match(ui, /pending_review/);
assert.match(ui, /sales_teacher_debt_reminders/);
assert.match(ui, /\.eq\("is_active", true\)/);
assert.match(ui, /book\.Stock/);
assert.doesNotMatch(ui, /\.insert\(|\.update\(|\.delete\(|\.upsert\(|rpc\("admin_record/);
const html = readFileSync(new URL("../admin.html", import.meta.url), "utf8");
assert.ok(html.includes("toti-tasks.js?v=20270101-daily-audio-unlock-v3"));
assert.match(ui, /new CustomEvent\("toti:speak"/);
assert.match(ui, /new Event\("toti:prepare-speech"\)/);
const voice = readFileSync(new URL("../toti-admin.js", import.meta.url), "utf8");
assert.match(voice, /addEventListener\("toti:speak"/);
assert.match(voice, /addEventListener\("toti:prepare-speech", prepareTotiAudioPlayback\)/);
assert.match(voice, /remoteTotiAudioContext\.resume\(\)/);
assert.match(voice, /decodeAudioData/);
assert.match(voice, /speak\(text\)/);
console.log("Toti daily priorities checks passed.");
