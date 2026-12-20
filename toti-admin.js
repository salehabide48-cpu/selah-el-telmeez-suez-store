import { storeSupabase } from "./store-api.js";

const $ = (selector) => document.querySelector(selector);
const toggle = $("#aiAssistantToggle");
const panel = $("#aiAssistant");
// Keep the floating assistant attached to the viewport, outside admin panels.
if (panel && panel.parentElement !== document.body) document.body.append(panel);
const messages = $("#aiAssistantMessages");
const form = $("#aiAssistantForm");
const input = $("#aiAssistantInput");
const micStart = $("#aiAssistantMic");
const micStop = $("#aiAssistantMicStop");
const voiceStatus = $("#aiAssistantVoiceStatus");
let recognition = null;
let listening = false;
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
function speak(text) {
  if (!("speechSynthesis" in window) || !("SpeechSynthesisUtterance" in window)) return;
  speaking = true;
  if (listening) { try { recognition?.stop(); } catch (_) {} }
  window.speechSynthesis.cancel();
  const utterance = new SpeechSynthesisUtterance(text);
  utterance.lang = "ar-EG"; utterance.rate = 0.96; utterance.pitch = 1.08;
  const voices = window.speechSynthesis.getVoices();
  utterance.voice = voices.find(v => /^ar-EG$/i.test(v.lang)) || voices.find(v => /^ar([_-]|$)/i.test(v.lang)) || null;
  utterance.onend = () => { speaking = false; if (listening) { try { recognition?.start(); } catch (_) {} } };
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
function stopListening() {
  listening = false;
  if (micStart) micStart.hidden = false;
  if (micStop) micStop.hidden = true;
  try { recognition?.stop(); } catch (_) {}
  sayStatus("تم إيقاف الاستماع المحلي.");
}
let pendingArabicInstall = null;

async function startListening() {
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!SR) return sayStatus("هذا المتصفح لا يوفّر واجهة التعرف الصوتي المطلوبة. لم نفتح الميكروفون.");

  // The second tap performs install() immediately, while the user's click
  // still carries transient activation required by Chrome.
  if (pendingArabicInstall) {
    const language = pendingArabicInstall;
    pendingArabicInstall = null;
    let installPromise;
    try {
      installPromise = SR.install({ langs: [language] });
    } catch (error) {
      return sayStatus("تعذر بدء تنزيل حزمة العربية: " + (error?.message || "خطأ غير معروف"));
    }
    sayStatus("جارٍ تنزيل حزمة العربية داخل Chrome. انتظر اكتمال التنزيل…");
    let installed = false;
    try { installed = await installPromise; }
    catch (error) {
      return sayStatus("لم يكتمل تنزيل حزمة العربية: " + (error?.message || "حاول مرة أخرى."));
    }
    if (!installed) return sayStatus("Chrome لم يتمكن من تثبيت حزمة العربية المحلية. لم نستخدم التعرف عبر الإنترنت.");
    sayStatus("تم تثبيت حزمة العربية محليًا. اضغط الميكروفون لبدء التسجيل.");
    return;
  }

  let language = "ar-EG";
  let localModeVerified = false;

  // Prefer the browser's explicit on-device speech-pack API when available.
  if (typeof SR.available === "function" && typeof SR.install === "function") {
    let availability;
    try {
      availability = await SR.available({ langs: [language], processLocally: true });
      if (availability === "unavailable") {
        language = "ar";
        availability = await SR.available({ langs: [language], processLocally: true });
      }
    } catch (error) {
      return sayStatus("تعذر فحص حزمة التعرف العربية المحلية في هذا المتصفح: " + (error?.message || "خطأ غير معروف"));
    }

    if (availability === "unavailable") {
      return sayStatus("هذا المتصفح لا يوفّر حاليًا حزمة تعرف صوتي محلي للعربية على الجهاز. لم نشغّل الميكروفون ولم نرسل صوتك لأي جهة.");
    }
    if (availability === "downloadable") {
      pendingArabicInstall = language;
      return sayStatus("حزمة العربية المحلية قابلة للتنزيل. اضغط زر الميكروفون مرة ثانية لبدء التنزيل على الجهاز.");
    }
    if (availability === "downloading") {
      return sayStatus("حزمة العربية المحلية قيد التنزيل بالفعل. انتظر قليلًا ثم اضغط الميكروفون مرة أخرى.");
    }
    if (availability !== "available") {
      return sayStatus("حالة حزمة العربية المحلية غير معروفة: " + String(availability));
    }
    localModeVerified = true;
  } else if (SR.prototype && "processLocally" in SR.prototype) {
    // Some browsers expose processLocally but not the pack-management methods.
    // Requiring this flag prevents a silent fallback to remote speech recognition.
    localModeVerified = true;
  } else {
    return sayStatus("هذا المتصفح لا يعلن دعم التعرف الصوتي المحلي الإلزامي. لم نفتح الميكروفون ولم نرسل أي صوت.");
  }

  if (!localModeVerified) {
    return sayStatus("تعذر التأكد من أن التعرف الصوتي سيعمل محليًا. لم نفتح الميكروفون.");
  }

  const instance = new SR();
  instance.lang = language;
  instance.continuous = true;
  instance.interimResults = true;
  instance.processLocally = true;
  instance.onstart = () => sayStatus("الميكروفون يعمل؛ تحدث بالعربية وسيظهر النص هنا.");
  instance.onresult = event => {
    let latestText = "";
    let finalPhrase = "";
    for (let i = event.resultIndex; i < event.results.length; i++) {
      const result = event.results[i];
      const transcript = result?.[0]?.transcript?.trim() || "";
      if (!transcript) continue;
      latestText += (latestText ? " " : "") + transcript;
      if (result.isFinal) finalPhrase = transcript;
    }
    if (latestText && input) input.value = latestText;
    if (finalPhrase) {
      if (input) input.value = finalPhrase;
      sayStatus("تم التعرف على كلامك محليًا؛ توتي تجهز الرد.");
      askToti(finalPhrase);
    }
  };
  instance.onerror = event => {
    const errors = {
      "not-allowed": "اسمح لهذا المتصفح باستخدام الميكروفون من إعدادات الموقع.",
      "language-not-supported": "محرك التعرف المحلي في هذا المتصفح لا يدعم حزمة العربية على الجهاز.",
      "no-speech": "لم أسمع كلامًا؛ قرّب الهاتف وتحدث بوضوح.",
      "audio-capture": "تعذر الوصول إلى ميكروفون الهاتف.",
      "network": "حدث خطأ في محرك التعرف المحلي؛ لم نرسل التسجيل إلى خدمة خارجية."
    };
    stopListening();
    sayStatus(errors[event.error] || ("تعذر التعرف على الكلام: " + event.error));
  };
  instance.onend = () => { if (listening && !speaking && recognition === instance) { try { instance.start(); } catch (_) {} } };
  recognition = instance;
  listening = true;
  if (micStart) micStart.hidden = true;
  if (micStop) micStop.hidden = false;
  sayStatus("توتي تستمع بالعربية محليًا. قل: اختبار توتي.");
  try { instance.start(); } catch (_) { stopListening(); sayStatus("تعذر تشغيل الميكروفون."); }
}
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
  event.preventDefault(); const question = input?.value.trim(); if (!question) return; input.value = ""; askToti(question);
});
micStart?.addEventListener("click", startListening);
micStop?.addEventListener("click", stopListening);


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
