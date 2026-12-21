import { storeSupabase } from "./store-api.js";

const REPORTS = [
  { key: "book_sales", title: "شيت مبيعات الكتب", description: "عمليات بيع الكتب المعتمدة فقط." },
  { key: "advertising_books", title: "شيت كتب الدعاية", description: "حركات الدعاية فقط، بأسماء الكتب نفسها من كتالوج Subjects." },
  { key: "app_coupon_sales", title: "شيت مبيعات كوبونات التطبيق", description: "عمليات بيع كوبونات التطبيق فقط." },
];
const PRIMARY_WHATSAPP = "201011887967";
const MAX_TEMPLATE_BYTES = 10 * 1024 * 1024;
let initialized = false;

function node(tag, attrs = {}, value = "") {
  const item = document.createElement(tag);
  Object.entries(attrs).forEach(([key, val]) => {
    if (key === "className") item.className = val;
    else item.setAttribute(key, val);
  });
  if (value) item.textContent = value;
  return item;
}

async function verifiedAdmin() {
  const { data: { session }, error: sessionError } = await storeSupabase.auth.getSession();
  if (sessionError || !session?.user) throw new Error("جلسة المدير غير متاحة. أعد تسجيل الدخول.");
  const [{ data: isAdmin, error: adminError }, { data: mfa, error: mfaError }] = await Promise.all([
    storeSupabase.rpc("is_store_admin"),
    storeSupabase.rpc("has_store_admin_mfa"),
  ]);
  if (adminError || isAdmin !== true || mfaError || mfa !== true) {
    throw new Error("يلزم حساب مدير معتمد وجلسة تحقق بالبصمة سارية.");
  }
  return session.user;
}

async function loadXlsxLibrary() {
  if (window.XLSX) return window.XLSX;
  await new Promise((resolve, reject) => {
    const script = document.createElement("script");
    script.src = "https://cdn.sheetjs.com/xlsx-0.20.3/package/dist/xlsx.full.min.js";
    script.onload = resolve;
    script.onerror = () => reject(new Error("تعذر تحميل قارئ Excel. تحقق من الاتصال ثم أعد المحاولة."));
    document.head.append(script);
  });
  if (!window.XLSX) throw new Error("مكتبة قراءة Excel غير متاحة.");
  return window.XLSX;
}

async function sha256(file) {
  const digest = await crypto.subtle.digest("SHA-256", await file.arrayBuffer());
  return [...new Uint8Array(digest)].map(byte => byte.toString(16).padStart(2, "0")).join("");
}

function reportCard(report) {
  const card = node("section", { className: "panel" });
  card.append(node("h3", {}, report.title), node("p", { className: "muted" }, report.description));
  const status = node("p", { className: "muted", role: "status" }, "جارٍ قراءة حالة القالب…");
  const file = node("input", { type: "file", accept: ".xlsx,.xls", "aria-label": "رفع " + report.title });
  const preview = node("div", { className: "scroll" });
  const upload = node("button", { className: "btn primary", type: "button", disabled: "disabled" }, "معاينة واعتماد قالب جديد");
  const history = node("div", { className: "muted" });
  card.append(status, file, upload, preview, history);

  async function refresh() {
    try {
      await verifiedAdmin();
      const { data, error } = await storeSupabase.from("store_admin_excel_templates")
        .select("version,original_file_name,approved_at,content_sha256")
        .eq("report_type", report.key).order("version", { ascending: false }).limit(5);
      if (error) throw error;
      status.textContent = data?.length ? "القالب المعتمد الحالي: الإصدار " + data[0].version : "لم يتم رفع قالب لهذا القسم بعد.";
      history.replaceChildren();
      (data || []).forEach(row => history.append(node("p", {}, "الإصدار " + row.version + " — " + row.original_file_name + " — " + new Date(row.approved_at).toLocaleString("ar-EG"))));
      upload.disabled = false;
    } catch (error) {
      status.textContent = error.message || "تعذر قراءة حالة القالب. قد تحتاج قاعدة البيانات إلى الترحيل الجديد.";
      upload.disabled = true;
    }
  }

  upload.addEventListener("click", async () => {
    const workbookFile = file.files?.[0];
    preview.replaceChildren();
    if (!workbookFile) { status.textContent = "اختر ملف Excel أولًا."; return; }
    if (workbookFile.size <= 0 || workbookFile.size > MAX_TEMPLATE_BYTES) {
      status.textContent = "حجم الملف يجب أن يكون أكبر من صفر ولا يتجاوز 10 ميجابايت.";
      return;
    }
    if (!/\.(xlsx|xls)$/i.test(workbookFile.name)) {
      status.textContent = "ارفع ملف Excel بصيغة XLSX أو XLS فقط.";
      return;
    }
    upload.disabled = true;
    try {
      await verifiedAdmin();
      const XLSX = await loadXlsxLibrary();
      const workbook = XLSX.read(await workbookFile.arrayBuffer(), { type: "array", cellDates: true });
      const sheetName = workbook.SheetNames[0];
      if (!sheetName) throw new Error("الملف لا يحتوي على ورقة عمل.");
      const rows = XLSX.utils.sheet_to_json(workbook.Sheets[sheetName], { header: 1, defval: "", blankrows: false });
      const headers = (rows[0] || []).map(value => String(value).trim()).filter(Boolean);
      if (!headers.length) throw new Error("لم أجد عناوين أعمدة في الصف الأول من أول ورقة.");
      const table = node("table");
      const head = node("thead");
      const headerRow = node("tr");
      headers.forEach(value => headerRow.append(node("th", {}, value)));
      head.append(headerRow); table.append(head);
      const body = node("tbody");
      rows.slice(1, 4).forEach(row => {
        const line = node("tr");
        headers.forEach((_, index) => line.append(node("td", {}, String(row[index] ?? ""))));
        body.append(line);
      });
      table.append(body); preview.append(table);
      status.textContent = "معاينة " + sheetName + ": " + headers.length + " عمودًا. لم يتم رفع الملف بعد.";
      if (!confirm("هل تعتمد هذا الملف كقالب لقسم «" + report.title + "»؟\nسيُحفظ كإصدار جديد دون استبدال أي قالب سابق.")) return;
      const user = await verifiedAdmin();
      const { data: previous, error: previousError } = await storeSupabase.from("store_admin_excel_templates")
        .select("version").eq("report_type", report.key).order("version", { ascending: false }).limit(1);
      if (previousError) throw previousError;
      const version = (Number(previous?.[0]?.version) || 0) + 1;
      const digest = await sha256(workbookFile);
      const extension = /\.xls$/i.test(workbookFile.name) ? "xls" : "xlsx";
      const path = user.id + "/" + report.key + "/v" + version + "-" + crypto.randomUUID() + "." + extension;
      const { error: uploadError } = await storeSupabase.storage.from("store-admin-excel-templates")
        .upload(path, workbookFile, { upsert: false, contentType: workbookFile.type || "application/octet-stream" });
      if (uploadError) throw uploadError;
      const { error: insertError } = await storeSupabase.from("store_admin_excel_templates").insert({
        report_type: report.key, version, original_file_name: workbookFile.name.slice(0, 240),
        storage_path: path, content_sha256: digest,
        column_map: { sheet_name: sheetName, headers, mapping_confirmed: false }, uploaded_by: user.id,
      });
      if (insertError) throw insertError;
      status.textContent = "تم حفظ قالب الإصدار " + version + ". لم تُسجل أي معاملات أو تُعدل بيانات البيع.";
      file.value = "";
      await refresh();
    } catch (error) {
      status.textContent = error.message || "تعذر اعتماد القالب.";
    } finally {
      upload.disabled = false;
    }
  });
  refresh();
  return card;
}

async function loadInbox(inbox, status) {
  try {
    await verifiedAdmin();
    const { data, error } = await storeSupabase.from("store_whatsapp_messages")
      .select("wa_message_id,direction,customer_wa_id,customer_name,message_type,message_text,message_timestamp,delivery_status,received_at")
      .order("received_at", { ascending: false }).limit(100);
    if (error) throw error;
    inbox.replaceChildren();
    if (!data?.length) inbox.append(node("p", { className: "muted" }, "لا توجد رسائل مستلمة حتى الآن."));
    else data.forEach(message => {
      const item = node("article", { className: "panel" });
      item.append(
        node("strong", {}, message.customer_name || message.customer_wa_id),
        node("p", { className: "muted" }, (message.direction === "inbound" ? "واردة" : "صادرة") + " — " + new Date(message.message_timestamp || message.received_at).toLocaleString("ar-EG")),
        node("p", {}, message.message_text || "رسالة من نوع " + message.message_type),
      );
      inbox.append(item);
    });
    status.textContent = "تم تحميل " + (data?.length || 0) + " رسالة.";
  } catch (error) {
    status.textContent = error.message || "تعذر تحميل الرسائل. تأكد من تطبيق ترحيل قاعدة البيانات وتفعيل Webhook.";
  }
}

async function initialize() {
  if (initialized) return;
  const main = document.querySelector("#adminMain");
  if (!main || main.hidden) return;
  initialized = true;
  try { await verifiedAdmin(); }
  catch { initialized = false; return; }

  const panel = node("section", { className: "panel", id: "adminIntegrationsPanel" });
  panel.append(node("h2", {}, "مركز الاتصالات وملفات Excel"));
  panel.append(node("p", { className: "muted" }, "الأقسام الثلاثة مستقلة. القوالب الأصلية تُحفظ بإصدارات غير قابلة للاستبدال أو الحذف من صفحة الإدارة."));
  const whatsapp = node("section", { className: "panel" });
  whatsapp.append(node("h3", {}, "صندوق وارد WhatsApp Business"));
  whatsapp.append(node("p", { className: "muted" }, "رقم الربط الأساسي المعتمد: 01011887967. استقبال الرسائل يتطلب إكمال تسجيل Meta وربط Webhook؛ لا يتم إرسال أي رسالة تلقائيًا."));
  const inboxStatus = node("p", { className: "muted", role: "status" }, "جارٍ تحميل الرسائل…");
  const inbox = node("div");
  const refresh = node("button", { className: "btn secondary", type: "button" }, "تحديث الرسائل");
  refresh.addEventListener("click", () => loadInbox(inbox, inboxStatus));
  const openChat = node("a", { className: "btn secondary", href: "https://wa.me/" + PRIMARY_WHATSAPP, target: "_blank", rel: "noopener noreferrer" }, "فتح واتساب يدويًا");
  whatsapp.append(inboxStatus, refresh, openChat, inbox);
  panel.append(whatsapp);
  panel.append(node("h3", {}, "قوالب Excel — ثلاثة أقسام منفصلة"));
  REPORTS.forEach(report => panel.append(reportCard(report)));
  main.insertBefore(panel, main.children[2] || null);
  await loadInbox(inbox, inboxStatus);
}

const main = document.querySelector("#adminMain");
if (main) {
  const observer = new MutationObserver(() => { if (!main.hidden) initialize(); });
  observer.observe(main, { attributes: true, attributeFilter: ["hidden"] });
  if (!main.hidden) initialize();
}
