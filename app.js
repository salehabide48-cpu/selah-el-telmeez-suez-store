const STORAGE_KEY = "selah_store_state_v1";

const state = {
  products: [],
  coupons: [],
  cart: []
};

const productGrid = document.querySelector("#productsGrid");
const searchInput = document.querySelector("#searchInput");
const stageFilter = document.querySelector("#stageFilter");
const subjectFilter = document.querySelector("#subjectFilter");
const cartDrawer = document.querySelector("#cartDrawer");
const backdrop = document.querySelector("#backdrop");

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
      cart: state.cart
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

  if (!state.products.length && loadError && productGrid) {
    productGrid.textContent = "تعذر تحميل الكتب. افتح الموقع عبر الاستضافة أو خادم محلي بدل فتح الملف مباشرة.";
  }

  fillFilter(stageFilter, state.products.map(product => product.stage));
  fillFilter(subjectFilter, state.products.map(product => product.subject));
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
  const total = lines.reduce((sum, line) => sum + getItemPrice(line.product) * line.quantity, 0);
  const message = [
    "طلب جديد من متجر سلاح التلميذ – السويس",
    `الاسم: ${name}`,
    `الهاتف: ${phone}`,
    `العنوان: ${address}`,
    "",
    ...lines.map(({ product, quantity }) => `- ${product.name} × ${quantity} — ${formatPrice(getItemPrice(product) * quantity)}`),
    `الإجمالي التقريبي: ${formatPrice(total)}`,
    "يرجى تأكيد التوفر والسعر والتوصيل."
  ].join("\n");
  window.open(`https://wa.me/?text=${encodeURIComponent(message)}`, "_blank", "noopener");
});

init();
