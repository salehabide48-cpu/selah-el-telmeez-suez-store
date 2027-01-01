const TIME_ZONE = "Africa/Cairo";

function number(value) {
  const parsed = Number(value ?? 0);
  return Number.isFinite(parsed) ? parsed : 0;
}

function cairoDateKey(now = new Date()) {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: TIME_ZONE, year: "numeric", month: "2-digit", day: "2-digit",
  }).formatToParts(now);
  const values = Object.fromEntries(parts.map(part => [part.type, part.value]));
  return values.year + "-" + values.month + "-" + values.day;
}

function cairoMidnightUtc(dateKey) {
  const [year, month, day] = dateKey.split("-").map(Number);
  const target = Date.UTC(year, month - 1, day);
  let guess = target;
  const formatter = new Intl.DateTimeFormat("en-US", {
    timeZone: TIME_ZONE, year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23",
  });
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const parts = Object.fromEntries(formatter.formatToParts(new Date(guess)).map(part => [part.type, part.value]));
    const represented = Date.UTC(
      Number(parts.year), Number(parts.month) - 1, Number(parts.day),
      Number(parts.hour), Number(parts.minute), Number(parts.second),
    );
    guess += target - represented;
  }
  return new Date(guess);
}

export function getCairoDayBounds(now = new Date()) {
  const date = cairoDateKey(now);
  const nextDate = new Date(Date.UTC(
    Number(date.slice(0, 4)), Number(date.slice(5, 7)) - 1, Number(date.slice(8, 10)) + 1,
  )).toISOString().slice(0, 10);
  return {
    date,
    start: cairoMidnightUtc(date).toISOString(),
    end: cairoMidnightUtc(nextDate).toISOString(),
  };
}

export function summarizeOrders(rows = []) {
  const summary = {
    count: rows.length, pending: 0, approved: 0, postponed: 0, delivered: 0, cancelled: 0,
    rejected: 0, other: 0, value: 0, cancelledValue: 0, deliveredValue: 0,
    copies: 0, cancelledCopies: 0, deliveredCopies: 0,
  };
  for (const row of rows) {
    const status = String(row.status || "");
    if (status === "pending_approval") summary.pending += 1;
    else if (status === "approved") summary.approved += 1;
    else if (status === "postponed") summary.postponed += 1;
    else if (status === "delivered") summary.delivered += 1;
    else if (status === "cancelled") summary.cancelled += 1;
    else if (status === "rejected") summary.rejected += 1;
    else summary.other += 1;
    const value = Math.max(0, number(row.total));
    const copies = Math.max(0, number(row.book_quantity ?? row.total_quantity));
    if (["pending_approval", "approved", "postponed", "delivered"].includes(status)) {
      summary.value += value;
      summary.copies += copies;
    } else if (status === "cancelled" || status === "rejected") {
      summary.cancelledValue += value;
      summary.cancelledCopies += copies;
    }
    if (status === "delivered") {
      summary.deliveredValue += value;
      summary.deliveredCopies += copies;
    }
  }
  return summary;
}

export function summarizeInventory(rows = [], thresholdRows = [], defaultThreshold = 5) {
  const thresholds = new Map((Array.isArray(thresholdRows) ? thresholdRows : [])
    .map(row => [String(row.product_id), Number(row.threshold)]));
  const summary = { titles: rows.length, units: 0, lowStockTitles: 0, emptyTitles: 0, byEducation: {} };
  for (const row of rows) {
    const stock = Math.max(0, number(row.Stock));
    const configured = thresholds.get(String(row.id));
    const threshold = Number.isInteger(configured) && configured >= 0 ? configured : defaultThreshold;
    summary.units += stock;
    if (stock <= threshold) summary.lowStockTitles += 1;
    if (stock === 0) summary.emptyTitles += 1;
    const stage = String(row.education || "غير محدد");
    const group = summary.byEducation[stage] || { titles: 0, units: 0 };
    group.titles += 1;
    group.units += stock;
    summary.byEducation[stage] = group;
  }
  return summary;
}

export function summarizeDebts(rows = [], teacherRows = []) {
  const teachers = new Map((Array.isArray(teacherRows) ? teacherRows : []).map(row => [row.id, row]));
  const open = rows.filter(row => {
    if (row.status !== "open") return false;
    const teacher = teachers.get(row.teacher_id);
    return !!teacher && teacher.is_active !== false && !teacher.is_placeholder;
  });
  const teacherIds = new Set();
  let remaining = 0;
  let entries = 0;
  for (const row of open) {
    const balance = Math.max(0, number(row.amount) - number(row.paid_amount));
    if (balance <= 0.009) continue;
    remaining += balance;
    entries += 1;
    if (row.teacher_id) teacherIds.add(row.teacher_id);
  }
  return { entries, teachers: teacherIds.size, remaining };
}
