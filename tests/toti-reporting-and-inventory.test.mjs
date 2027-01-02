import assert from "node:assert/strict";
import { isPrivateSpeechText } from "../toti-speech-privacy.mjs";
import { readFileSync } from "node:fs";
import { buildStorePeriodReport, filterLowStockBooks, stockThresholdFor } from "../toti-reporting.mjs";

const now = new Date(2027, 0, 1, 15, 0, 0);
const orders = [
  { status: "delivered", total: 100, book_quantity: 2, created_at: new Date(2026, 11, 30, 10).toISOString(), delivered_at: new Date(2027, 0, 1, 9).toISOString() },
  { status: "delivered", total: 50, book_quantity: 1, created_at: new Date(2027, 0, 1, 8).toISOString(), delivered_at: new Date(2027, 0, 1, 11).toISOString() },
  { status: "approved", total: 75, book_quantity: 2, created_at: new Date(2027, 0, 1, 12).toISOString(), delivered_at: null },
  { status: "postponed", total: 20, book_quantity: 1, created_at: new Date(2026, 11, 31, 12).toISOString(), delivered_at: null },
  { status: "pending_approval", total: 10, book_quantity: 1, created_at: new Date(2027, 0, 1, 13).toISOString(), delivered_at: null },
  { status: "delivered", total: 30, book_quantity: 1, created_at: new Date(2026, 11, 30, 8).toISOString(), delivered_at: new Date(2026, 11, 30, 9).toISOString() }
];

const daily = buildStorePeriodReport(orders, "day", now);
assert.equal(daily.delivered_orders, 2);
assert.equal(daily.delivered_value, 150);
assert.equal(daily.delivered_copies, 3);
assert.equal(daily.approved_waiting_delivery_orders, 1);
assert.equal(daily.pending_approval_orders, 1);
assert.equal(daily.postponed_orders, 0);

const weekly = buildStorePeriodReport(orders, "week", now);
assert.equal(weekly.delivered_orders, 3);
assert.equal(weekly.delivered_value, 180);
assert.equal(weekly.postponed_orders, 1);

const monthly = buildStorePeriodReport(orders, "month", now);
assert.equal(monthly.delivered_orders, 2);
assert.equal(monthly.delivered_value, 150);
assert.equal(monthly.postponed_orders, 0);

const books = [
  { id: 1, Name: "كتاب أ", Stock: 4 },
  { id: 2, Name: "كتاب ب", Stock: 7 },
  { id: 3, Name: "كتاب ج", Stock: 5 }
];
const thresholds = [
  { product_id: 1, threshold: 3 },
  { product_id: 2, threshold: 8 }
];
assert.equal(stockThresholdFor(1, thresholds), 3);
assert.equal(stockThresholdFor(3, thresholds), 5);
assert.deepEqual(filterLowStockBooks(books, thresholds).map(x => x.id), [2, 3]);

const adminSource = readFileSync(new URL("../admin.js", import.meta.url), "utf8");
const htmlSource = readFileSync(new URL("../admin.html", import.meta.url), "utf8");
const totiSource = readFileSync(new URL("../toti-admin.js", import.meta.url), "utf8");
const chatSource = readFileSync(new URL("../supabase/functions/toti-chat/index.ts", import.meta.url), "utf8");
const migration = readFileSync(new URL("../supabase/migrations/20270101010000_store_inventory_alert_thresholds.sql", import.meta.url), "utf8");
assert.match(adminSource, /store_inventory_alert_thresholds/);
assert.match(adminSource, /has_store_admin_mfa/);
assert.match(htmlSource, /inventoryAlertThresholdPanel/);
assert.match(totiSource, /buildStorePeriodReport/);
assert.match(totiSource, /filterLowStockBooks/);
assert.match(totiSource, /التقرير جاهز على الشاشة/);
const reportSource = readFileSync(new URL("../toti-reports.js", import.meta.url), "utf8");
assert.match(reportSource, /new CustomEvent\("toti:safe-report-ready",\s*\{\s*detail:\s*\{\s*text:\s*report\.spokenText\s*\}\s*\}\)/);
assert.match(htmlSource, /toti-admin\.js\?v=20270102-safe-report-voice-v2/);
assert.match(htmlSource, /toti-reports\.js\?v=20270102-safe-report-voice-v1/);
assert.doesNotMatch("التقرير اليومي جاهز على الشاشة. راجع ملخص الإدارة والتفاصيل المكتوبة.", /(مدرس|مدرسة|مدرسين|مديون|فاتورة|عميل|شكوى|تليفون|هاتف|رقم|حساب)/i);
assert.match(chatSource, /store_inventory_alert_thresholds/);
assert.match(chatSource, /low_stock_books/);
assert.match(migration, /has_store_admin_mfa/);
assert.match(migration, /enable row level security/i);
// Regression coverage: safe public summary may speak; sensitive records must remain screen-only.
const safeDailySpeech = "ملخص المستهدف العام. المستهدف: ٤٬٩٥٠ نسخة. النسخ المسجلة في ملخص الطلبات: ١٩٥. المتبقي حسابيًا: ٤٬٧٥٥ نسخة. تنبيه: قيمة الطلبات ليست تحصيلًا نقديًا.";
assert.equal(isPrivateSpeechText(safeDailySpeech), false, "The safe daily target summary must not be blocked by the word حسابيًا.");
assert.equal(isPrivateSpeechText("مديونية المدرس المتبقية"), true, "Teacher debt details must stay silent.");
assert.equal(isPrivateSpeechText("رقم الهاتف 01011887967"), true, "Phone numbers must stay silent.");
assert.equal(isPrivateSpeechText("معرّف العملية 123456"), true, "Long numeric identifiers must stay silent.");

console.log("Toti daily/weekly/monthly reporting and per-book stock threshold tests passed.");
