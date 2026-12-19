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
async function askToti(question) {
  if (busy || !question.trim()) return;
  busy = true; addMessage(question, true);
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
function startListening() {
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!SR) return sayStatus("حدّث Chrome؛ التعرف الصوتي غير متاح.");
  const instance = new SR();
  if (!("processLocally" in instance)) return sayStatus("المتصفح لا يضمن التعرف المحلي؛ لم نشغّل الميكروفون.");
  instance.lang = "ar-EG"; instance.continuous = true; instance.interimResults = false; instance.processLocally = true;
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
    // Show interim words immediately, then keep the final phrase in the input.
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
      "language-not-supported": "حزمة التعرف العربي المحلي غير متاحة في المتصفح.",
      "no-speech": "لم أسمع كلامًا؛ قرّب الهاتف وتحدث بوضوح.",
      "audio-capture": "تعذر الوصول إلى ميكروفون الهاتف.",
      "network": "المتصفح أبلغ عن مشكلة في محرك التعرف؛ لم نرسل التسجيل إلى خدمة خارجية."
    };
    stopListening();
    sayStatus(errors[event.error] || ("تعذر التعرف على الكلام: " + event.error));
  };
  instance.onend = () => { if (listening && !speaking && recognition === instance) { try { instance.start(); } catch (_) {} } };
  recognition = instance; listening = true;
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
