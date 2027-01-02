const STORAGE_KEY = "selah_store_state_v1";

const state = {
  products: [],
  coupons: [],
  cart: [],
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
  ordersEnabled: false,
  orderSystemAvailable: false
};
let storeReady = false;
let awaitingSuggestion = false;
let appCoupons = [];
let appCouponsLoaded = false;
let stagePosters = [];
let couponGradeFilter = null;

const productGrid = document.querySelector("#productsGrid");
const searchInput = document.querySelector("#searchInput");
const stageFilter = document.querySelector("#stageFilter");
const subjectFilter = document.querySelector("#subjectFilter");
const cartDrawer = document.querySelector("#cartDrawer");
const backdrop = document.querySelector("#backdrop");
const paymentMethod = document.querySelector("#paymentMethod");
const paymentDetails = document.querySelector("#paymentDetails");
const paymentOptions = {
  cod: {
    label: "الدفع عند الاستلام",
    details: "تدفع عند استلام الطلب."
  },
  instapay: {
    label: "إنستاباي",
    details: "حوّل عبر إنستاباي إلى 01070290269."
  },
  vodafone: {
    label: "فودافون كاش",
    details: "حوّل عبر فودافون كاش إلى 01070290269."
  }
};
const initialCheckoutButton = document.querySelector("#checkout");
if (initialCheckoutButton) initialCheckoutButton.disabled = true;

function readSavedState() {
  try {
    const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) || "null");
    return saved && typeof saved === "object" ? saved : null;
  } catch (error) {
    console.error("تعذر قراءة بيانات المتجر المحفوظة:", error);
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
      cart: state.cart,
      bannerImage: state.bannerImage,
      bannerVideo: state.bannerVideo,
      giftCampaign: state.giftCampaign,
      storefrontLayout: state.storefrontLayout
    }));
    return true;
  } catch (error) {
    console.error("تعذر حفظ بيانات المتجر:", error);
    alert("تعذر حفظ التغييرات في هذا المتصفح. قد تكون مساحة التخزين ممتلئة.");
    return false;
  }
}

function formatPrice(value) {
  return `${(Number(value) || 0).toFixed(2).replace(/\.00$/, "")} ج.م`;
}

function getItemPrice(product) {
  return Number(product.customerPrice ?? product.price) || 0;
}

function getCatalogIdentity(product) {
  return [product?.stage, product?.subject, product?.grade]
    .map(value => String(value ?? "").trim().replace(/\s+/g, " "))
    .join("|");
}

// Browser storage may contain an older catalog whose numeric IDs were assigned
// in a different order from Supabase Subjects. Re-key saved products and cart
// lines by their stable stage/subject/grade identity before checkout.
function reconcileSavedCatalog(canonicalProducts, savedProducts, savedCart) {
  const canonical = Array.isArray(canonicalProducts) ? canonicalProducts : [];
  const cached = Array.isArray(savedProducts) ? savedProducts : [];
  if (!canonical.length) {
    return { products: cached, cart: Array.isArray(savedCart) ? savedCart : [], changed: false };
  }

  const canonicalByIdentity = new Map(canonical.map(product => [getCatalogIdentity(product), product]));
  const cachedByIdentity = new Map();
  const oldIdToCanonicalId = new Map();
  cached.forEach(product => {
    const key = getCatalogIdentity(product);
    const match = canonicalByIdentity.get(key);
    if (!match) return;
    cachedByIdentity.set(key, product);
    if (product.id != null) oldIdToCanonicalId.set(String(product.id), String(match.id));
  });

  const products = canonical.map(product => {
    const cachedProduct = cachedByIdentity.get(getCatalogIdentity(product));
    if (!cachedProduct) return product;
    // Keep legacy cart identity mapping, but never let stale cached prices,
    // discount rates, or stock values override the current canonical catalog.
    return {
      ...cachedProduct,
      ...product
    };
  });

  let changed = false;
  const cart = (Array.isArray(savedCart) ? savedCart : []).map(item => {
    if (!item || item.id == null) return null;
    const oldId = String(item.id);
    if (oldId.startsWith("coupon:")) return item;
    const canonicalId = oldIdToCanonicalId.get(oldId);
    if (!canonicalId) {
      changed = true;
      return null;
    }
    if (canonicalId !== oldId) changed = true;
    return { ...item, id: canonicalId };
  }).filter(Boolean);

  return { products, cart, changed };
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

function getAvailableProducts() {
  return state.products.filter(product =>
    Number(product.stock) > 0 && getItemPrice(product) > 0
  );
}

function createProductCard(product) {
  const card = document.createElement("article");
  card.className = "product-card";

  const coverFrame = document.createElement("div");
  coverFrame.className = "product-cover-frame";
  const coverUrl = product.image || (String(product.id) === "19" ? "./arabic---prim-1.png" : "");
  if (coverUrl) {
    const image = document.createElement("img");
    image.className = "product-cover-image";
    image.src = coverUrl;
    image.alt = `غلاف ${product.name || "كتاب سلاح التلميذ"}`;
    image.loading = "lazy";
    image.decoding = "async";
    image.onerror = () => {
      const fallback = document.createElement("div");
      fallback.className = "product-cover-placeholder";
      fallback.textContent = product.name || "سلاح التلميذ";
      coverFrame.replaceChildren(fallback);
    };
    coverFrame.append(image);
  } else {
    const fallback = document.createElement("div");
    fallback.className = "product-cover-placeholder";
    fallback.textContent = product.name || "سلاح التلميذ";
    coverFrame.append(fallback);
  }
  card.append(coverFrame);

  const body = document.createElement("div");
  body.className = "product-body";
  const tags = document.createElement("small");
  tags.className = "muted";
  tags.textContent = [product.stage, product.grade && `الصف ${product.grade}`, product.subject]
    .filter(Boolean).join(" · ");

  const title = document.createElement("h3");
  title.className = "product-title";
  title.textContent = product.name || "كتاب";

  const price = document.createElement("div");
  price.className = "price";
  price.textContent = formatPrice(getItemPrice(product));
  if (Number(product.originalPrice) > getItemPrice(product)) {
    const oldPrice = document.createElement("del");
    oldPrice.className = "old-price";
    oldPrice.textContent = formatPrice(product.originalPrice);
    price.append(" ", oldPrice);
  }

  const availability = document.createElement("small");
  availability.className = "product-availability";
  availability.textContent = "متاح";

  const addButton = document.createElement("button");
  addButton.type = "button";
  addButton.className = "btn primary";
  addButton.textContent = "أضف للسلة";
  addButton.dataset.add = String(product.id);

  body.append(tags, title, price, availability, addButton);
  card.append(body);
  return card;
}

function renderStorefrontSections() {
  const slots = {
    "after-hero": document.querySelector("#slot-after-hero"),
    "before-catalog": document.querySelector("#slot-before-catalog"),
    "after-catalog": document.querySelector("#slot-after-catalog")
  };
  const layout = state.storefrontLayout;
  const placements = [
    ["couponBanner", layout.couponPlacement],
    ["teacherTitle", layout.teacherPlacement],
    ["giftSection", layout.giftPlacement]
  ];

  placements.forEach(([elementId, placement]) => {
    const element = document.getElementById(elementId);
    const section = elementId === "teacherTitle" ? element?.closest(".teacher-banner") : element;
    const target = slots[placement] || slots["after-hero"];
    if (section && target) target.append(section);
  });
}

function fillFilter(select, values) {
  if (!select) return;
  const firstOption = select.querySelector("option");
  select.replaceChildren();
  if (firstOption) select.append(firstOption);

  [...new Set(values.filter(Boolean))]
    .sort((a, b) => String(a).localeCompare(String(b), "ar"))
    .forEach(value => {
      const option = document.createElement("option");
      option.value = value;
      option.textContent = value;
      select.append(option);
    });
}

// Class A VIP campaign renderer is maintained in class-a-vip.js; keep this call in the preparatory catalog renderer.


function getPrimaryGradeNumber(product) {
  const value = String(product?.grade || "").trim().toLocaleLowerCase("ar");
  const aliases = {
    "الأول": 1, "الاول": 1, "اول": 1, "1": 1, "١": 1,
    "الثاني": 2, "الثانى": 2, "2": 2, "٢": 2,
    "الثالث": 3, "3": 3, "٣": 3,
    "الرابع": 4, "4": 4, "٤": 4,
    "الخامس": 5, "5": 5, "٥": 5,
    "السادس": 6, "6": 6, "٦": 6
  };
  if (aliases[value]) return aliases[value];
  const name = String(product?.name || "");
  const match = name.match(/([1-6١-٦])/);
  if (match) return Number(match[1].replace(/[١-٦]/g, digit => String("١٢٣٤٥٦".indexOf(digit) + 1)));
  const words = ["الأول","الثاني","الثالث","الرابع","الخامس","السادس"];
  const found = words.findIndex(word => name.includes(word));
  return found >= 0 ? found + 1 : null;
}

function renderAppCoupons() {
  const grid = document.querySelector("#appCouponsGrid");
  if (!grid) return;
  grid.replaceChildren();
  if (!appCoupons.length) {
    const empty = document.createElement("p");
    empty.className = "muted";
    empty.textContent = "لا توجد كوبونات منشورة حاليًا.";
    grid.append(empty);
    return;
  }
  appCoupons.forEach(coupon => {
    const card = document.createElement("article");
    card.className = "app-coupon-card";
    const art = document.createElement("div");
    art.className = "app-coupon-art";
    if (coupon.image_url) {
      const image = document.createElement("img");
      image.src = coupon.image_url;
      image.alt = coupon.title || "كوبون تطبيق سلاح التلميذ";
      image.loading = "lazy";
      art.append(image);
    } else {
      art.textContent = "كوبون سلاح التلميذ";
    }
    const body = document.createElement("div");
    body.className = "app-coupon-body";
    const title = document.createElement("h3");
    title.textContent = coupon.title || "كوبون تطبيق سلاح التلميذ";
    const description = document.createElement("p");
    description.textContent = coupon.description || "";
    const meta = document.createElement("div");
    meta.className = "app-coupon-meta";
    if (Number(coupon.price) > 0) {
      const price = document.createElement("strong");
      price.textContent = `السعر: ${formatPrice(coupon.price)}`;
      meta.append(price);
    }
    if (Number(coupon.discount_percent) > 0) {
      const discount = document.createElement("span");
      discount.textContent = `خصم ${Number(coupon.discount_percent)}٪`;
      meta.append(discount);
    }
    const stock = document.createElement("small");
    stock.className = "app-coupon-stock";
    const available = Math.max(0, Number(coupon.stock) || 0);
    stock.textContent = available > 0 ? "متاح" : "نفد المخزون حاليًا";
    const action = document.createElement("button");
    action.type = "button";
    action.className = "btn primary app-coupon-buy";
    if (Number(coupon.price) > 0) {
      action.textContent = "شراء الكوبون";
      action.disabled = available <= 0;
      action.dataset.buyCoupon = coupon.id;
    } else if (coupon.id === "primary-1-3") {
      action.textContent = "استعرض مواد الصفوف 1–3";
      action.dataset.couponGrades = "1,2,3";
    } else if (coupon.id === "primary-4-6") {
      action.textContent = "استعرض مواد الصفوف 4–6";
      action.dataset.couponGrades = "4,5,6";
    } else {
      action.textContent = "غير متاح للشراء حاليًا";
      action.disabled = true;
    }
    body.append(title, description, meta, stock, action);
    card.append(art, body);
    grid.append(card);
  });
}

async function loadAppCoupons() {
  const grid = document.querySelector("#appCouponsGrid");
  try {
    const { storeSupabase } = await import("./store-api.js");
    const { data, error } = await storeSupabase.from("store_app_coupons")
      .select("id,title,description,price,discount_percent,stock,image_url,sort_order")
      .eq("active", true).order("sort_order", { ascending: true });
    if (error) throw error;
    appCoupons = Array.isArray(data) ? data : [];
    appCouponsLoaded = true;
    renderAppCoupons();
    renderCart();
  } catch (error) {
    console.error("تعذر تحميل كوبونات التطبيق:", error);
    appCouponsLoaded = true;
    if (grid) {
      grid.replaceChildren();
      const message = document.createElement("p");
      message.className = "muted";
      message.textContent = "تعذر تحميل عروض الكوبونات حاليًا.";
      grid.append(message);
    }
    renderCart();
  }
}

async function loadBookCovers() {
  try {
    const { storeSupabase } = await import("./store-api.js");
    const { data, error } = await storeSupabase.from("store_book_covers").select("product_id,image_url");
    if (error) throw error;
    const covers = new Map((data || []).map(row => [String(row.product_id), row.image_url]));
    state.products.forEach(product => {
      // Supabase is the authoritative source for uploaded book covers.
      // Clear stale local/browser values when no shared cover mapping exists.
      product.image = covers.get(String(product.id)) || "";
    });
    console.info(`تم تحميل أغلفة الكتب المشتركة: ${covers.size} غلافًا من Supabase.`);
    renderProducts();
    renderGiftProducts();
  } catch (error) {
    console.warn("تعذر تحميل أغلفة الكتب المشتركة:", error);
  }
}

async function loadStagePosters() {
  try {
    const { storeSupabase } = await import("./store-api.js");
    const { data, error } = await storeSupabase.from("store_stage_posters")
      .select("slot_key,title,image_url,active").eq("active", true);
    if (error) throw error;
    stagePosters = Array.isArray(data) ? data : [];
    renderProducts();
  } catch (error) {
    console.warn("تعذر تحميل بانرات المراحل:", error);
  }
}

function applyStagePosters() {
  document.querySelectorAll("[data-poster-slot]").forEach(slot => {
    const poster = stagePosters.find(item => item.slot_key === slot.dataset.posterSlot && item.active);
    slot.replaceChildren();
    if (!poster?.image_url) return;
    const link = document.createElement("a");
    link.className = "stage-poster-link";
    link.href = poster.image_url;
    link.target = "_blank";
    link.rel = "noopener noreferrer";
    const image = document.createElement("img");
    image.src = poster.image_url;
    image.alt = poster.title || slot.getAttribute("aria-label") || "بانر المرحلة";
    image.loading = "lazy";
    link.append(image);
    slot.append(link);
  });
}

function renderProducts() {
  if (!productGrid) return;
  const query = (searchInput?.value || "").trim().toLocaleLowerCase("ar");
  const stage = stageFilter?.value || "";
  const subject = subjectFilter?.value || "";
  const available = getAvailableProducts();
  const filtered = available.filter(product =>
    (!query || `${product.name || ""} ${product.subject || ""} ${product.grade || ""}`.toLocaleLowerCase("ar").includes(query)) &&
    (!stage || product.stage === stage) &&
    (!subject || product.subject === subject) &&
    (!couponGradeFilter || couponGradeFilter.includes(getPrimaryGradeNumber(product)))
  );

  const counter = document.querySelector("#booksCounter");
  if (counter) counter.textContent = `${filtered.length} كتاب متاح`;
  productGrid.replaceChildren();

  const isPreparatory = product => ["إعدادي", "اعدادي", "preparatory"].includes(String(product.stage || "").trim().toLocaleLowerCase("ar"));
  const isPrimary = product => ["ابتدائي", "ابتدائى", "primary"].includes(String(product.stage || "").trim().toLocaleLowerCase("ar"));
  const isEnglish = product => {
    const subjectName = String(product.subject || "").trim();
    const bookName = String(product.name || "").trim();
    const englishSubject = /^(?:اللغة\\s*)?(?:إنجليزي|انجليزي|إنجليزية|انجليزية|english)$/i.test(subjectName);
    const englishBookTitle = /^(?:كتاب\\s+)?(?:اللغة\\s*)?(?:الإنجليزية|الانجليزية|إنجليزي|انجليزي)(?:\\s|$)/i.test(bookName);
    return englishSubject || englishBookTitle;
  };
  const displayProducts = [...filtered].map((product, index) => ({ product, index })).sort((a, b) => {
    const stageRank = product => isPrimary(product) ? 0 : isPreparatory(product) ? 1 : 2;
    const stageDifference = stageRank(a.product) - stageRank(b.product);
    if (stageDifference) return stageDifference;
    const englishDifference = Number(isEnglish(a.product)) - Number(isEnglish(b.product));
    return englishDifference || a.index - b.index;
  }).map(item => item.product);
  const hasPreparatory = !query && displayProducts.some(isPreparatory);
  const shouldShowClassAVip = hasPreparatory || (!query && preparatorySelected);
  const slotLabels = {
    "primary-english-before": "موضع بوستر كتب اللغة الإنجليزية للمرحلة الابتدائية",
    "primary-before": "موضع بوستر كتب المرحلة الابتدائية",
    "preparatory-before": "موضع بوستر كتب المرحلة الإعدادية",
    "preparatory-after": "موضع بوستر بعد كتب المرحلة الإعدادية"
  };
  const insertedSlots = new Set();
  const appendPosterSlot = key => {
    if (insertedSlots.has(key)) return;
    const slot = document.createElement("div");
    slot.className = "stage-poster-slot";
    slot.dataset.posterSlot = key;
    slot.setAttribute("aria-label", slotLabels[key]);
    productGrid.append(slot);
    insertedSlots.add(key);
  };
  if (!filtered.length) {
    const empty = document.createElement("p");
    empty.className = "empty";
    empty.textContent = available.length ? "لا توجد كتب تطابق البحث." : "لا توجد كتب متاحة للشراء حاليًا.";
    productGrid.append(empty);
    return;
  }
  const lastPreparatoryIndex = shouldShowClassAVip ? displayProducts.reduce((last, product, index) => isPreparatory(product) ? index : last, -1) : -1;
  displayProducts.forEach((product, index) => {
    if (!query && isPrimary(product) && isEnglish(product)) appendPosterSlot("primary-english-before");
    if (!query && isPrimary(product) && !isEnglish(product)) appendPosterSlot("primary-before");
    if (!query && isPreparatory(product)) appendPosterSlot("preparatory-before");
    productGrid.append(createProductCard(product));
    if (index === lastPreparatoryIndex) {
      productGrid.append(createClassAVipCard());
      appendPosterSlot("preparatory-after");
    }
  });
  applyStagePosters();
}

function renderGiftProducts() {
  const section = document.querySelector("#giftSection");
  const grid = document.querySelector("#giftProductsGrid");
  if (!section || !grid) return;

  const giftIds = new Set(state.storefrontLayout.giftProductIds.map(String));
  const gifts = getAvailableProducts().filter(product => giftIds.has(String(product.id)));
  section.hidden = gifts.length === 0;
  grid.replaceChildren();
  gifts.forEach(product => grid.append(createProductCard(product)));
}

function getCartProduct(id) {
  const key = String(id);
  if (key.startsWith("coupon:")) {
    const coupon = appCoupons.find(item => String(item.id) === key.slice(7));
    return coupon ? {
      id: key, name: coupon.title, price: Number(coupon.price) || 0,
      stock: Number(coupon.stock) || 0, item_type: "coupon", coupon_id: coupon.id
    } : null;
  }
  return state.products.find(candidate => String(candidate.id) === key) || null;
}

function getCartLines() {
  return state.cart.map(item => {
    const product = getCartProduct(item.id);
    return product ? { product, quantity: Number(item.quantity) || 0 } : null;
  }).filter(line => line && line.quantity > 0);
}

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

function calculateGiftRewards(bookCount) {
  const campaign = state.giftCampaign;
  if (!campaign.enabled || bookCount <= 0) {
    return { teacher: "لا يوجد", student: "لا يوجد", studentGiftCount: 0 };
  }

  let teacher = "لا يوجد";
  if (bookCount >= campaign.goldTeacherThreshold) teacher = "سبائك ذهب للمدرس";
  else if (bookCount >= campaign.silverTeacherThreshold) teacher = "سبائك فضة للمدرس";

  let student = "لا يوجد";
  if (bookCount >= campaign.voucher1000Threshold) student = "فوشر أوكازيون مدفوع الأجر بقيمة 1000 ج.م";
  else if (bookCount >= campaign.voucher700Threshold) student = "فوشر أوكازيون مدفوع الأجر بقيمة 700 ج.م";
  else if (bookCount >= campaign.voucher500Threshold) student = "فوشر أوكازيون مدفوع الأجر بقيمة 500 ج.م";

  return {
    teacher,
    student,
    studentGiftCount: student === "لا يوجد" ? 0 : bookCount
  };
}

function renderGiftRewards() {
  const summary = document.querySelector("#giftRewardsSummary");
  if (!summary) return;
  const bookCount = getCartLines().filter(line => line.product.item_type !== "coupon").reduce((sum, line) => sum + line.quantity, 0);
  const rewards = calculateGiftRewards(bookCount);
  if (!state.giftCampaign.enabled) {
    summary.hidden = true;
    return;
  }
  summary.hidden = false;
  summary.innerHTML = `
    <b>برنامج هدايا شركة سلاح التلميذ</b>
    <div>عدد الكتب المحدد: <strong>${bookCount}</strong></div>
    <div>هدية المدرس: <strong>${rewards.teacher}</strong></div>
    <div>هدية كل طالب: <strong>${rewards.student}</strong></div>
    ${rewards.studentGiftCount ? `<small>عدد هدايا الطلاب: ${rewards.studentGiftCount} هدية، تسلم مع الطلبية إلى مدرس الدرس في السنتر.</small>` : "<small>أضف الكمية المطلوبة للوصول إلى أول فئة هدايا.</small>"}
  `;
}

function renderCart() {
  const lines = getCartLines();
  if (appCouponsLoaded) state.cart = lines.map(({ product, quantity }) => ({ id: product.id, quantity }));
  const count = lines.reduce((sum, line) => sum + line.quantity, 0);
  const total = lines.reduce((sum, line) => sum + getItemPrice(line.product) * line.quantity, 0);
  const cartCount = document.querySelector("#cartCount");
  const cartTotal = document.querySelector("#cartTotal");
  const cartItems = document.querySelector("#cartItems");

  if (cartCount) cartCount.textContent = count;
  if (cartTotal) cartTotal.textContent = formatPrice(total);
  if (!cartItems) return;
  cartItems.replaceChildren();

  if (!lines.length) {
    const empty = document.createElement("p");
    empty.textContent = "السلة فارغة";
    cartItems.append(empty);
    return;
  }

  lines.forEach(({ product, quantity }) => {
    const row = document.createElement("div");
    row.className = "cart-line";
    const details = document.createElement("div");
    const name = document.createElement("strong");
    name.textContent = product.name;
    const price = document.createElement("div");
    price.textContent = `${quantity} × ${formatPrice(getItemPrice(product))}`;
    details.append(name, price);

    const controls = document.createElement("div");
    controls.className = "cart-controls";
    const quantityControls = document.createElement("div");
    quantityControls.className = "cart-quantity-controls";
    const decrease = document.createElement("button");
    decrease.type = "button";
    decrease.className = "cart-quantity-decrease";
    decrease.textContent = "−";
    decrease.setAttribute("aria-label", `تقليل كمية ${product.name}`);
    decrease.dataset.decrease = String(product.id);
    const quantityLabel = document.createElement("span");
    quantityLabel.className = "cart-quantity-value";
    quantityLabel.textContent = String(quantity);
    quantityLabel.setAttribute("aria-label", `الكمية ${quantity}`);
    const increase = document.createElement("button");
    increase.type = "button";
    increase.className = "cart-quantity-increase";
    increase.textContent = "+";
    increase.setAttribute("aria-label", `زيادة كمية ${product.name}`);
    increase.dataset.increase = String(product.id);
    const remove = document.createElement("button");
    remove.type = "button";
    remove.className = "cart-remove-button";
    remove.textContent = "حذف الكتاب";
    remove.setAttribute("aria-label", `حذف ${product.name} من السلة`);
    remove.dataset.remove = String(product.id);
    quantityControls.append(decrease, quantityLabel, increase);
    controls.append(quantityControls, remove);

    row.append(details, controls);
    cartItems.append(row);
  });
  renderGiftRewards();
}

function addToCart(id) {
  const product = getCartProduct(id);
  if (!product || Number(product.stock) <= 0) return;
  const existing = state.cart.find(item => String(item.id) === String(id));
  if (existing && Number(existing.quantity) >= Number(product.stock)) {
    alert("الكمية المطلوبة أكبر من المتاح في المخزون.");
    return;
  }
  if (existing) existing.quantity += 1;
  else state.cart.push({ id: String(product.id), quantity: 1 });
  saveState();
  renderCart();
}

function changeQuantity(id, amount) {
  const item = state.cart.find(candidate => String(candidate.id) === String(id));
  const product = getCartProduct(id);
  if (!item || !product) return;
  const quantity = Number(item.quantity) + amount;
  if (quantity <= 0) state.cart = state.cart.filter(candidate => String(candidate.id) !== String(id));
  else if (quantity <= Number(product.stock)) item.quantity = quantity;
  else {
    alert("الكمية المطلوبة أكبر من المتاح في المخزون.");
    return;
  }
  saveState();
  renderCart();
}

function openCart() {
  // A previous invoice must never turn a newly opened shopping cart into a centered invoice view.
  cartDrawer?.classList.remove("invoice-view");
  renderCart();
  document.body.classList.add("cart-is-open");
  cartDrawer?.classList.add("open");
  backdrop?.classList.add("show");
  cartDrawer?.setAttribute("aria-hidden", "false");
}

function closeCart() {
  cartDrawer?.classList.remove("open", "invoice-view");
  backdrop?.classList.remove("show");
  document.body.classList.remove("cart-is-open");
  cartDrawer?.setAttribute("aria-hidden", "true");
}

async function loadJson(url) {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`تعذر تحميل ${url}: ${response.status}`);
  return response.json();
}

async function loadSharedBookCatalog() {
  const { storeSupabase } = await import("./store-api.js");
  const { data, error } = await storeSupabase.from("Subjects")
    .select("id,Name,Price,category,education,grade,OriginalPrice,DiscountRate,Stock,is_active,image,description,term")
    .order("id", { ascending: true });
  if (error) throw error;
  const products = (Array.isArray(data) ? data : [])
    .filter(row => row.is_active !== false)
    .map(row => {
      const originalPrice = Number(row.OriginalPrice ?? 0);
      const price = Number(row.Price ?? 0);
      return {
        id: Number(row.id),
        name: row.Name || "",
        stage: row.education || "",
        subject: row.category || "",
        grade: row.grade || "",
        originalPrice,
        discountRate: Number(row.DiscountRate ?? 0),
        price,
        customerPrice: price,
        stock: Number(row.Stock ?? 0),
        image: row.image || "",
        description: row.description || "",
        term: row.term || ""
      };
    });
  if (!products.length) throw new Error("لم تُرجع قاعدة البيانات أي كتب نشطة.");
  return products;
}

async function init() {
  const saved = readSavedState();
  let baseProducts = [];
  let baseCoupons = [];
  let fallbackCatalogOrder = [];
  let loadError = null;
  const [productsResult, couponsResult, sharedProductsResult] = await Promise.allSettled([
    loadJson(new URL("./data/products.json?v=20270101-price-parity-v1", document.baseURI).href),
    loadJson(new URL("./data/coupons.json", document.baseURI).href),
    loadSharedBookCatalog()
  ]);

  if (productsResult.status === "fulfilled" && Array.isArray(productsResult.value)) {
    baseProducts = productsResult.value;
    fallbackCatalogOrder = productsResult.value;
  } else {
    loadError = productsResult.status === "rejected"
      ? productsResult.reason
      : new Error("ملف الكتب لا يحتوي على قائمة صحيحة.");
    console.error("تعذر تحميل قائمة الكتب الاحتياطية:", loadError);
  }

  if (sharedProductsResult.status === "fulfilled" && Array.isArray(sharedProductsResult.value)) {
    baseProducts = sharedProductsResult.value;
    if (fallbackCatalogOrder.length) {
      const order = new Map(fallbackCatalogOrder.map((product, index) => [String(product.id), index]));
      baseProducts.sort((a, b) => (order.get(String(a.id)) ?? Number.MAX_SAFE_INTEGER) -
        (order.get(String(b.id)) ?? Number.MAX_SAFE_INTEGER));
    }
    console.info(`تم تحميل ${baseProducts.length} كتابًا من قاعدة البيانات المشتركة.`);
  } else {
    console.warn("تعذر تحميل الكتب من قاعدة البيانات المشتركة؛ سيُستخدم ملف الكتب الاحتياطي.", sharedProductsResult.status === "rejected" ? sharedProductsResult.reason : "صيغة غير صحيحة.");
  }

  if (couponsResult.status === "fulfilled" && Array.isArray(couponsResult.value)) {
    baseCoupons = couponsResult.value;
  } else {
    console.warn("تعذر تحميل الكوبونات؛ سيستمر عرض الكتب دونها.",
      couponsResult.status === "rejected" ? couponsResult.reason : "صيغة ملف الكوبونات غير صحيحة.");
  }

  const savedProductsAreUsable = Array.isArray(saved?.products) &&
    saved.products.some(product =>
      Number(product?.stock) > 0 &&
      Number(product?.price ?? product?.customerPrice) > 0
    );
  const canonicalProducts = Array.isArray(baseProducts) && baseProducts.length
    ? baseProducts
    : Array.isArray(saved?.products) ? saved.products : [];
  const catalogMigration = reconcileSavedCatalog(canonicalProducts, saved?.products, saved?.cart);
  state.products = applyPrimaryEnglishDiscount(savedProductsAreUsable
    ? catalogMigration.products
    : canonicalProducts);
  state.coupons = Array.isArray(saved?.coupons)
    ? saved.coupons
    : Array.isArray(baseCoupons) ? baseCoupons : [];
  state.cart = Array.isArray(saved?.cart)
    ? catalogMigration.cart.filter(item => Number(item.quantity) > 0)
    : [];
  state.bannerImage = typeof saved?.bannerImage === "string" ? saved.bannerImage : "";
  state.bannerVideo = saved?.bannerVideo === true;
  state.giftCampaign = normalizeGiftCampaign(saved?.giftCampaign);
  const savedLayout = saved?.storefrontLayout;
  const placements = ["after-hero", "before-catalog", "after-catalog"];
  state.storefrontLayout = {
    couponPlacement: placements.includes(savedLayout?.couponPlacement) ? savedLayout.couponPlacement : "after-hero",
    teacherPlacement: placements.includes(savedLayout?.teacherPlacement) ? savedLayout.teacherPlacement : "before-catalog",
    giftPlacement: placements.includes(savedLayout?.giftPlacement) ? savedLayout.giftPlacement : "after-catalog",
    giftProductIds: Array.isArray(savedLayout?.giftProductIds) ? savedLayout.giftProductIds : []
  };
  if (catalogMigration.changed) saveState();
  fillFilter(stageFilter, state.products.map(product => product.stage));
  fillFilter(subjectFilter, state.products.map(product => product.subject));
  renderStorefrontSections();
  renderCouponBanner();
  renderProducts();
  renderGiftProducts();
  renderCart();
  updateCheckoutAvailability();
  storeReady = true;

  try {
    const { storeSupabase } = await import("./store-api.js");
    await loadAppCoupons();
    await loadStagePosters();
    const { data, error } = await storeSupabase.rpc("storefront_orders_enabled");
    if (error) throw error;
    state.ordersEnabled = data === true;
    state.orderSystemAvailable = true;
  } catch (error) {
    console.error("تعذر التحقق من حالة استقبال الطلبات:", error);
    state.ordersEnabled = false;
    state.orderSystemAvailable = false;
  }
  updateCheckoutAvailability();
  await loadBookCovers();
  const heroImage = document.querySelector("#heroBannerImage");
  if (heroImage && state.bannerVideo) {
    try {
      const videoBlob = await window.bannerMediaStore.loadVideo();
      if (videoBlob) {
        const heroVideo = document.createElement("video");
        heroVideo.id = "heroBannerVideo";
        heroVideo.className = heroImage.className;
        heroVideo.controls = true;
        heroVideo.autoplay = true;
        heroVideo.loop = true;
        heroVideo.muted = true;
        heroVideo.playsInline = true;
        heroVideo.setAttribute("aria-label", "فيديو البانر الرئيسي");
        heroVideo.src = URL.createObjectURL(videoBlob);
        heroImage.replaceWith(heroVideo);
      } else if (state.bannerImage) {
        heroImage.src = state.bannerImage;
      }
    } catch (error) {
      console.error("تعذر تحميل فيديو البانر:", error);
      if (state.bannerImage) heroImage.src = state.bannerImage;
    }
  } else if (heroImage && state.bannerImage) {
    heroImage.src = state.bannerImage;
  }

  if (!state.products.length && loadError && productGrid) {
    productGrid.textContent = "تعذر تحميل الكتب. افتح الموقع عبر الاستضافة أو خادم محلي بدل فتح الملف مباشرة.";
  }


}


document.querySelector("#appCouponsGrid")?.addEventListener("click", event => {
  const button = event.target.closest("button");
  if (!button || button.disabled) return;
  if (button.dataset.couponGrades) {
    couponGradeFilter = button.dataset.couponGrades.split(",").map(Number);
    if (searchInput) searchInput.value = "";
    if (subjectFilter) subjectFilter.value = "";
    if (stageFilter) {
      const primaryStage = state.products.find(product =>
        ["ابتدائي", "ابتدائى", "primary"].includes(String(product.stage || "").trim().toLocaleLowerCase("ar"))
      )?.stage;
      stageFilter.value = primaryStage || "";
    }
    const status = document.querySelector("#couponFilterStatus");
    if (status) status.textContent = `تعرض الآن مواد الصفوف: ${couponGradeFilter.join("، ")}`;
    const clear = document.querySelector("#clearCouponGradeFilter");
    if (clear) clear.hidden = false;
    renderProducts();
    document.querySelector("#catalog")?.scrollIntoView({ behavior: "smooth", block: "start" });
  } else if (button.dataset.buyCoupon) {
    addToCart(`coupon:${button.dataset.buyCoupon}`);
    openCart();
  }
});
document.querySelector("#clearCouponGradeFilter")?.addEventListener("click", () => {
  couponGradeFilter = null;
  const status = document.querySelector("#couponFilterStatus");
  if (status) status.textContent = "";
  const clear = document.querySelector("#clearCouponGradeFilter");
  if (clear) clear.hidden = true;
  renderProducts();
});

searchInput?.addEventListener("input", renderProducts);
stageFilter?.addEventListener("change", renderProducts);
subjectFilter?.addEventListener("change", renderProducts);
productGrid?.addEventListener("click", event => {
  const button = event.target.closest("[data-add]");
  if (button) addToCart(button.dataset.add);
});
document.querySelector("#giftProductsGrid")?.addEventListener("click", event => {
  const button = event.target.closest("[data-add]");
  if (button) addToCart(button.dataset.add);
});
document.querySelector("#cartItems")?.addEventListener("click", event => {
  const button = event.target.closest("button");
  if (!button) return;
  if (button.dataset.increase) changeQuantity(button.dataset.increase, 1);
  if (button.dataset.decrease) changeQuantity(button.dataset.decrease, -1);
  if (button.dataset.remove) {
    state.cart = state.cart.filter(item => String(item.id) !== button.dataset.remove);
    saveState();
    renderCart();
  }
});
document.querySelector("#cartOpen")?.addEventListener("click", openCart);
document.querySelector("#cartClose")?.addEventListener("click", closeCart);
backdrop?.addEventListener("click", closeCart);
document.addEventListener("keydown", event => {
  if (event.key === "Escape") closeCart();
});
let pendingOrderAttempt = null;

document.querySelector("#checkout")?.addEventListener("click", async event => {
  const checkoutButton = event.currentTarget;
  if (checkoutButton.disabled) return;

  const lines = getCartLines();
  const name = document.querySelector("#buyerName")?.value.trim();
  const phone = document.querySelector("#buyerPhone")?.value.trim();
  const address = document.querySelector("#buyerAddress")?.value.trim();
  if (!state.ordersEnabled) {
    alert("استقبال الطلبات متوقف حاليًا. يرجى التواصل مع المتجر.");
    return;
  }
  if (!lines.length) {
    alert("أضف كتابًا واحدًا على الأقل إلى السلة.");
    return;
  }
  if (!name || name.length < 2 || !phone || phone.length < 7 || !address || address.length < 3) {
    alert("يرجى إدخال الاسم ورقم هاتف صحيح والعنوان بالتفصيل.");
    return;
  }
  const payment = paymentOptions[paymentMethod?.value];
  if (!payment) {
    alert("يرجى اختيار طريقة دفع صحيحة.");
    return;
  }

  const total = lines.reduce((sum, line) => sum + getItemPrice(line.product) * line.quantity, 0);
  const bookCount = lines.filter(line => line.product.item_type !== "coupon").reduce((sum, line) => sum + line.quantity, 0);
  const couponCount = lines.filter(line => line.product.item_type === "coupon").reduce((sum, line) => sum + line.quantity, 0);
  if (!Number.isFinite(total) || total <= 0) {
    alert("تعذر حساب إجمالي الطلب. راجع السلة وحاول مرة أخرى.");
    return;
  }

  const rewards = calculateGiftRewards(bookCount);
  const items = lines.map(({ product, quantity }) => product.item_type === "coupon" ? ({
    item_type: "coupon", coupon_id: String(product.coupon_id), quantity
  }) : ({
    item_type: "book", product_id: String(product.id), quantity
  }));
  if (!confirm(`إرسال طلبك إلى المتجر للمراجعة؟\nعدد الكتب: ${bookCount}\nعدد الكوبونات: ${couponCount}\nالإجمالي المبدئي: ${formatPrice(total)}\nسيُعرض الطلب على إدارة المتجر أولًا. لن يتم اعتماد البيع أو خصم المخزون قبل موافقة الإدارة.`)) {
    return;
  }

  // Open a temporary tab during the user gesture so mobile browsers do not block WhatsApp after the async invoice request.
  const whatsappTab = window.open("about:blank", "_blank");

  const requestPayload = JSON.stringify({
    name, phone, address, payment: paymentMethod.value, items
  });
  if (!pendingOrderAttempt || pendingOrderAttempt.fingerprint !== requestPayload) {
    pendingOrderAttempt = {
      fingerprint: requestPayload,
      id: crypto.randomUUID()
    };
  }

  checkoutButton.disabled = true;
  checkoutButton.textContent = "جارٍ تأكيد الطلب…";
  try {
    const { storeSupabase } = await import("./store-api.js");
    const { data: invoice, error } = await storeSupabase.rpc("submit_store_order", {
      p_request_id: pendingOrderAttempt.id,
      p_customer_name: name,
      p_customer_phone: phone,
      p_delivery_address: address,
      p_payment_method: paymentMethod.value,
      p_items: items
    });
    if (error) throw error;
    if (!invoice?.id || invoice.status !== "pending_approval") throw new Error("لم يرجع النظام فاتورة معلّقة صحيحة.");
    const invoiceLines = (Array.isArray(invoice.items) ? invoice.items : []).map(item =>
      `• ${item.product_name} × ${item.quantity} — ${formatPrice(Number(item.unit_price) * Number(item.quantity))}`
    );
    const result = document.querySelector("#checkoutResult");
    if (result) {
      result.hidden = false;
      result.textContent = [
        "تم استلام طلبك وإصدار فاتورة مبدئية للمراجعة.",
        `رقم الطلب: ${invoice.id}`,
        ...invoiceLines,
        `عدد الكتب: ${invoice.book_quantity ?? bookCount}`,
        `عدد الكوبونات: ${couponCount}`,
        `الإجمالي: ${formatPrice(invoice.total)}`,
        "الحالة: في انتظار مراجعة وموافقة إدارة المتجر.",
        "لن يتم خصم المخزون أو اعتماد البيع قبل موافقة الإدارة."
      ].join("\\n");
    }
    // Focus the cart on the invoice after successful order submission.
    cartDrawer?.classList.add("invoice-view");
    const whatsappMessage = [
      "طلب جديد – سلاح التلميذ السويس",
      `رقم الطلب: ${invoice.id}`,
      `اسم العميل: ${name}`,
      `الهاتف: ${phone}`,
      `العنوان: ${address}`,
      ...invoiceLines,
      `الإجمالي: ${formatPrice(invoice.total)}`,
      `طريقة الدفع: ${payment.label}`,
      "الحالة: في انتظار مراجعة وموافقة الإدارة."
    ].join("\\n");
    if (whatsappTab && !whatsappTab.closed) {
      whatsappTab.location.href = `https://wa.me/201011887967?text=${encodeURIComponent(whatsappMessage)}`;
    } else if (result) {
      const link = document.createElement("a");
      link.href = `https://wa.me/201011887967?text=${encodeURIComponent(whatsappMessage)}`;
      link.target = "_blank";
      link.rel = "noopener";
      link.textContent = "اضغط هنا لإرسال الطلب عبر واتساب";
      link.style.display = "inline-block";
      link.style.marginTop = "10px";
      result.append(document.createElement("br"), link);
    }
    pendingOrderAttempt = null;
    state.cart = [];
    saveState();
    renderCart();
  } catch (error) {
    if (whatsappTab && !whatsappTab.closed) whatsappTab.close();
    console.error("تعذر تسجيل طلب المتجر:", error);
    alert("لم يتم إرسال الطلب للمراجعة لأن تسجيله في النظام لم ينجح. راجع اتصال الإنترنت وحاول مرة أخرى؛ سيُعاد استخدام رقم المحاولة لمنع تكرار الطلب.");
  } finally {
    checkoutButton.disabled = state.ordersEnabled === false;
    checkoutButton.textContent = "إرسال الطلب للمراجعة";
  }
});

function updateCheckoutAvailability() {
  const button = document.querySelector("#checkout");
  if (!button) return;
  button.disabled = state.ordersEnabled === false;
  button.title = button.disabled ? "استقبال الطلبات متوقف حاليًا." : "";
  let status = document.querySelector("#checkoutStatus");
  if (!status) {
    status = document.createElement("p");
    status.id = "checkoutStatus";
    status.className = "payment-details";
    status.setAttribute("role", "status");
    button.insertAdjacentElement("afterend", status);
  }
  status.textContent = button.disabled
    ? "استقبال الطلبات متوقف حاليًا."
    : state.orderSystemAvailable
      ? "سيُرسل الطلب للمراجعة، ولن يُعتمد أو يُخصم المخزون قبل موافقة الإدارة."
      : "تعذر التحقق من نظام الطلبات. أوقفنا استقبال الطلبات مؤقتًا لحماية بياناتك.";
}

function updatePaymentDetails() {
  const payment = paymentOptions[paymentMethod?.value];
  if (paymentDetails) paymentDetails.textContent = payment?.details || "";
}

paymentMethod?.addEventListener("change", updatePaymentDetails);
updatePaymentDetails();

  function renderCouponBanner() {
    const text = document.querySelector("#couponBannerText");
    if (!text) return;
    const available = state.coupons.filter(coupon => (Number(coupon.quantity) || 0) > 0);
    if (!available.length) {
      text.textContent = "استفسر عن العروض والكوبونات المتاحة حاليًا.";
      return;
    }
    text.textContent = available.map(coupon =>
      `${coupon.name}: خصم ${formatPrice(coupon.value)}`
    ).join(" · ");
  }

  function openWhatsapp(message) {
    window.open(`https://wa.me/201011887967?text=${encodeURIComponent(message)}`, "_blank", "noopener");
  }

  function saveAssistantSuggestion(text) {
    try {
      const suggestions = JSON.parse(localStorage.getItem("selah_ai_suggestions") || "[]");
      if (!Array.isArray(suggestions)) {
        throw new Error("بيانات الاقتراحات المحفوظة غير صالحة.");
      }
      suggestions.push({ text, createdAt: new Date().toISOString() });
      localStorage.setItem("selah_ai_suggestions", JSON.stringify(suggestions.slice(-100)));
      return true;
    } catch (error) {
      console.error("تعذر حفظ اقتراح المساعد:", error);
      return false;
    }
  }

  async function requireAssistantAdmin() {
    try {
      const { storeSupabase } = await import("./store-api.js");
      const { data: { session }, error: sessionError } = await storeSupabase.auth.getSession();
      if (sessionError) throw sessionError;
      if (!session?.user) throw new Error("لا توجد جلسة مدير مسجلة.");
      const { data: allowed, error } = await storeSupabase.rpc("is_store_admin");
      if (error) throw error;
      if (allowed !== true) throw new Error("الحساب غير مصرح له بإدارة المتجر.");
      return true;
    } catch (error) {
      addAssistantMessage("هذه مهمة إدارية. سجّل الدخول أولًا بحساب المدير المعتمد من صفحة إدارة المتجر.");
      return false;
    }
  }

  function addAssistantMessage(text, user = false) {
    const messages = document.querySelector("#aiAssistantMessages");
    if (!messages) return;
    const message = document.createElement("div");
    message.className = `ai-message${user ? " user" : ""}`;
    message.textContent = text;
    messages.append(message);
    messages.scrollTop = messages.scrollHeight;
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
    const context = canvas.getContext("2d");
    if (!context) throw new Error("تعذر تجهيز الصورة في هذا المتصفح.");
    context.drawImage(image, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL("image/jpeg", 0.82);
  }

  async function buildSalesReport() {
    if (!await requireAssistantAdmin()) return;
    try {
      const { storeSupabase } = await import("./store-api.js");
      const [{ data: sold, error: salesError }, { data: settings, error: settingsError }] =
        await Promise.all([
          storeSupabase.rpc("store_sales_summary"),
          storeSupabase.from("store_settings").select("target").eq("id", true).single()
        ]);
      if (salesError) throw salesError;
      if (settingsError) throw settingsError;
      const target = Number(settings.target) || 0;
      const quantity = Number(sold) || 0;
      const remaining = Math.max(0, target - quantity);
      const progress = target > 0
        ? `${((quantity / target) * 100).toFixed(1).replace(/\.0$/, "")}%`
        : "غير محدد";
      addAssistantMessage([
        `الطلبات المسجلة: ${quantity.toLocaleString("ar-EG")} نسخة`,
        `التارجت: ${target.toLocaleString("ar-EG")} نسخة`,
        `المتبقي لتحقيق التارجت: ${remaining.toLocaleString("ar-EG")} نسخة`,
        `نسبة الإنجاز: ${progress}`,
        "تُحتسب النسخ عند تسجيل الطلب في المتجر."
      ].join("\n"));
    } catch (error) {
      console.error("تعذر تحميل تقرير المبيعات المشترك:", error);
      addAssistantMessage("تعذر تحميل المبيعات والتارجت. سجّلي الدخول إلى Supabase من لوحة الإدارة وتأكدي من إعداد قاعدة الطلبات.");
    }
  }

  async function chooseAssistantBannerImage() {
    if (!await requireAssistantAdmin()) return;
    if (!storeReady) {
      addAssistantMessage("جارٍ تحميل بيانات المتجر. انتظر قليلًا ثم أعد المحاولة.");
      return;
    }
    addAssistantMessage("اختر صورة البانر من جهازك. ستُحفظ في هذا المتصفح وتظهر على واجهة المتجر.");
    document.querySelector("#aiAssistantImage")?.click();
  }

  document.querySelector("#aiAssistantImage")?.addEventListener("change", async event => {
    const input = event.currentTarget;
    const file = input.files[0];
    if (!file) return;
    input.value = "";
    if (!await requireAssistantAdmin()) return;

    try {
      const image = await imageAsDataUrl(file);
      const previousImage = state.bannerImage;
      const previousVideo = state.bannerVideo;
      state.bannerImage = image;
      state.bannerVideo = false;
      if (!saveState()) {
        state.bannerImage = previousImage;
        state.bannerVideo = previousVideo;
        addAssistantMessage("تعذر حفظ صورة البانر؛ قد تكون مساحة التخزين في المتصفح ممتلئة.");
        return;
      }
      try {
        await window.bannerMediaStore.removeVideo();
      } catch (error) {
        console.error("تعذر حذف فيديو البانر السابق:", error);
      }
      const heroMedia = document.querySelector("#heroBannerVideo, #heroBannerImage");
      if (heroMedia?.tagName === "VIDEO") {
        const heroImage = document.createElement("img");
        heroImage.id = "heroBannerImage";
        heroImage.className = heroMedia.className;
        heroImage.src = image;
        heroImage.alt = "كتاب سلاح التلميذ للغة العربية للصف الأول الابتدائي";
        heroImage.width = 990;
        heroImage.height = 990;
        heroMedia.replaceWith(heroImage);
      } else if (heroMedia) {
        heroMedia.src = image;
      }
      addAssistantMessage("تم تغيير صورة البانر وحفظها في هذا المتصفح.");
    } catch (error) {
      console.error("تعذر تغيير صورة البانر من المساعد:", error);
      addAssistantMessage(error.message || "تعذر تغيير صورة البانر.");
    }
  });

  function buildInvoiceMessage() {
    const lines = getCartLines();
    if (!lines.length) return "";
    const total = lines.reduce((sum, line) =>
      sum + getItemPrice(line.product) * line.quantity, 0);
    return [
      "مسودة فاتورة – متجر سلاح التلميذ",
      ...lines.map(({ product, quantity }) =>
        `- ${product.name} × ${quantity} — ${formatPrice(getItemPrice(product) * quantity)}`),
      `الإجمالي: ${formatPrice(total)}`
    ].join("\n");
  }

  function handleAssistantAction(action) {
    if (action === "coupons") {
      const coupons = state.coupons.filter(coupon => (Number(coupon.quantity) || 0) > 0);
      addAssistantMessage(coupons.length
        ? coupons.map(coupon => `${coupon.name}: خصم ${formatPrice(coupon.value)} — ${coupon.eligible || ""}`).join("\n")
        : "لا توجد كوبونات متاحة حاليًا.");
    } else if (action === "invoice") {
      const invoice = buildInvoiceMessage();
      if (!invoice) {
        addAssistantMessage("السلة فارغة حاليًا. أضف كتابًا ثم اطلب مسودة الفاتورة.");
        return;
      }
      addAssistantMessage(invoice);
      openWhatsapp(invoice);
    } else if (action === "suggestion") {
      awaitingSuggestion = true;
      document.querySelector("#aiAssistantInput")?.focus();
      addAssistantMessage("اكتب اقتراحك في الرسالة التالية. سيُحفظ على هذا المتصفح فقط، ولن يصل تلقائيًا إلى أجهزة الزوار الأخرى.");
    } else if (action === "sales") {
      buildSalesReport();
    } else if (action === "banner") {
      chooseAssistantBannerImage();
    }
  }

  async function handleAssistantText(text) {
    addAssistantMessage(text, true);
    if (awaitingSuggestion) {
      awaitingSuggestion = false;
      addAssistantMessage(saveAssistantSuggestion(text)
        ? "تم حفظ الاقتراح على هذا المتصفح فقط."
        : "تعذر حفظ الاقتراح. تحقق من مساحة التخزين في هذا المتصفح.");
      return;
    }
    const normalized = text.toLocaleLowerCase("ar");
    if ((normalized.includes("بانر") || normalized.includes("صورة")) &&
        /(غير|غيّر|تغيير|ارفع|رفع|استبدل|بدل)/.test(normalized)) {
      chooseAssistantBannerImage();
    } else if (/(مباع|مبيعات|التارجت|التارغت|محقق|متبقي)/.test(normalized)) {
      buildSalesReport();
    } else if (normalized.includes("كوبون") || normalized.includes("خصم")) {
      handleAssistantAction("coupons");
    } else if (normalized.includes("فاتورة") || normalized.includes("سلة")) {
      handleAssistantAction("invoice");
    } else if (normalized.includes("اقتراح")) {
      addAssistantMessage(saveAssistantSuggestion(text)
        ? "تم حفظ الاقتراح على هذا المتصفح فقط."
        : "تعذر حفظ الاقتراح. تحقق من مساحة التخزين في هذا المتصفح.");
    } else {
      await askTotiGemini(text);
    }
  }

  async function askTotiGemini(question) {
    if (!await requireAssistantAdmin()) return;
    addAssistantMessage("توتي بتفكر في سؤالك…");
    const messages = document.querySelector("#aiAssistantMessages");
    const pending = messages?.lastElementChild;
    try {
      const { storeSupabase } = await import("./store-api.js");
      const { data: { session }, error: sessionError } = await storeSupabase.auth.getSession();
      if (sessionError) throw sessionError;
      if (!session?.access_token) throw new Error("انتهت جلسة الدخول. سجّل الدخول من لوحة الإدارة.");
      const { data, error } = await storeSupabase.functions.invoke("toti-gemini", {
        body: { question }
      });
      if (error) throw error;
      if (!data?.answer || typeof data.answer !== "string") {
        throw new Error(data?.error || "لم يصل رد مفهوم من توتي.");
      }
      if (pending) pending.remove();
      addAssistantMessage(data.answer);
      speakTotiAnswer(data.answer);
    } catch (error) {
      console.error("Toti Gemini request failed:", error);
      if (pending) pending.remove();
      addAssistantMessage(error.message || "تعذر الاتصال بتوتي الآن. حاول مرة أخرى.");
    }
  }

  let totiRecognition = null;
  let totiListeningRequested = false;
  let totiSpeaking = false;

  function setTotiVoiceStatus(message) {
    const status = document.querySelector("#aiAssistantVoiceStatus");
    if (status) status.textContent = message;
  }

  function stopTotiListening() {
    totiListeningRequested = false;
    const stop = document.querySelector("#aiAssistantMicStop");
    const start = document.querySelector("#aiAssistantMic");
    if (stop) stop.hidden = true;
    if (start) start.hidden = false;
    try { totiRecognition?.stop(); } catch (_) {}
    setTotiVoiceStatus("تم إيقاف الاستماع. الصوت لا يُرسل إلى Gemini.");
  }

  function startTotiListening() {
    const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SpeechRecognition) {
      setTotiVoiceStatus("هذا المتصفح لا يوفّر التعرف الصوتي المطلوب. جرّب Chrome المحدّث.");
      return;
    }
    try {
      const recognition = new SpeechRecognition();
      if (!("processLocally" in recognition)) {
        setTotiVoiceStatus("المتصفح لا يدعم فرض التعرف المحلي؛ أوقفنا الميكروفون حفاظًا على خصوصية صوتك.");
        return;
      }
      recognition.lang = "ar-EG";
      recognition.continuous = true;
      recognition.interimResults = false;
      recognition.processLocally = true;
      recognition.onresult = event => {
        const phrases = [];
        for (let i = event.resultIndex; i < event.results.length; i++) {
          if (event.results[i].isFinal) phrases.push(event.results[i][0].transcript.trim());
        }
        const phrase = phrases.filter(Boolean).join(" ").trim();
        if (phrase) handleAssistantText(phrase);
      };
      recognition.onerror = event => {
        if (event.error === "not-allowed" || event.error === "service-not-allowed") {
          stopTotiListening();
          setTotiVoiceStatus("لم يُسمح باستخدام الميكروفون. راجع إذن الموقع.");
        } else if (event.error === "language-not-supported") {
          stopTotiListening();
          setTotiVoiceStatus("حزمة التعرف العربي المحلي غير متاحة لهذا المتصفح.");
        } else if (event.error !== "no-speech" && event.error !== "aborted") {
          setTotiVoiceStatus("تعذر التعرف المحلي على الكلام. حاول مرة أخرى.");
        }
      };
      recognition.onend = () => {
        if (totiListeningRequested && !totiSpeaking && totiRecognition === recognition) {
          try { recognition.start(); } catch (_) {}
        }
      };
      totiRecognition = recognition;
      totiListeningRequested = true;
      document.querySelector("#aiAssistantMic").hidden = true;
      document.querySelector("#aiAssistantMicStop").hidden = false;
      setTotiVoiceStatus("توتي تستمع الآن بالعربية محليًا. اضغط إيقاف لإنهاء الاستماع.");
      recognition.start();
    } catch (error) {
      stopTotiListening();
      setTotiVoiceStatus("لم نتمكن من بدء التعرف الصوتي المحلي على هذا الجهاز.");
    }
  }

  function speakTotiAnswer(text) {
    if (!("speechSynthesis" in window) || !("SpeechSynthesisUtterance" in window)) return;
    try {
      if (totiListeningRequested) {
        totiSpeaking = true;
        try { totiRecognition?.stop(); } catch (_) {}
      }
      window.speechSynthesis.cancel();
      const utterance = new SpeechSynthesisUtterance(text);
      utterance.lang = "ar-EG";
      utterance.rate = 0.96;
      utterance.pitch = 1.08;
      const voices = window.speechSynthesis.getVoices();
      const arabicVoice = voices.find(voice => /^ar-EG$/i.test(voice.lang)) ||
        voices.find(voice => /^ar([_-]|$)/i.test(voice.lang));
      if (arabicVoice) utterance.voice = arabicVoice;
      utterance.onend = () => {
        totiSpeaking = false;
        if (totiListeningRequested && totiRecognition) {
          try { totiRecognition.start(); } catch (_) {}
        }
      };
      window.speechSynthesis.speak(utterance);
    } catch (error) {
      console.warn("Local speech output is unavailable:", error);
    }
  }

  document.querySelector("#aiAssistantMic")?.addEventListener("click", startTotiListening);
  document.querySelector("#aiAssistantMicStop")?.addEventListener("click", stopTotiListening);

  const aiAssistantToggle = document.querySelector("#aiAssistantToggle");
  const aiAssistant = document.querySelector("#aiAssistant");
  aiAssistantToggle?.addEventListener("click", () => {
    const open = aiAssistant?.classList.toggle("open");
    aiAssistantToggle.setAttribute("aria-expanded", open ? "true" : "false");
    aiAssistant?.setAttribute("aria-hidden", open ? "false" : "true");
    if (open && !document.querySelector("#aiAssistantMessages")?.children.length) {
      addAssistantMessage("أهلًا بك، أنا توتي. اكتب سؤالك وسأجيبك بعد التحقق من صلاحية المدير والبصمة. النسخة الحالية للاستعلام والشرح فقط.");
    }
  });
  document.querySelector("#aiAssistantClose")?.addEventListener("click", () => {
    aiAssistant?.classList.remove("open");
    aiAssistantToggle?.setAttribute("aria-expanded", "false");
    aiAssistant?.setAttribute("aria-hidden", "true");
  });
  document.querySelectorAll("[data-ai-action]").forEach(button => {
    button.addEventListener("click", () => handleAssistantAction(button.dataset.aiAction));
  });
  document.querySelector("#aiAssistantForm")?.addEventListener("submit", event => {
    event.preventDefault();
    const input = document.querySelector("#aiAssistantInput");
    const text = input?.value.trim();
    if (!text) return;
    input.value = "";
    handleAssistantText(text);
  });

init();
