import { storeSupabase } from "./store-api.js?v=20261223-toti-audio-interrupt-v4";
import { buildDailyPriorities } from "./toti-task-priorities.mjs";

const panel = document.querySelector("#aiAssistant");
const form = document.querySelector("#aiAssistantForm");
const messages = document.querySelector("#aiAssistantMessages");

function buildPrioritiesSpeech(report) {
  if (report.isClear) {
    return "يا صالح، راجعت أولويات العمل اليوم. مفيش مهام عاجلة ظاهرة في البيانات اللي راجعتها دلوقتي. ده معناه إن مفيش حالات مستحقة ظهرت في الفحص الحالي، مش بالضرورة إن مفيش شغل في المتجر. يوم هادي إن شاء الله.";
  }
  const items = report.tasks.slice(0, 5).map((task, index) =>
    (index + 1) + ". " + task.title + ": " + new Intl.NumberFormat("ar-EG").format(task.count)
  );
  return "يا صالح، راجعت أولويات العمل اليوم. عندك " +
    new Intl.NumberFormat("ar-EG").format(report.tasks.length) +
    " أنواع من المهام تحتاج مراجعة. " + items.join("؛ ") +
    (report.tasks.length > 5 ? "؛ وفيه مهام إضافية ظاهرة في التقرير المكتوب." : "") +
    " التقرير ظاهر قدامك في الشات، وكل البيانات اتقرت فقط من غير أي تعديل.";
}

function appendTaskCard(report) {
  if (!messages) return;
  const card = document.createElement("section");
  card.className = "ai-message";
  card.setAttribute("role", "status");
  card.style.whiteSpace = "normal";
  card.style.marginBottom = "12px";

  const heading = document.createElement("strong");
  heading.textContent = "📌 أولويات العمل اليوم";
  card.append(heading);

  const generated = document.createElement("small");
  generated.style.display = "block";
  generated.style.margin = "4px 0 10px";
  generated.textContent = "قائمة مباشرة من بيانات المتجر الحالية — قراءة فقط.";
  card.append(generated);

  if (report.isClear) {
    const clear = document.createElement("p");
    clear.textContent = "مفيش مهام عاجلة ظاهرة في البيانات اللي راجعتها دلوقتي. يوم هادي إن شاء الله!";
    card.append(clear);
  } else {
    report.tasks.forEach((task, index) => {
      const item = document.createElement("article");
      item.style.padding = "10px 0";
      item.style.borderTop = "1px solid rgba(100,116,139,.2)";
      const title = document.createElement("strong");
      title.textContent = (index + 1) + ". " + task.title + " — " + new Intl.NumberFormat("ar-EG").format(task.count);
      const detail = document.createElement("p");
      detail.style.margin = "4px 0";
      detail.textContent = task.description;
      const destination = document.createElement("small");
      destination.textContent = "مكان المراجعة: " + task.destination;
      item.append(title, detail, destination);
      card.append(item);
    });
  }

  const footer = document.createElement("p");
  footer.style.marginTop = "10px";
  footer.style.fontSize = "12px";
  footer.textContent = "لم يتم تعديل فواتير أو مخزون أو تحصيل، ولم يتم إرسال أي رسائل. كل إجراء تنفيذي يحتاج موافقتك.";
  card.append(footer);
  messages.append(card);
  messages.scrollTop = messages.scrollHeight;
}

async function assertAdmin() {
  const { data: { session }, error: sessionError } = await storeSupabase.auth.getSession();
  if (sessionError || !session?.access_token) throw new Error("انتهت جلسة الإدارة. سجّل الدخول مرة أخرى.");
  const [{ data: admin, error: adminError }, { data: mfa, error: mfaError }] = await Promise.all([
    storeSupabase.rpc("is_store_admin"),
    storeSupabase.rpc("has_store_admin_mfa"),
  ]);
  if (adminError || mfaError || admin !== true || mfa !== true) {
    throw new Error("أولويات توتي متاحة بعد التحقق من صلاحية المدير والبصمة فقط.");
  }
}

async function readCount(query) {
  const { count, error } = await query;
  if (error) throw error;
  return Number(count || 0);
}

async function readAllBooks() {
  const pageSize = 500;
  const rows = [];
  for (let offset = 0; offset < 10000; offset += pageSize) {
    const { data, error } = await storeSupabase.from("Subjects")
      .select("id,Name,Stock").eq("is_active", true)
      .order("id", { ascending: true }).range(offset, offset + pageSize - 1);
    if (error) throw error;
    const page = Array.isArray(data) ? data : [];
    rows.push(...page);
    if (page.length < pageSize) return rows;
  }
  throw new Error("عدد أصناف الكتب تجاوز الحد الآمن؛ لم أعرض قائمة ناقصة.");
}

async function readAllThresholds() {
  const pageSize = 500;
  const rows = [];
  for (let offset = 0; offset < 10000; offset += pageSize) {
    const { data, error } = await storeSupabase.from("store_inventory_alert_thresholds")
      .select("product_id,threshold").order("product_id", { ascending: true })
      .range(offset, offset + pageSize - 1);
    if (error) throw error;
    const page = Array.isArray(data) ? data : [];
    rows.push(...page);
    if (page.length < pageSize) return rows;
  }
  throw new Error("عدد حدود المخزون تجاوز الحد الآمن؛ لم أعرض قائمة ناقصة.");
}

async function loadDailyPriorities() {
  await assertAdmin();
  const now = new Date().toISOString();
  const [pendingApprovalOrders, approvedWaitingDeliveryOrders, pendingReceiptReviews,
    dueDebtReminders, books, thresholds] = await Promise.all([
    readCount(storeSupabase.from("store_orders").select("id", { count: "exact", head: true }).eq("status", "pending_approval")),
    readCount(storeSupabase.from("store_orders").select("id", { count: "exact", head: true }).eq("status", "approved")),
    readCount(storeSupabase.from("store_payment_receipts").select("id", { count: "exact", head: true }).eq("status", "pending_review")),
    readCount(storeSupabase.from("sales_teacher_debt_reminders").select("id", { count: "exact", head: true })
      .eq("status", "pending").lte("scheduled_for", now)),
    readAllBooks(),
    readAllThresholds(),
  ]);

  const thresholdById = new Map(thresholds.map(row => [String(row.product_id), Number(row.threshold)]));
  let lowStockBooks = 0;
  let emptyStockBooks = 0;
  for (const book of books) {
    const stock = Math.max(0, Number(book.Stock) || 0);
    const configured = thresholdById.get(String(book.id));
    const threshold = Number.isInteger(configured) && configured >= 0 ? configured : 5;
    if (stock === 0) emptyStockBooks += 1;
    else if (stock <= threshold) lowStockBooks += 1;
  }

  return buildDailyPriorities({
    generatedAt: now,
    pendingApprovalOrders,
    approvedWaitingDeliveryOrders,
    pendingReceiptReviews,
    dueDebtReminders,
    lowStockBooks,
    emptyStockBooks,
  });
}

if (panel && form && messages && !document.querySelector("#totiDailyPrioritiesButton")) {
  const button = document.createElement("button");
  button.id = "totiDailyPrioritiesButton";
  button.type = "button";
  button.className = "btn secondary";
  button.textContent = "📌 أولويات العمل اليوم";
  button.style.width = "100%";
  button.style.margin = "0 0 10px";
  button.addEventListener("click", async () => {
    if (button.disabled) return;
    // Unlock the approved Shihab/Norhan audio path while this tap is active,
    // before any Supabase reads or other asynchronous work begins.
    window.dispatchEvent(new Event("toti:prepare-speech"));
    button.disabled = true;
    button.textContent = "جارٍ مراجعة بيانات المتجر…";
    try {
      const report = await loadDailyPriorities();
      appendTaskCard(report);
      window.dispatchEvent(new CustomEvent("toti:speak", {
        detail: { text: buildPrioritiesSpeech(report) }
      }));
    } catch (error) {
      const card = document.createElement("div");
      card.className = "ai-message";
      card.setAttribute("role", "alert");
      card.textContent = "تعذر تجهيز أولويات اليوم: " + (error?.message || "خطأ غير معروف") + "\nلم يتم تعديل أي بيانات.";
      messages.append(card);
      messages.scrollTop = messages.scrollHeight;
    } finally {
      button.disabled = false;
      button.textContent = "📌 أولويات العمل اليوم";
    }
  });
  form.parentNode.insertBefore(button, form);
}
