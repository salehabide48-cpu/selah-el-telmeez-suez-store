import { storeSupabase } from "./store-api.js";

const $ = (selector) => document.querySelector(selector);
const toggle = $("#aiAssistantToggle");
const panel = $("#aiAssistant");
// Keep the floating assistant attached to the viewport, outside admin panels.
if (panel && panel.parentElement !== document.body) document.body.append(panel);
const messages = $("#aiAssistantMessages");
const form = $("#aiAssistantForm");
const input = $("#aiAssistantInput");
const autoSendToggle = $("#aiAssistantAutoSend");
const voiceSelect = $("#aiAssistantVoiceSelect");
const voiceStatus = $("#aiAssistantVoiceStatus");
let autoSendTimer = null;
let speaking = false;
let busy = false;

function sayStatus(text) { if (voiceStatus) voiceStatus.textContent = text; }
function addMessage(text, user = false) {
  const item = document.createElement("div");
  item.className = "ai-message" + (user ? " user" : "");
  item.textContent = text;
  messages?.append(item);
  if (messages) messages.scrollTop = messages.scrollHeight;
}
async function isAuthorizedAdmin() {
  const { data: { session }, error } = await storeSupabase.auth.getSession();
  if (error || !session?.access_token) return false;
  const [{ data: admin, error: adminError }, { data: mfa, error: mfaError }] = await Promise.all([
    storeSupabase.rpc("is_store_admin"),
    storeSupabase.rpc("has_store_admin_mfa")
  ]);
  return !adminError && !mfaError && admin === true && mfa === true;
}
function populateTotiVoices() {
  if (!voiceSelect || !("speechSynthesis" in window)) return;
  const arabicVoices = window.speechSynthesis.getVoices().filter(voice => /^ar([_-]|$)/i.test(voice.lang));
  let saved = "";
  try { saved = window.localStorage.getItem("selahTotiVoice") || ""; } catch (_) {}
  voiceSelect.replaceChildren();
  const automatic = document.createElement("option");
  automatic.value = "";
  automatic.textContent = arabicVoices.length ? "اختيار الصوت العربي تلقائيًا" : "الصوت الافتراضي المتاح على الهاتف";
  voiceSelect.append(automatic);
  arabicVoices.forEach(voice => {
    const option = document.createElement("option");
    option.value = voice.name + "||" + voice.lang;
    option.textContent = voice.name + " — " + voice.lang;
    voiceSelect.append(option);
  });
  if (saved && arabicVoices.some(voice => voice.name + "||" + voice.lang === saved)) {
    voiceSelect.value = saved;
  } else {
    const preferred = arabicVoices.find(voice => /female|woman|zira|sara|laila|amira|hoda|mona|noura|salma/i.test(voice.name))
      || arabicVoices.find(voice => /^ar[-_]EG$/i.test(voice.lang));
    if (preferred) voiceSelect.value = preferred.name + "||" + preferred.lang;
  }
}
populateTotiVoices();
if ("speechSynthesis" in window) window.speechSynthesis.addEventListener("voiceschanged", populateTotiVoices);
voiceSelect?.addEventListener("change", () => {
  try { window.localStorage.setItem("selahTotiVoice", voiceSelect.value); } catch (_) {}
  sayStatus(voiceSelect.value ? "تم اختيار صوت توتي على هذا الجهاز." : "سيُستخدم الصوت العربي الافتراضي على الهاتف.");
});

function speak(text) {
  if (!("speechSynthesis" in window) || !("SpeechSynthesisUtterance" in window)) return;
  speaking = true;
  window.speechSynthesis.cancel();
  const utterance = new SpeechSynthesisUtterance(text);
  const voices = window.speechSynthesis.getVoices();
  const selectedKey = voiceSelect?.value || "";
  const selectedVoice = voices.find(voice => voice.name + "||" + voice.lang === selectedKey)
    || voices.find(voice => /^ar[-_]EG$/i.test(voice.lang))
    || voices.find(voice => /^ar([_-]|$)/i.test(voice.lang));
  utterance.lang = selectedVoice?.lang || "ar-EG";
  utterance.rate = 0.88;
  utterance.pitch = 1.0;
  if (selectedVoice) utterance.voice = selectedVoice;
  utterance.onend = () => { speaking = false; };
  utterance.onerror = () => { speaking = false; };
  window.speechSynthesis.speak(utterance);
}
window.addEventListener("toti:cash-reminder", event => {
  const detail=event.detail||{};
  const orders=Array.isArray(detail.orders)?detail.orders:[];
  const message=orders.length
    ? `تنبيه يا فندم: عندك ${detail.count||orders.length} طلب نقدي تم تسليمه ولم يُسجل قبضه في درج الخزينة. ${orders.join("؛ ")}. راجع هل استلمت المبالغ فعلًا، ولا تسجل أي مبلغ إلا بعد تأكيدك.`
    : "تنبيه: توجد طلبات نقدية تم تسليمها وتحتاج مراجعة تسجيل المقبوض في درج الخزينة.";
  addMessage(message);
  toggle?.classList.add("has-alert");
  toggle?.setAttribute("aria-label","توتي — توجد معاملات نقدية تحتاج مراجعة");
  speak(message);
});

window.addEventListener("toti:survey-complaint", event => {
  const c = event.detail || {};
  const message = `تنبيه يا فندم: وصلت شكوى جديدة من المدرس ${c.teacherName || "بدون اسم"}، رقم التليفون ${c.teacherPhone || "غير مسجل"}، التقييم ${c.rating || ""} من 5. الملاحظة: ${c.comment || "لا توجد ملاحظة"}`;
  addMessage(message);
  toggle?.classList.add("has-alert");
  toggle?.setAttribute("aria-label", "توتي — توجد شكوى جديدة");
  speak(message);
});

async function handleCashDrawerCommand(question) {
  const asksToRecord=/(سجل|سجلي|تسجيل|ضيف|ضيفي|اثبت|اثبتي|قيد|قيّدي)/i.test(question);
  const mentionsDrawer=/(درج|الخزين|قبض|مقبوض|نقدي)/i.test(question);
  if(!asksToRecord||!mentionsDrawer)return false;
  const {data:orders,error}=await storeSupabase.from("store_orders")
    .select("id,customer_name,total,cash_received_total,created_at")
    .eq("status","delivered").eq("payment_method","cod")
    .order("created_at",{ascending:false}).limit(30);
  if(error)throw error;
  const pending=(orders||[]).filter(order=>Number(order.cash_received_total||0)<Number(order.total));
  if(!pending.length){const message="راجعت الطلبات المسلّمة نقدًا، ولا يوجد مبلغ متبقٍ غير مسجل حاليًا.";addMessage(message);speak(message);return true;}
  const chooser=document.createElement("div");chooser.className="ai-message";
  const heading=document.createElement("p");heading.textContent="اختار الفاتورة التي استلمت قيمتها نقدًا بالفعل. لن أسجل أي مبلغ قبل تأكيدك.";chooser.append(heading);
  pending.forEach(order=>{
    const remaining=Number(order.total)-Number(order.cash_received_total||0);
    const button=document.createElement("button");button.type="button";button.className="btn secondary";
    button.textContent=`طلب ${String(order.id).slice(0,8)} — ${order.customer_name||"بدون اسم"} — متبقي ${remaining.toFixed(2)} جنيه`;
    button.addEventListener("click",async()=>{
      button.disabled=true;
      try{
        const raw=prompt("أدخل المبلغ الذي استلمته نقدًا بالفعل:",remaining.toFixed(2));
        if(raw===null){button.disabled=false;return;}
        const amount=Number(raw);
        if(!Number.isFinite(amount)||amount<=0||amount>remaining)throw new Error("المبلغ غير صحيح أو أكبر من المتبقي.");
        if(!confirm(`تأكيد تسجيل ${amount.toFixed(2)} جنيه في درج الخزينة كمبلغ تم استلامه بالفعل؟`)){button.disabled=false;return;}
        const {error:recordError}=await storeSupabase.rpc("admin_record_order_cash_receipt",{
          p_order_id:order.id,p_amount:amount,p_idempotency_key:crypto.randomUUID()
        });
        if(recordError)throw recordError;
        const message=`تم تسجيل ${amount.toFixed(2)} جنيه في درج الخزينة للطلب ${String(order.id).slice(0,8)} بعد تأكيدك. لا يزال المتبقي ${Math.max(0,remaining-amount).toFixed(2)} جنيه.`;
        addMessage(message);speak(message);chooser.remove();
        window.dispatchEvent(new CustomEvent("toti:cash-receipt-recorded"));
      }catch(error){addMessage(error.message||"تعذر تسجيل المقبوض.");button.disabled=false;}
    });
    chooser.append(button);
  });
  messages?.append(chooser);if(messages)messages.scrollTop=messages.scrollHeight;
  const message="حاضر. عرضت لك الفواتير النقدية المسلّمة التي لم يُسجل قبضها بالكامل. اختار الفاتورة بعد التأكد من استلام النقدية.";
  speak(message);
  return true;
}

async function askToti(question) {
  if (busy || !question.trim()) return;
  busy = true; addMessage(question, true);
  const pending = document.createElement("div"); pending.className = "ai-message"; pending.textContent = "توتي بتفكر…"; messages?.append(pending);
  try {
    if (!await isAuthorizedAdmin()) throw new Error("الدخول لتوتي يتطلب إكمال PIN والتحقق بالبصمة من لوحة الإدارة.");
    if (await handleCashDrawerCommand(question)) { pending.remove(); return; }
    const { data, error } = await storeSupabase.functions.invoke("toti-chat", { body: { message: question } });
    if (error) throw error;
    if (!data?.reply || typeof data.reply !== "string") throw new Error(data?.error || "لم يصل رد من توتي.");
    pending.remove(); addMessage(data.reply); speak(data.reply);
  } catch (error) {
    let message = error?.message || "تعذر الاتصال بتوتي.";
    try {
      if (error?.context && typeof error.context.clone === "function") {
        const payload = await error.context.clone().json();
        if (typeof payload?.error === "string") message = payload.error;
      }
    } catch (_) {}
    pending.remove(); addMessage(message);
  } finally { busy = false; }
}
function clearAutoSendTimer() {
  if (autoSendTimer !== null) window.clearTimeout(autoSendTimer);
  autoSendTimer = null;
}
function scheduleAutoSend() {
  clearAutoSendTimer();
  if (!autoSendToggle?.checked || busy) return;
  const candidate = input?.value.trim() || "";
  if (!candidate) return;
  sayStatus("الإرسال التلقائي مفعّل؛ سيتم الإرسال بعد استقرار النص 3.5 ثوانٍ.");
  autoSendTimer = window.setTimeout(() => {
    autoSendTimer = null;
    const stableText = input?.value.trim() || "";
    if (autoSendToggle?.checked && !busy && stableText && stableText === candidate) {
      input.value = "";
      askToti(stableText);
    }
  }, 3500);
}
autoSendToggle?.addEventListener("change", () => {
  clearAutoSendTimer();
  if (autoSendToggle.checked) scheduleAutoSend();
  else sayStatus("تم إيقاف الإرسال التلقائي. يمكنك إرسال الرسالة يدويًا.");
});
input?.addEventListener("input", scheduleAutoSend);
toggle?.addEventListener("click", async () => {
  if (!await isAuthorizedAdmin()) { addMessage("افتح توتي بعد إكمال تسجيل الدخول والتحقق بالبصمة."); return; }
  const open = panel.classList.toggle("open");
  toggle.setAttribute("aria-expanded", String(open));
  panel.setAttribute("aria-hidden", String(!open));
  if (open && !messages?.children.length) addMessage("أهلًا بك، أنا توتي. أقدر أساعدك في الاستعلام عن المتجر والتقارير. لن أنفذ تغييرات أو معاملات دون موافقة منفصلة.");
});
$("#aiAssistantClose")?.addEventListener("click", () => {
  panel?.classList.remove("open"); panel?.setAttribute("aria-hidden", "true"); toggle?.setAttribute("aria-expanded", "false");
});
form?.addEventListener("submit", event => {
  event.preventDefault();
  clearAutoSendTimer();
  const question = input?.value.trim();
  if (!question) return;
  input.value = "";
  askToti(question);
});


const geminiTestButton = $("#testGeminiConnection");
const geminiConnectionStatus = $("#geminiConnectionStatus");
geminiTestButton?.addEventListener("click", async () => {
  if (busy) return;
  geminiTestButton.disabled = true;
  if (geminiConnectionStatus) geminiConnectionStatus.textContent = "جارٍ اختبار اتصال Gemini بأمان…";
  try {
    if (!await isAuthorizedAdmin()) throw new Error("يلزم إكمال PIN والتحقق بالبصمة أولًا.");
    const { data, error } = await storeSupabase.functions.invoke("toti-chat", {
      body: { message: "اختبار اتصال توتي. أجيبي بجملة قصيرة تؤكد نجاح الاختبار." }
    });
    if (error) {
      let message = error.message || "تعذر الوصول إلى وظيفة توتي.";
      try {
        const payload = await error.context?.clone?.().json();
        if (typeof payload?.error === "string") message = payload.error;
      } catch (_) {}
      throw new Error(message);
    }
    if (!data?.reply) throw new Error(data?.error || "لم يصل رد من Gemini.");
    const success = "اتصال Gemini ناجح. " + (data.model ? "النموذج: " + data.model : "");
    if (geminiConnectionStatus) geminiConnectionStatus.textContent = success;
    addMessage("اختبار الاتصال: " + data.reply);
    speak(data.reply);
  } catch (error) {
    if (geminiConnectionStatus) geminiConnectionStatus.textContent = error?.message || "فشل اختبار الاتصال.";
  } finally {
    geminiTestButton.disabled = false;
  }
});
