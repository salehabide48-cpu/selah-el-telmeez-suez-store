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
let remoteAdminReady = false;
let adminInitialized = false;
let knownSurveyComplaintIds = null;
let surveyComplaintPollTimer = null;
let lastCashReminderSignature = "";
let remoteBookCoverIds = new Set();
let remoteBookCoversLoaded = false;
let baseCatalogOrder = new Map();
let inventoryAlertBooks = [];
let inventoryAlertThresholds = new Map();
let productCostById = new Map();

const APPROVED_PRODUCT_PRICING = Object.freeze({
  19:{originalPrice:185,discountRate:0.21,marginPerCopy:1.16},
  8:{originalPrice:185,discountRate:0.21,marginPerCopy:1.16},
  30:{originalPrice:195,discountRate:0.21,marginPerCopy:1.16},
  12:{originalPrice:220,discountRate:0.21,marginPerCopy:1.16},
  9:{originalPrice:220,discountRate:0.21,marginPerCopy:1.16},
  13:{originalPrice:220,discountRate:0.21,marginPerCopy:1.16},
  2:{originalPrice:175,discountRate:0.21,marginPerCopy:1.16},
  1:{originalPrice:175,discountRate:0.21,marginPerCopy:1.16},
  21:{originalPrice:185,discountRate:0.21,marginPerCopy:1.16},
  3:{originalPrice:195,discountRate:0.21,marginPerCopy:1.16},
  22:{originalPrice:195,discountRate:0.21,marginPerCopy:1.16},
  4:{originalPrice:195,discountRate:0.21,marginPerCopy:1.16},
  20:{originalPrice:160,discountRate:0.30,marginPerCopy:5.60},
  11:{originalPrice:175,discountRate:0.30,marginPerCopy:5.60},
  5:{originalPrice:180,discountRate:0.30,marginPerCopy:5.60},
  25:{originalPrice:185,discountRate:0.30,marginPerCopy:5.60},
  16:{originalPrice:190,discountRate:0.30,marginPerCopy:5.60},
  17:{originalPrice:195,discountRate:0.30,marginPerCopy:5.60},
  26:{originalPrice:175,discountRate:0.21,marginPerCopy:1.16},
  15:{originalPrice:175,discountRate:0.21,marginPerCopy:1.16},
  32:{originalPrice:175,discountRate:0.21,marginPerCopy:1.16},
  29:{originalPrice:190,discountRate:0.21,marginPerCopy:1.16},
  6:{originalPrice:185,discountRate:0.21,marginPerCopy:1.16},
  14:{originalPrice:185,discountRate:0.21,marginPerCopy:1.16},
  31:{originalPrice:215,discountRate:0.24,marginPerCopy:2.05},
  24:{originalPrice:210,discountRate:0.24,marginPerCopy:2.05},
  18:{originalPrice:200,discountRate:0.24,marginPerCopy:2.05},
  28:{originalPrice:175,discountRate:0.24,marginPerCopy:2.05},
  10:{originalPrice:180,discountRate:0.24,marginPerCopy:2.05},
  23:{originalPrice:175,discountRate:0.24,marginPerCopy:2.05},
  27:{originalPrice:175,discountRate:0.24,marginPerCopy:2.05},
  7:{originalPrice:185,discountRate:0.24,marginPerCopy:2.05},
  33:{originalPrice:175,discountRate:0.24,marginPerCopy:2.05}
});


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

function applyPrimaryEnglishDiscount(products) {
  return (Array.isArray(products) ? products : []).map(product => {
    const stage = String(product?.stage || "").trim().toLocaleLowerCase("ar");
    const subject = String(product?.subject || "").trim();
    const name = String(product?.name || "").trim();
    const isPrimary = ["ابتدائي", "ابتدائى", "primary"].includes(stage);
    const isEnglish = /^(?:اللغة\s*)?(?:إنجليزي|انجليزي|إنجليزية|انجليزية|english)$/i.test(subject) ||
      /(?:إنجليزي|انجليزي|إنجليزية|انجليزية|انجليزيه|انجليزية)/i.test(name);
    const originalPrice = Number(product?.originalPrice);
    if (!isPrimary || !isEnglish || !Number.isFinite(originalPrice) || originalPrice <= 0) return product;
    const discountedPrice = Number((originalPrice * 0.7).toFixed(2));
    return { ...product, discountRate: 0.3, price: discountedPrice, customerPrice: discountedPrice };
  });
}

function salePrice(product) {
  return Number(product.customerPrice ?? product.price) || 0;
}

function costPrice(product) {
  const value = product.costPrice ?? product.cost;
  if (value === undefined || value === null || value === "") return null;
  const cost = Number(value);
  return Number.isFinite(cost) && cost >= 0 ? cost : null;
}

function buildStoreProfitSummary(products, deliveredOrders, costsById, approvedPricingOverride) {
  const approvedPricing = approvedPricingOverride || (typeof APPROVED_PRODUCT_PRICING === "undefined" ? {} : APPROVED_PRODUCT_PRICING);
  const rows = Array.isArray(products) ? products : [];
  let inventoryCost = 0;
  let inventorySale = 0;
  let coverSale = 0;
  let missingInventoryCosts = 0;
  let unusualInventoryMargins = 0;
  let stockQuantity = 0;
  let expectedMarginProfit = 0;
  let expectedMarginQuantity = 0;
  let missingExpectedProfitProducts = 0;

  rows.forEach(product => {
    const quantity = Math.max(0, Number(product.stock) || 0);
    const sellingPrice = salePrice(product);
    const approved = approvedPricing[Number(product.id)];
    // The approved report cost is derived from the actual discounted sale price.
    // This is a display/report calculation only; it never writes to product data.
    const approvedMargin = approved && Number(approved.marginPerCopy);
    const cost = Number.isFinite(approvedMargin)
      ? Number((sellingPrice - approvedMargin).toFixed(2))
      : costPrice(product);
    stockQuantity += quantity;
    if (quantity > 0 && Number.isFinite(approvedMargin)) {
      expectedMarginProfit += quantity * approvedMargin;
      expectedMarginQuantity += quantity;
    } else if (quantity > 0) missingExpectedProfitProducts++;
    coverSale += quantity * (Number(product.originalPrice) || 0);
    inventorySale += quantity * sellingPrice;
    if (quantity > 0 && (cost === null || !Number.isFinite(cost) || cost <= 0)) missingInventoryCosts++;
    else {
      inventoryCost += quantity * (cost || 0);
      const unitProfit = sellingPrice - cost;
      if (unitProfit < 0 || (sellingPrice > 0 && unitProfit > sellingPrice * 0.5)) unusualInventoryMargins++;
    }
  });

  let deliveredRevenue = 0;
  let deliveredCost = 0;
  let deliveredQuantity = 0;
  let missingDeliveredCosts = 0;
  let deliveredMarginProfit = 0;
  let deliveredMarginQuantity = 0;
  (Array.isArray(deliveredOrders) ? deliveredOrders : []).forEach(order => {
    (Array.isArray(order.items) ? order.items : []).forEach(item => {
      if (item.item_type && item.item_type !== "book") return;
      const productId = Number(item.product_id);
      const quantity = Math.max(0, Number(item.quantity) || 0);
      const approved = approvedPricing[productId];
      const unitPrice = approved
        ? Number((approved.originalPrice * (1 - approved.discountRate)).toFixed(2))
        : Number(item.unit_price);
      if (!Number.isFinite(productId) || quantity <= 0 || !Number.isFinite(unitPrice)) return;
      deliveredQuantity += quantity;
      deliveredRevenue += quantity * unitPrice;
      if (approved && Number.isFinite(Number(approved.marginPerCopy))) {
        deliveredMarginProfit += quantity * Number(approved.marginPerCopy);
        deliveredMarginQuantity += quantity;
      }
      const rawCost = costsById instanceof Map ? costsById.get(productId) : null;
      const cost = rawCost === null || rawCost === undefined ? null : Number(rawCost);
      if (!Number.isFinite(cost) || cost <= 0) missingDeliveredCosts++;
      else deliveredCost += quantity * cost;
    });
  });

  const inventoryComplete = missingInventoryCosts === 0;
  const deliveredComplete = missingDeliveredCosts === 0;
  const expectedProfit = missingExpectedProfitProducts === 0 && expectedMarginQuantity > 0
    ? expectedMarginProfit
    : expectedMarginQuantity === 0 && inventoryComplete && unusualInventoryMargins === 0
      ? inventorySale - inventoryCost
      : null;
  const deliveredProfit = deliveredQuantity > 0 && deliveredMarginQuantity === deliveredQuantity
    ? deliveredMarginProfit
    : deliveredComplete ? deliveredRevenue - deliveredCost : null;
  return {
    stockQuantity,
    coverSale,
    inventorySale,
    inventoryCost,
    inventoryCostComplete: inventoryComplete,
    expectedProfit,
    expectedMarginQuantity,
    missingExpectedProfitProducts,
    expectedMarginPercent: expectedProfit !== null && inventorySale > 0 ? expectedProfit / inventorySale * 100 : null,
    missingInventoryCosts,
    unusualInventoryMargins,
    deliveredQuantity,
    deliveredRevenue,
    deliveredCost,
    deliveredCostComplete: deliveredComplete,
    deliveredProfit,
    deliveredMarginPercent: deliveredProfit !== null && deliveredRevenue > 0 ? deliveredProfit / deliveredRevenue * 100 : null,
    missingDeliveredCosts
  };
}

function renderStats() {
  const sold = state.sales.reduce((sum, sale) => sum + (Number(sale.quantity) || 0), 0);
  const summary = buildStoreProfitSummary(state.products, window.__storeDeliveredOrders || [], productCostById);
  const set = (selector, value) => {
    const node = $(selector);
    if (node) node.textContent = value;
  };

  $("#targetStat").textContent = state.target;
  $("#soldStat").textContent = sold;
  $("#remainingStat").textContent = Math.max(0, state.target - sold);
  set("#stockValue", formatPrice(summary.inventoryCost) + (summary.inventoryCostComplete ? "" : " (ناقص)"));
  set("#salesValue", formatPrice(summary.inventorySale));
  const expectedProfitUnavailable = summary.missingExpectedProfitProducts ? "هامش ربح ناقص" : summary.unusualInventoryMargins ? "راجع التكلفة" : "—";
  set("#profitValue", summary.expectedProfit === null ? expectedProfitUnavailable : formatPrice(summary.expectedProfit));
  set("#coverSalesValue", formatPrice(summary.coverSale));
  set("#profitMarginValue", summary.expectedMarginPercent === null ? expectedProfitUnavailable : summary.expectedMarginPercent.toFixed(2) + "%");
  set("#deliveredSalesValue", formatPrice(summary.deliveredRevenue));
  set("#deliveredCostValue", formatPrice(summary.deliveredCost) + (summary.deliveredCostComplete ? "" : " (ناقص)"));
  set("#deliveredProfitValue", summary.deliveredProfit === null ? "تكلفة ناقصة" : formatPrice(summary.deliveredProfit));
  set("#deliveredMarginValue", summary.deliveredMarginPercent === null ? "—" : summary.deliveredMarginPercent.toFixed(2) + "%");
  const status = $("#profitReportStatus");
  if (status) {
    const notes = [];
    if (summary.missingInventoryCosts) notes.push("يوجد " + summary.missingInventoryCosts + " كتاب بتكلفة شراء فعلية غير مسجلة؛ لذلك إجمالي تكلفة الشراء المعروض جزئي وموسوم بأنه ناقص.");
    if (summary.missingExpectedProfitProducts) notes.push("يوجد " + summary.missingExpectedProfitProducts + " كتابًا به مخزون دون هامش ربح معتمد؛ لذلك إجمالي الربح المتوقع غير مكتمل.");
    if (summary.missingDeliveredCosts) notes.push("توجد " + summary.missingDeliveredCosts + " بنود كتب مسلّمة بلا تكلفة شراء صالحة.");
    if (summary.unusualInventoryMargins && summary.expectedProfit === null) notes.push("توجد " + summary.unusualInventoryMargins + " كتب بتكلفة مسجلة غير معتادة؛ راجعها.");
    status.textContent = notes.join(" ") || "الربح المتوقع محسوب من هامش الربح المعتمد لكل نسخة × المخزون. تكلفة الشراء الفعلية معروضة بشكل مستقل، وقد تظل ناقصة حتى استكمال تسجيلها. لم يتم تعديل الفواتير المحفوظة أو دفتر التحصيل.";
  }
  $("#target").value = state.target;
}

function addRemoteManagementPanel() {
  const panel = document.createElement("section");
  panel.className = "panel";
  panel.id = "remoteManagement";
  panel.innerHTML = `
    <h2>الطلبات والمبيعات المشتركة</h2>
    <p class="muted">طلبات العملاء تظل معلّقة حتى مراجعة الفاتورة واعتمادها من المدير. يلزم تسجيل دخول مدير Supabase.</p>
    <div class="admin-actions"><span class="muted">تم التحقق من حساب المدير لهذه الجلسة.</span><button class="btn secondary" id="storeAdminLock" type="button">قفل الإدارة الآن</button><button class="btn secondary" id="storeAdminLogout" type="button">تسجيل الخروج من الإدارة</button></div>
    <p id="remoteAdminStatus" class="muted" role="status">جارٍ الاتصال بنظام الطلبات…</p>
    <section class="panel" id="cashDrawerPanel">
      <h3>درج الكاش (الخزينة)</h3><p id="cashDrawerStatus" class="muted" role="status">جارٍ تحميل حالة الدرج…</p>
      <div class="admin-actions"><label>رصيد بداية الوردية <input id="drawerOpeningBalance" type="number" min="0" step="0.01" value="0"></label><button class="btn primary" id="openCashDrawer" type="button">فتح درج الخزينة</button><button class="btn secondary" id="closeCashDrawer" type="button" disabled>إغلاق الدرج بعد الجرد</button></div>
      <div class="admin-actions"><label>قيمة المصروف <input id="drawerExpenseAmount" type="number" min="0.01" step="0.01"></label><label>بيان المصروف <input id="drawerExpenseDescription" type="text" maxlength="500"></label><button class="btn secondary" id="addDrawerExpense" type="button" disabled>تسجيل مصروف</button></div>
      <p class="muted">لا يُسجل أي قبض تلقائيًا. تسجيل المقبوض النقدي يتطلب تأكيد استلامه فعليًا.</p>
    </section>
    <section class="panel" id="financeLedgerPanel">
      <h3>دفتر التحصيل الموحد</h3>
      <p class="muted">النقدية تُسجل في الدرج ودفتر التحصيل معًا. تحويلات InstaPay وفودافون كاش تظل معلّقة حتى مراجعتها واعتمادها. لا تُسجل التحويلات الإلكترونية في درج النقدية.</p>
      <div class="stats" id="financeLedgerStats">
        <div class="stat">إجمالي الفواتير المسلّمة<b id="financeDeliveredTotal">—</b></div>
        <div class="stat">إجمالي المحصّل<b id="financeCollectedTotal">—</b></div>
        <div class="stat">الدفع عند الاستلام<b id="financeCodTotal">—</b></div>
        <div class="stat">إنستا باي<b id="financeInstapayTotal">—</b></div>
        <div class="stat">فودافون كاش<b id="financeVodafoneTotal">—</b></div>
        <div class="stat">إجمالي المتبقي<b id="financeRemainingTotal">—</b></div>
        <div class="stat">إجمالي المرتجعات<b id="financeRefundTotal">—</b></div>
        <div class="stat">صافي التحصيل<b id="financeNetTotal">—</b></div>
      </div>
      <h4>تسجيل تحويل إلكتروني للمراجعة</h4>
      <form id="financeLedgerForm">
        <div class="grid">
          <div class="field"><label for="financeOrderSelect">الفاتورة المسلّمة</label><select id="financeOrderSelect" required><option value="">اختر فاتورة</option></select></div>
          <div class="field"><label for="financeAmount">المبلغ المحوّل (جنيه)</label><input id="financeAmount" type="number" min="0.01" step="0.01" required></div>
          <div class="field"><label for="financeReference">مرجع التحويل</label><input id="financeReference" maxlength="180" required></div>
          <div class="field"><label for="financeProofUrl">رابط إثبات التحويل (اختياري)</label><input id="financeProofUrl" type="url" maxlength="2000" placeholder="https://..."></div>
          <div class="field"><label for="financeClaimNote">ملاحظة (اختياري)</label><input id="financeClaimNote" maxlength="500"></div>
        </div>
        <button class="btn primary" type="submit">تسجيل التحويل في انتظار المراجعة</button>
      </form>
      <p id="financeLedgerStatus" class="muted" role="status">جارٍ تحميل دفتر التحصيل…</p>
      <div class="scroll"><table><thead><tr><th>التاريخ</th><th>الفاتورة / العميل</th><th>الوسيلة</th><th>المبلغ</th><th>الحالة</th><th>مرجع العملية / الإثبات</th><th>الإجراء</th></tr></thead><tbody id="financeReceiptsTable"></tbody></table></div>
    </section>
    <section class="panel" id="stagePostersAdmin">
      <h3>توزيع بانرات المراحل</h3>
      <p class="muted">ارفع بانرًا مستقلًا لكل موضع. يظهر بانر الإنجليزي قبل كتب اللغة الإنجليزية الابتدائية، وبانر الابتدائي قبل بقية كتب الابتدائي، وبانر الإعدادي قبل كتب الإعدادي.</p>
      <div class="grid">
        <div class="field"><label>بانر اللغة الإنجليزية – ابتدائي</label><img class="banner-preview" data-poster-preview="primary-english-before" hidden><input type="file" accept="image/png,image/jpeg,image/webp" data-poster-file="primary-english-before"><button class="btn primary" type="button" data-poster-save="primary-english-before">حفظ بانر الإنجليزي</button><button class="btn secondary" type="button" data-poster-remove="primary-english-before">إخفاء البانر</button></div>
        <div class="field"><label>بانر المرحلة الابتدائية</label><img class="banner-preview" data-poster-preview="primary-before" hidden><input type="file" accept="image/png,image/jpeg,image/webp" data-poster-file="primary-before"><button class="btn primary" type="button" data-poster-save="primary-before">حفظ بانر الابتدائي</button><button class="btn secondary" type="button" data-poster-remove="primary-before">إخفاء البانر</button></div>
        <div class="field"><label>بانر المرحلة الإعدادية</label><img class="banner-preview" data-poster-preview="preparatory-before" hidden><input type="file" accept="image/png,image/jpeg,image/webp" data-poster-file="preparatory-before"><button class="btn primary" type="button" data-poster-save="preparatory-before">حفظ بانر الإعدادي</button><button class="btn secondary" type="button" data-poster-remove="preparatory-before">إخفاء البانر</button></div>
      </div>
      <p id="stagePostersAdminStatus" class="muted" role="status">جارٍ تحميل البانرات…</p>
    </section>
    <div class="admin-actions">
      <button class="btn secondary" id="toggleOrders" type="button" disabled>تفعيل/إيقاف الطلبات</button>
      <button class="btn secondary" id="refreshOrders" type="button" disabled>تحديث الطلبات والمبيعات</button>
    </div>
    <h3 id="ordersHeading">الطلبات المسجلة (${state.ordersEnabled ? "الاستقبال مفعّل" : "الاستقبال متوقف"})</h3>
    <div class="scroll"><table><thead><tr><th>التاريخ</th><th>العميل</th><th>الهاتف</th><th>الكتب والكوبونات والكميات</th><th>الإجمالي</th><th>الحالة</th><th>الإجراء</th></tr></thead><tbody id="remoteOrdersTable"></tbody></table></div>
    <section class="panel" id="storeSurveyComplaintsPanel"><div class="admin-actions" style="align-items:center;justify-content:space-between"><h3>الشكاوى — استبيان تطوير المنتجات</h3><button class="btn secondary" id="refreshSurveyComplaints" type="button">تحديث الشكاوى</button></div><p id="surveyComplaintsStatus" class="muted" role="status">جارٍ تحميل الشكاوى…</p><div class="scroll"><table><thead><tr><th>التاريخ</th><th>التقييم</th><th>اسم المدرس</th><th>رقم التليفون</th><th>الملاحظة</th></tr></thead><tbody id="surveyComplaintsTable"></tbody></table></div></section>
    <section class="panel" id="storeAppCouponsAdmin">
      <h3>إدارة كوبونات تطبيق سلاح التلميذ</h3>
      <p class="muted">عدّل صورة كل كوبون ومخزونه وسعره وبيانات عرضه. الحفظ يتم على قاعدة البيانات المشتركة ويظهر للزوار.</p>
      <p id="appCouponsAdminStatus" class="muted" role="status">جارٍ تحميل الكوبونات…</p>
      <div id="appCouponsAdminList" class="app-coupon-admin-list"></div>
    </section>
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

  $("#refreshSurveyComplaints")?.addEventListener("click", () => loadSurveyComplaints(true));
  window.addEventListener("toti:cash-receipt-recorded", async () => {
    try { await loadRemoteStoreData(); }
    catch (error) { console.error("تعذر تحديث درج الخزينة بعد تسجيل توتي:", error); }
  });
  $("#openCashDrawer")?.addEventListener("click", async () => {
    const opening=Number($("#drawerOpeningBalance")?.value);
    if(!Number.isFinite(opening)||opening<0)return alert("أدخل رصيد بداية صحيحًا.");
    if(!confirm("تأكيد فتح درج الخزينة بهذا الرصيد؟"))return;
    try{const {error}=await storeSupabase.rpc("admin_open_cash_drawer",{p_opening_balance:opening,p_note:"فتح من لوحة الإدارة"});if(error)throw error;await loadCashDrawerSummary();}
    catch(error){alert(error.message||"تعذر فتح الدرج.");}
  });
  $("#addDrawerExpense")?.addEventListener("click", async () => {
    const amount=Number($("#drawerExpenseAmount")?.value),description=$("#drawerExpenseDescription")?.value.trim();
    if(!Number.isFinite(amount)||amount<=0||!description)return alert("أدخل قيمة المصروف وبيانه.");
    if(!confirm("تأكيد تسجيل المصروف من درج الخزينة؟"))return;
    try{const {error}=await storeSupabase.rpc("admin_add_drawer_expense",{p_amount:amount,p_description:description,p_idempotency_key:crypto.randomUUID()});if(error)throw error;$("#drawerExpenseAmount").value="";$("#drawerExpenseDescription").value="";await loadCashDrawerSummary();}
    catch(error){alert(error.message||"تعذر تسجيل المصروف.");}
  });
  $("#closeCashDrawer")?.addEventListener("click", async () => {
    const raw=prompt("أدخل النقدية التي جردتها فعليًا في الدرج:");if(raw===null)return;
    const amount=Number(raw);if(!Number.isFinite(amount)||amount<0)return alert("قيمة الجرد غير صحيحة.");
    if(!confirm("تأكيد إغلاق درج الخزينة بعد الجرد؟"))return;
    try{const {data,error}=await storeSupabase.rpc("admin_close_cash_drawer",{p_counted_balance:amount});if(error)throw error;alert("تم إغلاق الدرج. الرصيد الدفتري المتوقع: "+formatPrice(data));await loadCashDrawerSummary();}
    catch(error){alert(error.message||"تعذر إغلاق الدرج.");}
  });

  $("#financeLedgerForm")?.addEventListener("submit", async event => {
    event.preventDefault();
    const orderId=$("#financeOrderSelect")?.value;
    const order=(window.__storeRemoteOrders||[]).find(item=>item.id===orderId);
    const amount=Number($("#financeAmount")?.value);
    const reference=$("#financeReference")?.value.trim()||"";
    const proofUrl=$("#financeProofUrl")?.value.trim()||null;
    const note=$("#financeClaimNote")?.value.trim()||"";
    if(!order || !["instapay","vodafone"].includes(order.payment_method))return alert("اختر فاتورة إلكترونية مسلّمة.");
    if(!Number.isFinite(amount)||amount<=0||!reference)return alert("أدخل المبلغ ومرجع التحويل.");
    if(proofUrl && !proofUrl.startsWith("https://"))return alert("رابط الإثبات يجب أن يبدأ بـ https://.");
    if(!confirm("تسجيل التحويل كعملية معلّقة للمراجعة، دون إضافته إلى إجمالي المحصّل؟"))return;
    const button=event.submitter; if(button)button.disabled=true;
    try{
      const {error}=await storeSupabase.rpc("admin_create_payment_claim",{
        p_order_id:orderId,p_amount:amount,p_payment_method:order.payment_method,
        p_transaction_reference:reference,p_proof_url:proofUrl,p_note:note,
        p_idempotency_key:crypto.randomUUID()
      });
      if(error)throw error;
      $("#financeAmount").value="";$("#financeReference").value="";$("#financeProofUrl").value="";$("#financeClaimNote").value="";
      if($("#financeLedgerStatus"))$("#financeLedgerStatus").textContent="تم تسجيل التحويل في انتظار مراجعة المدير.";
      await loadFinanceLedger();
    }catch(error){alert(error.message||"تعذر تسجيل التحويل.");}
    finally{if(button)button.disabled=false;}
  });
  $("#financeReceiptsTable")?.addEventListener("click", async event => {
    const button=event.target.closest("[data-ledger-action]");if(!button)return;
    const receiptId=button.dataset.receiptId,action=button.dataset.ledgerAction;
    button.disabled=true;
    try{
      if(action==="confirm"||action==="reject"){
        const note=prompt(action==="confirm"?"ملاحظة اعتماد التحويل (اختياري):":"سبب رفض التحويل:")||"";
        if(action==="reject"&&!note.trim())return alert("اكتب سبب الرفض حتى يبقى القرار واضحًا في السجل.");
        if(!confirm(action==="confirm"?"اعتماد التحويل وإضافته إلى إجمالي المحصّل؟":"تأكيد رفض التحويل؟"))return;
        const {error}=await storeSupabase.rpc("admin_review_payment_receipt",{
          p_receipt_id:receiptId,p_decision:action==="confirm"?"confirmed":"rejected",p_note:note
        });
        if(error)throw error;
      }else if(action==="refund"){
        const raw=prompt("أدخل المبلغ الذي تم رده فعليًا للعميل:");
        if(raw===null)return;
        const amount=Number(raw);
        if(!Number.isFinite(amount)||amount<=0)throw new Error("قيمة الاسترداد غير صحيحة.");
        const reference=prompt("مرجع عملية رد المبلغ (اختياري):")||"";
        const note=prompt("سبب / ملاحظة رد المبلغ (اختياري):")||"";
        if(!confirm("تأكيد أن المبلغ تم رده فعليًا للعميل؟"))return;
        const {error}=await storeSupabase.rpc("admin_record_payment_refund",{
          p_original_receipt_id:receiptId,p_amount:amount,p_reference:reference,p_note:note,
          p_idempotency_key:crypto.randomUUID()
        });
        if(error)throw error;
      }
      await loadFinanceLedger();
      await loadCashDrawerSummary();
    }catch(error){alert(error.message||"تعذر تنفيذ إجراء التحصيل.");}
    finally{button.disabled=false;}
  });

  $("#stagePostersAdmin")?.addEventListener("change", event => {
    const input=event.target.closest("[data-poster-file]");if(!input)return;
    const file=input.files?.[0];if(!file)return;
    const preview=$(`[data-poster-preview="${input.dataset.posterFile}"]`);
    if(preview){preview.src=URL.createObjectURL(file);preview.hidden=false;}
  });
  $("#stagePostersAdmin")?.addEventListener("click", async event => {
    const save=event.target.closest("[data-poster-save]");
    const remove=event.target.closest("[data-poster-remove]");
    const slot=(save||remove)?.dataset.posterSave || (save||remove)?.dataset.posterRemove;
    if(!slot)return;
    const status=$("#stagePostersAdminStatus");
    try{
      const {data:{user},error:userError}=await storeSupabase.auth.getUser();
      if(userError||!user)throw new Error("جلسة المدير غير متاحة.");
      if(remove){
        const {error}=await storeSupabase.from("store_stage_posters").update({active:false,updated_at:new Date().toISOString(),updated_by:user.id}).eq("slot_key",slot);
        if(error)throw error;
        if(status)status.textContent="تم إخفاء البانر من واجهة العملاء.";
      }else{
        const input=$(`[data-poster-file="${slot}"]`),file=input?.files?.[0];
        if(!file)throw new Error("اختر صورة البانر أولًا.");
        if(!["image/png","image/jpeg","image/webp"].includes(file.type)||file.size>5*1024*1024)throw new Error("الصورة يجب أن تكون PNG أو JPG أو WebP وبحجم لا يتجاوز 5 ميجابايت.");
        save.disabled=true;
        const extension=file.type==="image/png"?"png":file.type==="image/webp"?"webp":"jpg";
        const path=`${user.id}/posters/${slot}-${crypto.randomUUID()}.${extension}`;
        const {error:uploadError}=await storeSupabase.storage.from("store-book-covers").upload(path,file,{contentType:file.type,upsert:false,cacheControl:"3600"});
        if(uploadError)throw uploadError;
        const {data:publicData}=storeSupabase.storage.from("store-book-covers").getPublicUrl(path);
        const titles={"primary-english-before":"بانر اللغة الإنجليزية للمرحلة الابتدائية","primary-before":"بانر المرحلة الابتدائية","preparatory-before":"بانر المرحلة الإعدادية"};
        const {error:saveError}=await storeSupabase.from("store_stage_posters").upsert({slot_key:slot,title:titles[slot],image_url:publicData.publicUrl,active:true,updated_at:new Date().toISOString(),updated_by:user.id},{onConflict:"slot_key"});
        if(saveError)throw saveError;
        input.value="";
        if(status)status.textContent="تم حفظ البانر بنجاح، وسيظهر في موضع المرحلة المحدد.";
      }
      await loadStagePostersAdmin();
    }catch(error){if(status)status.textContent=error.message||"تعذر حفظ البانر.";console.error("Stage poster management error:",error);}
    finally{if(save)save.disabled=false;}
  });
  $("#remoteOrdersTable")?.addEventListener("click", async event => {
    const button=event.target.closest("[data-order-action]");if(!button)return;
    const orderId=button.dataset.orderId,action=button.dataset.orderAction;button.disabled=true;
    try{
      let result;
      if(action==="approve"){if(!confirm("اعتماد الفاتورة وخصم الكميات من مخزون Subjects؟"))return;result=await storeSupabase.rpc("approve_store_order",{p_order_id:orderId});}
      else if(action==="reject"){const note=prompt("سبب رفض الفاتورة (اختياري):")||"";if(!confirm("تأكيد رفض الفاتورة؟"))return;result=await storeSupabase.rpc("reject_store_order",{p_order_id:orderId,p_admin_note:note});}
      else if(action==="receipt"){
        const order=(window.__storeRemoteOrders||[]).find(item=>item.id===orderId);if(!order)throw new Error("تعذر العثور على الفاتورة.");
        const remaining=getOrderOutstandingAmount(order,window.__storeOrderOutstanding);
        const raw=prompt("هل استلمت المبلغ نقدًا بالفعل؟ أدخل المبلغ المستلم فعليًا:",remaining.toFixed(2));if(raw===null)return;
        const amount=Number(raw);if(!Number.isFinite(amount)||amount<=0||amount>remaining)throw new Error("قيمة المقبوض غير صحيحة.");
        if(!confirm("تأكيد تسجيل "+formatPrice(amount)+" كمبلغ تم استلامه نقدًا بالفعل؟"))return;
        result=await storeSupabase.rpc("admin_record_order_cash_receipt",{p_order_id:orderId,p_amount:amount,p_idempotency_key:crypto.randomUUID()});
      }else{
        if(!confirm("تأكيد تغيير حالة الطلب؟"))return;
        result=await storeSupabase.rpc("update_store_order_status",{p_order_id:orderId,p_status:action});
      }
      if(result?.error)throw result.error;await loadRemoteStoreData();
    }catch(error){alert(error.message||"تعذر تنفيذ الإجراء.");}
    finally{button.disabled=false;}
  });
  $("#appCouponsAdminList")?.addEventListener("click", event => {
    const button = event.target.closest("[data-save-app-coupon]");
    if (button) saveAppCoupon(button);
  });

  $("#refreshOrders").addEventListener("click", async () => {
    try {
      await loadRemoteStoreData();
    } catch (error) {
      console.error("تعذر تحديث الطلبات والمبيعات:", error);
      $("#remoteAdminStatus").textContent = "تعذر تحديث البيانات المشتركة.";
    }
  });

  async function endAdminSession(scope, successMessage) {
    remoteAdminReady = false;
    $("#adminMain").hidden = true;
    $("#adminAuthBackdrop").classList.add("show");
    $("#adminAuthBackdrop").setAttribute("aria-hidden", "false");
    $("#adminAuthError").textContent = "جارٍ قفل جلسة الإدارة بأمان…";
    let mfaRevoked = false;
    let signOutError = null;
    try {
      await webAuthnRequest("logout");
      mfaRevoked = true;
    } catch (error) {
      console.error("تعذر إلغاء صلاحية MFA من الخادم:", error);
    }
    try {
      const result = await storeSupabase.auth.signOut({ scope });
      signOutError = result.error || null;
    } catch (error) {
      signOutError = error;
    }
    if (signOutError) console.error("تعذر إنهاء جلسة Supabase:", signOutError);
    if (mfaRevoked) {
      lockAdminPanel(successMessage);
      return;
    }
    lockAdminPanel("تم إخفاء لوحة الإدارة، لكن تعذر تأكيد إلغاء صلاحية MFA من الخادم. أعد الاتصال بالإنترنت ثم سجّل الدخول مجددًا.");
    alert("لم يتم تأكيد إلغاء صلاحية الإدارة من الخادم. لا تعتبر القفل الأمني مكتملًا حتى تتصل بالإنترنت وتعيد المحاولة.");
  }

  $("#storeAdminLock").addEventListener("click", () => endAdminSession("local", "تم قفل الإدارة. يلزم PIN والبصمة للفتح مجددًا."));
  $("#storeAdminLogout").addEventListener("click", () => endAdminSession("global", "تم تسجيل الخروج من الإدارة."));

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


let remoteAppCoupons = [];

function escapeCouponAdminText(value) {
  return String(value ?? "").replace(/[&<>"']/g, character => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
  })[character]);
}

function renderAppCouponsAdmin() {
  const list = $("#appCouponsAdminList");
  if (!list) return;
  list.replaceChildren();
  remoteAppCoupons.forEach(coupon => {
    const card = document.createElement("article");
    card.className = "app-coupon-admin-card";
    card.dataset.couponId = coupon.id;
    const image = document.createElement("img");
    image.className = "app-coupon-admin-preview";
    image.alt = "صورة الكوبون";
    image.src = coupon.image_url || "";
    image.hidden = !coupon.image_url;
    const form = document.createElement("div");
    form.className = "app-coupon-admin-fields";
    form.innerHTML = `
      <h4>${escapeCouponAdminText(coupon.title)}</h4>
      <label>اسم الكوبون<input data-field="title" maxlength="120" value="${escapeCouponAdminText(coupon.title)}"></label>
      <label>النص الترويجي<textarea data-field="description" rows="3" maxlength="500">${escapeCouponAdminText(coupon.description)}</textarea></label>
      <div class="app-coupon-admin-numbers">
        <label>السعر بالجنيه<input data-field="price" type="number" min="0" step="0.01" value="${coupon.price ?? ""}"></label>
        <label>نسبة الخصم %<input data-field="discount_percent" type="number" min="0" max="100" step="1" value="${coupon.discount_percent ?? ""}"></label>
        <label>المخزون<input data-field="stock" type="number" min="0" step="1" value="${Number(coupon.stock) || 0}"></label>
      </div>
      <label>صورة الكوبون<input data-coupon-image type="file" accept="image/png,image/jpeg,image/webp"></label>
      <label class="app-coupon-active"><input data-field="active" type="checkbox" ${coupon.active ? "checked" : ""}> إظهار الكوبون للعملاء</label>
      <button class="btn primary" type="button" data-save-app-coupon="${escapeCouponAdminText(coupon.id)}">حفظ بيانات الكوبون</button>
    `;
    card.append(image, form);
    list.append(card);
  });
}

async function loadAppCouponsAdmin() {
  const status = $("#appCouponsAdminStatus");
  if (!storeSupabase) return;
  try {
    const { data, error } = await storeSupabase.from("store_app_coupons")
      .select("id,title,description,price,discount_percent,stock,image_url,active,sort_order")
      .order("sort_order", { ascending: true });
    if (error) throw error;
    remoteAppCoupons = Array.isArray(data) ? data : [];
    renderAppCouponsAdmin();
    if (status) status.textContent = `تم تحميل ${remoteAppCoupons.length} كوبونات.`;
  } catch (error) {
    console.error("تعذر تحميل إعدادات كوبونات التطبيق:", error);
    if (status) status.textContent = "تعذر تحميل الكوبونات. تأكد من صلاحيات المدير وترحيل قاعدة البيانات.";
  }
}

async function saveAppCoupon(button) {
  const id = button.dataset.saveAppCoupon;
  const card = button.closest("[data-coupon-id]");
  const coupon = remoteAppCoupons.find(item => item.id === id);
  if (!card || !coupon) return;
  const read = name => card.querySelector(`[data-field="${name}"]`);
  const title = read("title")?.value.trim() || "";
  const description = read("description")?.value.trim() || "";
  const price = Number(read("price")?.value);
  const discountRaw = read("discount_percent")?.value;
  const discount = discountRaw === "" ? null : Number(discountRaw);
  const stock = Number(read("stock")?.value);
  const active = read("active")?.checked === true;
  if (title.length < 2 || description.length < 3 || !Number.isFinite(price) || price < 0 ||
      (discount !== null && (!Number.isFinite(discount) || discount < 0 || discount > 100)) ||
      !Number.isInteger(stock) || stock < 0) {
    alert("راجع الاسم والوصف والسعر والخصم والمخزون قبل الحفظ.");
    return;
  }
  button.disabled = true;
  const status = $("#appCouponsAdminStatus");
  if (status) status.textContent = "جارٍ حفظ بيانات الكوبون…";
  try {
    let imageUrl = coupon.image_url || null;
    const file = card.querySelector("[data-coupon-image]")?.files?.[0];
    if (file) {
      if (!["image/png", "image/jpeg", "image/webp"].includes(file.type) || file.size > 5 * 1024 * 1024) {
        throw new Error("اختر صورة PNG أو JPG أو WebP لا تتجاوز 5 ميجابايت.");
      }
      const { data: { user }, error: userError } = await storeSupabase.auth.getUser();
      if (userError || !user?.id) throw new Error("تعذر التحقق من جلسة المدير.");
      const extension = file.type === "image/png" ? "png" : file.type === "image/webp" ? "webp" : "jpg";
      const path = `${user.id}/${crypto.randomUUID()}.${extension}`;
      const { error: uploadError } = await storeSupabase.storage.from("store-book-covers")
        .upload(path, file, { contentType: file.type, upsert: false });
      if (uploadError) throw uploadError;
      imageUrl = storeSupabase.storage.from("store-book-covers").getPublicUrl(path).data.publicUrl;
    }
    const { error } = await storeSupabase.from("store_app_coupons").update({
      title, description, price, discount_percent: discount, stock, image_url: imageUrl,
      active, updated_at: new Date().toISOString()
    }).eq("id", id);
    if (error) throw error;
    if (status) status.textContent = "تم حفظ الكوبون على قاعدة البيانات المشتركة.";
    await loadAppCouponsAdmin();
  } catch (error) {
    console.error("تعذر حفظ كوبون التطبيق:", error);
    if (status) status.textContent = error.message || "تعذر حفظ الكوبون.";
  } finally {
    button.disabled = false;
  }
}

async function loadSurveyComplaints(notifyNew = false) {
  const status = $("#surveyComplaintsStatus"), table = $("#surveyComplaintsTable");
  if (!storeSupabase || !table) return;
  try {
    const { data, error } = await storeSupabase.from("store_product_surveys")
      .select("id,rating,comment,teacher_name,teacher_phone,created_at")
      .lte("rating", 3).order("created_at", { ascending: false }).limit(50);
    if (error) throw error;
    const rows = Array.isArray(data) ? data : [], currentIds = new Set(rows.map(row => row.id));
    if (knownSurveyComplaintIds !== null && notifyNew) rows.filter(row => !knownSurveyComplaintIds.has(row.id)).reverse().forEach(row => {
      window.dispatchEvent(new CustomEvent("toti:survey-complaint", { detail: {
        rating: row.rating, teacherName: row.teacher_name, teacherPhone: row.teacher_phone,
        comment: row.comment, createdAt: row.created_at
      }}));
    });
    knownSurveyComplaintIds = currentIds;
    table.replaceChildren();
    rows.forEach(row => {
      const tr = document.createElement("tr");
      [new Date(row.created_at).toLocaleString("ar-EG"), row.rating, row.teacher_name, row.teacher_phone, row.comment].forEach(value => {
        const td = document.createElement("td"); td.textContent = String(value ?? ""); tr.append(td);
      });
      table.append(tr);
    });
    if (!rows.length) { const tr=document.createElement("tr"), td=document.createElement("td"); td.colSpan=5; td.textContent="لا توجد شكاوى جديدة."; tr.append(td); table.append(tr); }
    if (status) status.textContent = `عدد الشكاوى المعروضة: ${rows.length}`;
  } catch (error) {
    console.error("تعذر تحميل شكاوى استبيان تطوير المنتجات:", error);
    if (status) status.textContent = "تعذر تحميل الشكاوى. تحقق من صلاحيات المدير واتصال Supabase.";
  }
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
    "سيظل الطلب في انتظار موافقة الإدارة؛ ولا يُخصم المخزون أو يُحتسب ضمن المبيعات قبل الاعتماد.",
    `ابدأ طلبك من هنا: ${storeUrl}`
  ].join("\n");
}

async function fetchAllSupabaseRows(query, pageSize = 500) {
  const rows = [];
  for (let offset = 0; ; offset += pageSize) {
    const { data, error } = await query.range(offset, offset + pageSize - 1);
    if (error) throw error;
    const page = Array.isArray(data) ? data : [];
    rows.push(...page);
    if (page.length < pageSize) return rows;
  }
}

function buildOrderOutstandingMap(orders, receiptTotals) {
  const payments = new Map();
  for (const row of receiptTotals || []) {
    const orderId = row.order_id;
    if (!orderId) continue;
    payments.set(orderId, {
      electronic: Math.max(0, Number(row.electronic_collections) || 0),
      refunds: Math.max(0, Number(row.refunds) || 0)
    });
  }
  return new Map((orders || []).map(order => {
    const totals = payments.get(order.id) || { electronic: 0, refunds: 0 };
    const netPaid = (Number(order.cash_received_total) || 0) + totals.electronic - totals.refunds;
    return [order.id, Math.max(0, (Number(order.total) || 0) - netPaid)];
  }));
}

function getOrderOutstandingAmount(order, outstandingMap) {
  const calculated = outstandingMap?.get(order.id);
  if (Number.isFinite(calculated)) return Math.max(0, calculated);
  return Math.max(0, (Number(order.total) || 0) - (Number(order.cash_received_total) || 0));
}

function renderRemoteOrders(orders) {
  const table=$("#remoteOrdersTable");if(!table)return;window.__storeRemoteOrders=orders;table.replaceChildren();
  const labels={pending_approval:"بانتظار موافقتك",approved:"معتمد",postponed:"مؤجل",delivered:"تم التسليم",rejected:"مرفوض",cancelled:"ملغي"};
  orders.forEach(order=>{
    const row=document.createElement("tr"),summary=(Array.isArray(order.items)?order.items:[]).map(item=>`${item.product_name} × ${item.quantity}`).join("، ");
    [new Date(order.created_at).toLocaleString("ar-EG"),order.customer_name,order.customer_phone,summary,formatPrice(order.total),labels[order.status]||order.status||"—"].forEach(value=>{const cell=document.createElement("td");cell.textContent=String(value??"");row.append(cell);});
    const actions=document.createElement("td"),add=(action,label)=>{const b=document.createElement("button");b.type="button";b.className="btn secondary";b.dataset.orderAction=action;b.dataset.orderId=order.id;b.textContent=label;actions.append(b);};
    if(order.status==="pending_approval"){add("approve","اعتماد الفاتورة");add("reject","رفض");}
    if(["approved","postponed"].includes(order.status)){add("postponed","تأجيل");add("delivered","تسجيل التسليم");add("cancelled","إلغاء الطلب");}
    if(order.status==="delivered"&&order.payment_method==="cod"&&
      getOrderOutstandingAmount(order,window.__storeOrderOutstanding)>0){
      add("receipt","تسجيل المقبوض النقدي");
      const remaining=getOrderOutstandingAmount(order,window.__storeOrderOutstanding);
      const note=document.createElement("small");note.textContent="المتبقي: "+formatPrice(remaining);actions.append(note);
    }
    if(!actions.childElementCount)actions.textContent="لا يوجد إجراء مطلوب.";row.append(actions);table.append(row);
  });
  if(!orders.length){const row=document.createElement("tr"),cell=document.createElement("td");cell.colSpan=7;cell.textContent="لا توجد طلبات حتى الآن.";row.append(cell);table.append(row);}
}

async function loadRemoteStoreData() {
  const status = $("#remoteAdminStatus");
  const [settingsResult, ordersResult, salesResult, deliveredOrders] = await Promise.all([
    storeSupabase.from("store_settings").select("target, orders_enabled").eq("id", true).single(),
    storeSupabase.from("store_orders")
      .select("id, created_at, delivered_at, customer_name, customer_phone, items, total_quantity, total, status, payment_method, cash_received_total, admin_note")
      .order("created_at", { ascending: false })
      .limit(100),
    storeSupabase.rpc("store_sales_summary"),
    fetchAllSupabaseRows(storeSupabase.from("store_orders")
      .select("id, created_at, delivered_at, customer_name, customer_phone, items, total, status, payment_method, cash_received_total")
      .eq("status", "delivered")
      .order("delivered_at", { ascending: false, nullsFirst: false }))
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
  window.__storeDeliveredOrders = deliveredOrders;
  await loadCashDrawerSummary();
  await loadFinanceLedger();
  renderRemoteOrders(ordersResult.data);
  const due=deliveredOrders.filter(order=>order.payment_method==="cod"&&
    (window.__storeOrderOutstanding?.get(order.id) ?? (Number(order.total)-Number(order.cash_received_total||0)))>0);
  const reminderSignature=due.map(order=>`${order.id}:${window.__storeOrderOutstanding?.get(order.id) ?? (Number(order.total)-Number(order.cash_received_total||0))}`).sort().join("|");
  if(reminderSignature && reminderSignature!==lastCashReminderSignature){
    lastCashReminderSignature=reminderSignature;
    const summary=due.slice(0,8).map(order=>`الطلب ${String(order.id).slice(0,8)} للعميل ${order.customer_name||"بدون اسم"}، المتبقي ${formatPrice(window.__storeOrderOutstanding?.get(order.id) ?? (Number(order.total)-Number(order.cash_received_total||0)))}`);
    window.dispatchEvent(new CustomEvent("toti:cash-reminder",{detail:{count:due.length,orders:summary}}));
  } else if(!reminderSignature) lastCashReminderSignature="";
  renderStats();
}

async function loadCashDrawerSummary(){
  if(!storeSupabase)return;const status=$("#cashDrawerStatus"),openButton=$("#openCashDrawer"),closeButton=$("#closeCashDrawer"),expenseButton=$("#addDrawerExpense");
  try{
    const {data:session,error}=await storeSupabase.from("store_cash_drawer_sessions").select("id,opening_balance,opened_at").eq("status","open").maybeSingle();if(error)throw error;
    if(!session){if(status)status.textContent="لا يوجد درج مفتوح. افتح الوردية وسجّل رصيد البداية.";if(openButton)openButton.disabled=false;if(closeButton)closeButton.disabled=true;if(expenseButton)expenseButton.disabled=true;return;}
    const {data:movements,error:movementError}=await storeSupabase.from("store_cash_drawer_movements").select("direction,amount").eq("session_id",session.id);if(movementError)throw movementError;
    const net=(movements||[]).reduce((sum,m)=>sum+(m.direction==="in"?1:-1)*Number(m.amount||0),0);
    if(status)status.textContent=`الدرج مفتوح منذ ${new Date(session.opened_at).toLocaleString("ar-EG")} — الرصيد الدفتري الحالي: ${formatPrice(Number(session.opening_balance)+net)}`;
    if(openButton)openButton.disabled=true;if(closeButton)closeButton.disabled=false;if(expenseButton)expenseButton.disabled=false;
  }catch(error){if(status)status.textContent="تعذر قراءة درج الخزينة. تأكد من تشغيل ترحيل الخزينة وصلاحيات المدير.";console.error("Cash drawer status error:",error);}
}


function financePaymentLabel(method) {
  return ({cod:"نقد عند الاستلام",instapay:"إنستا باي",vodafone:"فودافون كاش"})[method] || method || "—";
}
function financeReceiptStatusLabel(row) {
  if (row.entry_type === "refund" && row.status === "refunded") return "تم رد المبلغ فعليًا";
  return ({pending_review:"بانتظار مراجعة المدير",confirmed:"تحصيل مؤكد",rejected:"مرفوض"})[row.status] || row.status || "—";
}
async function loadFinanceLedger() {
  const status=$("#financeLedgerStatus"), table=$("#financeReceiptsTable"), select=$("#financeOrderSelect");
  if(!storeSupabase || !table) return;
  try {
    const [summaryResult, totalsResult, receiptsResult, pendingResult] = await Promise.all([
      storeSupabase.rpc("store_payment_ledger_summary"),
      storeSupabase.rpc("store_payment_receipt_order_totals"),
      storeSupabase.from("store_payment_receipts")
        .select("id,order_id,entry_type,payment_method,amount,status,transaction_reference,proof_url,note,created_at,confirmed_at,original_receipt_id")
        .order("created_at", { ascending: false })
        .limit(100),
      storeSupabase.from("store_payment_receipts")
        .select("id,order_id,entry_type,payment_method,amount,status,transaction_reference,proof_url,note,created_at,confirmed_at,original_receipt_id")
        .eq("status", "pending_review")
        .order("created_at", { ascending: false })
        .limit(100)
    ]);
    if(summaryResult.error) throw summaryResult.error;
    if(totalsResult.error) throw totalsResult.error;
    if(receiptsResult.error) throw receiptsResult.error;
    if(pendingResult.error) throw pendingResult.error;
    const receiptRows = [
      ...(Array.isArray(receiptsResult.data) ? receiptsResult.data : []),
      ...(Array.isArray(pendingResult.data) ? pendingResult.data : [])
    ];
    const receipts = [...new Map(receiptRows.map(row => [row.id, row])).values()]
      .sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime());
    const receiptTotals = Array.isArray(totalsResult.data) ? totalsResult.data : [];
    const deliveredOrders = window.__storeDeliveredOrders || [];
    window.__storeFinanceReceipts = receipts;
    window.__storeOrderOutstanding = buildOrderOutstandingMap(deliveredOrders, receiptTotals);
    const summary=summaryResult.data || {};
    const set=(id,value)=>{const node=$(id);if(node)node.textContent=formatPrice(Number(value)||0);};
    set("#financeDeliveredTotal",summary.delivered_invoice_total);
    set("#financeCollectedTotal",summary.gross_collected);
    set("#financeCodTotal",summary.cod_collected);
    set("#financeInstapayTotal",summary.instapay_collected);
    set("#financeVodafoneTotal",summary.vodafone_collected);
    set("#financeRemainingTotal",summary.remaining_total);
    set("#financeRefundTotal",summary.refund_total);
    set("#financeNetTotal",summary.net_collected);

    const orders=deliveredOrders;
    const previous=select?.value||"";
    if(select){
      select.replaceChildren(new Option("اختر فاتورة",""));
      orders.filter(order=>["instapay","vodafone"].includes(order.payment_method) &&
        (window.__storeOrderOutstanding.get(order.id) || 0) > 0)
        .forEach(order=>{
          const option=new Option(
            String(order.id).slice(0,8)+" — "+(order.customer_name||"عميل")+" — "+financePaymentLabel(order.payment_method)+" — المتبقي "+formatPrice(window.__storeOrderOutstanding.get(order.id)),
            order.id
          );
          select.append(option);
        });
      if(orders.some(order=>order.id===previous && (window.__storeOrderOutstanding.get(order.id) || 0) > 0))select.value=previous;
    }

    const orderMap=new Map(orders.map(order=>[order.id,order]));
    table.replaceChildren();
    for(const receipt of receipts){
      const order=orderMap.get(receipt.order_id);
      const tr=document.createElement("tr");
      const values=[
        new Date(receipt.created_at).toLocaleString("ar-EG"),
        (order?.customer_name||"فاتورة")+" — "+String(receipt.order_id).slice(0,8),
        financePaymentLabel(receipt.payment_method)+(receipt.entry_type==="refund"?" — مرتجع":""),
        formatPrice(receipt.amount),
        financeReceiptStatusLabel(receipt)
      ];
      values.forEach(value=>{const td=document.createElement("td");td.textContent=String(value??"");tr.append(td);});
      const proofCell=document.createElement("td");
      proofCell.textContent=receipt.transaction_reference||"—";
      if(receipt.proof_url){
        const link=document.createElement("a");link.href=receipt.proof_url;link.target="_blank";link.rel="noopener noreferrer";link.textContent="فتح الإثبات";
        proofCell.append(document.createTextNode(" · "),link);
      }
      tr.append(proofCell);
      const actions=document.createElement("td");
      const addAction=(action,label)=>{const button=document.createElement("button");button.type="button";button.className="btn secondary";button.dataset.ledgerAction=action;button.dataset.receiptId=receipt.id;button.textContent=label;actions.append(button);};
      if(receipt.entry_type==="collection"&&receipt.status==="pending_review"){
        addAction("confirm","اعتماد التحويل");addAction("reject","رفض التحويل");
      } else if(receipt.entry_type==="collection"&&receipt.status==="confirmed"){
        addAction("refund","تسجيل رد مبلغ");
      }
      if(!actions.childElementCount)actions.textContent="لا يوجد إجراء.";
      tr.append(actions);table.append(tr);
    }
    if(!table.childElementCount){
      const tr=document.createElement("tr"),td=document.createElement("td");td.colSpan=7;td.textContent="لا توجد عمليات تحصيل مسجلة حتى الآن.";tr.append(td);table.append(tr);
    }
    if(status)status.textContent="تم تحديث دفتر التحصيل. أحدث 100 عملية، بالإضافة إلى أحدث 100 تحويل بانتظار المراجعة: "+receipts.length+" عملية.";
  } catch(error) {
    console.error("Finance ledger load error:",error);
    if(status)status.textContent="تعذر تحميل دفتر التحصيل. تأكد من تطبيق ترحيل دفتر التحصيل على بيئة الاختبار أولًا.";
  }
}

const stagePosterSlots = [
  ["primary-english-before","بانر اللغة الإنجليزية للمرحلة الابتدائية"],
  ["primary-before","بانر المرحلة الابتدائية"],
  ["preparatory-before","بانر المرحلة الإعدادية"]
];
async function loadStagePostersAdmin(){
  const status=$("#stagePostersAdminStatus");if(!storeSupabase)return;
  try{
    const {data,error}=await storeSupabase.from("store_stage_posters").select("slot_key,image_url,active");
    if(error)throw error;
    for(const [slot] of stagePosterSlots){
      const row=(data||[]).find(item=>item.slot_key===slot&&item.active);
      const preview=$(`[data-poster-preview="${slot}"]`);
      if(preview){preview.hidden=!row?.image_url;if(row?.image_url)preview.src=row.image_url;}
    }
    if(status)status.textContent="تم تحميل إعدادات بانرات المراحل.";
  }catch(error){if(status)status.textContent="تعذر تحميل البانرات. تأكد من صلاحيات المدير وترحيل بانرات المراحل.";console.error("Stage poster load error:",error);}
}

async function loadInventoryAlertThresholds() {
  const status = $("#inventoryAlertStatus");
  const select = $("#inventoryAlertBook");
  const input = $("#inventoryAlertThreshold");
  if (!storeSupabase || !remoteAdminReady || !select || !input) return;
  const { data: verified, error: verifyError } = await storeSupabase.rpc("has_store_admin_mfa");
  if (verifyError) throw verifyError;
  if (verified !== true) throw new Error("انتهت صلاحية التحقق بالبصمة. أعد تسجيل الدخول.");
  const [booksResult, thresholdsResult] = await Promise.all([
    storeSupabase.from("Subjects").select("id,Name,education,grade,category,is_active").eq("is_active", true).order("Name", { ascending: true }),
    storeSupabase.from("store_inventory_alert_thresholds").select("product_id,threshold")
  ]);
  if (booksResult.error) throw booksResult.error;
  if (thresholdsResult.error) throw thresholdsResult.error;
  inventoryAlertBooks = booksResult.data || [];
  inventoryAlertThresholds = new Map((thresholdsResult.data || []).map(row => [Number(row.product_id), Number(row.threshold)]));
  select.replaceChildren(new Option("اختر الكتاب", ""));
  inventoryAlertBooks.forEach(book => {
    const detail = [book.education, book.grade, book.category].filter(Boolean).join(" — ");
    select.add(new Option(book.Name + (detail ? " — " + detail : ""), String(book.id)));
  });
  if (inventoryAlertBooks.length) select.value = String(inventoryAlertBooks[0].id);
  syncInventoryAlertThresholdInput();
  if (status) status.textContent = "تم تحميل " + inventoryAlertBooks.length + " كتابًا. الحد الافتراضي لأي كتاب غير مخصص هو 5 نسخ.";
}

function syncInventoryAlertThresholdInput() {
  const select = $("#inventoryAlertBook");
  const input = $("#inventoryAlertThreshold");
  if (!select || !input) return;
  const id = Number(select.value);
  input.value = inventoryAlertThresholds.get(id) ?? 5;
}

async function saveInventoryAlertThreshold() {
  if (!storeSupabase || !remoteAdminReady) throw new Error("سجّل الدخول وأكمل التحقق بالبصمة أولًا.");
  const productId = Number($("#inventoryAlertBook")?.value);
  const threshold = Number($("#inventoryAlertThreshold")?.value);
  if (!Number.isInteger(productId) || productId <= 0) throw new Error("اختر كتابًا صحيحًا.");
  if (!Number.isInteger(threshold) || threshold < 0 || threshold > 100000) throw new Error("أدخل حدًا صحيحًا من صفر إلى 100000 نسخة.");
  const { data: verified, error: verifyError } = await storeSupabase.rpc("has_store_admin_mfa");
  if (verifyError) throw verifyError;
  if (verified !== true) throw new Error("انتهت صلاحية التحقق بالبصمة. أعد تسجيل الدخول.");
  const { data: userData, error: userError } = await storeSupabase.auth.getUser();
  if (userError || !userData.user) throw new Error("جلسة المدير غير صالحة.");
  const { error } = await storeSupabase.from("store_inventory_alert_thresholds").upsert({
    product_id: productId, threshold, updated_at: new Date().toISOString(), updated_by: userData.user.id
  }, { onConflict: "product_id" });
  if (error) throw error;
  inventoryAlertThresholds.set(productId, threshold);
  const status = $("#inventoryAlertStatus");
  if (status) status.textContent = "تم حفظ حد التنبيه للكتاب المختار: " + threshold + " نسخة.";
}
async function loadSharedAdminCatalog() {
  const [catalogResult, costsResult] = await Promise.all([
    storeSupabase.from("Subjects")
      .select("id,Name,Price,category,education,grade,OriginalPrice,DiscountRate,Stock,is_active,image,description,term")
      .order("id", { ascending: true }),
    storeSupabase.rpc("get_store_product_costs_admin_v1")
  ]);
  if (catalogResult.error) throw catalogResult.error;
  if (costsResult.error) throw costsResult.error;
  const data = catalogResult.data;
  productCostById = new Map((costsResult.data || []).map(row => [Number(row.product_id), Number(row.cost_price)]));
  let pendingPriceEdits = 0;
  const existingById = new Map(state.products.map(product => [String(product.id), product]));
  const products = (Array.isArray(data) ? data : [])
    .filter(row => row.is_active !== false)
    .map(row => {
      const existing = existingById.get(String(row.id)) || {};
      const approved = APPROVED_PRODUCT_PRICING[Number(row.id)];
      const originalPrice = approved ? approved.originalPrice : Number(row.OriginalPrice ?? 0);
      const discountRate = approved ? approved.discountRate : Number(row.DiscountRate ?? 0);
      const price = Number((originalPrice * (1 - discountRate)).toFixed(2));
      if (approved) {
        if (originalPrice !== Number(row.OriginalPrice ?? 0) ||
            discountRate !== Number(row.DiscountRate ?? 0)) pendingPriceEdits++;
      }
      return {
        ...existing,
        id: Number(row.id),
        name: row.Name || existing.name || "",
        stage: row.education || existing.stage || "",
        subject: row.category || existing.subject || "",
        grade: row.grade || existing.grade || "",
        originalPrice,
        discountRate,
        price,
        customerPrice: price,
        stock: Number(row.Stock ?? 0),
        costPrice: productCostById.has(Number(row.id)) ? productCostById.get(Number(row.id)) : null,
        description: row.description || existing.description || "",
        term: row.term || existing.term || "",
        image: existing.image || row.image || ""
      };
    })
    .sort((a, b) => (baseCatalogOrder.get(String(a.id)) ?? Number.MAX_SAFE_INTEGER) -
      (baseCatalogOrder.get(String(b.id)) ?? Number.MAX_SAFE_INTEGER));
  if (!products.length) throw new Error("لم تُرجع قاعدة البيانات أي كتب نشطة.");
  state.products = applyPrimaryEnglishDiscount(products);
  renderProducts();
  return { count: products.length, pendingPriceEdits };
}

async function initializeRemoteManagement() {
  addRemoteManagementPanel();
  try {
    if (!storeSupabase) throw new Error("Supabase client is not initialized.");
    const { data: { session }, error } = await storeSupabase.auth.getSession();
    if (error) throw error;
    if (session) {
      await loadRemoteStoreData();
      const sharedCatalog = await loadSharedAdminCatalog();
      const bookStatus = $("#remoteAdminStatus");
      if (bookStatus) {
        bookStatus.textContent += ` قائمة الكتب المشتركة: ${sharedCatalog.count} كتابًا.`;
        if (sharedCatalog.pendingPriceEdits) {
          bookStatus.textContent += ` يوجد ${sharedCatalog.pendingPriceEdits} كتابًا تعرض أسعار الغلاف والهوامش المعتمدة معروضة للمعاينة فقط؛ تكاليف الشراء الفعلية لم تُستبدل أو تُعتمد، ولم تُرسل أي تغييرات إلى Supabase.`;
        }
      }
      initSalesTeachersAdmin();
      await loadAppCouponsAdmin();
      await loadStagePostersAdmin();
      await loadInventoryAlertThresholds();
      const { data: coverRows, error: coverError } = await storeSupabase.from("store_book_covers").select("product_id,image_url");
      if (coverError) throw coverError;
      const coverMap = new Map((coverRows || []).map(row => [String(row.product_id), row.image_url]));
      remoteBookCoverIds = new Set(coverMap.keys());
      remoteBookCoversLoaded = true;
      state.products.forEach(product => {
        // Use the shared mapping as the only source of truth for book covers.
        product.image = coverMap.get(String(product.id)) || "";
      });
      renderCoverManager();
      await loadSurveyComplaints(false);
      if (!surveyComplaintPollTimer) surveyComplaintPollTimer = window.setInterval(() => loadSurveyComplaints(true), 45000);
    }
    else $("#remoteAdminStatus").textContent =
      "سجّلي الدخول بحساب مدير Supabase لرؤية الطلبات المشتركة وتعديل التارجت.";
  } catch (error) {
    console.error("تعذر تهيئة إدارة الطلبات المشتركة:", error);
    $("#remoteAdminStatus").textContent =
      "تعذر الاتصال بقاعدة الطلبات. تأكدي من إعداد مشروع Supabase وتشغيل الترحيل.";
  }
}


// Commercial teacher CRM — independent from orders, deliveries and payment ledger.
let salesTeachersCache = [];
let salesTeacherDebtsCache = [];
let salesTeachersReady = false;

function salesTeacherEl(tag, text, className) {
  const el = document.createElement(tag);
  if (text !== undefined && text !== null) el.textContent = text;
  if (className) el.className = className;
  return el;
}
function addSalesTeacherSubjectRow(subject = {}) {
  const wrap = document.createElement("div");
  wrap.className = "sales-subject-row";
  wrap.dataset.subjectId = subject.id || "";
  const fields = [
    ["المادة", "subject", subject.subject_name || "", "text"],
    ["الصف", "grade", subject.grade_label || "", "text"],
    ["إجمالي الكمية", "quantity", subject.quantity_total ?? 0, "number"],
    ["تفاصيل الكميات JSON", "details", subject.quantity_details ? JSON.stringify(subject.quantity_details) : "{}", "text"]
  ];
  for (const [labelText, key, value, type] of fields) {
    const label = salesTeacherEl("label", labelText);
    const input = document.createElement("input");
    input.dataset.field = key;
    input.type = type;
    if (key === "quantity") { input.min = "0"; input.step = "0.01"; }
    if (key === "details") input.placeholder = '{"عمود 1": 0}';
    input.value = value;
    label.append(input);
    wrap.append(label);
  }
  const remove = salesTeacherEl("button", "حذف الصف", "btn secondary");
  remove.type = "button";
  remove.addEventListener("click", () => wrap.remove());
  wrap.append(remove);
  $("#salesTeacherSubjects").append(wrap);
}
function clearSalesTeacherForm() {
  $("#salesTeacherForm").reset();
  $("#salesTeacherId").value = "";
  $("#salesTeacherSubjects").replaceChildren();
  $("#salesTeacherFormTitle").textContent = "إضافة مدرس جديد";
  addSalesTeacherSubjectRow();
}
function renderSalesTeachers() {
  const list = $("#salesTeachersList");
  if (!list) return;
  const query = ($("#salesTeacherSearch").value || "").trim().toLocaleLowerCase("ar");
  const filtered = salesTeachersCache.filter(t =>
    !query || String(t.full_name || "").toLocaleLowerCase("ar").includes(query) ||
      String(t.phone || "").toLocaleLowerCase("ar").includes(query));
  $("#salesTeachersCount").textContent = String(salesTeachersCache.filter(t => !t.is_placeholder).length);
  $("#salesTeachersBlankCount").textContent = String(salesTeachersCache.filter(t => t.is_placeholder).length);
  list.replaceChildren();
  if (!filtered.length) {
    list.append(salesTeacherEl("p", "لا توجد نتائج مطابقة.", "muted"));
    return;
  }
  for (const teacher of filtered) {
    const card = salesTeacherEl("article", undefined, "sales-teacher-card");
    card.append(salesTeacherEl("h4", teacher.full_name || "خانة اسم فارغة — قابلة للتحرير"));
    card.append(salesTeacherEl("p", "الهاتف: " + (teacher.phone || "—")));
    card.append(salesTeacherEl("p", "التصنيف: " + (teacher.teacher_category || "—")));
    card.append(salesTeacherEl("p", "عدد الطلاب: " + (Number(teacher.student_count) || 0)));
    const subjects = (teacher.sales_teacher_subjects || []).map(s =>
      [s.subject_name, s.grade_label, "الكمية: " + s.quantity_total].filter(Boolean).join(" — "));
    card.append(salesTeacherEl("p", subjects.length ? "المواد: " + subjects.join(" | ") : "لا توجد مواد مسجلة بعد.", "muted"));
    const actions = salesTeacherEl("div", undefined, "admin-actions");
    const edit = salesTeacherEl("button", "تعديل", "btn secondary");
    edit.type = "button";
    edit.addEventListener("click", () => editSalesTeacher(teacher));
    actions.append(edit);
    if (!teacher.is_placeholder) {
      const del = salesTeacherEl("button", "حذف", "btn secondary");
      del.type = "button";
      del.addEventListener("click", () => deleteSalesTeacher(teacher));
      actions.append(del);
    }
    card.append(actions);
    list.append(card);
  }
}
async function loadSalesTeachers() {
  const status = $("#salesTeacherStatus");
  try {
    if (!storeSupabase || !remoteAdminReady) throw new Error("جلسة المدير غير جاهزة.");
    const { data: verified, error: verifyError } = await storeSupabase.rpc("has_store_admin_mfa");
    if (verifyError) throw verifyError;
    if (verified !== true) throw new Error("انتهت صلاحية التحقق بالبصمة. أعد تسجيل الدخول.");
    const { data, error } = await storeSupabase.from("sales_teachers")
      .select("id,full_name,phone,teacher_category,student_count,is_active,is_placeholder,notes,created_at,updated_at,sales_teacher_subjects(id,subject_name,grade_label,quantity_total,quantity_details,sort_order)")
      .order("created_at", { ascending: true });
    if (error) throw error;
    salesTeachersCache = data || [];
    salesTeachersReady = true;
    renderSalesTeachers();
    status.textContent = "تم تحميل سجل المدرسين من قاعدة البيانات بأمان.";
    await loadSalesTeacherDebts();
  } catch (error) {
    salesTeachersReady = false;
    status.textContent = "تعذر تحميل سجل المدرسين: " + (error.message || "خطأ غير معروف");
    console.error("Sales teachers load error:", error);
  }
}
 
async function loadSalesTeacherDebts() {
  const status = $("#salesTeacherDebtStatus");
  try {
    if (!salesTeachersReady || !remoteAdminReady) throw new Error("جلسة المدير غير جاهزة.");
    const { data: verified, error: verifyError } = await storeSupabase.rpc("has_store_admin_mfa");
    if (verifyError) throw verifyError;
    if (verified !== true) throw new Error("انتهت صلاحية التحقق بالبصمة. أعد تسجيل الدخول.");
    const { data, error } = await storeSupabase.from("sales_teacher_debts")
      .select("id,teacher_id,amount,paid_amount,due_date,description,status,reminder_count,last_reminded_at,created_at")
      .order("due_date", { ascending: true });
    if (error) throw error;
    salesTeacherDebtsCache = data || [];
    const select = $("#salesTeacherDebtTeacher");
    const selected = select.value;
    select.replaceChildren(new Option("اختر المدرس", ""));
    salesTeachersCache.filter(t => !t.is_placeholder && t.is_active !== false).forEach(t => {
      select.add(new Option(t.full_name + (t.teacher_category ? " — " + t.teacher_category : ""), t.id));
    });
    if (salesTeachersCache.some(t => t.id === selected)) select.value = selected;
    renderSalesTeacherDebts();
    status.textContent = "تم تحميل " + salesTeacherDebtsCache.length + " سجل مديونية.";
  } catch (error) {
    status.textContent = "تعذر تحميل المديونيات: " + (error.message || "خطأ غير معروف");
  }
}
function renderSalesTeacherDebts() {
  const list = $("#salesTeacherDebtsList");
  if (!list) return;
  list.replaceChildren();
  const teachers = new Map(salesTeachersCache.map(t => [t.id, t]));
  const openRows = salesTeacherDebtsCache.filter(d => d.status === "open" && Number(d.amount) > Number(d.paid_amount));
  if (!openRows.length) { list.append(salesTeacherEl("p", "لا توجد مديونيات مفتوحة مسجلة.", "muted")); return; }
  for (const debt of openRows) {
    const teacher = teachers.get(debt.teacher_id);
    const remaining = Math.max(0, Number(debt.amount) - Number(debt.paid_amount));
    const card = salesTeacherEl("article", undefined, "sales-teacher-card");
    card.append(salesTeacherEl("h4", (teacher?.full_name || "مدرس غير معروف") + " — " + remaining.toFixed(2) + " جنيه متبقية"));
    card.append(salesTeacherEl("p", "التصنيف: " + (teacher?.teacher_category || "غير محدد") + " | الاستحقاق: " + debt.due_date));
    if (debt.description) card.append(salesTeacherEl("p", "البيان: " + debt.description));
    const reminderDue = debt.reminder_count === 0
      ? new Date(debt.due_date + "T00:00:00").getTime() <= Date.now() - 7 * 86400000
      : debt.last_reminded_at && new Date(debt.last_reminded_at).getTime() <= Date.now() - 10 * 86400000;
    card.append(salesTeacherEl("p", reminderDue ? "حان موعد التذكير حسب الجدول." : "عدد التذكيرات المسجلة: " + debt.reminder_count, "muted"));
    const actions = salesTeacherEl("div", undefined, "admin-actions");
    const paid = salesTeacherEl("button", "تسجيل سداد", "btn secondary");
    paid.type = "button";
    paid.addEventListener("click", async () => {
      const raw = prompt("أدخل المبلغ الذي تم تحصيله بالفعل:", remaining.toFixed(2));
      if (raw === null) return;
      const amount = Number(raw);
      if (!Number.isFinite(amount) || amount <= 0 || amount > remaining) { alert("قيمة السداد غير صحيحة."); return; }
      if (!confirm("تأكيد تسجيل تحصيل " + amount.toFixed(2) + " جنيه؟")) return;
      paid.disabled = true;
      try {
        const nextPaid = Number(debt.paid_amount) + amount;
        const { error } = await storeSupabase.from("sales_teacher_debts").update({
          paid_amount: nextPaid, status: nextPaid >= Number(debt.amount) ? "settled" : "open",
          updated_at: new Date().toISOString(), updated_by: (await storeSupabase.auth.getUser()).data.user?.id
        }).eq("id", debt.id);
        if (error) throw error;
        await loadSalesTeacherDebts();
      } catch (error) { alert("تعذر تسجيل السداد: " + (error.message || "خطأ")); paid.disabled = false; }
    });
    actions.append(paid);
    const reminded = salesTeacherEl("button", "تأكيد إرسال التذكير", "btn secondary");
    reminded.type = "button";
    reminded.addEventListener("click", async () => {
      if (!confirm("هل أرسلت الرسالة بالفعل إلى المدرس؟ سيتم تسجيل وقت التذكير وبدء مهلة المتابعة التالية.")) return;
      reminded.disabled = true;
      try {
        const { error } = await storeSupabase.from("sales_teacher_debts").update({
          reminder_count: Number(debt.reminder_count || 0) + 1,
          last_reminded_at: new Date().toISOString(), updated_at: new Date().toISOString(),
          updated_by: (await storeSupabase.auth.getUser()).data.user?.id
        }).eq("id", debt.id);
        if (error) throw error;
        await loadSalesTeacherDebts();
      } catch (error) { alert("تعذر تحديث سجل التذكير: " + (error.message || "خطأ")); reminded.disabled = false; }
    });
    actions.append(reminded);
    card.append(actions);
    list.append(card);
  }
}
async function saveSalesTeacherDebt() {
  if (!salesTeachersReady || !remoteAdminReady) throw new Error("سجّل الدخول وتحقق بالبصمة أولًا.");
  const teacherId = $("#salesTeacherDebtTeacher").value;
  const amount = Number($("#salesTeacherDebtAmount").value);
  const dueDate = $("#salesTeacherDebtDueDate").value;
  if (!teacherId) throw new Error("اختر المدرس أولًا.");
  if (!Number.isFinite(amount) || amount <= 0) throw new Error("أدخل مبلغًا صحيحًا أكبر من صفر.");
  if (!dueDate) throw new Error("حدد تاريخ الاستحقاق.");
  const { data: userData } = await storeSupabase.auth.getUser();
  const { error } = await storeSupabase.from("sales_teacher_debts").insert({
    teacher_id: teacherId, amount, due_date: dueDate,
    description: $("#salesTeacherDebtDescription").value.trim(),
    created_by: userData.user?.id
  });
  if (error) throw error;
  $("#salesTeacherDebtAmount").value = "";
  $("#salesTeacherDebtDescription").value = "";
  await loadSalesTeacherDebts();
}

function editSalesTeacher(teacher) {
  $("#salesTeacherId").value = teacher.id;
  $("#salesTeacherName").value = teacher.full_name || "";
  $("#salesTeacherPhone").value = teacher.phone || "";
  $("#salesTeacherStudentCount").value = Number(teacher.student_count) || 0;
  $("#salesTeacherCategory").value = teacher.teacher_category || "";
  $("#salesTeacherNotes").value = teacher.notes || "";
  $("#salesTeacherFormTitle").textContent = teacher.is_placeholder ? "استكمال خانة اسم فارغة" : "تعديل بيانات المدرس";
  $("#salesTeacherSubjects").replaceChildren();
  (teacher.sales_teacher_subjects || []).forEach(addSalesTeacherSubjectRow);
  if (!teacher.sales_teacher_subjects?.length && teacher.teacher_category === "كشكول") {
    ["عربي", "رياضيات", "دراسات"].forEach(subject_name => addSalesTeacherSubjectRow({subject_name}));
  }
  if (!$("#salesTeacherSubjects").childElementCount) addSalesTeacherSubjectRow();
  $("#salesTeacherActivity").value = "";
  $("#salesTeachersPanel").scrollIntoView({behavior:"smooth",block:"start"});
}
async function saveSalesTeacher(event) {
  event.preventDefault();
  if (!salesTeachersReady || !remoteAdminReady) { alert("سجّل الدخول وتحقق من البصمة أولًا."); return; }
  const id = $("#salesTeacherId").value || null;
  const full_name = $("#salesTeacherName").value.trim();
  const teacher_category = $("#salesTeacherCategory").value.trim();
  const phone = $("#salesTeacherPhone").value.trim() || null;
  const student_count = Number($("#salesTeacherStudentCount").value || 0);
  if (!Number.isInteger(student_count) || student_count < 0) { alert("عدد الطلاب يجب أن يكون رقمًا صحيحًا يساوي صفرًا أو أكثر."); return; }
  if (full_name.length < 2) { alert("اكتب اسم المدرس (حرفين على الأقل)."); return; }
  if (!teacher_category) { alert("اكتب تصنيف المدرس أو المادة."); return; }
  const subjectRows = [];
  for (const row of $("#salesTeacherSubjects").children) {
    const get = key => row.querySelector('[data-field="' + key + '"]').value.trim();
    const subject_name = get("subject");
    if (!subject_name) continue;
    const rawDetails = get("details") || "{}";
    let quantity_details;
    try { quantity_details = JSON.parse(rawDetails); }
    catch { alert("تفاصيل الكميات لازم تكون JSON صحيحًا، أو اتركها {}."); return; }
    const quantity_total = Number(get("quantity") || 0);
    if (!Number.isFinite(quantity_total) || quantity_total < 0) { alert("إجمالي الكمية غير صحيح."); return; }
    subjectRows.push({id: row.dataset.subjectId || undefined, subject_name, grade_label:get("grade"), quantity_total, quantity_details, sort_order:subjectRows.length});
  }
  if (teacher_category === "كشكول") {
    const present = new Set(subjectRows.map(x => x.subject_name));
    for (const subject_name of ["عربي","رياضيات","دراسات"]) if (!present.has(subject_name))
      subjectRows.push({subject_name,grade_label:"",quantity_total:0,quantity_details:{},sort_order:subjectRows.length});
  }
  const button = $("#salesTeacherSave");
  button.disabled = true;
  try {
    const payload = {full_name,phone,teacher_category,student_count,is_placeholder:false,notes:$("#salesTeacherNotes").value.trim(),updated_at:new Date().toISOString()};
    let teacherId = id;
    if (id) {
      const {error} = await storeSupabase.from("sales_teachers").update(payload).eq("id",id);
      if (error) throw error;
    } else {
      const {data,error} = await storeSupabase.from("sales_teachers").insert({...payload,created_by:(await storeSupabase.auth.getUser()).data.user?.id}).select("id").single();
      if (error) throw error;
      teacherId = data.id;
    }
    const existingIds = new Set((salesTeachersCache.find(t=>t.id===teacherId)?.sales_teacher_subjects || []).map(s=>s.id));
    const keptIds = new Set();
    for (const row of subjectRows) {
      const record = {...row,teacher_id:teacherId,updated_at:new Date().toISOString()};
      if (record.id) keptIds.add(record.id);
      const {error} = await storeSupabase.from("sales_teacher_subjects").upsert(record);
      if (error) throw error;
    }
    const removeIds = [...existingIds].filter(x=>!keptIds.has(x));
    if (removeIds.length) {
      const {error} = await storeSupabase.from("sales_teacher_subjects").delete().in("id",removeIds);
      if (error) throw error;
    }
    const activity = $("#salesTeacherActivity").value.trim();
    if (activity) {
      const {data:userData} = await storeSupabase.auth.getUser();
      const {error} = await storeSupabase.from("sales_teacher_activities").insert({
        teacher_id:teacherId,activity_type:$("#salesTeacherActivityType").value,
        summary:activity,created_by:userData.user?.id
      });
      if (error) throw error;
    }
    clearSalesTeacherForm();
    await loadSalesTeachers();
    $("#salesTeacherStatus").textContent = "تم حفظ بيانات المدرس وتحديث المواد.";
  } catch (error) {
    console.error("Sales teacher save error:",error);
    alert("لم يكتمل الحفظ: " + (error.message || "خطأ غير معروف"));
  } finally { button.disabled = false; }
}
async function deleteSalesTeacher(teacher) {
  if (!confirm("هل تريد حذف سجل المدرس «" + teacher.full_name + "»؟ سيُحذف معه سجل المواد والمتابعات المرتبط به.")) return;
  try {
    const {error} = await storeSupabase.from("sales_teachers").delete().eq("id",teacher.id);
    if (error) throw error;
    await loadSalesTeachers();
  } catch(error) { alert("تعذر حذف السجل: "+(error.message||"خطأ غير معروف")); }
}
function initSalesTeachersAdmin() {
  if (!$("#salesTeachersPanel") || $("#salesTeacherForm").dataset.bound) return;
  $("#salesTeacherForm").dataset.bound = "1";
  $("#salesTeacherForm").addEventListener("submit",saveSalesTeacher);
  $("#salesTeacherAddSubject").addEventListener("click",()=>addSalesTeacherSubjectRow());
  $("#salesTeacherClear").addEventListener("click",clearSalesTeacherForm);
  $("#salesTeacherRefresh").addEventListener("click",loadSalesTeachers);
  $("#salesTeacherSearch").addEventListener("input",renderSalesTeachers);
  $("#salesTeacherDebtSave").addEventListener("click", async () => {
    const button = $("#salesTeacherDebtSave");
    button.disabled = true;
    try { await saveSalesTeacherDebt(); $("#salesTeacherDebtStatus").textContent = "تم تسجيل المديونية."; }
    catch (error) { $("#salesTeacherDebtStatus").textContent = error.message || "تعذر تسجيل المديونية."; }
    finally { button.disabled = false; }
  });
  $("#salesTeacherDebtRefresh").addEventListener("click",loadSalesTeacherDebts);
  $("#salesTeacherDebtDueDate").value = new Date().toLocaleDateString("en-CA");
  clearSalesTeacherForm();
  loadSalesTeachers();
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


let activeCoverCategory = "primary";
const coverCategoryLabels = {
  primary: "أغلفة المرحلة الابتدائية",
  preparatory: "أغلفة المرحلة الإعدادية",
  english: "أغلفة اللغة الإنجليزية"
};
function coverCategoryFor(product) {
  const subject = String(product.subject || "");
  const name = String(product.name || "");
  if (/(إنجليزي|انجليزي|لغة إنجليزية|لغة انجليزية|english)/i.test(subject + " " + name)) return "english";
  return product.stage === "إعدادي" ? "preparatory" : "primary";
}
function escapeCoverText(value) {
  return String(value ?? "").replace(/[&<>"']/g, character => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
  })[character]);
}
function renderCoverManager() {
  const grid = $("#coverManagerGrid");
  if (!grid) return;
  const products = state.products.filter(product => coverCategoryFor(product) === activeCoverCategory);
  $("#coverManagerCount").textContent = `${coverCategoryLabels[activeCoverCategory]} — ${products.length} كتابًا`;
  const integrity = $("#coverManagerIntegrity");
  if (integrity) {
    const total = state.products.length;
    integrity.textContent = remoteBookCoversLoaded
      ? `حالة الأغلفة المشتركة: ${remoteBookCoverIds.size} من ${total} غلافًا محفوظًا في Supabase. الصور وبيانات ربطها منفصلة عن ملفات GitHub Pages، ونشر تحديث للموقع لا يحذفها.`
      : "جارٍ فحص الأغلفة المحفوظة في Supabase…";
    integrity.classList.toggle("cover-integrity-warning", remoteBookCoversLoaded && remoteBookCoverIds.size < total);
  }
  document.querySelectorAll("[data-cover-category]").forEach(button => {
    const active = button.dataset.coverCategory === activeCoverCategory;
    button.setAttribute("aria-pressed", String(active));
    button.classList.toggle("primary", active);
    button.classList.toggle("secondary", !active);
  });
  grid.replaceChildren();
  if (!products.length) {
    const empty = document.createElement("p");
    empty.className = "muted";
    empty.textContent = "لا توجد كتب في هذا التصنيف حاليًا.";
    grid.append(empty);
    return;
  }
  products.forEach(product => {
    const card = document.createElement("article");
    card.className = "cover-manager-card";
    const image = product.image || product.image_url || "";
    card.innerHTML = `
      <img class="cover-manager-preview" src="${escapeCoverText(image)}" alt="غلاف ${escapeCoverText(product.name)}" ${image ? "" : "hidden"}>
      <strong>${escapeCoverText(product.name)}</strong>
      <small class="muted">${escapeCoverText(product.subject || "المادة غير محددة")} — الصف ${escapeCoverText(product.grade || "غير محدد")}</small>
      <small class="muted" data-cover-status>${image ? "جارٍ التحقق من تحميل الغلاف…" : "لا يوجد غلاف محفوظ لهذا الكتاب"}</small>
      <input type="file" accept="image/jpeg,image/png,image/webp" aria-label="اختيار غلاف ${escapeCoverText(product.name)}" data-cover-file="${escapeCoverText(product.id)}">
      <button class="btn primary" type="button" data-cover-save="${escapeCoverText(product.id)}">حفظ الغلاف</button>`;
    const preview = card.querySelector(".cover-manager-preview");
    const coverStatus = card.querySelector("[data-cover-status]");
    if (preview && image) {
      preview.addEventListener("load", () => {
        if (coverStatus) coverStatus.textContent = "الغلاف محفوظ ويُحمّل بنجاح";
      }, { once: true });
      preview.addEventListener("error", () => {
        if (coverStatus) coverStatus.textContent = "الرابط موجود لكن الصورة لم تُحمّل؛ يلزم فحص ملف التخزين.";
        if (coverStatus) coverStatus.classList.add("cover-integrity-warning");
      }, { once: true });
    }
    grid.append(card);
  });
}
document.querySelectorAll("[data-cover-category]").forEach(button => {
  button.addEventListener("click", () => {
    activeCoverCategory = button.dataset.coverCategory;
    renderCoverManager();
  });
});
$("#coverManagerGrid")?.addEventListener("change", event => {
  const input = event.target.closest("[data-cover-file]");
  if (!input || !input.files?.[0]) return;
  const card = input.closest(".cover-manager-card");
  const preview = card?.querySelector(".cover-manager-preview");
  if (preview) {
    preview.src = URL.createObjectURL(input.files[0]);
    preview.hidden = false;
  }
});
$("#coverManagerGrid")?.addEventListener("click", async event => {
  const button = event.target.closest("[data-cover-save]");
  if (!button) return;
  const product = state.products.find(item => String(item.id) === button.dataset.coverSave);
  const input = button.closest(".cover-manager-card")?.querySelector("[data-cover-file]");
  const file = input?.files?.[0];
  if (!product || !file) {
    alert("اختر صورة الغلاف أولًا.");
    return;
  }
  button.disabled = true;
  try {
    if (!storeSupabase) throw new Error("اتصال Supabase غير جاهز.");
    const { data: { session }, error: sessionError } = await storeSupabase.auth.getSession();
    if (sessionError) throw sessionError;
    if (!session?.user) throw new Error("انتهت جلسة المدير. سجّل الدخول ثم حاول مجددًا.");
    if (!["image/jpeg", "image/png", "image/webp"].includes(file.type) || file.size > 5 * 1024 * 1024) {
      throw new Error("اختر صورة PNG أو JPG أو WebP لا يتجاوز حجمها 5 ميجابايت.");
    }
    const extension = file.type === "image/png" ? "png" : file.type === "image/webp" ? "webp" : "jpg";
    const path = `${session.user.id}/covers/${product.id}-${crypto.randomUUID()}.${extension}`;
    const { error: uploadError } = await storeSupabase.storage.from("store-book-covers")
      .upload(path, file, { contentType: file.type, upsert: false, cacheControl: "3600" });
    if (uploadError) throw uploadError;
    const { data: publicData } = storeSupabase.storage.from("store-book-covers").getPublicUrl(path);
    const { error: saveError } = await storeSupabase.from("store_book_covers").upsert({
      product_id: String(product.id),
      image_url: publicData.publicUrl,
      updated_by: session.user.id,
      updated_at: new Date().toISOString()
    }, { onConflict: "product_id" });
    if (saveError) throw saveError;
    product.image = publicData.publicUrl;
    remoteBookCoverIds.add(String(product.id));
    remoteBookCoversLoaded = true;
    renderProducts();
    renderCoverManager();
    alert("تم رفع الغلاف وحفظ رابطه في Supabase. سيظهر لزوار المتجر بعد تحديث الصفحة.");
  } catch (error) {
    console.error("تعذر حفظ غلاف الكتاب:", error);
    alert(error.message || "تعذر حفظ الغلاف.");
  } finally {
    button.disabled = false;
  }
});

function renderProducts() {
  const select = $("#bookSelect");
  const giftSelect = $("#giftProducts");
  const currentId = select.value;
  select.replaceChildren(new Option("اختر كتابًا للتعديل", ""));
  giftSelect.replaceChildren();

  state.products.forEach(product => {
    const detail = [product.stage, product.grade ? "الصف " + product.grade : "", product.subject]
      .filter(Boolean).join(" — ");
    const option = new Option(product.name + (detail ? " — " + detail : ""), product.id);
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
      costPrice(product) === null || costPrice(product) === 0 ? "غير مسجل" : formatPrice(costPrice(product)),
      APPROVED_PRODUCT_PRICING[Number(product.id)] ? formatPrice(APPROVED_PRODUCT_PRICING[Number(product.id)].marginPerCopy) : "غير محدد",
      APPROVED_PRODUCT_PRICING[Number(product.id)] ? formatPrice(APPROVED_PRODUCT_PRICING[Number(product.id)].marginPerCopy * (Number(product.stock) || 0)) : "غير محدد",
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
  renderCoverManager();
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

  if (!storeSupabase || !remoteAdminReady) {
    alert("لا يمكن حفظ الكتاب قبل اكتمال اتصال الإدارة وقاعدة البيانات المشتركة.");
    return;
  }

  const submitButton = event.submitter;
  if (submitButton) submitButton.disabled = true;
  try {
    const imageFile = $("#image").files[0];
    const image = imageFile ? await imageAsDataUrl(imageFile) : product.image;
    const discountedPrice = Number((originalPrice * (1 - discount / 100)).toFixed(2));
    const { data: savedResult, error: saveError } = await storeSupabase.rpc("save_store_product_admin_v2", {
      p_product_id: Number(product.id),
      p_education: $("#stage").value,
      p_category: $("#subject").value.trim(),
      p_grade: $("#grade").value.trim(),
      p_original_price: originalPrice,
      p_discount_rate: discount / 100,
      p_stock: stock,
      p_cost_price: costPrice
    });
    if (saveError) throw saveError;
    if (savedResult?.saved !== true) throw new Error("لم تؤكد قاعدة البيانات حفظ بيانات الكتاب.");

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
    const localSaved = saveState();
    renderProducts();
    resetForm();
    alert(localSaved
      ? "تم حفظ بيانات الكتاب على قاعدة البيانات المشتركة، وأصبحت متاحة لواجهة العملاء."
      : "تم حفظ بيانات الكتاب على قاعدة البيانات المشتركة، لكن تعذر تحديث النسخة المحلية لهذا المتصفح.");
  } catch (error) {
    console.error("تعذر حفظ بيانات الكتاب على قاعدة البيانات المشتركة:", error);
    alert(error.message || "تعذر حفظ بيانات الكتاب. لم يتم اعتماد التعديل محليًا.");
  } finally {
    if (submitButton) submitButton.disabled = false;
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
  $("#adminAuthForm").hidden = false;
  $("#adminWebAuthnStep").hidden = true;
  // Avoid forcing the mobile keyboard/viewport zoom when the auth dialog appears.
  if (!window.matchMedia("(max-width: 760px)").matches) $("#adminAuthPin")?.focus();
}

function lockAdminPanel(message = "سجّل الدخول بحساب المدير للمتابعة.") {
  remoteAdminReady = false;
  $("#adminMain").hidden = true;
  $("#adminAuthBackdrop").classList.add("show");
  $("#adminAuthBackdrop").setAttribute("aria-hidden", "false");
  $("#adminAuthError").textContent = message;
  if ($("#adminAuthPin")) $("#adminAuthPin").value = "";
  $("#adminAuthForm").hidden = false;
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

const WEBAUTHN_FUNCTION_URL = "https://ysqmjfwddmztwtpwfnma.supabase.co/functions/v1/admin-device-auth";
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
  $("#adminWebAuthnRetry").hidden = mode !== "retry";
}

async function prepareWebAuthnStep() {
  $("#adminAuthForm").hidden = true;
  $("#adminWebAuthnStep").hidden = false;
  $("#adminAuthError").textContent = "";
  $("#adminWebAuthnStartRegistration").hidden = true;
  try {
    // Preload browser API before the user taps a native credential button.
    await getWebAuthnBrowser();
    const result = await webAuthnRequest("authentication-options");
    if (result.needsEnrollment) {
      showWebAuthnStep("تم قبول PIN. لم تُسجّل بصمة لهذا الحساب بعد. اضغط تجهيز التسجيل ثم افتح نافذة بصمة الهاتف.", "register");
    } else {
      showWebAuthnStep("تم قبول PIN. اضغط التحقق بالبصمة أو الوجه لإكمال الدخول.", "authenticate");
      $("#adminWebAuthnAuthenticate").dataset.options = JSON.stringify(result.options);
    }
  } catch (error) {
    console.error("تعذر تجهيز التحقق الحيوي:", error);
    showWebAuthnStep("تم قبول PIN، لكن تعذر تجهيز التحقق الحيوي: " + (error.message || "خطأ غير معروف") + ". احتفظنا بجلسة الدخول؛ أعد المحاولة.", "retry");
  }
}

$("#adminWebAuthnRetry").addEventListener("click", async () => {
  const button = $("#adminWebAuthnRetry");
  button.disabled = true;
  try { await prepareWebAuthnStep(); }
  finally { button.disabled = false; }
});

$("#adminWebAuthnRegister").addEventListener("click", async () => {
  const button = $("#adminWebAuthnRegister");
  button.disabled = true;
  try {
    const result = await webAuthnRequest("registration-options");
    $("#adminWebAuthnStartRegistration").dataset.options = JSON.stringify(result.options);
    $("#adminWebAuthnStartRegistration").hidden = false;
    button.hidden = true;
    $("#adminWebAuthnMessage").textContent = "تم تجهيز التسجيل. اضغط الزر التالي لفتح نافذة بصمة الهاتف.";
  } catch (error) {
    console.error("تعذر تجهيز تسجيل البصمة:", error);
    $("#adminWebAuthnMessage").textContent = error.message || "تعذر تجهيز تسجيل البصمة.";
  } finally { button.disabled = false; }
});

$("#adminWebAuthnStartRegistration").addEventListener("click", async () => {
  const button = $("#adminWebAuthnStartRegistration");
  button.disabled = true;
  try {
    const options = JSON.parse(button.dataset.options || "null");
    if (!options || !webAuthnBrowser) throw new Error("انتهى طلب التسجيل؛ أعد تجهيز التسجيل.");
    // Start native Android biometric prompt directly from this tap.
    const pending = webAuthnBrowser.startRegistration({ optionsJSON: options });
    const attestation = await pending;
    await webAuthnRequest("registration-verify", { response: attestation });
    button.hidden = true;
    await prepareWebAuthnStep();
    $("#adminWebAuthnMessage").textContent = "تم تسجيل البصمة بنجاح. أكمل التحقق بالبصمة لفتح لوحة الإدارة.";
  } catch (error) {
    console.error("فشل تسجيل البصمة:", error);
    $("#adminWebAuthnMessage").textContent = error.message || "تعذر تسجيل البصمة.";
  } finally { button.disabled = false; }
});

$("#adminWebAuthnAuthenticate").addEventListener("click", async () => {
  window.dispatchEvent(new Event("toti:prepare-speech"));
  const button = $("#adminWebAuthnAuthenticate");
  button.disabled = true;
  try {
    const options = JSON.parse(button.dataset.options || "null");
    if (!options) throw new Error("انتهت صلاحية طلب التحقق. أعد المحاولة.");
    if (!webAuthnBrowser) throw new Error("مكتبة البصمة غير جاهزة. اضغط إعادة المحاولة.");
    const pending = webAuthnBrowser.startAuthentication({ optionsJSON: options });
    const assertion = await pending;
    await webAuthnRequest("authentication-verify", { response: assertion });
    await openAdminAfterAuthentication();
  } catch (error) {
    console.error("فشل التحقق الحيوي:", error);
    $("#adminWebAuthnMessage").textContent = error.message || "لم ينجح التحقق الحيوي. حاول مرة أخرى.";
    try { await prepareWebAuthnStep(); } catch (_) {}
  } finally {
    button.disabled = false;
  }
});

async function openAdminAfterAuthentication() {
  if (!await verifyStoreAdminAccess()) {
    showAdminAuth("تعذر إنشاء جلسة مدير صالحة بعد التحقق من PIN. راجع إعداد ADMIN_LOGIN_EMAIL وعضوية الحساب في store_admins.");
    return;
  }
  // Release focus from the PIN/passkey flow before revealing the dashboard.
  if (document.activeElement && typeof document.activeElement.blur === "function") document.activeElement.blur();
  // Re-establish the page origin after Android closes its native biometric sheet.
  const viewportMeta = document.querySelector('meta[name="viewport"]');
  const originalViewport = viewportMeta?.content;
  if (viewportMeta) viewportMeta.content = "width=device-width, initial-scale=1";
  $("#adminAuthBackdrop").classList.remove("show");
  $("#adminAuthBackdrop").setAttribute("aria-hidden", "true");
  $("#adminMain").hidden = false;
  // Preserve the approved voice context from the manager PIN/passkey gestures.
  window.dispatchEvent(new Event("toti:admin-ready"));
  window.scrollTo(0, 0);
  requestAnimationFrame(() => window.scrollTo(0, 0));
  if (viewportMeta && originalViewport) setTimeout(() => { viewportMeta.content = originalViewport; }, 300);
  if (!adminInitialized) {
    adminInitialized = true;
    await init();
  }
}

const ADMIN_PIN_FUNCTION_URL = "https://ysqmjfwddmztwtpwfnma.supabase.co/functions/v1/admin-pin-auth";

$("#adminAuthForm").addEventListener("submit", async event => {
  event.preventDefault();
  window.dispatchEvent(new Event("toti:prepare-speech"));
  const button = $("#adminAuthSubmit");
  const pin = $("#adminAuthPin").value.trim();
  button.disabled = true;
  button.textContent = "جارٍ التحقق…";
  $("#adminAuthError").textContent = "";
  try {
    const normalizedPin = pin.replace(/[٠-٩]/g, d => String("٠١٢٣٤٥٦٧٨٩".indexOf(d))).replace(/[۰-۹]/g, d => String("۰۱۲۳۴۵۶۷۸۹".indexOf(d)));
    if (!/^\d{10}$/.test(normalizedPin)) throw new Error("أدخل رمز PIN مكوّنًا من 10 أرقام.");
    const response = await fetch(ADMIN_PIN_FUNCTION_URL, {
      method: "POST",
      cache: "no-store",
      headers: {
        "Content-Type": "application/json",
        "Accept": "application/json",
        "apikey": supabasePublishableKey
      },
      body: JSON.stringify({ pin: normalizedPin })
    });
    const responseText = await response.text();
    let result = {};
    try { result = responseText ? JSON.parse(responseText) : {}; }
    catch { result = { error: responseText.slice(0, 300) }; }
    if (!response.ok || !result.token_hash) {
      const detail = result.error || "تعذر التحقق من رمز PIN.";
      throw new Error(`${detail} (HTTP ${response.status})`);
    }
    const { error } = await storeSupabase.auth.verifyOtp({
      token_hash: result.token_hash,
      type: "magiclink"
    });
    if (error) throw error;
    $("#adminAuthPin").value = "";
    // Release the PIN field before opening the native biometric prompt.
    if (document.activeElement && typeof document.activeElement.blur === "function") document.activeElement.blur();
    await prepareWebAuthnStep();
  } catch (error) {
    console.error("فشل التحقق من PIN:", error);
    showAdminAuth(error.message || "تعذر تسجيل الدخول. حاول مرة أخرى.");
  } finally {
    button.disabled = false;
    button.textContent = "متابعة";
  }
});

async function bootstrapAdminAccess() {
  try {
    const { storeSupabase: client, SUPABASE_PUBLISHABLE_KEY } = await import("./store-api.js");
    storeSupabase = client;
    supabasePublishableKey = SUPABASE_PUBLISHABLE_KEY;
    storeSupabase.auth.onAuthStateChange((event) => {
      if (event === "SIGNED_OUT") lockAdminPanel("تم تسجيل الخروج. سجّل الدخول مرة أخرى.");
    });

    const { data: { session }, error } = await storeSupabase.auth.getSession();
    if (error) throw error;
    if (!session) {
      showAdminAuth("أدخل رمز PIN للمتابعة.");
      return;
    }

    // A restored Supabase session may skip the PIN/passkey screens only when
    // the server confirms that this exact Auth session already completed MFA.
    const { data: userData, error: userError } = await storeSupabase.auth.getUser();
    if (userError || !userData?.user) {
      await storeSupabase.auth.signOut({ scope: "local" });
      showAdminAuth("انتهت جلسة الدخول. أدخل رمز PIN والبصمة من جديد.");
      return;
    }

    const { data: mfaVerified, error: mfaError } = await storeSupabase.rpc("has_store_admin_mfa");
    if (mfaError) {
      if ([401, 403].includes(Number(mfaError.status))) {
        await storeSupabase.auth.signOut({ scope: "local" });
        showAdminAuth("انتهت صلاحية التحقق الأمني. أدخل رمز PIN والبصمة من جديد.");
        return;
      }
      throw new Error("تعذر التحقق من الجلسة المحفوظة بسبب الاتصال. أعد المحاولة بعد عودة الإنترنت.");
    }
    if (mfaVerified !== true) {
      await storeSupabase.auth.signOut({ scope: "local" });
      showAdminAuth("هذه الجلسة لم تكمل التحقق بالبصمة. أدخل رمز PIN للمتابعة.");
      return;
    }

    await openAdminAfterAuthentication();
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

  baseCatalogOrder = new Map(baseProducts.map((product, index) => [String(product.id), index]));
  state.products = applyPrimaryEnglishDiscount(Array.isArray(saved?.products) ? saved.products : baseProducts);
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

// Re-check the server-side MFA grant when the browser returns from the background
// or restores this page from its back/forward cache. Transient network errors do
// not silently revoke a still-valid session; protected requests remain RLS-guarded.
let adminSessionCheckInFlight = false;
async function revalidateAdminSessionAfterReturn() {
  if (!storeSupabase || !remoteAdminReady || adminSessionCheckInFlight) return;
  adminSessionCheckInFlight = true;
  try {
    const { data: sessionData, error: sessionError } = await storeSupabase.auth.getSession();
    if (sessionError || !sessionData?.session) {
      await storeSupabase.auth.signOut({ scope: "local" });
      lockAdminPanel("انتهت جلسة Supabase أو لم تعد صالحة. سجّل الدخول وأكمل التحقق بالبصمة.");
      return;
    }
    const { data: verified, error: verifyError } = await storeSupabase.rpc("has_store_admin_mfa");
    if (!verifyError && verified !== true) {
      await storeSupabase.auth.signOut({ scope: "local" });
      lockAdminPanel("انتهت صلاحية التحقق أو أُلغيت أمنيًا. سجّل الدخول وأكمل التحقق بالبصمة.");
      return;
    }
    if (verifyError) {
      if ([401, 403].includes(Number(verifyError.status))) {
        await storeSupabase.auth.signOut({ scope: "local" });
        lockAdminPanel("انتهت جلسة Supabase أو أُلغيت أمنيًا. سجّل الدخول وأكمل التحقق بالبصمة.");
      } else {
        const status = $("#remoteAdminStatus");
        if (status) status.textContent = "تعذر فحص الجلسة مؤقتًا بسبب الاتصال. لم ننهِ الجلسة؛ ستظل العمليات المحمية متوقفة حتى يعود الاتصال.";
      }
    }
  } catch (error) {
    console.warn("تعذر إعادة فحص جلسة الإدارة بعد العودة:", error);
  } finally {
    adminSessionCheckInFlight = false;
  }
}

document.addEventListener("visibilitychange", () => {
  if (!document.hidden) void revalidateAdminSessionAfterReturn();
});
window.addEventListener("pageshow", event => {
  if (event.persisted) void revalidateAdminSessionAfterReturn();
});

bootstrapAdminAccess();

$("#inventoryAlertBook")?.addEventListener("change", syncInventoryAlertThresholdInput);
$("#saveInventoryAlertThreshold")?.addEventListener("click", async () => {
  const button = $("#saveInventoryAlertThreshold");
  const status = $("#inventoryAlertStatus");
  if (button) button.disabled = true;
  try { await saveInventoryAlertThreshold(); }
  catch (error) { if (status) status.textContent = "تعذر حفظ حد التنبيه: " + (error.message || "خطأ غير معروف"); }
  finally { if (button) button.disabled = false; }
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
