(() => {
"use strict";
const adminMain = document.getElementById("adminMain");
const host = document.getElementById("aiAdmin");
if (!adminMain || !host || document.getElementById("totiVoicePanel")) return;

const panel = document.createElement("section");
panel.className = "panel";
panel.id = "totiVoicePanel";
panel.innerHTML = [
"<h2>توتي – المساعدة الصوتية الذكية</h2>",
"<p class='muted'>ابدأ مرة واحدة، وتحدث مع توتي بالعربية. ستجيب بصوتها ثم تعود للاستماع تلقائيًا حتى تضغط إيقاف.</p>",
"<div class='admin-actions'><button class='btn primary' id='totiStart' type='button'>ابدأ المحادثة</button><button class='btn secondary' id='totiStop' type='button' disabled>إيقاف توتي</button></div>",
"<p id='totiVoiceStatus' class='muted' role='status' aria-live='polite'>توتي متوقفة. لن يعمل الميكروفون قبل بدء المحادثة.</p>",
"<label for='totiTranscript'>ما سمعته توتي</label><textarea id='totiTranscript' rows='2' readonly style='width:100%;margin-top:8px' placeholder='سيظهر كلامك هنا.'></textarea>",
"<label for='totiReply' style='display:block;margin-top:12px'>رد توتي</label><textarea id='totiReply' rows='4' readonly style='width:100%;margin-top:8px' placeholder='سيظهر رد توتي هنا قبل قراءته بصوتها.'></textarea>",
"<small class='muted'>الخصوصية: يُرسل نص سؤالك فقط إلى Gemini عبر وظيفة Supabase مؤمّنة بعد التحقق من جلسة المدير وصلاحية التحقق الحيوي. لا تُرسل بيانات العملاء أو أرقام هواتفهم أو كلمات المرور أو رموز PIN أو مفاتيح API. لا تملك توتي في هذه المرحلة صلاحية قراءة الطلبات أو تعديل بيانات المتجر أو تنفيذ عمليات؛ هي للمحادثة والإرشاد فقط. التعرف على الكلام يعتمد على دعم المتصفح/النظام وقد لا يكون محليًا بالكامل.</small>"
].join("");
host.insertAdjacentElement("afterend", panel);

const startButton = panel.querySelector("#totiStart");
const stopButton = panel.querySelector("#totiStop");
const status = panel.querySelector("#totiVoiceStatus");
const transcriptBox = panel.querySelector("#totiTranscript");
const replyBox = panel.querySelector("#totiReply");
const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
const CHAT_URL = "https://ysqmjfwddmztwtpwfnma.supabase.co/functions/v1/toti-chat";
let supabase = null;
let recognition = null;
let active = false;
let speaking = false;
let processing = false;
let recognitionRunning = false;
let restartTimer = null;
let restartDelay = 500;

function setStatus(message) { status.textContent = message; }

function scheduleRestart(delay) {
  if (!active || speaking || processing || restartTimer) return;
  restartTimer = window.setTimeout(() => {
    restartTimer = null;
    startRecognition();
  }, delay);
}

function startRecognition() {
  if (!active || speaking || processing || !recognition || recognitionRunning) return;
  if (restartTimer) {
    window.clearTimeout(restartTimer);
    restartTimer = null;
  }
  try {
    recognition.start();
    setStatus("توتي بتسمعك الآن… اتكلم براحتك.");
  } catch (error) {
    if (error && error.name === "InvalidStateError") return;
    setStatus("تعذر تشغيل الميكروفون. تحقق من إذن المتصفح ثم حاول مرة أخرى.");
    scheduleRestart(1200);
  }
}

function speak(text, resumeListening) {
  if (!active) return;
  if (!("speechSynthesis" in window) || !("SpeechSynthesisUtterance" in window)) {
    setStatus("إجابة توتي جاهزة، لكن تحويل النص إلى صوت غير متاح في هذا المتصفح.");
    if (resumeListening) scheduleRestart(700);
    return;
  }
  window.speechSynthesis.cancel();
  speaking = true;
  const utterance = new SpeechSynthesisUtterance(text);
  utterance.lang = "ar-EG";
  utterance.rate = 0.96;
  utterance.pitch = 1.05;
  const voices = window.speechSynthesis.getVoices();
  const arabicVoice = voices.find(voice => /^ar[-_]EG$/i.test(voice.lang))
    || voices.find(voice => /^ar([-_]|$)/i.test(voice.lang));
  if (arabicVoice) utterance.voice = arabicVoice;
  utterance.onend = () => {
    speaking = false;
    if (active && resumeListening) scheduleRestart(500);
    else if (active) setStatus("انتهى رد توتي.");
  };
  utterance.onerror = () => {
    speaking = false;
    if (active && resumeListening) scheduleRestart(700);
    else if (active) setStatus("تعذر تشغيل الصوت. يمكنك قراءة الرد المكتوب.");
  };
  setStatus("توتي بترد عليك بصوتها…");
  window.speechSynthesis.speak(utterance);
}

async function askToti(message) {
  if (!supabase) throw new Error("تعذر تهيئة اتصال الإدارة الآمن. أعد تحميل الصفحة وسجّل الدخول.");
  const sessionResult = await supabase.auth.getSession();
  const session = sessionResult.data && sessionResult.data.session;
  if (sessionResult.error || !session || !session.access_token) {
    throw new Error("انتهت جلسة المدير. أوقف توتي وسجّل الدخول مرة أخرى.");
  }
  const response = await fetch(CHAT_URL, {
    method: "POST",
    cache: "no-store",
    headers: {
      "Content-Type": "application/json",
      "Authorization": "Bearer " + session.access_token,
      "apikey": window.__SELAH_SUPABASE_PUBLISHABLE_KEY__
    },
    body: JSON.stringify({ message: message })
  });
  const result = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(result.error || ("تعذر الاتصال بالمساعد (HTTP " + response.status + ")."));
  if (typeof result.reply !== "string" || !result.reply.trim()) {
    throw new Error("وصل رد غير مكتمل من توتي. حاول مرة أخرى.");
  }
  return result.reply.trim();
}

async function handlePhrase(phrase) {
  if (!active || processing) return;
  processing = true;
  transcriptBox.value = phrase;
  setStatus("سمعتك. توتي بتفكر في الرد…");
  try {
    const reply = await askToti(phrase);
    if (!active) return;
    replyBox.value = reply;
    speak(reply, true);
  } catch (error) {
    if (!active) return;
    const message = error && error.message ? error.message : "حدث خطأ غير متوقع.";
    replyBox.value = message;
    speak("عذرًا، حصلت مشكلة وأنا بحاول أجاوبك. " + message, true);
  } finally {
    processing = false;
  }
}

function stop() {
  active = false;
  speaking = false;
  processing = false;
  recognitionRunning = false;
  if (restartTimer) {
    window.clearTimeout(restartTimer);
    restartTimer = null;
  }
  if (recognition) {
    try { recognition.abort(); } catch (_) {}
  }
  if ("speechSynthesis" in window) window.speechSynthesis.cancel();
  startButton.disabled = false;
  stopButton.disabled = true;
  setStatus("توتي متوقفة. تم إيقاف الاستماع والصوت.");
}

if (!SpeechRecognition) {
  startButton.disabled = true;
  setStatus("المتصفح لا يدعم التعرف على الكلام. لم يتم تشغيل الميكروفون.");
} else {
  recognition = new SpeechRecognition();
  recognition.lang = "ar-EG";
  recognition.continuous = false;
  recognition.interimResults = false;
  recognition.maxAlternatives = 1;
  recognition.onstart = () => {
    recognitionRunning = true;
    restartDelay = 500;
  };
  recognition.onresult = event => {
    const result = event.results && event.results[event.results.length - 1];
    const phrase = result && result[0] ? result[0].transcript.trim() : "";
    if (phrase) {
      try { recognition.stop(); } catch (_) {}
      handlePhrase(phrase);
    }
  };
  recognition.onerror = event => {
    recognitionRunning = false;
    if (!active) return;
    const messages = {
      "not-allowed": "إذن الميكروفون مرفوض. اسمح للمتصفح باستخدام الميكروفون ثم ابدأ من جديد.",
      "service-not-allowed": "خدمة التعرف على الكلام غير متاحة لهذا الموقع.",
      "language-not-supported": "محرك المتصفح لا يدعم التعرف على العربية.",
      "audio-capture": "لم يتم العثور على ميكروفون متاح.",
      "network": "تعذر على خدمة التعرف الصوتي الاتصال. تحقق من الاتصال."
    };
    const fatal = ["not-allowed", "service-not-allowed", "language-not-supported", "audio-capture"].includes(event.error);
    if (fatal) {
      stop();
      setStatus(messages[event.error]);
      return;
    }
    if (event.error !== "no-speech" && event.error !== "aborted") {
      setStatus(messages[event.error] || ("مشكلة في التعرف الصوتي: " + event.error));
    }
  };
  recognition.onend = () => {
    recognitionRunning = false;
    if (active && !speaking && !processing) {
      scheduleRestart(restartDelay);
      restartDelay = Math.min(restartDelay * 1.5, 2500);
    }
  };
}

startButton.addEventListener("click", async () => {
  if (!recognition || active) return;
  startButton.disabled = true;
  setStatus("جارٍ التحقق من صلاحية المدير…");
  try {
    const module = await import("./store-api.js");
    supabase = module.storeSupabase;
    window.__SELAH_SUPABASE_PUBLISHABLE_KEY__ = module.SUPABASE_PUBLISHABLE_KEY;
    const sessionResult = await supabase.auth.getSession();
    const session = sessionResult.data && sessionResult.data.session;
    if (sessionResult.error || !session || !session.access_token) {
      throw new Error("جلسة المدير غير موجودة. سجّل الدخول إلى لوحة الإدارة أولًا.");
    }
    const adminResult = await supabase.rpc("is_store_admin");
    if (adminResult.error || adminResult.data !== true) {
      throw new Error("هذا الحساب غير مخوّل لاستخدام توتي.");
    }
  } catch (error) {
    startButton.disabled = false;
    setStatus(error.message || "تعذر التحقق من صلاحية المدير.");
    return;
  }
  active = true;
  stopButton.disabled = false;
  transcriptBox.value = "";
  replyBox.value = "";
  speak("أهلًا، أنا توتي. أنا جاهزة أسمعك وأساعدك. اتفضل، قول لي محتاج إيه؟", true);
});

stopButton.addEventListener("click", stop);
window.addEventListener("pagehide", stop, { once: true });
})();