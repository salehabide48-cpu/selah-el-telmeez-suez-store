function count(value) {
  const parsed = Number(value ?? 0);
  return Number.isFinite(parsed) ? Math.max(0, Math.floor(parsed)) : 0;
}

export function buildDailyPriorities(input = {}) {
  const tasks = [];
  const add = (key, title, amount, priority, description, destination) => {
    const total = count(amount);
    if (total > 0) tasks.push({ key, title, count: total, priority, description, destination });
  };

  add("pending-orders", "مراجعة طلبات العملاء الجديدة", input.pendingApprovalOrders, "urgent",
    "طلبات تنتظر مراجعتك واعتمادك من لوحة الإدارة.", "قسم الطلبات");
  add("approved-delivery", "تجهيز الطلبات المعتمدة للتسليم", input.approvedWaitingDeliveryOrders, "high",
    "طلبات معتمدة لم يُسجل تسليمها بعد.", "قسم الطلبات");
  add("payment-review", "مراجعة إيصالات التحصيل", input.pendingReceiptReviews, "high",
    "إيصالات أو تحويلات تنتظر المراجعة والاعتماد المحاسبي.", "دفتر التحصيل");
  add("debt-reminders", "متابعة تذكيرات مديونيات المدرسين", input.dueDebtReminders, "high",
    "تذكيرات مستحقة للمراجعة وتجهيز الرسالة؛ لا يتم إرسال أي رسالة تلقائيًا.", "قسم المديونيات");
  add("out-of-stock", "مراجعة الكتب النافدة", input.emptyStockBooks, "urgent",
    "أصناف نشطة رصيدها صفر حسب عمود Stock.", "قسم المخزون");
  add("low-stock", "مراجعة الكتب القريبة من النفاد", input.lowStockBooks, "normal",
    "أصناف وصلت إلى حد التنبيه المخصص أو الحد الافتراضي (5 نسخ).", "قسم المخزون");

  const rank = { urgent: 0, high: 1, normal: 2 };
  tasks.sort((a, b) => rank[a.priority] - rank[b.priority] || a.title.localeCompare(b.title, "ar"));
  return {
    generatedAt: input.generatedAt || new Date().toISOString(),
    tasks,
    totalItems: tasks.reduce((sum, task) => sum + task.count, 0),
    isClear: tasks.length === 0,
  };
}
