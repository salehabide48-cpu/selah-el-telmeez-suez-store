const DIGITS = "٠١٢٣٤٥٦٧٨٩۰۱۲۳۴۵۶۷۸۹";
export function normalizeInvoiceText(value) {
  return String(value ?? "")
    .replace(/[٠-٩۰-۹]/g, digit => String(DIGITS.indexOf(digit) % 10))
    .normalize("NFKD").replace(/[\u064B-\u065F\u0670]/g, "")
    .replace(/[أإآ]/g, "ا").replace(/ى/g, "ي").replace(/ة/g, "ه")
    .replace(/ـ/g, "").replace(/\s+/g, " ").trim().toLowerCase();
}

export function parseTotiInvoiceRequest(question) {
  const source = String(question ?? "")
    .replace(/[٠-٩۰-۹]/g, digit => String(DIGITS.indexOf(digit) % 10))
    .trim();
  const normalized = normalizeInvoiceText(source);
  const asksForInvoice = /(?:فاتوره|فواتير)/.test(normalized)
    && /(?:اعملي|اعمل|اعمللي|اعمليلي|جهزي|جهز|انشئي|انشئ|حضري|حضر|عايز|عاوزه|عاوز|محتاج|محتاجه|ممكن|طلعي|طلعلي|طلع|اكتب|اكتبي)/.test(normalized);
  if (!asksForInvoice) return null;

  const customerPattern = /(?:باسم|للأستاذة?|للاستاذة?|للسيدة?|للسيد|للعميل|للمدرس(?:ة)?)\s+(.+?)(?=\s+(?:فيها|بها|بعدد|عدد|وتكون|وتبقى|محتوياتها|الاصناف|\\d{1,4}(?:\\s|$))|[:،؛]|$)/i;
  const customerMatch = source.match(customerPattern);
  if (!customerMatch) {
    return { error: "حاضر، أجهزها لك. اكتب اسم العميل، ثم أسماء الكتب والكميات؛ مثل: اعملي فاتورة باسم الأستاذ أحمد، فيها عدد 2 من كتاب العربي للصف الخامس." };
  }

  const customerName = customerMatch[1].trim()
    .replace(/^(?:الأستاذة?|الاستاذة?|السيدة?|السيد|المدرسة?|أ\.|ا\.)\s*/i, "")
    .trim();
  if (!customerName) {
    return { error: "اكتب اسم العميل الذي ستصدر له الفاتورة." };
  }

  const itemsText = source.slice(customerMatch.index + customerMatch[0].length);
  const itemPattern = /(?:عدد\s*)?(\d{1,4})\s*(?:نسخه|نسخة|كتاب|كتب)?\s*(?:من\s*)?(.+?)(?=\s*(?:[,،؛;+]|\s+و\s+(?:عدد\s*)?\d{1,4}\s*(?:نسخه|نسخة|كتاب|كتب)?\s*(?:من\s*)?)|$)/gi;
  const items = [];
  let match;
  while ((match = itemPattern.exec(itemsText))) {
    const productQuery = match[2].trim()
      .replace(/^(?:كتاب|كتب)\s+/i, "")
      .replace(/[.،؛]+$/, "").trim();
    if (productQuery) items.push({ quantity: Number(match[1]), productQuery });
  }

  if (!items.length) {
    return { error: "تمام، ناقصني أصناف الفاتورة وكمياتها. اكتب كل صنف بهذا الشكل: عدد 2 من كتاب العربي للصف الخامس، وعدد 3 من كتاب الرياضيات للصف الخامس." };
  }
  if (items.some(item => !Number.isInteger(item.quantity) || item.quantity < 1 || item.quantity > 999)) {
    return { error: "راجِع كميات الكتب؛ كل كمية لازم تكون رقمًا صحيحًا من 1 إلى 999." };
  }
  return { customerName, items };
}

export function resolveTotiInvoiceItems(request, products) {
  const resolved = [];
  const issues = [];
  for (const line of request.items) {
    const query = normalizeInvoiceText(line.productQuery);
    const matches = (products || []).filter(product => {
      const name = normalizeInvoiceText(product.Name);
      return name && (name.includes(query) || query.includes(name));
    });
    if (matches.length !== 1) {
      issues.push({ query: line.productQuery, quantity: line.quantity, matches: matches.slice(0, 6).map(p => p.Name), reason: matches.length ? "ambiguous" : "not_found" });
      continue;
    }
    const product = matches[0];
    const price = Number(product.Price);
    const stock = Number(product.Stock ?? 0);
    if (!Number.isFinite(price) || price <= 0) {
      issues.push({ query: line.productQuery, quantity: line.quantity, matches: [product.Name], reason: "invalid_price" });
      continue;
    }
    if (!Number.isFinite(stock) || stock < line.quantity) {
      issues.push({ query: line.productQuery, quantity: line.quantity, matches: [product.Name], reason: "insufficient_stock", available: Math.max(0, stock) });
      continue;
    }
    resolved.push({ product_id: String(product.id), product_name: product.Name, quantity: line.quantity, unit_price: price, line_total: Number((price * line.quantity).toFixed(2)) });
  }
  return { resolved, issues };
}

export function formatTotiInvoiceDraft(customerName, items) {
  const total = Number(items.reduce((sum, item) => sum + item.line_total, 0).toFixed(2));
  const quantity = items.reduce((sum, item) => sum + item.quantity, 0);
  const money = value => Number(value).toLocaleString("ar-EG", { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + " جنيه";
  const lines = items.map((item, index) => `${index + 1}) ${item.product_name}\n   الكمية: ${item.quantity} × ${money(item.unit_price)} = ${money(item.line_total)}`);
  const invoice = [
    "فاتورة مبدئية — سلاح التلميذ السويس",
    "العميل: " + customerName,
    "--------------------------------",
    ...lines,
    "--------------------------------",
    "إجمالي عدد الكتب: " + quantity,
    "الإجمالي: " + money(total),
    "هذه فاتورة مبدئية للمراجعة، وليست اعتمادًا لخصم المخزون."
  ].join("\n");
  return { invoice, total, quantity };
}
