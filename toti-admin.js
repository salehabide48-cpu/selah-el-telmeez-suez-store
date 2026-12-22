import { storeSupabase, SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY } from "./store-api.js?v=20261221-toti-stream-v1";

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
// الاستماع يدوي فقط: لا نعيد فتح الميكروفون تلقائيًا بعد أي رسالة أو رد.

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
const TOTI_VOICE = "shihab:eg-f3"; // نورهان فقط
try { localStorage.setItem(VOICE_STORAGE_KEY, TOTI_VOICE); } catch (_) {}
if (voicePicker) {
  voicePicker.replaceChildren(new Option("نورهان — الصوت المصري الثابت", TOTI_VOICE));
  voicePicker.value = TOTI_VOICE;
  voicePicker.disabled = true;
}
sayStatus("صوت توتي ثابت على نورهان باللهجة المصرية.");
let remoteTotiAudio = null;
let remoteTotiAbortController = null;
function finishRemoteAudio() {
  if (remoteTotiAbortController) { remoteTotiAbortController.abort(); remoteTotiAbortController = null; }
  if (remoteTotiAudio) {
    const old = remoteTotiAudio;
    remoteTotiAudio = null;
    old.pause();
    if (old.dataset.objectUrl) URL.revokeObjectURL(old.dataset.objectUrl);
  }
  speaking = false;
}
async function playTotiAudioStream(response) {
  let playbackError = null;
  if (!response.body || !window.MediaSource || !MediaSource.isTypeSupported("audio/mpeg")) {
    const blob = await response.blob();
    if (!blob.size) throw new Error("لم يصل ملف صوت نورهان.");
    const url = URL.createObjectURL(blob);
    const audio = new Audio(url);
    audio.dataset.objectUrl = url;
    remoteTotiAudio = audio;
    audio.onended = finishRemoteAudio;
    audio.onerror = finishRemoteAudio;
    const playbackFinished = new Promise((resolve, reject) => {
      audio.addEventListener("ended", resolve, { once: true });
      audio.addEventListener("error", () => reject(new Error("انقطع تشغيل صوت نورهان.")), { once: true });
    });
    sayStatus("توتي بتتكلم بصوت نورهان.");
    await audio.play();
    await playbackFinished;
    return;
  }
  const mediaSource = new MediaSource();
  const url = URL.createObjectURL(mediaSource);
  const audio = new Audio();
  audio.preload = "auto";
  audio.src = url;
  audio.dataset.objectUrl = url;
  remoteTotiAudio = audio;
  audio.onended = finishRemoteAudio;
  audio.onerror = finishRemoteAudio;
  const playbackFinished = new Promise((resolve, reject) => {
    audio.addEventListener("ended", resolve, { once: true });
    audio.addEventListener("error", () => reject(new Error("انقطع تشغيل صوت نورهان.")), { once: true });
  });
  await new Promise((resolve, reject) => {
    mediaSource.addEventListener("sourceopen", resolve, { once: true });
    mediaSource.addEventListener("error", () => reject(new Error("تعذر فتح بث الصوت.")), { once: true });
  });
  const sourceBuffer = mediaSource.addSourceBuffer("audio/mpeg");
  const reader = response.body.getReader();
  let firstChunk = true;
  let receivedBytes = 0;
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      if (!value?.byteLength) continue;
      receivedBytes += value.byteLength;
      await new Promise((resolve, reject) => {
        const onUpdate = () => { cleanup(); resolve(); };
        const onError = () => { cleanup(); reject(new Error("تعذر تجهيز جزء من الصوت.")); };
        const cleanup = () => {
          sourceBuffer.removeEventListener("updateend", onUpdate);
          sourceBuffer.removeEventListener("error", onError);
        };
        sourceBuffer.addEventListener("updateend", onUpdate, { once: true });
        sourceBuffer.addEventListener("error", onError, { once: true });
        try { sourceBuffer.appendBuffer(value); }
        catch (error) { cleanup(); reject(error); }
      });
      if (firstChunk) {
        firstChunk = false;
        sayStatus("وصل أول جزء من صوت نورهان؛ جاري تشغيله واستقبال بقية الصوت…");
        // Do not block the reader on audio.play(): some mobile browsers resolve
        // this promise only after more media data is buffered. Keep appending
        // incoming chunks while playback is starting.
        const playback = audio.play();
        playback.catch(error => { playbackError = error; });
      }
    }
    if (!receivedBytes) throw new Error("وصل بث صوتي فارغ.");
    if (mediaSource.readyState === "open") mediaSource.endOfStream();
    if (playbackError) throw playbackError;
    // Keep the speech queue occupied until the current audio actually finishes playing.
    await playbackFinished;
  } catch (error) {
    try { await reader.cancel(); } catch (_) {}
    throw error;
  }
}

let remoteSpeechQueue = Promise.resolve();

// Serialize TTS requests so rapid replies cannot race the server-side in-flight guard.
function speak(text) {
  const message = String(text || "").trim();
  if (!message) return Promise.resolve();
  remoteSpeechQueue = remoteSpeechQueue
    .catch(() => {})
    .then(() => speakNow(message));
  return remoteSpeechQueue;
}

async function speakNow(text) {
  if (!text) return;
  speaking = true;
  stopListening();
  if ("speechSynthesis" in window) window.speechSynthesis.cancel();
  if (remoteTotiAbortController) { remoteTotiAbortController.abort(); remoteTotiAbortController = null; }
  if (remoteTotiAudio) {
    const previousAudio = remoteTotiAudio;
    remoteTotiAudio = null;
    previousAudio.pause();
    if (previousAudio.dataset.objectUrl) URL.revokeObjectURL(previousAudio.dataset.objectUrl);
  }
  try {
    sayStatus("توتي بتحضّر صوت نورهان…");
    const { data: { session }, error: sessionError } = await storeSupabase.auth.getSession();
    if (sessionError || !session?.access_token) throw new Error("انتهت جلسة المدير. سجّل الدخول مرة أخرى.");
    remoteTotiAbortController = new AbortController();
    const response = await fetch(`${SUPABASE_URL}/functions/v1/toti-voice`, {
      method: "POST",
      headers: {
        "Authorization": `Bearer ${session.access_token}`,
        "apikey": SUPABASE_PUBLISHABLE_KEY,
        "Content-Type": "application/json"
      },
      body: JSON.stringify({ text: String(text).slice(0, 1000), voice: "eg-f3" }),
      signal: AbortSignal.any([remoteTotiAbortController.signal, AbortSignal.timeout(35000)])
    });
    if (!response.ok) {
      let detail = "تعذر توليد صوت نورهان.";
      try {
        const payload = await response.clone().json();
        if (typeof payload?.error === "string") detail = payload.error;
      } catch (_) {}
      throw new Error(detail);
    }
    await playTotiAudioStream(response);
  } catch (error) {
    finishRemoteAudio();
    // Free device speech fallback: keep the preferred Shihab/Norhan voice first.
    if ("speechSynthesis" in window && "SpeechSynthesisUtterance" in window) {
      try {
        window.speechSynthesis.cancel();
        const utterance = new SpeechSynthesisUtterance(String(text));
        utterance.lang = "ar-EG";
        utterance.rate = 0.95;
        utterance.pitch = 1.05;
        utterance.onstart = () => sayStatus("نورهان غير متاحة مؤقتًا؛ توتي بتنطق الرد بصوت الجهاز المجاني.");
        utterance.onend = () => { speaking = false; };
        utterance.onerror = () => {
          speaking = false;
          sayStatus("تعذر تشغيل الصوت على الجهاز. تأكد من رفع صوت الوسائط.");
        };
        window.speechSynthesis.speak(utterance);
        return;
      } catch (_) {}
    }
    speaking = false;
    sayStatus((error?.message || "صوت نورهان غير متاح الآن.") + " فعّل صوت الوسائط في الهاتف؛ متصفحك لا يوفر صوتًا احتياطيًا.");
  }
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
  // أوقف الميكروفون فور وصول الرسالة، سواء جاءت من الصوت أو الكتابة.
  stopListening();
  busy = true; addMessage(question, true);
  const pending = document.createElement("div"); pending.className = "ai-message"; pending.textContent = "توتي بتفكر…"; messages?.append(pending);
  try {
    if (!await isAuthorizedAdmin()) throw new Error("الدخول لتوتي يتطلب إكمال PIN والتحقق بالبصمة من لوحة الإدارة.");
    const deliveryCommand = await window.primaryDeliveries?.handleCommand(question);
    if (deliveryCommand?.handled) {
      pending.remove();
      if (deliveryCommand.reply) { addMessage(deliveryCommand.reply); speak(deliveryCommand.reply); }
      return;
    }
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
  } finally {
    busy = false;
  }
}
function stopListening() {
  listening = false;
  if (micStart) micStart.hidden = false;
  if (micStop) micStop.hidden = true;
  try { recognition?.stop(); } catch (_) {}
  sayStatus("تم إيقاف الاستماع الصوتي.");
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
    if (typeof SR.available !== "function" || typeof SR.install !== "function") {
      sayStatus("هذا المتصفح لا يوفّر فحص وتجهيز حزمة التعرف العربي المحلي. لم نشغّل الميكروفون ولم نرسل صوتك لأي جهة.");
      return;
    }
    sayStatus("بنتأكد من توافر حزمة التعرف العربي المحلي قبل تشغيل الميكروفون…");
    let availability = await SR.available({ langs: ["ar-EG"], processLocally: true });
    if (availability === "downloadable") {
      sayStatus("حزمة العربية المحلية متاحة للتجهيز. جاري تجهيزها على الجهاز فقط؛ لن نرسل أي تسجيل صوتي.");
      const installed = await SR.install({ langs: ["ar-EG"] });
      if (!installed) {
        sayStatus("لم تكتمل حزمة التعرف العربي المحلي. لم نشغّل الميكروفون.");
        return;
      }
      availability = await SR.available({ langs: ["ar-EG"], processLocally: true });
    }
    if (availability !== "available") {
      sayStatus("حزمة التعرف الصوتي العربي المحلي غير متاحة على هذا الجهاز أو المتصفح. لم نشغّل الميكروفون ولم نرسل صوتك لأي جهة.");
      return;
    }
    const instance = new SR();
    if (!("processLocally" in instance)) {
      sayStatus("التعرف المحلي غير مدعوم في هذا المتصفح. لم نشغّل الميكروفون ولم نرسل صوتك لأي جهة.");
      return;
    }
    instance.lang = "ar-EG";
    instance.processLocally = true;
    instance.continuous = true;
    instance.interimResults = true;
    instance.onstart = () => {
      recognitionActive = true;
      sayStatus("توتي تستمع بالعربية محليًا على الجهاز؛ لا نرسل التسجيل الصوتي إلى أي خدمة خارجية.");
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
      if (event.error === "not-allowed" || event.error === "service-not-allowed" || event.error === "audio-capture" || event.error === "language-not-supported") {
        stopListening();
      }
      sayStatus(errors[event.error] || ("تعذر التعرف على الكلام: " + event.error));
    };
    instance.onend = () => {
      recognitionActive = false;
      // لا إعادة تشغيل تلقائية؛ يبدأ الاستماع فقط بزر التسجيل.
    };
    recognition = instance;
    listening = true;
    if (micStart) micStart.hidden = true;
    if (micStop) micStop.hidden = false;
    sayStatus("تم تشغيل التعرف العربي المحلي على الجهاز. يصل النص الناتج فقط إلى توتي؛ لا نرسل التسجيل الصوتي.");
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
  if (geminiConnectionStatus) geminiConnectionStatus.textContent = "جارٍ تشغيل توتي واختبار اتصال Gemini…";
  try {
    if (!await isAuthorizedAdmin()) throw new Error("يلزم إكمال PIN والتحقق بالبصمة أولًا.");

    // زر الاختبار هو نقطة تشغيل تجربة توتي: افتح نافذة المحادثة أولًا.
    panel?.classList.add("open");
    panel?.setAttribute("aria-hidden", "false");
    toggle?.setAttribute("aria-expanded", "true");

    // أوقف أي تسجيل سابق، ثم اعرض ترحيب توتي وشغّله بصوت نورهان.
    stopListening();
    const greeting = "أهلاً وسهلاً يا صالح، أنا توتي، مساعدتك في إدارة متجر سلاح التلميذ. جاهزة أساعدك.";
    addMessage(greeting);
    speak(greeting);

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
    addMessage("نتيجة اختبار Gemini: " + data.reply);
    // Speak the actual Gemini test reply through the approved Noorhan voice.
    await speak(data.reply);
  } catch (error) {
    const message = error?.message || "فشل اختبار الاتصال.";
    if (geminiConnectionStatus) geminiConnectionStatus.textContent = message;
    addMessage("تعذر إكمال اختبار Gemini: " + message);
  } finally {
    geminiTestButton.disabled = false;
  }
});
