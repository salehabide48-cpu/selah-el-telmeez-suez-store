const STORAGE_KEY = "selah_store_state_v1";

const state = {
  products: [],
  coupons: [],
  target: 0,
  sales: [],
  bannerImage: "",
  bannerVideo: false,
  giftCampaign: {
    enabled: true,
    silverTeacherThreshold: 10,
    goldTeacherThreshold: 30,
    voucher500Threshold: 10,
    voucher700Threshold: 20,
    voucher1000Threshold: 30
  },
  storefrontLayout: {
    couponPlacement: "after-hero",
    teacherPlacement: "before-catalog",
    giftPlacement: "after-catalog",
    giftProductIds: []
  },
  ordersEnabled: true
};

const $ = selector => document.querySelector(selector);
const form = $("#productForm");
let storeSupabase = null;
let supabasePublishableKey = "";
let adminMfaExpiryTimer = null;
let remoteAdminReady = false;
let adminInitialized = false;

function readSavedState() {
  try {
    const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) || "null");
    return saved && typeof saved === "object" ? saved : null;
  } catch (error) {
    console.error("تعذر قراءة بيانات المتجر المحفوظة:", error);
    alert("تعذر قراءة البيانات المحلية. افحص بيانات المتصفح قبل إجراء تغييرات.");
    return null;
  }
}

function saveState() {
  try {
    const saved = readSavedState() || {};
    localStorage.setItem(STORAGE_KEY, JSON.stringify({
      ...saved,
      products: state.products,
      coupons: state.coupons,
      target: state.target,
      sales: state.sales,
      bannerImage: state.bannerImage,
      bannerVideo: state.bannerVideo,
      giftCampaign: state.giftCampaign,
      storefrontLayout: state.storefrontLayout
    }));
    return true;
  } catch (error) {
    console.error("تعذر حفظ بيانات المتجر:", error);
    alert("تعذر حفظ التغييرات. قد تكون مساحة التخزين في المتصفح ممتلئة.");
    return false;
  }
}

function formatPrice(value) {
  return `${(Number(value) || 0).toFixed(2).replace(/\.00$/, "")} ج.م`;
}

function salePrice(product) {
  return Number(product.price ?? product.customerPrice) || 0;
}

function costPrice(product) {
  const value = product.costPrice ?? product.cost;
  if (value === undefined || value === null || value === "") return null;
  const cost = Number(value);
  return Number.isFinite(cost) && cost >= 0 ? cost : null;
}

function renderStats() {
  const sold = state.sales.reduce((sum, sale) => sum + (Number(sale.quantity) || 0), 0);
  const hasMissingCosts = state.products.some(product =>
    (Number(product.stock) || 0) > 0 && costPrice(product) === null);
  const stockValue = state.products.reduce((sum, product) =>
    sum + (costPrice(product) || 0) * (Number(product.stock) || 0), 0);
  const salesValue = state.products.reduce((sum, product) =>
    sum + salePrice(product) * (Number(product.stock) || 0), 0);
  const profitValue = salesValue - stockValue;

  $("#targetStat").textContent = state.target;
  $("#soldStat").textContent = sold;
  $("#remainingStat").textContent = Math.max(0, state.target - sold);
  $("#stockValue").textContent = hasMissingCosts ? "أدخل التكلفة" : formatPrice(stockValue);
  $("#salesValue").textContent = formatPrice(salesValue);
  $("#profitValue").textContent = hasMissingCosts ? "أدخل التكلفة" : formatPrice(profitValue);
  $("#target").value = state.target;
}

function addRemoteManagementPanel() {
  const panel = document.createElement("section");
  panel.className = "panel";
  panel.id = "remoteManagement";
  panel.innerHTML = `
    <h2>الطلبات والمبيعات المشتركة</h2>
    <p class="muted">الطلبات التي يرسلها العملاء تُسجّل تلقائيًا ضمن المبيعات والتارجت. يلزم تسجيل دخول مدير Supabase.</p>
    <div class="admin-actions"><span class="muted">تم التحقق من حساب المدير لهذه الجلسة.</span><button class="btn secondary" id="storeAdminLogout" type="button">تسجيل الخروج من لوحة الإدارة</button></div>
    <p id="remoteAdminStatus" class="muted" role="status">جارٍ الاتصال بنظام الطلبات…</p>
    <div class="admin-actions">
      <button class="btn secondary" id="toggleOrders" type="button" disabled>تفعيل/إيقاف الطلبات</button>
      <button class="btn secondary" id="refreshOrders" type="button" disabled>تحديث الطلبات والمبيعات</button>
    </div>
    <h3 id="ordersHeading">الطلبات المسجلة (${state.ordersEnabled ? "الاستقبال مفعّل" : "الاستقبال متوقف"})</h3>
    <div class="scroll"><table><thead><tr><th>التاريخ</th><th>رقم الفاتورة</th><th>العميل</th><th>الهاتف</th><th>الكتب والكميات</th><th>الإجمالي</th><th>الحالة</th><th>المحصل</th><th>حفظ</th></tr></thead><tbody id="remoteOrdersTable"></tbody></table></div>
    <h3>أدوات النصوص الترويجية</h3>
    <p class="muted">أنشئ نصًا جاهزًا للنشر عن الطلبات أو الهدايا أو الكوبونات. راجعي التفاصيل قبل النشر.</p>
    <div class="admin-actions">
      <button class="btn secondary" data-promo="closing" type="button">نص لإتمام البيع</button>
      <button class="btn secondary" data-promo="gifts" type="button">منشور الهدايا</button>
      <button class="btn secondary" data-promo="coupons" type="button">منشور الكوبونات</button>
      <button class="btn secondary" data-promo="ideas" type="button">اقتراحات ترويجية</button>
    </div>
    <textarea id="promoText" rows="8" style="width:100%;margin-top:12px" readonly placeholder="سيظهر النص هنا."></textarea>
    <button class="btn primary" id="copyPromoText" type="button">نسخ النص</button>`;
  const main = document.querySelector(".admin-wrap");
  main?.insertBefore(panel, main.children[1] || null);

  $("#refreshOrders").addEventListener("click", async () => {
    try {
      await loadRemoteStoreData();
    } catch (error) {
      console.error("تعذر تحديث الطلبات والمبيعات:", error);
      $("#remoteAdminStatus").textContent = "تعذر تحديث البيانات المشتركة.";
    }
  });

  $("#storeAdminLogout").addEventListener("click", async () => {
    try { await webAuthnRequest("logout"); } catch (error) { console.warn("تعذر إنهاء جلسة التحقق الحيوي:", error); }
    const { error } = await storeSupabase.auth.signOut();
    if (error) {
      console.error("تعذر تسجيل الخروج من إدارة المتجر:", error);
      $("#remoteAdminStatus").textContent = "تعذر تسجيل الخروج.";
      return;
    }
    remoteAdminReady = false;
    lockAdminPanel("تم تسجيل الخروج بنجاح.");
  });

  $("#toggleOrders").addEventListener("click", async () => {
    const nextEnabled = !state.ordersEnabled;
    const { error } = await storeSupabase
      .from("store_settings")
      .update({ orders_enabled: nextEnabled, updated_at: new Date().toISOString() })
      .eq("id", true);
    if (error) {
      console.error("تعذر تحديث حالة استقبال الطلبات:", error);
      $("#remoteAdminStatus").textContent = "تعذر تحديث حالة الطلبات. لم يتم تغييرها.";
      return;
    }
    state.ordersEnabled = nextEnabled;
    $("#toggleOrders").textContent = nextEnabled ? "إيقاف استقبال الطلبات" : "تفعيل استقبال الطلبات";
    $("#ordersHeading").textContent = `الطلبات المسجلة (${nextEnabled ? "الاستقبال مفعّل" : "الاستقبال متوقف"})`;
    $("#remoteAdminStatus").textContent = nextEnabled
      ? "استقبال الطلبات مفعّل."
      : "استقبال الطلبات متوقف.";
  });

  panel.querySelectorAll("[data-promo]").forEach(button => {
    button.addEventListener("click", () => {
      $("#promoText").value = buildPromotionalText(button.dataset.promo);
    });
  });
  $("#copyPromoText").addEventListener("click", async () => {
    const text = $("#promoText").value;
    if (!text) {
      alert("أنشئ نصًا ترويجيًا أولًا.");
      return;
    }
    try {
      await navigator.clipboard.writeText(text);
      alert("تم نسخ النص الترويجي.");
    } catch (error) {
      console.error("تعذر نسخ النص الترويجي:", error);
      $("#promoText").focus();
      $("#promoText").select();
      alert("تعذر النسخ تلقائيًا. تم تحديد النص؛ انسخيه يدويًا.");
    }
  });
}

function buildPromotionalText(type) {
  const storeUrl = "https://salehabide48-cpu.github.io/selah-el-telmeez-suez-store/";
  const availableCoupons = state.coupons.filter(coupon => Number(coupon.quantity) > 0);
  if (type === "gifts") {
    if (!state.giftCampaign.enabled) return "برنامج الهدايا غير مفعّل حاليًا.";
    return [
      "🎁 عروض سلاح التلميذ للمدرسين والطلاب",
      `عند شراء ${state.giftCampaign.silverTeacherThreshold} نسخة: هدية المدرس فضة.`,
      `عند شراء ${state.giftCampaign.goldTeacherThreshold} نسخة: هدية المدرس ذهب.`,
      `عند شراء ${state.giftCampaign.voucher500Threshold} نسخة: فوشر للطلاب بقيمة 500 ج.م.`,
      `عند شراء ${state.giftCampaign.voucher700Threshold} نسخة: فوشر للطلاب بقيمة 700 ج.م.`,
      `عند شراء ${state.giftCampaign.voucher1000Threshold} نسخة: فوشر للطلاب بقيمة 1000 ج.م.`,
      "تُسلّم الهدايا مع الطلبية إلى مدرس الدرس في السنتر، ويُؤكَّد الاستحقاق حسب شروط الشركة.",
      `اطلبوا الآن من المتجر: ${storeUrl}`
    ].join("\n");
  }
  if (type === "coupons") {
    return availableCoupons.length
      ? [
          "🎟️ كوبونات سلاح التلميذ المتاحة",
          ...availableCoupons.map(coupon =>
            `• ${coupon.name}: خصم ${formatPrice(coupon.value)} — ${coupon.eligible || "تُطبّق الشروط عند الطلب"}`),
          `تصفّحوا الكتب وأرسلوا طلبكم: ${storeUrl}`
        ].join("\n")
      : "لا توجد كوبونات متاحة حاليًا. حدّثي الكوبونات في لوحة الإدارة ثم أنشئي المنشور.";
  }
  if (type === "ideas") {
    return [
      "اقتراحات ترويجية:",
      "• منشور يوضح الكتب المتاحة لكل مرحلة مع رابط الطلب.",
      "• منشور يشرح شروط هدايا المدرسين والطلاب بوضوح.",
      "• منشور مستقل لكل كوبون يذكر قيمة الخصم والمواد والصفوف المؤهلة.",
      "• تذكير بأن السعر والتوفر والتوصيل تؤكَّد عند التواصل."
    ].join("\n");
  }
  return [
    "📚 كتب سلاح التلميذ متاحة الآن للطلب داخل السويس.",
    "اختَر الكتب والمرحلة من المتجر، أضفها إلى السلة، وأرسل بياناتك لإتمام الطلب.",
    "سيُسجّل الطلب في المبيعات والتارجت عند إرساله، ثم تُستكمل تفاصيل التأكيد والتوصيل عبر واتساب.",
    `ابدأ طلبك من هنا: ${storeUrl}`
  ].join("\n");
}

function renderRemoteOrders(orders) {
  const table = $("#remoteOrdersTable");
  if (!table) return;
  table.replaceChildren();
  const statuses = [
    ["pending", "جديدة"],
    ["confirmed", "مؤكدة"],
    ["preparing", "قيد التجهيز"],
    ["ready", "جاهزة"],
    ["delivered", "تم التسليم"],
    ["cancelled", "ملغاة"],
    ["returned", "مرتجعة"]
  ];

  orders.forEach(order => {
    const row = document.createElement("tr");
    const productSummary = (Array.isArray(order.items) ? order.items : [])
      .map(item => `${item.product_name} × ${item.quantity}`)
      .join("، ");
    const fixedValues = [
      new Date(order.created_at).toLocaleString("ar-EG"),
      order.invoice_number || "—",
      order.customer_name,
      order.customer_phone,
      productSummary,
      formatPrice(order.total)
    ];
    fixedValues.forEach(value => {
      const cell = document.createElement("td");
      cell.textContent = String(value ?? "");
      row.append(cell);
    });

    const statusCell = document.createElement("td");
    const statusSelect = document.createElement("select");
    statusSelect.setAttribute("aria-label", "حالة الطلبية");
    statuses.forEach(([value, label]) => {
      statusSelect.append(new Option(label, value));
    });
    statusSelect.value = order.order_status || "pending";
    statusCell.append(statusSelect);
    row.append(statusCell);

    const paidCell = document.createElement("td");
    const paidInput = document.createElement("input");
    paidInput.type = "number";
    paidInput.min = "0";
    paidInput.max = String(Number(order.total) || 0);
    paidInput.step = "0.01";
    paidInput.value = String(Number(order.amount_paid) || 0);
    paidInput.setAttribute("aria-label", "المبلغ المحصل بالجنيه");
    paidInput.style.width = "110px";
    paidCell.append(paidInput);
    const remaining = document.createElement("small");
    remaining.className = "muted";
    remaining.textContent = `المتبقي: ${formatPrice(Math.max(0, Number(order.total) - Number(paidInput.value))) }`;
    paidCell.append(document.createElement("br"), remaining);
    paidInput.addEventListener("input", () => {
      remaining.textContent = `المتبقي: ${formatPrice(Math.max(0, Number(order.total) - (Number(paidInput.value) || 0))) }`;
    });
    row.append(paidCell);

    const actionCell = document.createElement("td");
    const saveButton = document.createElement("button");
    saveButton.type = "button";
    saveButton.className = "btn primary";
    saveButton.textContent = "حفظ";
    saveButton.addEventListener("click", async () => {
      const amountPaid = Number(paidInput.value);
      const total = Number(order.total);
      if (!Number.isFinite(amountPaid) || amountPaid < 0 || amountPaid > total) {
        alert("أدخل مبلغًا محصلًا صحيحًا لا يتجاوز إجمالي الطلبية.");
        paidInput.focus();
        return;
      }
      if (!remoteAdminReady) {
        alert("انتهت صلاحية جلسة المدير. سجّل الدخول وأكمل التحقق الحيوي.");
        return;
      }
      saveButton.disabled = true;
      saveButton.textContent = "جارٍ الحفظ…";
      try {
        const { error } = await storeSupabase.rpc("admin_update_store_order", {
          p_order_id: order.id,
          p_order_status: statusSelect.value,
          p_amount_paid: amountPaid
        });
        if (error) throw error;
        $("#remoteAdminStatus").textContent = `تم تحديث الطلبية ${order.invoice_number || ""} بنجاح.`;
        await loadRemoteStoreData();
      } catch (error) {
        console.error("تعذر تحديث الطلبية:", error);
        $("#remoteAdminStatus").textContent =
          "لم يتم حفظ التعديل. تأكد من تطبيق ترحيل الطلبيات وصلاحية تحقق المدير.";
        alert("تعذر حفظ الطلبية. لم يتم اعتماد التغييرات.");
      } finally {
        saveButton.disabled = false;
        saveButton.textContent = "حفظ";
      }
    });
    actionCell.append(saveButton);
    row.append(actionCell);
    table.append(row);
  });
  if (!orders.length) {
    const row = document.createElement("tr");
    const cell = document.createElement("td");
    cell.colSpan = 9;
    cell.textContent = "لا توجد طلبات مسجلة بعد.";
    row.append(cell);
    table.append(row);
  }
}
async function loadRemoteStoreData() {
  const status = $("#remoteAdminStatus");
  const [settingsResult, ordersResult, salesResult] = await Promise.all([
    storeSupabase.from("store_settings").select("target, orders_enabled").eq("id", true).single(),
    storeSupabase.from("store_orders")
      .select("id, created_at, customer_name, customer_phone, items, total_quantity, total, invoice_number, order_status, amount_paid")
      .order("created_at", { ascending: false })
      .limit(100),
    storeSupabase.rpc("store_sales_summary")
  ]);
  if (settingsResult.error) throw settingsResult.error;
  if (ordersResult.error) throw ordersResult.error;
  if (salesResult.error) throw salesResult.error;

  state.target = Number(settingsResult.data.target) || 0;
  state.ordersEnabled = settingsResult.data.orders_enabled === true;
  state.sales = [{ quantity: Number(salesResult.data) || 0 }];
  remoteAdminReady = true;
  $("#toggleOrders").disabled = false;
  $("#refreshOrders").disabled = false;
  $("#toggleOrders").textContent = state.ordersEnabled ? "إيقاف استقبال الطلبات" : "تفعيل استقبال الطلبات";
  $("#ordersHeading").textContent = `الطلبات المسجلة (${state.ordersEnabled ? "الاستقبال مفعّل" : "الاستقبال متوقف"})`;
  status.textContent = `تم تحميل أحدث ${ordersResult.data.length} طلبًا. إجمالي النسخ المباعة في التارجت: ${Number(salesResult.data) || 0}.`;
  renderRemoteOrders(ordersResult.data);
  renderStats();
}

async function initializeRemoteManagement() {
  addRemoteManagementPanel();
  try {
    if (!storeSupabase) throw new Error("Supabase client is not initialized.");
    const { data: { session }, error } = await storeSupabase.auth.getSession();
    if (error) throw error;
    if (session) await loadRemoteStoreData();
    else $("#remoteAdminStatus").textContent =
      "سجّلي الدخول بحساب مدير Supabase لرؤية الطلبات المشتركة وتعديل التارجت.";
  } catch (error) {
    console.error("تعذر تهيئة إدارة الطلبات المشتركة:", error);
    $("#remoteAdminStatus").textContent =
      "تعذر الاتصال بقاعدة الطلبات. تأكدي من إعداد مشروع Supabase وتشغيل الترحيل.";
  }
}

function resetForm() {
  form.reset();
  $("#pid").value = "";
  $("#salePrice").value = "";
  $("#image").value = "";
}

function fillForm(product) {
  $("#pid").value = product.id;
  $("#bookSelect").value = String(product.id);
  $("#stage").value = product.stage || "";
  $("#subject").value = product.subject || "";
  $("#grade").value = product.grade || "";
  $("#basePrice").value = product.originalPrice ?? "";
  $("#discount").value = Number(product.discountRate || 0) * 100;
  $("#salePrice").value = salePrice(product).toFixed(2);
  $("#costPrice").value = product.costPrice ?? product.cost ?? "";
  $("#stock").value = Number(product.stock) || 0;
  $("#image").value = "";
  form.scrollIntoView({ behavior: "smooth", block: "start" });
}

function renderProducts() {
  const select = $("#bookSelect");
  const giftSelect = $("#giftProducts");
  const currentId = select.value;
  select.replaceChildren(new Option("اختر كتابًا للتعديل", ""));
  giftSelect.replaceChildren();

  state.products.forEach(product => {
    const option = new Option(product.name, product.id);
    select.append(option);

    const giftOption = new Option(product.name, product.id);
    giftOption.selected = state.storefrontLayout.giftProductIds.some(id => String(id) === String(product.id));
    giftSelect.append(giftOption);
  });
  if (state.products.some(product => String(product.id) === currentId)) {
    select.value = currentId;
  }

  const table = $("#productsTable");
  table.replaceChildren();
  state.products.forEach(product => {
    const row = document.createElement("tr");
    [
      product.name,
      formatPrice(product.originalPrice ?? salePrice(product)),
      `${((Number(product.discountRate) || 0) * 100).toFixed(2).replace(/\.00$/, "")}%`,
      formatPrice(salePrice(product)),
      formatPrice(product.costPrice ?? product.cost),
      Number(product.stock) || 0
    ].forEach(value => {
      const cell = document.createElement("td");
      cell.textContent = value;
      row.append(cell);
    });

    const actionCell = document.createElement("td");
    const edit = document.createElement("button");
    edit.type = "button";
    edit.className = "btn secondary";
    edit.textContent = "تعديل";
    edit.dataset.edit = String(product.id);
    actionCell.append(edit);
    row.append(actionCell);
    table.append(row);
  });
  renderStats();
}

function calculateSalePrice() {
  const original = Number($("#basePrice").value);
  const discount = Number($("#discount").value);
  if (Number.isFinite(original) && Number.isFinite(discount) && original >= 0 && discount >= 0 && discount <= 100) {
    $("#salePrice").value = (original * (1 - discount / 100)).toFixed(2);
  } else {
    $("#salePrice").value = "";
  }
}

async function imageAsDataUrl(file) {
  if (!file) return "";
  if (!file.type.startsWith("image/")) throw new Error("يرجى اختيار ملف صورة صالح.");
  if (file.size > 5 * 1024 * 1024) throw new Error("حجم الصورة أكبر من 5 ميجابايت.");

  const source = await new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(new Error("تعذرت قراءة الصورة."));
    reader.readAsDataURL(file);
  });
  const image = await new Promise((resolve, reject) => {
    const element = new Image();
    element.onload = () => resolve(element);
    element.onerror = () => reject(new Error("ملف الصورة غير صالح."));
    element.src = source;
  });
  const scale = Math.min(1, 700 / Math.max(image.width, image.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(image.width * scale));
  canvas.height = Math.max(1, Math.round(image.height * scale));
  canvas.getContext("2d").drawImage(image, 0, 0, canvas.width, canvas.height);
  return canvas.toDataURL("image/jpeg", 0.82);
}

$("#bookSelect").addEventListener("change", () => {
  const product = state.products.find(item => String(item.id) === $("#bookSelect").value);
  if (product) fillForm(product);
});

$("#basePrice").addEventListener("input", calculateSalePrice);
$("#discount").addEventListener("input", calculateSalePrice);
$("#clearForm").addEventListener("click", resetForm);
$("#saveTarget").addEventListener("click", async () => {
  const value = Number($("#target").value);
  if (!Number.isInteger(value) || value < 0) {
    alert("أدخل تارجت صحيحًا يساوي صفرًا أو أكثر.");
    return;
  }
  if (!remoteAdminReady || !storeSupabase) {
    alert("سجّلي الدخول إلى إدارة Supabase قبل حفظ التارجت المشترك.");
    return;
  }
  const { error } = await storeSupabase
    .from("store_settings")
    .update({ target: value, updated_at: new Date().toISOString() })
    .eq("id", true);
  if (error) {
    console.error("تعذر حفظ التارجت المشترك:", error);
    alert("تعذر حفظ التارجت في قاعدة البيانات. لم يتم تطبيق التغيير.");
    return;
  }
  state.target = value;
  renderStats();
  alert("تم حفظ التارجت المشترك.");
});

function normalizeGiftCampaign(saved) {
  const campaign = saved && typeof saved === "object" ? saved : {};
  const positiveInteger = (value, fallback) => {
    const number = Number(value);
    return Number.isInteger(number) && number >= 0 ? number : fallback;
  };
  return {
    enabled: campaign.enabled !== false,
    silverTeacherThreshold: positiveInteger(campaign.silverTeacherThreshold, 10),
    goldTeacherThreshold: positiveInteger(campaign.goldTeacherThreshold, 30),
    voucher500Threshold: positiveInteger(campaign.voucher500Threshold, 10),
    voucher700Threshold: positiveInteger(campaign.voucher700Threshold, 20),
    voucher1000Threshold: positiveInteger(campaign.voucher1000Threshold, 30)
  };
}

function fillGiftCampaignForm() {
  $("#giftCampaignEnabled").checked = state.giftCampaign.enabled;
  $("#silverTeacherThreshold").value = state.giftCampaign.silverTeacherThreshold;
  $("#goldTeacherThreshold").value = state.giftCampaign.goldTeacherThreshold;
  $("#voucher500Threshold").value = state.giftCampaign.voucher500Threshold;
  $("#voucher700Threshold").value = state.giftCampaign.voucher700Threshold;
  $("#voucher1000Threshold").value = state.giftCampaign.voucher1000Threshold;
}

$("#saveGiftCampaign").addEventListener("click", () => {
  const thresholds = {
    enabled: $("#giftCampaignEnabled").checked,
    silverTeacherThreshold: Number($("#silverTeacherThreshold").value),
    goldTeacherThreshold: Number($("#goldTeacherThreshold").value),
    voucher500Threshold: Number($("#voucher500Threshold").value),
    voucher700Threshold: Number($("#voucher700Threshold").value),
    voucher1000Threshold: Number($("#voucher1000Threshold").value)
  };
  const allValid = Object.entries(thresholds).every(([key, value]) =>
    key === "enabled" || (Number.isInteger(value) && value >= 0));
  if (!allValid) {
    alert("أدخل عددًا صحيحًا يساوي صفرًا أو أكثر لجميع حدود الهدايا.");
    return;
  }
  if (thresholds.silverTeacherThreshold > thresholds.goldTeacherThreshold ||
      thresholds.voucher500Threshold > thresholds.voucher700Threshold ||
      thresholds.voucher700Threshold > thresholds.voucher1000Threshold) {
    alert("يجب أن تكون حدود الفئات مرتبة تصاعديًا.");
    return;
  }
  state.giftCampaign = thresholds;
  if (saveState()) alert("تم حفظ إعدادات هدايا المدرسين والطلاب لهذا المتصفح.");
});

const placementOptions = ["after-hero", "before-catalog", "after-catalog"];
const savedLayout = readSavedState()?.storefrontLayout;
if (savedLayout && typeof savedLayout === "object") {
  state.storefrontLayout = {
    couponPlacement: placementOptions.includes(savedLayout.couponPlacement) ? savedLayout.couponPlacement : "after-hero",
    teacherPlacement: placementOptions.includes(savedLayout.teacherPlacement) ? savedLayout.teacherPlacement : "before-catalog",
    giftPlacement: placementOptions.includes(savedLayout.giftPlacement) ? savedLayout.giftPlacement : "after-catalog",
    giftProductIds: Array.isArray(savedLayout.giftProductIds) ? savedLayout.giftProductIds : []
  };
}
$("#couponPlacement").value = state.storefrontLayout.couponPlacement;
$("#teacherPlacement").value = state.storefrontLayout.teacherPlacement;
$("#giftPlacement").value = state.storefrontLayout.giftPlacement;
$("#saveStorefrontLayout").addEventListener("click", () => {
  const couponPlacement = $("#couponPlacement").value;
  const teacherPlacement = $("#teacherPlacement").value;
  const giftPlacement = $("#giftPlacement").value;
  if (![couponPlacement, teacherPlacement, giftPlacement].every(value => placementOptions.includes(value))) {
    alert("اختر موضعًا صحيحًا لكل قسم.");
    return;
  }
  state.storefrontLayout = {
    couponPlacement,
    teacherPlacement,
    giftPlacement,
    giftProductIds: [...$("#giftProducts").selectedOptions].map(option => option.value)
  };
  if (saveState()) alert("تم حفظ مواضع البانرات وقسم الهدايا لهذا المتصفح.");
});

const bannerPreview = $("#bannerPreview");
const bannerVideoPreview = $("#bannerVideoPreview");
const defaultBannerImage = "arabic---prim-1.png";
let bannerPreviewObjectUrl = null;

function renderBannerPreview(type, source, ownsObjectUrl = false) {
  if (bannerPreviewObjectUrl) URL.revokeObjectURL(bannerPreviewObjectUrl);
  bannerPreviewObjectUrl = ownsObjectUrl ? source : null;
  bannerVideoPreview.pause();
  bannerVideoPreview.removeAttribute("src");
  bannerVideoPreview.load();
  bannerVideoPreview.hidden = type !== "video";
  bannerPreview.hidden = type === "video";
  if (type === "video") {
    bannerVideoPreview.src = source;
    bannerVideoPreview.load();
  } else {
    bannerPreview.src = source || defaultBannerImage;
  }
}

function getVideoDuration(file) {
  const url = URL.createObjectURL(file);
  return new Promise((resolve, reject) => {
    const video = document.createElement("video");
    let timeout;
    const finish = (callback, value) => {
      clearTimeout(timeout);
      video.onloadedmetadata = null;
      video.onseeked = null;
      video.onerror = null;
      video.removeAttribute("src");
      video.load();
      URL.revokeObjectURL(url);
      callback(value);
    };
    video.preload = "metadata";
    video.onloadedmetadata = () => {
      if (Number.isFinite(video.duration)) {
        finish(resolve, video.duration);
        return;
      }
      video.onseeked = () => finish(resolve, video.duration);
      timeout = setTimeout(() => finish(reject, new Error("تعذر تحديد مدة الفيديو.")), 5000);
      try {
        video.currentTime = Number.MAX_SAFE_INTEGER;
      } catch (error) {
        finish(reject, new Error("تعذر تحديد مدة الفيديو."));
      }
    };
    video.onerror = () => finish(reject, new Error("تعذر قراءة مدة الفيديو."));
    video.src = url;
  });
}

async function validateBannerVideo(file) {
  if (!file.type.startsWith("video/")) throw new Error("يرجى اختيار ملف صورة أو فيديو صالح.");
  const duration = await getVideoDuration(file);
  if (!Number.isFinite(duration) || duration <= 0 || duration > 5) {
    throw new Error("يجب ألا تزيد مدة فيديو البانر عن 5 ثوانٍ.");
  }
}

renderBannerPreview("image", state.bannerImage || defaultBannerImage);
$("#bannerImage").addEventListener("change", async event => {
  const file = event.target.files[0];
  if (!file) return;
  try {
    if (file.type.startsWith("image/")) {
      renderBannerPreview("image", await imageAsDataUrl(file));
    } else {
      await validateBannerVideo(file);
      renderBannerPreview("video", URL.createObjectURL(file), true);
    }
  } catch (error) {
    console.error("تعذرت معاينة وسائط البانر:", error);
    alert(error.message || "تعذرت معاينة الملف.");
    event.target.value = "";
  }
});
$("#saveBannerImage").addEventListener("click", async () => {
  const file = $("#bannerImage").files[0];
  if (!file) {
    alert("اختر صورة أو فيديو للبانر أولًا.");
    return;
  }
  const previousImage = state.bannerImage;
  const previousVideo = state.bannerVideo;
  try {
    if (file.type.startsWith("image/")) {
      state.bannerImage = await imageAsDataUrl(file);
      state.bannerVideo = false;
      if (!saveState()) {
        state.bannerImage = previousImage;
        state.bannerVideo = previousVideo;
        return;
      }
      try {
        await window.bannerMediaStore.removeVideo();
      } catch (error) {
        console.error("تعذر حذف فيديو البانر السابق:", error);
      }
      renderBannerPreview("image", state.bannerImage);
      $("#bannerImage").value = "";
      alert("تم حفظ البانر في هذا المتصفح.");
    } else {
      await validateBannerVideo(file);
      state.bannerImage = "";
      state.bannerVideo = true;
      if (!saveState()) {
        state.bannerImage = previousImage;
        state.bannerVideo = previousVideo;
        return;
      }
      try {
        await window.bannerMediaStore.saveVideo(file);
      } catch (error) {
        state.bannerImage = previousImage;
        state.bannerVideo = previousVideo;
        saveState();
        throw error;
      }
      renderBannerPreview("video", URL.createObjectURL(file), true);
      $("#bannerImage").value = "";
      alert("تم حفظ فيديو البانر في هذا المتصفح.");
    }
  } catch (error) {
    console.error("تعذر حفظ وسائط البانر:", error);
    alert(error.message || "تعذر حفظ الملف.");
  }
});
$("#resetBannerImage").addEventListener("click", async () => {
  const previousImage = state.bannerImage;
  const previousVideo = state.bannerVideo;
  state.bannerImage = "";
  state.bannerVideo = false;
  if (saveState()) {
    try {
      await window.bannerMediaStore.removeVideo();
    } catch (error) {
      console.error("تعذر حذف فيديو البانر:", error);
    }
    renderBannerPreview("image", defaultBannerImage);
    $("#bannerImage").value = "";
    alert("تمت استعادة صورة البانر الأصلية.");
  } else {
    state.bannerImage = previousImage;
    state.bannerVideo = previousVideo;
  }
});

form.addEventListener("submit", async event => {
  event.preventDefault();
  const id = $("#pid").value;
  const product = state.products.find(item => String(item.id) === id);
  if (!product) {
    alert("اختر كتابًا من القائمة أولًا.");
    return;
  }

  const originalPrice = Number($("#basePrice").value);
  const discount = Number($("#discount").value);
  const costPrice = Number($("#costPrice").value);
  const stock = Number($("#stock").value);
  if (!$("#stage").value || !$("#subject").value.trim() || !$("#grade").value.trim() ||
      !Number.isFinite(originalPrice) || originalPrice <= 0 ||
      !Number.isFinite(discount) || discount < 0 || discount > 100 ||
      !Number.isFinite(costPrice) || costPrice < 0 ||
      !Number.isInteger(stock) || stock < 0) {
    alert("أكمل بيانات الكتاب بقيم صحيحة قبل الحفظ.");
    return;
  }

  try {
    const imageFile = $("#image").files[0];
    const image = imageFile ? await imageAsDataUrl(imageFile) : product.image;
    const discountedPrice = Number((originalPrice * (1 - discount / 100)).toFixed(2));
    Object.assign(product, {
      stage: $("#stage").value,
      subject: $("#subject").value.trim(),
      grade: $("#grade").value.trim(),
      originalPrice,
      discountRate: discount / 100,
      price: discountedPrice,
      customerPrice: discountedPrice,
      costPrice,
      stock,
      ...(image ? { image } : {})
    });
    if (saveState()) {
      renderProducts();
      resetForm();
      alert("تم حفظ بيانات الكتاب في هذا المتصفح.");
    }
  } catch (error) {
    console.error("تعذر حفظ صورة الكتاب:", error);
    alert(error.message || "تعذر حفظ الصورة.");
  }
});

$("#productsTable").addEventListener("click", event => {
  const button = event.target.closest("[data-edit]");
  const product = state.products.find(item => String(item.id) === button?.dataset.edit);
  if (product) fillForm(product);
});

$("#exportData").addEventListener("click", () => {
  const saved = readSavedState() || {};
  const data = {
    ...saved,
    products: state.products,
    coupons: state.coupons,
    target: state.target,
    sales: state.sales
  };
  const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: "application/json" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = "selah-store-data.json";
  link.click();
  URL.revokeObjectURL(url);
});

$("#resetData").addEventListener("click", async () => {
  if (!confirm("سيتم استبدال تعديلات المنتجات ببيانات البداية على هذا المتصفح. هل تريد المتابعة؟")) return;
  try {
    const [products, coupons] = await Promise.all([
      fetch("data/products.json").then(response => {
        if (!response.ok) throw new Error("تعذر تحميل بيانات الكتب الأصلية.");
        return response.json();
      }),
      fetch("data/coupons.json").then(response => {
        if (!response.ok) throw new Error("تعذر تحميل بيانات الكوبونات الأصلية.");
        return response.json();
      })
    ]);
    state.products = products;
    state.coupons = coupons;
    if (saveState()) {
      resetForm();
      renderProducts();
      alert("تمت استعادة بيانات البداية.");
    }
  } catch (error) {
    console.error("تعذر استعادة بيانات البداية:", error);
    alert(error.message || "تعذرت استعادة بيانات البداية.");
  }
});


function showAdminAuth(message = "") {
  $("#adminMain").hidden = true;
  $("#adminAuthBackdrop").classList.add("show");
  $("#adminAuthBackdrop").setAttribute("aria-hidden", "false");
  $("#adminAuthError").textContent = message;
  $("#adminWebAuthnStep").hidden = true;
  $("#adminAuthEmail").focus();
}

function lockAdminPanel(message = "سجّل الدخول بحساب المدير للمتابعة.") {
  stopTotiVoice();
  remoteAdminReady = false;
  if (adminMfaExpiryTimer) clearTimeout(adminMfaExpiryTimer);
  adminMfaExpiryTimer = null;
  $("#adminMain").hidden = true;
  $("#adminAuthBackdrop").classList.add("show");
  $("#adminAuthBackdrop").setAttribute("aria-hidden", "false");
  $("#adminAuthError").textContent = message;
  $("#adminAuthPassword").value = "";
  $("#adminWebAuthnStep").hidden = true;
}

async function verifyStoreAdminAccess() {
  const { data: { session }, error: sessionError } = await storeSupabase.auth.getSession();
  if (sessionError) throw sessionError;
  if (!session?.user) return false;

  const { data: allowed, error } = await storeSupabase.rpc("is_store_admin");
  if (error) throw error;
  if (allowed !== true) {
    await storeSupabase.auth.signOut();
    throw new Error("هذا الحساب غير مُضاف إلى قائمة مديري المتجر.");
  }
  return true;
}

const WEBAUTHN_FUNCTION_URL = "https://ysqmjfwddmztwtpwfnma.supabase.co/functions/v1/admin-webauthn";
let webAuthnBrowser = null;

async function webAuthnRequest(action, payload = {}) {
  const { data: { session }, error } = await storeSupabase.auth.getSession();
  if (error) throw error;
  if (!session?.access_token) throw new Error("انتهت جلسة الدخول. أعد تسجيل الدخول.");
  const response = await fetch(WEBAUTHN_FUNCTION_URL, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "Authorization": `Bearer ${session.access_token}`,
      "apikey": supabasePublishableKey,
    },
    body: JSON.stringify({ action, ...payload })
  });
  const result = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(result.error || "تعذر إتمام التحقق الحيوي.");
  return result;
}

async function getWebAuthnBrowser() {
  if (!webAuthnBrowser) {
    webAuthnBrowser = await import("https://esm.sh/@simplewebauthn/browser@13.3.0");
  }
  return webAuthnBrowser;
}

function showWebAuthnStep(message, mode) {
  $("#adminWebAuthnStep").hidden = false;
  $("#adminWebAuthnMessage").textContent = message;
  $("#adminWebAuthnAuthenticate").hidden = mode !== "authenticate";
  $("#adminWebAuthnRegister").hidden = mode !== "register";
  $("#adminEnrollmentSecretWrap").hidden = mode !== "register";
}

async function prepareWebAuthnStep() {
  $("#adminWebAuthnStep").hidden = true;
  $("#adminAuthError").textContent = "";
  try {
    const result = await webAuthnRequest("authentication-options");
    if (result.needsEnrollment) {
      showWebAuthnStep("هذه أول مرة تستخدم فيها التحقق الحيوي. أدخل رمز التفعيل الذي أعددته في Supabase، ثم سجّل بصمة هذا الجهاز أو ميزة التعرف على الوجه.", "register");
    } else {
      showWebAuthnStep("تم التحقق من كلمة المرور. أكمل الخطوة الثانية بالبصمة أو التعرف على الوجه.", "authenticate");
      $("#adminWebAuthnAuthenticate").dataset.options = JSON.stringify(result.options);
    }
  } catch (error) {
    showAdminAuth(error.message || "تعذر تجهيز التحقق الحيوي.");
  }
}

$("#adminWebAuthnRegister").addEventListener("click", async () => {
  const button = $("#adminWebAuthnRegister");
  button.disabled = true;
  try {
    const secret = $("#adminEnrollmentSecret").value;
    if (!secret) throw new Error("أدخل رمز التفعيل أولًا.");
    const { options } = await webAuthnRequest("registration-options", { enrollmentSecret: secret });
    const browser = await getWebAuthnBrowser();
    const attestation = await browser.startRegistration({ optionsJSON: options });
    await webAuthnRequest("registration-verify", { response: attestation });
    $("#adminEnrollmentSecret").value = "";
    await prepareWebAuthnStep();
    $("#adminWebAuthnMessage").textContent = "تم تسجيل وسيلة التحقق بنجاح. اضغط زر التحقق الحيوي لإكمال الدخول.";
  } catch (error) {
    console.error("فشل تسجيل وسيلة التحقق:", error);
    $("#adminAuthError").textContent = error.message || "تعذر تسجيل البصمة.";
  } finally {
    button.disabled = false;
  }
});

$("#adminWebAuthnAuthenticate").addEventListener("click", async () => {
  const button = $("#adminWebAuthnAuthenticate");
  button.disabled = true;
  try {
    const options = JSON.parse(button.dataset.options || "null");
    if (!options) throw new Error("انتهت صلاحية طلب التحقق. أعد المحاولة.");
    const browser = await getWebAuthnBrowser();
    const assertion = await browser.startAuthentication({ optionsJSON: options });
    const verified = await webAuthnRequest("authentication-verify", { response: assertion });
    if (adminMfaExpiryTimer) clearTimeout(adminMfaExpiryTimer);
    const remaining = Math.max(0, Date.parse(verified.expiresAt) - Date.now());
    adminMfaExpiryTimer = setTimeout(async () => {
      remoteAdminReady = false;
      await storeSupabase.auth.signOut();
      lockAdminPanel("انتهت صلاحية التحقق الحيوي. سجّل الدخول وأكمل التحقق مرة أخرى.");
    }, remaining);
    await openAdminAfterAuthentication();
  } catch (error) {
    console.error("فشل التحقق الحيوي:", error);
    $("#adminAuthError").textContent = error.message || "لم ينجح التحقق الحيوي. حاول مرة أخرى.";
    try { await prepareWebAuthnStep(); } catch (_) {}
  } finally {
    button.disabled = false;
  }
});

async function openAdminAfterAuthentication() {
  if (!await verifyStoreAdminAccess()) {
    showAdminAuth("أدخل بريد وكلمة مرور حساب المدير.");
    return;
  }
  $("#adminAuthBackdrop").classList.remove("show");
  $("#adminAuthBackdrop").setAttribute("aria-hidden", "true");
  $("#adminMain").hidden = false;
  if (!adminInitialized) {
    adminInitialized = true;
    await init();
  }
}

$("#adminAuthForm").addEventListener("submit", async event => {
  event.preventDefault();
  const button = $("#adminAuthSubmit");
  button.disabled = true;
  button.textContent = "جارٍ التحقق…";
  $("#adminAuthError").textContent = "";
  try {
    const { error } = await storeSupabase.auth.signInWithPassword({
      email: $("#adminAuthEmail").value.trim(),
      password: $("#adminAuthPassword").value
    });
    if (error) throw error;
    $("#adminAuthPassword").value = "";
    await prepareWebAuthnStep();
  } catch (error) {
    console.error("فشل التحقق من مدير المتجر:", error);
    showAdminAuth(error.message || "تعذر تسجيل الدخول. تحقق من البيانات وصلاحية حساب المدير.");
  } finally {
    button.disabled = false;
    button.textContent = "التحقق من كلمة المرور";
  }
});

async function bootstrapAdminAccess() {
  try {
    const { storeSupabase: client, SUPABASE_PUBLISHABLE_KEY } = await import("./store-api.js");
    storeSupabase = client;
    supabasePublishableKey = SUPABASE_PUBLISHABLE_KEY;
    const { data: { session }, error } = await storeSupabase.auth.getSession();
    if (error) throw error;
    if (session) {
      await prepareWebAuthnStep();
    } else {
      showAdminAuth("سجّل الدخول ببريد وكلمة مرور حساب المدير.");
    }
    storeSupabase.auth.onAuthStateChange((event) => {
      if (event === "SIGNED_OUT") lockAdminPanel("تم تسجيل الخروج. سجّل الدخول مرة أخرى.");
    });
  } catch (error) {
    console.error("تعذر تهيئة حماية لوحة الإدارة:", error);
    showAdminAuth(error.message || "تعذر الاتصال بخدمة تسجيل الدخول. أعد المحاولة لاحقًا.");
  }
}

async function init() {
  const saved = readSavedState();
  let baseProducts = [];
  let baseCoupons = [];
  try {
    [baseProducts, baseCoupons] = await Promise.all([
      fetch("data/products.json").then(response => {
        if (!response.ok) throw new Error("تعذر تحميل قائمة الكتب.");
        return response.json();
      }),
      fetch("data/coupons.json").then(response => {
        if (!response.ok) throw new Error("تعذر تحميل قائمة الكوبونات.");
        return response.json();
      })
    ]);
  } catch (error) {
    console.error("تعذر تحميل بيانات البداية:", error);
    if (!Array.isArray(saved?.products)) {
      alert("تعذر تحميل البيانات. افتح الصفحة عبر الاستضافة أو خادم محلي بدل فتح الملف مباشرة.");
      return;
    }
  }

  state.products = Array.isArray(saved?.products) ? saved.products : baseProducts;
  state.coupons = Array.isArray(saved?.coupons) ? saved.coupons : baseCoupons;
  state.target = Number(saved?.target) || 0;
  state.sales = Array.isArray(saved?.sales) ? saved.sales : [];
  state.bannerImage = typeof saved?.bannerImage === "string" ? saved.bannerImage : "";
  state.bannerVideo = saved?.bannerVideo === true;
  state.giftCampaign = normalizeGiftCampaign(saved?.giftCampaign);
  fillGiftCampaignForm();
  const savedLayout = saved?.storefrontLayout;
  if (savedLayout && typeof savedLayout === "object") {
    state.storefrontLayout = {
      couponPlacement: placementOptions.includes(savedLayout.couponPlacement) ? savedLayout.couponPlacement : "after-hero",
      teacherPlacement: placementOptions.includes(savedLayout.teacherPlacement) ? savedLayout.teacherPlacement : "before-catalog",
      giftPlacement: placementOptions.includes(savedLayout.giftPlacement) ? savedLayout.giftPlacement : "after-catalog",
      giftProductIds: Array.isArray(savedLayout.giftProductIds) ? savedLayout.giftProductIds : []
    };
  }
  $("#couponPlacement").value = state.storefrontLayout.couponPlacement;
  $("#teacherPlacement").value = state.storefrontLayout.teacherPlacement;
  $("#giftPlacement").value = state.storefrontLayout.giftPlacement;
  if (state.bannerVideo) {
    try {
      const video = await window.bannerMediaStore.loadVideo();
      if (!video) throw new Error("لم يُعثر على فيديو البانر المحفوظ.");
      renderBannerPreview("video", URL.createObjectURL(video), true);
    } catch (error) {
      console.error("تعذر تحميل فيديو البانر المحفوظ:", error);
      renderBannerPreview("image", state.bannerImage || defaultBannerImage);
      alert("تعذر تحميل فيديو البانر المحفوظ. اختره مجددًا من جهازك.");
    }
  } else {
    renderBannerPreview("image", state.bannerImage || defaultBannerImage);
  }
  renderProducts();
  await initializeRemoteManagement();
}

bootstrapAdminAccess();



// Toti voice assistant: rendered only inside the MFA-protected admin area.
// It currently answers verified order-summary questions; full generative chat
// requires a secured server endpoint and is intentionally not exposed in the browser.
let totiRecognition = null;
let totiBusy = false;

function stopTotiVoice() {
  try { totiRecognition?.stop(); } catch (_) {}
  totiRecognition = null;
  if ("speechSynthesis" in window) window.speechSynthesis.cancel();
  const listen = $("#totiListen");
  if (listen) listen.disabled = false;
}

function chooseTotiArabicVoice() {
  if (!("speechSynthesis" in window)) return null;
  const voices = window.speechSynthesis.getVoices();
  const arabicVoices = voices.filter(voice => /^ar([_-]|$)/i.test(voice.lang));
  // Prefer a voice whose published name clearly identifies it as feminine.
  // Voice gender metadata is not standardized, so fall back to Egyptian Arabic.
  const feminineName = /female|woman|zira|hoda|houda|salma|sara|sarah|laila|layla|noura|noora|amira|mona|yasmin|yasmine/i;
  return arabicVoices.find(voice => feminineName.test(voice.name))
    || arabicVoices.find(voice => /^ar[-_]eg/i.test(voice.lang))
    || arabicVoices[0]
    || null;
}

function speakToti(message) {
  if (!("speechSynthesis" in window)) return;
  window.speechSynthesis.cancel();
  const utterance = new SpeechSynthesisUtterance(message);
  utterance.lang = "ar-EG";
  utterance.rate = 0.91;
  utterance.pitch = 1.22;
  const arabicVoice = chooseTotiArabicVoice();
  if (arabicVoice) utterance.voice = arabicVoice;
  window.speechSynthesis.speak(utterance);
}

function setTotiAnswer(message, shouldSpeak = true) {
  $("#totiAnswer").textContent = message;
  $("#totiStatus").textContent = "توتي جاهزة.";
  if (shouldSpeak) speakToti(message);
}

async function askToti(question) {
  if (!remoteAdminReady || !storeSupabase) {
    setTotiAnswer("لا أستطيع عرض بيانات المتجر قبل تسجيل دخول المدير والتحقق بالبصمة.", true);
    return;
  }
  const q = String(question || "").trim().toLocaleLowerCase("ar-EG");
  if (!q) {
    setTotiAnswer("اتفضل اسألني عن طلبيات اليوم أو إجمالي المبيعات أو المقبوضات أو المديونيات.", true);
    return;
  }
  const knownReportIntent = /(طلب|طلبات|طلبي|طلبيات|مبيع|مبيعات|تحصيل|مقبوض|مديون|دين|متأخر|حالة)/u.test(q);
  if (!knownReportIntent) {
    setTotiAnswer("حاليًا أقدر أجيب تقارير الطلبيات والمبيعات والتحصيل والمديونيات. المحادثة الذكية المفتوحة تحتاج ربط الخادم الآمن أولًا.", true);
    return;
  }
  $("#totiStatus").textContent = "لحظة، براجع بيانات المتجر المحمية…";
  try {
    const { data, error } = await storeSupabase.rpc("admin_store_order_summary");
    if (error) throw error;
    if (!data || typeof data !== "object") throw new Error("لم تصل بيانات التقرير بشكل صحيح.");
    const money = value => new Intl.NumberFormat("ar-EG", { style:"currency", currency:"EGP", maximumFractionDigits:2 }).format(Number(value)||0);
    let answer;
    if (/اليوم/u.test(q) && /(طلب|طلبات|طلبي|طلبيات)/u.test(q)) {
      answer = "عدد طلبيات اليوم " + (Number(data.orders_today)||0) + " طلبية.";
    } else if (/اليوم/u.test(q) && /(مبيع|مبيعات)/u.test(q)) {
      answer = "قيمة مبيعات اليوم " + money(data.sales_today) + ".";
    } else if (/(مديون|دين|متأخر|متبقي)/u.test(q)) {
      answer = "إجمالي المبالغ المستحقة على الطلبيات " + money(data.receivables_total) + ".";
    } else if (/(مقبوض|تحصيل|كاش)/u.test(q)) {
      answer = "إجمالي المبالغ المسجلة كمحصلة " + money(data.collected_total) + ".";
    } else if (/(إجمالي|كل|عدد)/u.test(q) && /(طلب|طلبات|طلبي|طلبيات)/u.test(q)) {
      answer = "إجمالي الطلبيات المسجلة " + (Number(data.orders_total)||0) + " طلبية.";
    } else if (/(حالة|موقف|جديد|تجهيز)/u.test(q)) {
      answer = "الطلبيات الجديدة " + (Number(data.pending_orders)||0)
        + "، والمؤكدة " + (Number(data.confirmed_orders)||0)
        + "، وقيد التجهيز " + (Number(data.preparing_orders)||0)
        + "، والجاهزة " + (Number(data.ready_orders)||0)
        + "، والمسلمة " + (Number(data.delivered_orders)||0) + ".";
    } else {
      answer = "إجمالي المبيعات " + money(data.sales_total)
        + "، والمبالغ المحصلة " + money(data.collected_total)
        + "، والمبالغ المستحقة " + money(data.receivables_total)
        + "، وعدد الطلبيات " + (Number(data.orders_total)||0) + ".";
    }
    setTotiAnswer(answer, true);
  } catch (error) {
    console.error("Toti report request failed:", error);
    setTotiAnswer("تعذر قراءة التقرير. تأكد أن ترحيل إدارة الطلبيات تم تطبيقه على Supabase، وأن جلسة المدير والبصمة ما زالت صالحة.", true);
  }
}

$("#totiAsk")?.addEventListener("click", () => askToti($("#totiQuestion").value));
$("#totiQuestion")?.addEventListener("keydown", event => {
  if (event.key === "Enter") askToti($("#totiQuestion").value);
});
$("#totiRefresh")?.addEventListener("click", () => askToti("اعرض ملخص الطلبيات والمبيعات والتحصيل والمديونيات"));
$("#totiStop")?.addEventListener("click", stopTotiVoice);
$("#totiListen")?.addEventListener("click", () => {
  const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!SpeechRecognition) {
    setTotiAnswer("المتصفح الحالي لا يدعم تحويل الكلام إلى نص. اكتب سؤالك في الخانة وسأجيبك.", true);
    return;
  }
  stopTotiVoice();
  const recognition = new SpeechRecognition();
  totiRecognition = recognition;
  recognition.lang = "ar-EG";
  recognition.interimResults = false;
  recognition.maxAlternatives = 1;
  recognition.onstart = () => {
    $("#totiListen").disabled = true;
    $("#totiStatus").textContent = "أنا سامعاك، اتفضل اتكلم…";
  };
  recognition.onresult = event => {
    const transcript = event.results?.[0]?.[0]?.transcript || "";
    $("#totiQuestion").value = transcript;
    askToti(transcript);
  };
  recognition.onerror = event => {
    $("#totiStatus").textContent = event.error === "not-allowed"
      ? "اسمح للمتصفح باستخدام الميكروفون لتجربة الصوت."
      : "لم أتمكن من سماع السؤال. جرّب مرة أخرى أو اكتب سؤالك.";
  };
  recognition.onend = () => {
    $("#totiListen").disabled = false;
    totiRecognition = null;
  };
  try { recognition.start(); }
  catch (error) {
    $("#totiListen").disabled = false;
    $("#totiStatus").textContent = "تعذر تشغيل الميكروفون. جرّب مرة أخرى.";
  }
});

function renderSuggestions() {
  const table = $("#suggestionsTable");
  if (!table) return;
  let suggestions = [];
  try {
    suggestions = JSON.parse(localStorage.getItem("selah_ai_suggestions") || "[]");
  } catch (error) {
    suggestions = [];
  }
  table.replaceChildren();
  suggestions.slice().reverse().forEach(item => {
    const row = document.createElement("tr");
    [item.text, item.createdAt ? new Date(item.createdAt).toLocaleString("ar-EG") : ""]
      .forEach(value => {
        const cell = document.createElement("td");
        cell.textContent = value;
        row.append(cell);
      });
    table.append(row);
  });
}

["#aiApiEndpoint", "#aiApiKey"].forEach(selector => {
  const input = $(selector);
  if (!input) return;
  input.disabled = true;
  input.value = "";
  input.placeholder = selector === "#aiApiKey"
    ? "لا تدخل مفتاحًا سريًا في نسخة المتصفح"
    : "غير متصل — يتطلب خادمًا آمنًا";
  input.previousElementSibling.textContent = selector === "#aiApiKey"
    ? "مفتاح API (يتطلب خادمًا آمنًا)"
    : "عنوان API (يتطلب خادمًا آمنًا)";
});
const saveAiConfig = $("#saveAiConfig");
if (saveAiConfig) {
  saveAiConfig.disabled = true;
  saveAiConfig.textContent = "الربط يتطلب خادمًا آمنًا";
}
sessionStorage.removeItem("selah_ai_endpoint");
sessionStorage.removeItem("selah_ai_key");

$("#createInvoiceDraft")?.addEventListener("click", () => {
  const saved = readSavedState() || {};
  const cart = Array.isArray(saved.cart) ? saved.cart : [];
  const lines = cart.map(item => {
    const product = state.products.find(candidate => String(candidate.id) === String(item.id));
    return product ? { product, quantity: Number(item.quantity) || 0 } : null;
  }).filter(Boolean).filter(line => line.quantity > 0);
  const output = $("#aiAdminOutput");
  if (!lines.length) {
    output.value = "لا توجد عناصر في سلة الزائر حاليًا.";
    return;
  }
  let total = 0;
  const invoice = ["مسودة فاتورة – سلاح التلميذ"];
  lines.forEach(({ product, quantity }) => {
    const price = salePrice(product);
    total += price * quantity;
    invoice.push(`- ${product.name} × ${quantity} — ${formatPrice(price * quantity)}`);
  });
  invoice.push(`الإجمالي: ${formatPrice(total)}`);
  output.value = invoice.join("\n");
});

$("#createOverdueReminder")?.addEventListener("click", () => {
  $("#aiAdminOutput").value =
    "تنبيه استحقاق:\nمرحبًا، نود تذكيركم بأن دفعة فاتورة سلاح التلميذ وصلت إلى تاريخ الاستحقاق. " +
    "يرجى التواصل لتأكيد المبلغ وتاريخ السداد.";
});

renderSuggestions();
