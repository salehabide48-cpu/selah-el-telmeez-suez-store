const DIGITS = "٠١٢٣٤٥٦٧٨٩۰۱۲۳۴۵۶۷۸۹";
export function normalizeInvoiceText(value) {
  return String(value ?? "")
    .replace(/[٠-٩۰-۹]/g, digit => String(DIGITS.indexOf(digit) % 10))
    .normalize("NFKD").replace(/[\u064B-\u065F\u0670]/g, "")
    .replace(/[أإآ]/g, "ا").replace(/ى/g, "ي").replace(/ة/g, "ه")
    .replace(/ـ/g, "").replace(/\s+/g, " ").trim().toLowerCase();
}
export function parseTotiInvoiceRequest(question) {
  const source = String(question ?? "").replace(/[٠-٩۰-۹]/g, digit => String(DIGITS.indexOf(digit) % 10)).trim();
  if (!/(فاتوره|فاتورة)/.test(source) || !/(اعملي|اعمل|جهزي|جهز|انشئي|انشئ|حضري|حضر)/.test(source)) return null;
  const customerMatch = source.match(/(?:باسم|للأستاذ|للاستاذ|للعميل|للسيد)\s+(.+?)(?=\s+(?:فيها|بها|بعدد|عدد|وتكون|وتبقى)|[:،؛]|$)/i);
  if (!customerMatch) return { error: "اكتب اسم العميل بعد كلمة «باسم»، مثل: اعملي فاتورة باسم الأستاذ أحمد محمد، فيها عدد 10 من [اسم الكتاب]." };
  const customerName = customerMatch[1].trim().replace(/^(?:الأستاذ|الاستاذ|أ.|ا\.)\s*/i, "");
  const itemsText = source.slice(customerMatch.index + customerMatch[0].length);
  const itemPattern = /(?:عدد\s*)?(\d{1,4})\s*(?:نسخه|نسخة|كتاب|كتب)?\s*(?:من\s*)?(.+?)(?=\s*(?:[,،؛;+]|\s+و\s+(?:عدد\s*)?\d{1,4}\s*(?:نسخه|نسخة|كتاب|كتب)?\s*(?:من\s*)?)|$)/gi;
  const items = [];
  let match;
  while ((match = itemPattern.exec(itemsText))) {
    const productQuery = match[2].trim().replace(/^(?:كتاب|كتب)\s+/i, "").replace(/[.،؛]+$/, "").trim();
    if (productQuery) items.push({ quantity: Number(match[1]), productQuery });
  }
  if (!items.length) return { error: "حدّد كل صنف بالعدد واسم الكتاب كاملًا، مثل: عدد 10 من كتاب سلاح التلميذ عربي الصف الخامس، وعدد 5 من كتاب الرياضيات الصف الخامس." };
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
