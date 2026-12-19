import { storeSupabase } from "./store-api.js";

const $ = (selector) => document.querySelector(selector);
const toggle = $("#aiAssistantToggle");
const panel = $("#aiAssistant");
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
async function askToti(question, options = {}) {
  if (busy || !question.trim()) return;
  const normalizedQuestion = question.toLocaleLowerCase("ar");
  const posterRequest = !options.skipPosterRouting &&
    /(بوستر|بوسترات)/.test(normalizedQuestion) &&
    /(اعمل|اعملي|تعمل|تعملي|عايز|عاوز|محتاج|ممكن|غير|غيّر|تغيير|استبدل|بدل|صمم|صممي|جدد|جددي|جهز)/.test(normalizedQuestion);
  if (posterRequest) {
    if (!await isAuthorizedAdmin()) {
      addMessage("إدارة البوسترات تحتاج إلى تسجيل الدخول والتحقق بالبصمة أولًا.");
      return;
    }
    addMessage(question, true);
    document.querySelector("#stagePosterManagerPanel")?.scrollIntoView({ behavior: "smooth", block: "start" });
    window.dispatchEvent(new Event("stage-posters:open"));
    question = "أنت مصمم إعلانات تعليمية محترف. أعد وصفًا بصريًا تفصيليًا جاهزًا لاستخدامه في أداة توليد الصور، دون الادعاء أنك أنشأت الصورة. طلب المدير: " + question + ". اكتب وصفًا عربيًا واضحًا يراعي هوية سلاح التلميذ، مع توزيع العناصر والألوان والنصوص المقترحة، واطلب مراجعة النصوص قبل اعتماد الصورة.";
  } else if (options.displayUser !== false) {
    addMessage(question, true);
  }
  busy = true;
  const pending = document.createElement("div"); pending.className = "ai-message"; pending.textContent = "توتي بتفكر…"; messages?.append(pending);
  try {
    if (!await isAuthorizedAdmin()) throw new Error("الدخول لتوتي يتطلب إكمال PIN والتحقق بالبصمة من لوحة الإدارة.");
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
  if (!SR) return sayStatus("حدّث Chrome؛ التعرف الصوتي غير متاح.");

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

  if (typeof SR.available !== "function" || typeof SR.install !== "function") {
    return sayStatus("نسخة Chrome الحالية لا تدعم إدارة حزم التعرف المحلي من الصفحة. لم نستخدم أي خدمة خارجية.");
  }

  let language = "ar-EG";
  let availability;
  try {
    availability = await SR.available({ langs: [language], processLocally: true });
    if (availability === "unavailable") {
      language = "ar";
      availability = await SR.available({ langs: [language], processLocally: true });
    }
  } catch (error) {
    return sayStatus("تعذر فحص حزمة العربية المحلية في Chrome: " + (error?.message || "خطأ غير معروف"));
  }

  if (availability === "unavailable") {
    return sayStatus("Chrome لا يوفر حزمة تعرف صوتي محلي للعربية على هذا الجهاز حاليًا. لم نشغّل الميكروفون ولم نرسل صوتك لأي جهة.");
  }
  if (availability === "downloadable") {
    pendingArabicInstall = language;
    return sayStatus("حزمة العربية قابلة للتنزيل. اضغط زر الميكروفون مرة ثانية لبدء التنزيل المحلي.");
  }
  if (availability === "downloading") {
    return sayStatus("حزمة العربية قيد التنزيل بالفعل في Chrome. انتظر قليلًا ثم اضغط الميكروفون مرة أخرى.");
  }
  if (availability !== "available") {
    return sayStatus("حالة حزمة العربية غير معروفة في Chrome: " + String(availability));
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
      "not-allowed": "اسمح للصفحة باستخدام الميكروفون من إعدادات Chrome.",
      "language-not-supported": "حزمة التعرف العربي المحلي غير متاحة في هذا الإصدار من Chrome.",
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

window.addEventListener("toti:poster-brief", async (event) => {
  if (!await isAuthorizedAdmin()) {
    addMessage("يلزم التحقق من دخول المدير والبصمة قبل تجهيز وصف التصميم.");
    return;
  }
  panel?.classList.add("open");
  panel?.setAttribute("aria-hidden", "false");
  toggle?.setAttribute("aria-expanded", "true");
  const detail = event.detail || {};
  const stageLabel = ({ primary: "ابتدائي", preparatory: "إعدادي", secondary: "ثانوي" })[detail.stage] || "ابتدائي";
  const subject = String(detail.subject || "إنجليزي").slice(0, 60);
  const altText = String(detail.altText || "").slice(0, 240);
  addMessage("توتي هتجهز وصفًا احترافيًا لتصميم " + subject + " — " + stageLabel + ".");
  const prompt = "اكتب وصفًا بصريًا تفصيليًا جاهزًا لأداة توليد الصور لبوستر إعلاني عمودي لمادة " + subject + " للمرحلة " + stageLabel + " لصالح شركة سلاح التلميذ في السويس. وصف الصورة: " + altText + ". اقترح عنوانًا عربيًا قصيرًا، ترتيب العناصر، ألوانًا تعليمية جذابة، وموضعًا واضحًا للكتب. لا تخترع أسعارًا أو نسب خصم أو عروضًا غير مذكورة. أعطني Prompt نهائيًا واضحًا لتوليد صورة PNG، واذكر النصوص العربية حرفيًا.";
  await askToti(prompt, { skipPosterRouting: true, displayUser: false });
});
