const STORAGE_KEY = "selah_store_state_v1";

const state = {
  products: [],
  coupons: [],
  cart: [],
  bannerImage: ""
};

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
    details: "التحويل إلى 01070290269 باسم SALEH ABID عبر إنستاباي."
  },
  vodafone: {
    label: "فودافون كاش",
    details: "التحويل إلى 01070290269 باسم SALEH ABID."
  }
};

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
      bannerImage: state.bannerImage
    }));
  } catch (error) {
    console.error("تعذر حفظ بيانات المتجر:", error);
    alert("تعذر حفظ التغييرات في هذا المتصفح. قد تكون مساحة التخزين ممتلئة.");
  }
}

function formatPrice(value) {
  return `${(Number(value) || 0).toFixed(2).replace(/\.00$/, "")} ج.م`;
}

function getItemPrice(product) {
  return Number(product.price ?? product.customerPrice) || 0;
}

function getAvailableProducts() {
  return state.products.filter(product =>
    Number(product.stock) > 0 && getItemPrice(product) > 0
  );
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

function renderProducts() {
  if (!productGrid) return;
  const query = (searchInput?.value || "").trim().toLocaleLowerCase("ar");
  const stage = stageFilter?.value || "";
  const subject = subjectFilter?.value || "";
  const available = getAvailableProducts();
  const filtered = available.filter(product =>
    (!query || `${product.name || ""} ${product.subject || ""} ${product.grade || ""}`.toLocaleLowerCase("ar").includes(query)) &&
    (!stage || product.stage === stage) &&
    (!subject || product.subject === subject)
  );

  const counter = document.querySelector("#booksCounter");
  if (counter) counter.textContent = `${filtered.length} كتاب متاح`;
  productGrid.replaceChildren();

  if (!filtered.length) {
    const empty = document.createElement("p");
    empty.className = "empty";
    empty.textContent = available.length
      ? "لا توجد كتب تطابق البحث."
      : "لا توجد كتب متاحة للشراء حاليًا.";
    productGrid.append(empty);
    return;
  }

  filtered.forEach(product => {
    const card = document.createElement("article");
    card.className = "product-card";

    if (product.image) {
      const image = document.createElement("img");
      image.src = product.image;
      image.alt = `غلاف ${product.name}`;
      card.append(image);
    } else {
      const cover = document.createElement("div");
      cover.className = "product-cover";
      cover.textContent = product.name;
      card.append(cover);
    }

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

    const stock = document.createElement("small");
    stock.className = "muted";
    stock.textContent = `المتاح: ${Number(product.stock)} نسخة`;

    const addButton = document.createElement("button");
    addButton.type = "button";
    addButton.className = "btn primary";
    addButton.textContent = "أضف للسلة";
    addButton.dataset.add = String(product.id);

    body.append(tags, title, price, stock, addButton);
    card.append(body);
    productGrid.append(card);
  });
}

function getCartLines() {
  return state.cart.map(item => {
    const product = state.products.find(candidate => String(candidate.id) === String(item.id));
    return product ? { product, quantity: Number(item.quantity) || 0 } : null;
  }).filter(line => line && line.quantity > 0);
}

function renderCart() {
  const lines = getCartLines();
  state.cart = lines.map(({ product, quantity }) => ({ id: product.id, quantity }));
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
    const decrease = document.createElement("button");
    decrease.type = "button";
    decrease.textContent = "−";
    decrease.setAttribute("aria-label", `تقليل كمية ${product.name}`);
    decrease.dataset.decrease = String(product.id);
    const increase = document.createElement("button");
    increase.type = "button";
    increase.textContent = "+";
    increase.setAttribute("aria-label", `زيادة كمية ${product.name}`);
    increase.dataset.increase = String(product.id);
    const remove = document.createElement("button");
    remove.type = "button";
    remove.textContent = "حذف";
    remove.dataset.remove = String(product.id);
    controls.append(decrease, ` ${quantity} `, increase, " ", remove);

    row.append(details, controls);
    cartItems.append(row);
  });
}

function addToCart(id) {
  const product = state.products.find(item => String(item.id) === String(id));
  if (!product || Number(product.stock) <= 0) return;
  const existing = state.cart.find(item => String(item.id) === String(id));
  if (existing && Number(existing.quantity) >= Number(product.stock)) {
    alert("الكمية المطلوبة أكبر من المتاح في المخزون.");
    return;
  }
  if (existing) existing.quantity += 1;
  else state.cart.push({ id: product.id, quantity: 1 });
  saveState();
  renderCart();
}

function changeQuantity(id, amount) {
  const item = state.cart.find(candidate => String(candidate.id) === String(id));
  const product = state.products.find(candidate => String(candidate.id) === String(id));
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
  cartDrawer?.classList.add("open");
  backdrop?.classList.add("show");
  cartDrawer?.setAttribute("aria-hidden", "false");
}

function closeCart() {
  cartDrawer?.classList.remove("open");
  backdrop?.classList.remove("show");
  cartDrawer?.setAttribute("aria-hidden", "true");
}

async function loadJson(url) {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`تعذر تحميل ${url}: ${response.status}`);
  return response.json();
}

async function init() {
  const saved = readSavedState();
  let baseProducts = [];
  let baseCoupons = [];
  let loadError = null;
  try {
    [baseProducts, baseCoupons] = await Promise.all([
      loadJson("data/products.json"),
      loadJson("data/coupons.json")
    ]);
  } catch (error) {
    loadError = error;
    console.error("تعذر تحميل بيانات المتجر:", error);
  }

  state.products = Array.isArray(saved?.products)
    ? saved.products
    : Array.isArray(baseProducts) ? baseProducts : [];
  state.coupons = Array.isArray(saved?.coupons)
    ? saved.coupons
    : Array.isArray(baseCoupons) ? baseCoupons : [];
  state.cart = Array.isArray(saved?.cart)
    ? saved.cart.filter(item => item && item.id != null && Number(item.quantity) > 0)
    : [];
  state.bannerImage = typeof saved?.bannerImage === "string" ? saved.bannerImage : "";
  const heroImage = document.querySelector("#heroBannerImage");
  if (heroImage && state.bannerImage) heroImage.src = state.bannerImage;

  if (!state.products.length && loadError && productGrid) {
    productGrid.textContent = "تعذر تحميل الكتب. افتح الموقع عبر الاستضافة أو خادم محلي بدل فتح الملف مباشرة.";
  }

  fillFilter(stageFilter, state.products.map(product => product.stage));
  fillFilter(subjectFilter, state.products.map(product => product.subject));
  renderCouponBanner();
  renderProducts();
  renderCart();
}

searchInput?.addEventListener("input", renderProducts);
stageFilter?.addEventListener("change", renderProducts);
subjectFilter?.addEventListener("change", renderProducts);
productGrid?.addEventListener("click", event => {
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
document.querySelector("#checkout")?.addEventListener("click", () => {
  const lines = getCartLines();
  const name = document.querySelector("#buyerName")?.value.trim();
  const phone = document.querySelector("#buyerPhone")?.value.trim();
  const address = document.querySelector("#buyerAddress")?.value.trim();
  if (!lines.length) {
    alert("أضف كتابًا واحدًا على الأقل إلى السلة.");
    return;
  }
  if (!name || !phone || !address) {
    alert("يرجى إدخال الاسم ورقم الهاتف والعنوان.");
    return;
  }
  const payment = paymentOptions[paymentMethod?.value];
  if (!payment) {
    alert("يرجى اختيار طريقة دفع صحيحة.");
    return;
  }
  const total = lines.reduce((sum, line) => sum + getItemPrice(line.product) * line.quantity, 0);
  const message = [
    "طلب جديد من متجر سلاح التلميذ – السويس",
    `الاسم: ${name}`,
    `الهاتف: ${phone}`,
    `العنوان: ${address}`,
    `طريقة الدفع المفضلة: ${payment.label}`,
    ...(paymentMethod.value === "cod" ? [] : [`بيانات التحويل: ${payment.details}`, "يرجى عدم التحويل قبل تأكيد الطلب."]),
    "",
    ...lines.map(({ product, quantity }) => `- ${product.name} × ${quantity} — ${formatPrice(getItemPrice(product) * quantity)}`),
    `الإجمالي التقريبي: ${formatPrice(total)}`,
    "يرجى تأكيد التوفر والسعر والتوصيل."
  ].join("\n");
  window.open(`https://wa.me/?text=${encodeURIComponent(message)}`, "_blank", "noopener");
});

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
    window.open(`https://wa.me/?text=${encodeURIComponent(message)}`, "_blank", "noopener");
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
      document.querySelector("#aiAssistantInput")?.focus();
      addAssistantMessage("اكتب اقتراحك وسنُحفظ مع طلبات ومتطلبات المتجر.");
    }
  }

  function handleAssistantText(text) {
    addAssistantMessage(text, true);
    const normalized = text.toLocaleLowerCase("ar");
    if (normalized.includes("كوبون") || normalized.includes("خصم")) {
      handleAssistantAction("coupons");
    } else if (normalized.includes("فاتورة") || normalized.includes("سلة")) {
      handleAssistantAction("invoice");
    } else if (normalized.includes("اقتراح")) {
      const suggestions = JSON.parse(localStorage.getItem("selah_ai_suggestions") || "[]");
      suggestions.push({ text, createdAt: new Date().toISOString() });
      localStorage.setItem("selah_ai_suggestions", JSON.stringify(suggestions.slice(-100)));
      addAssistantMessage("تم حفظ اقتراحك لدى الإدارة.");
    } else {
      addAssistantMessage("المساعد يعمل تجريبيًا دون اتصال بخدمة ذكاء اصطناعي. يمكنني مساعدتك في الكوبونات، مسودة فاتورة السلة، أو حفظ اقتراح للإدارة.");
    }
  }

  const aiAssistantToggle = document.querySelector("#aiAssistantToggle");
  const aiAssistant = document.querySelector("#aiAssistant");
  aiAssistantToggle?.addEventListener("click", () => {
    const open = aiAssistant?.classList.toggle("open");
    aiAssistantToggle.setAttribute("aria-expanded", open ? "true" : "false");
    aiAssistant?.setAttribute("aria-hidden", open ? "false" : "true");
    if (open && !document.querySelector("#aiAssistantMessages")?.children.length) {
      addAssistantMessage("أهلًا بك. اسأل عن الكوبونات، الفاتورة، أو اكتب اقتراحًا للمساعدة.");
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

  const ADMIN_PIN_KEY = "selah_admin_pin_v1";
  const ADMIN_PASSKEY_KEY = "selah_admin_passkey_v1";
  const ADMIN_SESSION_KEY = "selah_admin_unlocked_until";
  const ADMIN_SESSION_MS = 30 * 60 * 1000;

  function toBase64Url(bytes) {
    let binary = "";
    bytes.forEach(byte => { binary += String.fromCharCode(byte); });
    return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  }

  function fromBase64Url(value) {
    const base64 = value.replace(/-/g, "+").replace(/_/g, "/");
    const binary = atob(base64.padEnd(Math.ceil(base64.length / 4) * 4, "="));
    return Uint8Array.from(binary, character => character.charCodeAt(0));
  }

  async function hashPin(pin, salt) {
    if (!window.crypto?.subtle) throw new Error("تشفير الرمز غير متاح في هذا المتصفح.");
    const key = await crypto.subtle.importKey(
      "raw",
      new TextEncoder().encode(pin),
      "PBKDF2",
      false,
      ["deriveBits"]
    );
    const bits = await crypto.subtle.deriveBits({
      name: "PBKDF2",
      salt,
      iterations: 100000,
      hash: "SHA-256"
    }, key, 256);
    return new Uint8Array(bits);
  }

  async function verifyPin(pin) {
    const record = JSON.parse(localStorage.getItem(ADMIN_PIN_KEY) || "null");
    if (!record?.salt || !record?.hash) return false;
    const actual = await hashPin(pin, fromBase64Url(record.salt));
    const expected = fromBase64Url(record.hash);
    if (actual.length !== expected.length) return false;
    let difference = 0;
    actual.forEach((byte, index) => { difference |= byte ^ expected[index]; });
    return difference === 0;
  }

  function unlockAdmin() {
    sessionStorage.setItem(ADMIN_SESSION_KEY, String(Date.now() + ADMIN_SESSION_MS));
    window.location.href = "admin.html";
  }

  function openAdminAuth() {
    const backdrop = document.querySelector("#adminAuthBackdrop");
    const pinInput = document.querySelector("#adminPin");
    const confirmLabel = document.querySelector("#pinConfirmLabel");
    const pinSubmit = document.querySelector("#adminPinSubmit");
    const hint = document.querySelector("#adminAuthHint");
    const error = document.querySelector("#adminAuthError");
    const passkeyLogin = document.querySelector("#passkeyLogin");
    const passkeyRegister = document.querySelector("#passkeyRegister");
    const hasPin = Boolean(JSON.parse(localStorage.getItem(ADMIN_PIN_KEY) || "null"));
    const passkey = JSON.parse(localStorage.getItem(ADMIN_PASSKEY_KEY) || "null");
    const passkeyAvailable = Boolean(window.isSecureContext && window.PublicKeyCredential &&
      navigator.credentials && window.crypto?.subtle);

    error.textContent = "";
    pinInput.value = "";
    document.querySelector("#adminPinConfirm").value = "";
    confirmLabel.hidden = hasPin;
    passkeyLogin.hidden = !(passkeyAvailable && passkey?.id);
    passkeyRegister.hidden = !(passkeyAvailable && hasPin);

    if (!hasPin) {
      hint.textContent = "هذا الإعداد الأول: أنشئ رمز PIN احتياطيًا.";
      pinSubmit.textContent = "إنشاء رمز PIN والدخول";
    } else {
      hint.textContent = passkey?.id
        ? "استخدم البصمة أو أدخل رمز PIN الاحتياطي."
        : "أدخل رمز PIN أو اربط بصمة جديدة إن كان المتصفح يدعمها.";
      pinSubmit.textContent = "دخول برمز PIN";
    }
    backdrop.classList.add("show");
    backdrop.setAttribute("aria-hidden", "false");
    pinInput.focus();
  }

  function closeAdminAuth() {
    const backdrop = document.querySelector("#adminAuthBackdrop");
    backdrop.classList.remove("show");
    backdrop.setAttribute("aria-hidden", "true");
    document.querySelector("#adminAuthError").textContent = "";
  }

  async function submitPin() {
    const pinInput = document.querySelector("#adminPin");
    const confirmInput = document.querySelector("#adminPinConfirm");
    const error = document.querySelector("#adminAuthError");
    const pin = pinInput.value.trim();
    error.textContent = "";

    if (!/^\d{4,12}$/.test(pin)) {
      error.textContent = "استخدم رمز PIN رقميًا من 4 إلى 12 خانة.";
      return;
    }

    const record = JSON.parse(localStorage.getItem(ADMIN_PIN_KEY) || "null");
    try {
      if (!record) {
        if (pin !== confirmInput.value.trim()) {
          error.textContent = "رمزا PIN غير متطابقين.";
          return;
        }
        const salt = crypto.getRandomValues(new Uint8Array(16));
        const hash = await hashPin(pin, salt);
        localStorage.setItem(ADMIN_PIN_KEY, JSON.stringify({
          salt: toBase64Url(salt),
          hash: toBase64Url(hash)
        }));
        unlockAdmin();
        return;
      }
      if (await verifyPin(pin)) unlockAdmin();
      else error.textContent = "رمز PIN غير صحيح.";
    } catch (authError) {
      error.textContent = authError.message || "تعذر التحقق من رمز PIN.";
    }
  }

  async function registerPasskey() {
    const pinInput = document.querySelector("#adminPin");
    const error = document.querySelector("#adminAuthError");
    try {
      if (!await verifyPin(pinInput.value.trim())) {
        error.textContent = "أدخل رمز PIN الصحيح قبل ربط البصمة.";
        return;
      }

      const userId = crypto.getRandomValues(new Uint8Array(16));
      const credential = await navigator.credentials.create({
        publicKey: {
          challenge: crypto.getRandomValues(new Uint8Array(32)),
          rp: { name: "سلاح التلميذ – السويس", id: window.location.hostname },
          user: {
            id: userId,
            name: "store-admin",
            displayName: "مدير المتجر"
          },
          pubKeyCredParams: [
            { type: "public-key", alg: -7 },
            { type: "public-key", alg: -257 }
          ],
          authenticatorSelection: {
            authenticatorAttachment: "platform",
            residentKey: "preferred",
            userVerification: "required"
          },
          timeout: 60000,
          attestation: "none"
        }
      });
      if (!credential) throw new Error("تم إلغاء ربط البصمة.");
      localStorage.setItem(ADMIN_PASSKEY_KEY, JSON.stringify({
        id: toBase64Url(new Uint8Array(credential.rawId))
      }));
      error.textContent = "";
      unlockAdmin();
    } catch (passkeyError) {
      error.textContent = passkeyError?.message || "تعذر ربط البصمة بهذا الجهاز.";
    }
  }

  async function loginWithPasskey() {
    const error = document.querySelector("#adminAuthError");
    const passkey = JSON.parse(localStorage.getItem(ADMIN_PASSKEY_KEY) || "null");
    if (!passkey?.id) return;
    try {
      const credential = await navigator.credentials.get({
        publicKey: {
          challenge: crypto.getRandomValues(new Uint8Array(32)),
          allowCredentials: [{
            type: "public-key",
            id: fromBase64Url(passkey.id),
            transports: ["internal"]
          }],
          userVerification: "required",
          timeout: 60000
        }
      });
      if (!credential) throw new Error("تم إلغاء التحقق بالبصمة.");
      unlockAdmin();
    } catch (passkeyError) {
      error.textContent = "البصمة غير متاحة أو فشل التحقق؛ استخدم رمز PIN.";
    }
  }

  document.querySelector("#adminBrand")?.addEventListener("click", openAdminAuth);
  document.querySelector("#adminAuthClose")?.addEventListener("click", closeAdminAuth);
  document.querySelector("#adminAuthBackdrop")?.addEventListener("click", event => {
    if (event.target.id === "adminAuthBackdrop") closeAdminAuth();
  });
  document.querySelector("#adminPinSubmit")?.addEventListener("click", submitPin);
  document.querySelector("#adminPin")?.addEventListener("keydown", event => {
    if (event.key === "Enter") submitPin();
  });
  document.querySelector("#adminPinConfirm")?.addEventListener("keydown", event => {
    if (event.key === "Enter") submitPin();
  });
  document.querySelector("#passkeyRegister")?.addEventListener("click", registerPasskey);
  document.querySelector("#passkeyLogin")?.addEventListener("click", loginWithPasskey);
  document.addEventListener("keydown", event => {
    if (event.key === "Escape") closeAdminAuth();
  });

init();
