import { storeSupabase } from "./store-api.js";

const $ = (selector) => document.querySelector(selector);
const toggle = $("#aiAssistantToggle");
const panel = $("#aiAssistant");
// Place Toti directly after its toggle in the admin document flow.
if (toggle && panel && panel.previousElementSibling !== toggle) toggle.insertAdjacentElement("afterend", panel);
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
const voicePicker = $("#aiAssistantVoice");
const VOICE_STORAGE_KEY = "selah_toti_voice_name";
function availableVoices() {
  if (!("speechSynthesis" in window)) return [];
  return window.speechSynthesis.getVoices().slice().sort((a, b) => {
    const aArabic = /^ar([_-]|$)/i.test(a.lang) ? 0 : 1;
    const bArabic = /^ar([_-]|$)/i.test(b.lang) ? 0 : 1;
    return aArabic - bArabic || a.lang.localeCompare(b.lang);
  });
}
function refreshVoicePicker() {
  if (!voicePicker) return;
  const voices = availableVoices();
  let selected = voicePicker.value;
  if (!selected) { try { selected = localStorage.getItem(VOICE_STORAGE_KEY) || ""; } catch (_) {} }
  voicePicker.replaceChildren(new Option("الصوت العربي التلقائي (من الجهاز)", ""));
  voicePicker.add(new Option("نورهان — صوت بنت مصرية", "shihab:eg-f3"));
  voicePicker.add(new Option("حبيبة — صوت بنت مصرية", "shihab:eg-f4"));
  voicePicker.add(new Option("— أصوات الجهاز —", "__device_separator"));
  voices.forEach(voice => {
    const isArabic = /^ar([_-]|$)/i.test(voice.lang);
    voicePicker.add(new Option(`${isArabic ? "عربي" : "لغة أخرى"}: ${voice.name} — ${voice.lang}`, voice.name));
  });
  const valid = selected === "" || selected === "shihab:eg-f3" || selected === "shihab:eg-f4" || voices.some(voice => voice.name === selected);
  voicePicker.value = valid ? selected : "";
  voicePicker.disabled = !("speechSynthesis" in window) && !window.fetch;
  if (!voices.length) {
    sayStatus("تقدر تختار نورهان أو حبيبة للصوت المصري بعد إضافة مفتاح Shihab في أسرار Supabase. أصوات الجهاز تظل بديلًا.");
  } else {
    sayStatus("اختار نورهان أو حبيبة للصوت المصري، أو أي صوت من الجهاز. الصوت المصري يحتاج إعداد مفتاح الخدمة في Supabase.");
  }
}
voicePicker?.addEventListener("change", () => {
  try { localStorage.setItem(VOICE_STORAGE_KEY, voicePicker.value); } catch (_) {}
});
voicePicker?.addEventListener("focus", refreshVoicePicker);
voicePicker?.addEventListener("pointerdown", refreshVoicePicker);
if ("speechSynthesis" in window) {
  refreshVoicePicker();
  window.speechSynthesis.addEventListener?.("voiceschanged", refreshVoicePicker);
  setTimeout(refreshVoicePicker, 500);
  setTimeout(refreshVoicePicker, 1500);
}
let remoteTotiAudio = null;
function finishRemoteAudio() {
  if (remoteTotiAudio) {
    const old = remoteTotiAudio;
    remoteTotiAudio = null;
    old.pause();
    if (old.dataset.objectUrl) URL.revokeObjectURL(old.dataset.objectUrl);
  }
  speaking = false;
  resumeListening();
}
function speakLocal(text) {
  if (!("speechSynthesis" in window) || !("SpeechSynthesisUtterance" in window)) {
    speaking = false;
    sayStatus("الصوت المصري غير متاح حاليًا، والمتصفح لا يوفر صوتًا محليًا بديلًا.");
    return;
  }
  const utterance = new SpeechSynthesisUtterance(text);
  const voices = availableVoices();
  let selectedName = "";
  try { selectedName = localStorage.getItem(VOICE_STORAGE_KEY) || ""; } catch (_) {}
  const chosenVoice = voices.find(v => v.name === selectedName)
    || voices.find(v => /^ar-EG$/i.test(v.lang))
    || voices.find(v => /^ar([_-]|$)/i.test(v.lang))
    || null;
  utterance.voice = chosenVoice;
  utterance.lang = chosenVoice?.lang || "ar-EG";
  utterance.rate = 0.96; utterance.pitch = 1.08;
  utterance.onend = () => { speaking = false; resumeListening(); };
  utterance.onerror = () => { speaking = false; resumeListening(); };
  window.speechSynthesis.speak(utterance);
}
async function speak(text) {
  if (!text) return;
  speaking = true;
  if (listening) { try { recognition?.stop(); } catch (_) {} }
  if ("speechSynthesis" in window) window.speechSynthesis.cancel();
  if (remoteTotiAudio) {
    const previousAudio = remoteTotiAudio;
    remoteTotiAudio = null;
    previousAudio.pause();
    if (previousAudio.dataset.objectUrl) URL.revokeObjectURL(previousAudio.dataset.objectUrl);
  }
  speaking = true;
  let selectedName = "";
  try { selectedName = localStorage.getItem(VOICE_STORAGE_KEY) || ""; } catch (_) {}
  if (selectedName === "shihab:eg-f3" || selectedName === "shihab:eg-f4") {
    try {
      sayStatus("توتي بتحضّر الرد بصوت مصري…");
      const { data, error } = await storeSupabase.functions.invoke("toti-voice", {
        body: { text: String(text).slice(0, 1000), voice: selectedName.slice("shihab:".length) },
        responseType: "blob"
      });
      if (error) {
        let detail = error.message || "تعذر توليد الصوت المصري.";
        try {
          const payload = await error.context?.clone?.().json();
          if (typeof payload?.error === "string") detail = payload.error;
        } catch (_) {}
        throw new Error(detail);
      }
      if (!(data instanceof Blob) || !data.size) throw new Error("لم يصل ملف الصوت المصري.");
      const objectUrl = URL.createObjectURL(data);
      const audio = new Audio(objectUrl);
      audio.dataset.objectUrl = objectUrl;
      remoteTotiAudio = audio;
      audio.onended = finishRemoteAudio;
      audio.onerror = finishRemoteAudio;
      sayStatus("توتي بتتكلم باللهجة المصرية.");
      await audio.play();
      return;
    } catch (error) {
      finishRemoteAudio();
      sayStatus((error?.message || "الصوت المصري غير متاح الآن.") + " رجعت للصوت الموجود على الجهاز.");
    }
  }
  speakLocal(text);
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
  } finally { busy = false; resumeListening(); }
}
function stopListening() {
  listening = false;
  if (micStart) micStart.hidden = false;
  if (micStop) micStop.hidden = true;
  try { recognition?.stop(); } catch (_) {}
  sayStatus("تم إيقاف الاستماع الصوتي.");
}
function resumeListening() {
  if (!listening || speaking || busy || !recognition || recognitionActive) return;
  try { recognition.start(); } catch (_) {}
}

let recognitionActive = false;

async function startListening() {
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!SR) {
    sayStatus("متصفحك لا يدعم خدمة التعرف الصوتي. جرّب Chrome المحدّث.");
    return;
  }
  if (!window.isSecureContext) {
    sayStatus("يلزم فتح لوحة الإدارة عبر اتصال HTTPS آمن قبل استخدام الميكروفون.");
    return;
  }
  try {
    const instance = new SR();
    instance.lang = "ar-EG";
    instance.continuous = true;
    instance.interimResults = true;
    instance.onstart = () => {
      recognitionActive = true;
      sayStatus("توتي تستمع بالعربية. قد يعالج المتصفح الصوت عبر خدمة التعرف الصوتي؛ التسجيل لا يُرسل إلى Gemini، بل يُرسل النص الناتج فقط.");
    };
    instance.onresult = event => {
      let interim = "";
      let finalText = "";
      for (let i = event.resultIndex; i < event.results.length; i++) {
        const transcript = event.results[i]?.[0]?.transcript?.trim() || "";
        if (!transcript) continue;
        if (event.results[i].isFinal) finalText += (finalText ? " " : "") + transcript;
        else interim += (interim ? " " : "") + transcript;
      }
      if (interim && input) input.value = interim;
      if (finalText) {
        if (input) input.value = "";
        sayStatus("وصل كلامك. توتي بتحضّر الرد…");
        try { instance.stop(); } catch (_) {}
        askToti(finalText);
      }
    };
    instance.onerror = event => {
      const errors = {
        "not-allowed": "لم يُسمح باستخدام الميكروفون. فعّل إذن الميكروفون لهذا الموقع.",
        "service-not-allowed": "خدمة التعرف الصوتي غير مسموح بها في المتصفح أو الجهاز.",
        "language-not-supported": "خدمة التعرف الصوتي لا تدعم العربية على هذا المتصفح.",
        "no-speech": "لم أسمع كلامًا. سأحاول الاستماع مرة أخرى.",
        "audio-capture": "تعذر الوصول إلى ميكروفون الهاتف.",
        "network": "تعذر الاتصال بخدمة التعرف الصوتي. تحقق من الإنترنت وحاول مرة أخرى."
      };
      if (event.error === "not-allowed" || event.error === "service-not-allowed" || event.error === "audio-capture") {
        stopListening();
      }
      sayStatus(errors[event.error] || ("تعذر التعرف على الكلام: " + event.error));
    };
    instance.onend = () => {
      recognitionActive = false;
      if (listening && !speaking && !busy && recognition === instance) {
        window.setTimeout(resumeListening, 250);
      }
    };
    recognition = instance;
    listening = true;
    if (micStart) micStart.hidden = true;
    if (micStop) micStop.hidden = false;
    sayStatus("تم تشغيل المحادثة الصوتية. تحدث بالعربية؛ سيُعالج الصوت بواسطة خدمة التعرف في المتصفح، ويصل النص فقط إلى Gemini.");
    instance.start();
  } catch (error) {
    stopListening();
    sayStatus("تعذر تشغيل الميكروفون: " + (error?.message || "تحقق من إذن الميكروفون."));
  }
}

toggle?.addEventListener("click", async () => {
  if (!await isAuthorizedAdmin()) { addMessage("افتح توتي بعد إكمال تسجيل الدخول والتحقق بالبصمة."); return; }
  const open = panel.classList.toggle("open");
  toggle.setAttribute("aria-expanded", String(open));
  panel.setAttribute("aria-hidden", String(!open));
  if (open && !messages?.children.length) addMessage("أهلًا بك، أنا توتي. أقدر أساعدك في الاستعلام عن المتجر والتقارير. لن أنفذ تغييرات أو معاملات دون موافقة منفصلة.");
});
$("#aiAssistantClose")?.addEventListener("click", () => {
  stopListening();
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
