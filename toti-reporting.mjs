const asDate = value => {
  if (!value) return null;
  const date = value instanceof Date ? new Date(value.getTime()) : new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
};

const sum = (rows, key) => rows.reduce((total, row) => total + Math.max(0, Number(row[key] ?? 0) || 0), 0);

export function periodStartFor(period, now = new Date()) {
  const start = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  if (period === "week") {
    start.setDate(start.getDate() - ((start.getDay() + 6) % 7));
  } else if (period === "month") {
    start.setDate(1);
  }
  return start;
}

export function buildStorePeriodReport(orders = [], period = "day", now = new Date()) {
  if (!["day", "week", "month"].includes(period)) throw new Error("Unsupported reporting period");
  const start = periodStartFor(period, now);
  const inRange = value => {
    const date = asDate(value);
    return date !== null && date >= start && date <= now;
  };

  const createdInPeriod = orders.filter(row => inRange(row.created_at));
  const delivered = orders.filter(row =>
    row.status === "delivered" && inRange(row.delivered_at || row.created_at));
  const approved = createdInPeriod.filter(row => row.status === "approved");
  const postponed = createdInPeriod.filter(row => row.status === "postponed");
  const pending = createdInPeriod.filter(row => row.status === "pending_approval");

  return {
    period,
    start,
    end: new Date(now.getTime()),
    orders_created: createdInPeriod.length,
    delivered_orders: delivered.length,
    delivered_value: sum(delivered, "total"),
    delivered_copies: delivered.reduce((total, row) => total + Math.max(0, Number(row.book_quantity ?? row.total_quantity ?? 0) || 0), 0),
    approved_waiting_delivery_orders: approved.length,
    approved_waiting_delivery_value: sum(approved, "total"),
    postponed_orders: postponed.length,
    postponed_value: sum(postponed, "total"),
    pending_approval_orders: pending.length,
  };
}

export function stockThresholdFor(productId, thresholdRows = [], defaultThreshold = 5) {
  const row = (thresholdRows || []).find(item => Number(item.product_id) === Number(productId));
  const value = row ? Number(row.threshold) : Number(defaultThreshold);
  return Number.isInteger(value) && value >= 0 ? value : defaultThreshold;
}

export function filterLowStockBooks(books = [], thresholdRows = [], defaultThreshold = 5) {
  return (books || []).filter(book =>
    Math.max(0, Number(book.Stock) || 0) <= stockThresholdFor(book.id, thresholdRows, defaultThreshold));
}
