(() => {
  "use strict";

  const host = document.getElementById("aiAdmin");
  if (!host || document.getElementById("totiVoicePanel")) return;

  const panel = document.createElement("section");
  panel.className = "panel";
  panel.id = "totiVoicePanel";
  panel.innerHTML = [
    "<h2>توتي – المساعدة الصوتية الذكية</h2>",
    "<p class='muted'>اكتب لتوتي أو استخدم ميكروفون Gboard. ويمكنك تفعيل الإرسال التلقائي لإرسال النص بعد توقف الإملاء واستقراره لمدة 2.5 ثانية.</p>",
    "<div class='admin-actions'><button class='btn primary' id='totiStart' type='button'>بدء توتي</button><button class='btn secondary' id='totiStop' type='button' disabled>إنهاء جلسة توتي</button></div>",
    "<p id='totiVoiceStatus' class='muted' role='status' aria-live='polite'>توتي متوقفة. لن يُطلب إذن الميكروفون من الصفحة.</p>",
    "<div id='totiComposer' hidden>",
    "<label for='totiInput'>رسالتك إلى توتي</label>",
    "<textarea id='totiInput' rows='3' style='width:100%;margin-top:8px' placeholder='اكتب رسالتك، أو افتح ميكروفون Gboard وامْلِ كلامك هنا.'></textarea>",
    "<div class='admin-actions' style='margin-top:10px'><button class='btn primary' id='totiSend' type='button'>إرسال إلى توتي</button><label class='muted' style='display:flex;align-items:center;gap:7px'><input id='totiAutoSend' type='checkbox'> إرسال تلقائي بعد توقف الإملاء (2.5 ثانية)</label></div>",
    "</div>",
    "<label for='totiReply' style='display:block;margin-top:12px'>رد توتي</label>",
    "<textarea id='totiReply' rows='4' readonly style='width:100%;margin-top:8px' placeholder='سيظهر رد توتي هنا.'></textarea>",
    "<small class='muted'>طريقة الصوت: Gboard يحوّل كلامك إلى نص داخل الخانة؛ لا تستخدم الصفحة واجهة تسجيل أو تعرّف صوتي مستقلة. عند تفعيل الإرسال التلقائي، يُرسل النص بعد استقراره 2.5 ثانية من آخر تعديل؛ وقد يرسل النص المكتوب يدويًا أيضًا. يمكنك إيقافه في أي وقت. يُرسل النص فقط إلى Gemini عبر وظيفة Supabase المؤمّنة. لا ترسل بيانات العملاء أو أرقام هواتفهم أو كلمات المرور أو رموز PIN أو مفاتيح API. توتي في هذه المرحلة للمحادثة والإرشاد فقط، ولا تقرأ الطلبات أو تعدّل بيانات المتجر أو تنفذ عمليات.</small>"
  ].join("");
  host.insertAdjacentElement("afterend", panel);

  const startButton = panel.querySelector("#totiStart");
  const stopButton = panel.querySelector("#totiStop");
  const sendButton = panel.querySelector("#totiSend");
  const status = panel.querySelector("#totiVoiceStatus");
  const composer = panel.querySelector("#totiComposer");
  const input = panel.querySelector("#totiInput");
  const replyBox = panel.querySelector("#totiReply");
  const autoSendToggle = panel.querySelector("#totiAutoSend");
  const CHAT_URL = "https://ysqmjfwddmztwtpwfnma.supabase.co/functions/v1/toti-chat";

  let supabase = null;
  let active = false;
  let processing = false;
  let autoSendTimer = null;
  let pendingAutoText = "";

  function setStatus(message) {
    status.textContent = message;
  }

  function speak(text) {
    if (!("speechSynthesis" in window) || !("SpeechSynthesisUtterance" in window)) {
      setStatus("وصل رد توتي مكتوبًا. تحويل النص إلى صوت غير متاح في هذا المتصفح.");
      return;
    }

    window.speechSynthesis.cancel();
    const utterance = new SpeechSynthesisUtterance(text);
    utterance.lang = "ar-EG";
    utterance.rate = 0.96;
    utterance.pitch = 1.05;

    const voices = window.speechSynthesis.getVoices();
    const arabicVoice = voices.find(voice => /^ar[-_]EG$/i.test(voice.lang))
      || voices.find(voice => /^ar([-_]|$)/i.test(voice.lang));
    if (arabicVoice) utterance.voice = arabicVoice;

    utterance.onstart = () => setStatus("توتي بتقرأ ردها بصوتها…");
    utterance.onend = () => {
      if (active && !processing) setStatus("توتي جاهزة لرسالتك التالية. استخدم ميكروفون Gboard أو اكتب.");
    };
    utterance.onerror = () => {
      if (active) setStatus("رد توتي مكتوب وجاهز للقراءة، لكن تعذّر تشغيل الصوت.");
    };
    window.speechSynthesis.speak(utterance);
  }

  async function authenticateAdmin() {
    const module = await import("./store-api.js");
    supabase = module.storeSupabase;
    window.__SELAH_SUPABASE_PUBLISHABLE_KEY__ = module.SUPABASE_PUBLISHABLE_KEY;
    if (!supabase) throw new Error("تعذر تهيئة اتصال الإدارة الآمن. أعد تحميل الصفحة.");

    const sessionResult = await supabase.auth.getSession();
    const session = sessionResult.data && sessionResult.data.session;
    if (sessionResult.error || !session || !session.access_token) {
      throw new Error("جلسة المدير غير موجودة. سجّل الدخول إلى لوحة الإدارة أولًا.");
    }

    const adminResult = await supabase.rpc("is_store_admin");
    if (adminResult.error || adminResult.data !== true) {
      throw new Error("هذا الحساب غير مخوّل لاستخدام توتي.");
    }
  }

  async function askToti(message) {
    const sessionResult = await supabase.auth.getSession();
    const session = sessionResult.data && sessionResult.data.session;
    if (sessionResult.error || !session || !session.access_token) {
      throw new Error("انتهت جلسة المدير. سجّل الدخول مرة أخرى.");
    }

    const response = await fetch(CHAT_URL, {
      method: "POST",
      cache: "no-store",
      headers: {
        "Content-Type": "application/json",
        "Authorization": "Bearer " + session.access_token,
        "apikey": window.__SELAH_SUPABASE_PUBLISHABLE_KEY__
      },
      body: JSON.stringify({ message })
    });

    const result = await response.json().catch(() => ({}));
    if (!response.ok) {
      throw new Error(result.error || ("تعذر الاتصال بتوتي (HTTP " + response.status + ")."));
    }
    if (typeof result.reply !== "string" || !result.reply.trim()) {
      throw new Error("وصل رد غير مكتمل من توتي. حاول مرة أخرى.");
    }
    return result.reply.trim();
  }

  function clearAutoSendTimer() {
    if (autoSendTimer !== null) window.clearTimeout(autoSendTimer);
    autoSendTimer = null;
    pendingAutoText = "";
  }

  function scheduleAutoSend() {
    clearAutoSendTimer();
    if (!active || processing || !autoSendToggle.checked) return;
    const candidate = input.value.trim();
    if (!candidate) return;
    pendingAutoText = candidate;
    setStatus("الإرسال التلقائي مفعّل. سيتم إرسال النص إذا ظل دون تغيير لمدة 2.5 ثانية…");
    autoSendTimer = window.setTimeout(() => {
      autoSendTimer = null;
      const stableText = input.value.trim();
      if (active && autoSendToggle.checked && !processing && stableText && stableText === pendingAutoText) {
        sendMessage("auto");
      }
      pendingAutoText = "";
    }, 2500);
  }

  async function sendMessage(source) {
    if (!active || processing) return;
    clearAutoSendTimer();
    const message = input.value.trim();
    if (!message) {
      setStatus("اكتب رسالتك أو أمْلِها باستخدام ميكروفون Gboard أولًا.");
      input.focus();
      return;
    }

    processing = true;
    sendButton.disabled = true;
    startButton.disabled = true;
    setStatus(source === "auto" ? "تم إرسال الإملاء تلقائيًا. توتي بتفكر في الرد…" : "وصلت رسالتك. توتي بتفكر في الرد…");

    try {
      const reply = await askToti(message);
      if (!active) return;
      replyBox.value = reply;
      input.value = "";
      speak(reply);
    } catch (error) {
      if (!active) return;
      const messageText = error && error.message ? error.message : "حدث خطأ غير متوقع.";
      replyBox.value = messageText;
      setStatus(messageText);
    } finally {
      processing = false;
      sendButton.disabled = !active;
      startButton.disabled = active;
    }
  }

  function stop() {
    active = false;
    clearAutoSendTimer();
    if ("speechSynthesis" in window) window.speechSynthesis.cancel();
    composer.hidden = true;
    startButton.disabled = false;
    stopButton.disabled = true;
    sendButton.disabled = true;
    setStatus("انتهت جلسة توتي. لم يعد هناك استماع من الصفحة.");
  }

  startButton.addEventListener("click", async () => {
    if (active) return;
    startButton.disabled = true;
    setStatus("جارٍ التحقق من صلاحية المدير…");
    try {
      await authenticateAdmin();
      active = true;
      composer.hidden = false;
      stopButton.disabled = false;
      sendButton.disabled = false;
      replyBox.value = "";
      setStatus("توتي جاهزة. استخدم ميكروفون Gboard. ويمكنك تفعيل الإرسال التلقائي من المربع أسفل خانة الرسالة.");
      input.focus();
    } catch (error) {
      startButton.disabled = false;
      setStatus(error && error.message ? error.message : "تعذر التحقق من صلاحية المدير.");
    }
  });

  sendButton.addEventListener("click", () => sendMessage("manual"));
  autoSendToggle.addEventListener("change", () => {
    clearAutoSendTimer();
    if (autoSendToggle.checked) scheduleAutoSend();
    else if (active) setStatus("تم إيقاف الإرسال التلقائي. يمكنك الإرسال يدويًا.");
  });
  input.addEventListener("input", scheduleAutoSend);
  input.addEventListener("keydown", event => {
    if (event.key === "Enter" && !event.shiftKey) {
      event.preventDefault();
      sendMessage("manual");
    }
  });
  stopButton.addEventListener("click", stop);
  window.addEventListener("pagehide", () => {
    active = false;
    if ("speechSynthesis" in window) window.speechSynthesis.cancel();
  }, { once: true });
})();
