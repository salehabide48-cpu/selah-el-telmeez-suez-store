import { storeSupabase } from "./store-api.js?v=20261223-toti-audio-interrupt-v4";
import { getCairoDayBounds, summarizeOrders, summarizeInventory, summarizeDebts } from "./toti-report-core.mjs";

const panel = document.querySelector("#aiAssistant");
const form = document.querySelector("#aiAssistantForm");
const messages = document.querySelector("#aiAssistantMessages");

function money(value) {
  return new Intl.NumberFormat("ar-EG", { style: "currency", currency: "EGP", maximumFractionDigits: 2 }).format(Number(value || 0));
}
function integer(value) {
  return new Intl.NumberFormat("ar-EG", { maximumFractionDigits: 0 }).format(Number(value || 0));
}
function appendReport(text, isError = false) {
  if (!messages) return;
  const card = document.createElement("div");
  card.className = "ai-message";
  card.setAttribute("role", isError ? "alert" : "status");
  card.style.whiteSpace = "pre-line";
  card.textContent = text;
  messages.append(card);
  messages.scrollTop = messages.scrollHeight;
}
async function readAll(makeQuery, pageSize = 500, maxRows = 10000) {
  const rows = [];
  for (let offset = 0; offset < maxRows; offset += pageSize) {
    const { data, error } = await makeQuery(offset, offset + pageSize - 1);
    if (error) throw error;
    const page = Array.isArray(data) ? data : [];
    rows.push(...page);
    if (page.length < pageSize) return rows;
  }
  throw new Error("تجاوز عدد السجلات الحد الآمن للتقرير؛ لم أعرض إجماليًا قد يكون ناقصًا.");
}
async function assertAdmin() {
  const { data: { session }, error: sessionError } = await storeSupabase.auth.getSession();
  if (sessionError || !session?.access_token) throw new Error("انتهت جلسة الإدارة. سجّل الدخول مرة أخرى.");
  const [{ data: admin, error: adminError }, { data: mfa, error: mfaError }] = await Promise.all([
    storeSupabase.rpc("is_store_admin"),
    storeSupabase.rpc("has_store_admin_mfa"),
  ]);
  if (adminError || mfaError || admin !== true || mfa !== true) {
    throw new Error("تقرير توتي متاح بعد التحقق من صلاحية المدير والبصمة فقط.");
  }
}
async function buildDailyReport() {
  await assertAdmin();
  const bounds = getCairoDayBounds();
  const now = new Date().toISOString();
  const [orderRows, deliveredRows, undatedDeliveredRows, bookRows, thresholdRows, debtRows, teacherRows, settingsResult, salesResult, reminderResult] = await Promise.all([
    readAll((from, to) => storeSupabase.from("store_orders")
      .select("status,total,book_quantity,total_quantity,created_at,delivered_at")
      .gte("created_at", bounds.start).lt("created_at", bounds.end)
      .order("created_at", { ascending: true }).order("id", { ascending: true }).range(from, to)),
    readAll((from, to) => storeSupabase.from("store_orders")
      .select("status,total,book_quantity,total_quantity,created_at,delivered_at")
      .eq("status", "delivered").gte("delivered_at", bounds.start).lt("delivered_at", bounds.end)
      .order("delivered_at", { ascending: true }).order("id", { ascending: true }).range(from, to)),
    readAll((from, to) => storeSupabase.from("store_orders")
      .select("status,total,book_quantity,total_quantity,created_at,delivered_at")
      .eq("status", "delivered").is("delivered_at", null)
      .gte("created_at", bounds.start).lt("created_at", bounds.end)
      .order("created_at", { ascending: true }).order("id", { ascending: true }).range(from, to)),
    readAll((from, to) => storeSupabase.from("Subjects")
      .select("id,Stock,education").eq("is_active", true).order("id", { ascending: true }).range(from, to)),
    readAll((from, to) => storeSupabase.from("store_inventory_alert_thresholds")
      .select("product_id,threshold").order("product_id", { ascending: true }).range(from, to)),
    readAll((from, to) => storeSupabase.from("sales_teacher_debts")
      .select("id,teacher_id,amount,paid_amount,status").eq("status", "open").order("id", { ascending: true }).range(from, to)),
    readAll((from, to) => storeSupabase.from("sales_teachers")
      .select("id,is_active,is_placeholder").order("id", { ascending: true }).range(from, to)),
    storeSupabase.from("store_settings").select("target").eq("id", true).single(),
    storeSupabase.rpc("store_sales_summary"),
    storeSupabase.from("sales_teacher_debt_reminders")
      .select("id", { count: "exact", head: true }).eq("status", "pending").lte("scheduled_for", now),
  ]);
  if (settingsResult.error) throw settingsResult.error;
  if (salesResult.error) throw salesResult.error;

  const orders = summarizeOrders(orderRows);
  const deliveredToday = summarizeOrders([...deliveredRows, ...undatedDeliveredRows]);
  orders.delivered = deliveredToday.delivered;
  orders.deliveredValue = deliveredToday.deliveredValue;
  orders.deliveredCopies = deliveredToday.deliveredCopies;
  const inventory = summarizeInventory(bookRows, thresholdRows);
  const debts = summarizeDebts(debtRows, teacherRows);
  const target = Math.max(0, Number(settingsResult.data?.target || 0));
  const registeredCopies = Math.max(0, Number(salesResult.data || 0));
  const remaining = Math.max(0, target - registeredCopies);
  const reminderCount = reminderResult.error ? null : Number(reminderResult.count || 0);
  const dateLabel = new Intl.DateTimeFormat("ar-EG", {
    timeZone: "Africa/Cairo", weekday: "long", day: "numeric", month: "long", year: "numeric",
  }).format(new Date(bounds.start));

  const stageLines = Object.entries(inventory.byEducation)
    .sort(([a], [b]) => a.localeCompare(b, "ar"))
    .map(([stage, value]) => "• " + stage + ": " + integer(value.titles) + " صنف / " + integer(value.units) + " نسخة");
  const reportText = [
    "📊 تقرير الإدارة اليومي — " + dateLabel,
    "",
    "الطلبات اليوم:",
    "• إجمالي الطلبات: " + integer(orders.count),
    "• بانتظار المراجعة: " + integer(orders.pending) + " | معتمدة: " + integer(orders.approved),
    "• مؤجلة: " + integer(orders.postponed) + " | تم تسليمها اليوم: " + integer(orders.delivered),
    "• ملغاة: " + integer(orders.cancelled) + " | مرفوضة: " + integer(orders.rejected),
    "• قيمة الطلبات النشطة (معلّقة/معتمدة/مؤجلة/مسلّمة): " + money(orders.value),
    "• قيمة الملغى والمرفوض: " + money(orders.cancelledValue),
    "• قيمة الطلبات المسلّمة: " + money(orders.deliveredValue),
    "• نسخ الطلبات النشطة: " + integer(orders.copies) + " | نسخ الملغى والمرفوض: " + integer(orders.cancelledCopies),
    "• النسخ في الطلبات المسلّمة: " + integer(orders.deliveredCopies),
    "",
    "المخزون الحالي:",
    "• الأصناف النشطة: " + integer(inventory.titles) + " | إجمالي الرصيد: " + integer(inventory.units) + " نسخة",
    "• أصناف وصلت إلى حد التنبيه المخصص أو أقل: " + integer(inventory.lowStockTitles) + " | أصناف نافدة: " + integer(inventory.emptyTitles),
    ...stageLines,
    "",
    "مديونيات المدرسين:",
    "• المدرسون أصحاب المديونيات المفتوحة: " + integer(debts.teachers),
    "• سجلات المديونية المفتوحة: " + integer(debts.entries),
    "• إجمالي الرصيد المتبقي: " + money(debts.remaining),
    "• تنبيهات التذكير المستحقة: " + (reminderCount === null ? "تعذر قراءة جدول التنبيهات" : integer(reminderCount)),
    "",
    "المستهدف العام:",
    "• المستهدف: " + integer(target) + " نسخة",
    "• النسخ المسجلة في ملخص الطلبات: " + integer(registeredCopies),
    "• المتبقي حسابيًا: " + integer(remaining),
    "",
    "تنبيه محاسبي: قيمة الطلبات ليست تحصيلًا نقديًا. والمستهدف هنا إجمالي المتجر، وليس مستهدف اليوم.",
    "هذا التقرير قراءة فقط؛ لم يتم تعديل أي بيانات أو إرسال أي رسائل.",
  ].join("\n");
  return {
    displayText: reportText,
    spokenText: "ملخص المستهدف العام. المستهدف: " + integer(target) + " نسخة. النسخ المسجلة في ملخص الطلبات: " + integer(registeredCopies) + ". المتبقي حسابيًا: " + integer(remaining) + " نسخة. تنبيه: قيمة الطلبات ليست تحصيلًا نقديًا، والمستهدف إجمالي المتجر وليس مستهدف اليوم. التقرير قراءة فقط، ولم يتم تعديل أي بيانات أو إرسال أي رسائل."
  };
}

if (panel && form && messages && !document.querySelector("#totiDailyReportButton")) {
  const button = document.createElement("button");
  button.id = "totiDailyReportButton";
  button.type = "button";
  button.className = "btn secondary";
  button.textContent = "📊 تقرير الإدارة اليومي";
  button.style.width = "100%";
  button.style.margin = "0 0 10px";
  button.addEventListener("click", async () => {
    if (button.disabled) return;
    // Unlock audio synchronously in the trusted tap, before report data is loaded.
    window.dispatchEvent(new Event("toti:prepare-speech"));
    button.disabled = true;
    button.textContent = "جارٍ تجهيز التقرير…";
    try {
      const report = await buildDailyReport();
      appendReport(report.displayText);
      // Speak only the non-financial store-wide target summary; private and financial details stay on screen.
      window.dispatchEvent(new CustomEvent("toti:safe-report-ready", { detail: { text: report.spokenText } }));
    } catch (error) {
      appendReport("تعذر تجهيز التقرير اليومي: " + (error?.message || "خطأ غير معروف") + "\nلم يتم تعديل أي بيانات.", true);
    } finally {
      button.disabled = false;
      button.textContent = "📊 تقرير الإدارة اليومي";
    }
  });
  form.parentNode.insertBefore(button, form);
}
