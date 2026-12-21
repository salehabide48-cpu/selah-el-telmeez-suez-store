(() => {
  "use strict";

  const host = document.getElementById("aiAdmin");
  if (!host || document.getElementById("totiVoicePanel")) return;

  const panel = document.createElement("section");
  panel.className = "panel";
  panel.id = "totiVoicePanel";
  panel.innerHTML = [
    "<h2>توتي – المساعدة الصوتية الذكية</h2>",
    "<p class='muted'>اكتب لتوتي أو اضغط على ميكروفون لوحة مفاتيح Google (Gboard) لإملاء رسالتك بالعربية، ثم راجع النص واضغط إرسال.</p>",
    "<div class='admin-actions'><button class='btn primary' id='totiStart' type='button'>بدء توتي</button><button class='btn secondary' id='totiStop' type='button' disabled>إنهاء جلسة توتي</button></div>",
    "<p id='totiVoiceStatus' class='muted' role='status' aria-live='polite'>توتي متوقفة. لن يُطلب إذن الميكروفون من الصفحة.</p>",
    "<div id='totiComposer' hidden>",
    "<label for='totiInput'>رسالتك إلى توتي</label>",
    "<textarea id='totiInput' rows='3' style='width:100%;margin-top:8px' placeholder='اكتب رسالتك، أو افتح ميكروفون Gboard وامْلِ كلامك هنا.'></textarea>",
    "<div class='admin-actions' style='margin-top:10px'><button class='btn primary' id='totiSend' type='button'>إرسال إلى توتي</button></div>",
    "</div>",
    "<label for='totiReply' style='display:block;margin-top:12px'>رد توتي</label>",
    "<textarea id='totiReply' rows='4' readonly style='width:100%;margin-top:8px' placeholder='سيظهر رد توتي هنا.'></textarea>",
    "<small class='muted'>طريقة الصوت: Gboard يحوّل كلامك إلى نص داخل الخانة؛ لا تستخدم الصفحة واجهة تسجيل أو تعرّف صوتي مستقلة. بعد الضغط على إرسال، يُرسل النص فقط إلى Gemini عبر وظيفة Supabase المؤمّنة. لا ترسل بيانات العملاء أو أرقام هواتفهم أو كلمات المرور أو رموز PIN أو مفاتيح API. توتي في هذه المرحلة للمحادثة والإرشاد فقط، ولا تقرأ الطلبات أو تعدّل بيانات المتجر أو تنفذ عمليات.</small>"
  ].join("");
  host.insertAdjacentElement("afterend", panel);

  const startButton = panel.querySelector("#totiStart");
  const stopButton = panel.querySelector("#totiStop");
  const sendButton = panel.querySelector("#totiSend");
  const status = panel.querySelector("#totiVoiceStatus");
  const composer = panel.querySelector("#totiComposer");
  const input = panel.querySelector("#totiInput");
  const replyBox = panel.querySelector("#totiReply");
  const CHAT_URL = "https://ysqmjfwddmztwtpwfnma.supabase.co/functions/v1/toti-chat";

  let supabase = null;
  let active = false;
  let processing = false;

  function setStatus(message) {
    status.textContent = message;
  }

  function speak(text) {
    return new Promise(resolve => {
      if (!("speechSynthesis" in window) || !("SpeechSynthesisUtterance" in window)) {
        setStatus("وصل رد توتي مكتوبًا، لكن ميزة قراءة النص بصوت غير متاحة في هذا المتصفح.");
        resolve(false);
        return;
      }

      const synth = window.speechSynthesis;
      synth.cancel();
      const utterance = new SpeechSynthesisUtterance(text);
      utterance.lang = "ar-EG";
      utterance.rate = 0.94;
      utterance.pitch = 1.02;
      utterance.volume = 1;

      const voices = synth.getVoices();
      const arabicVoice = voices.find(voice => /^ar[-_]EG$/i.test(voice.lang))
        || voices.find(voice => /^ar([-_]|$)/i.test(voice.lang));
      if (arabicVoice) utterance.voice = arabicVoice;

      let settled = false;
      const finish = ok => {
        if (settled) return;
        settled = true;
        resolve(ok);
      };

      utterance.onstart = () => {
        if (active) setStatus("توتي بتتكلم الآن… انتظر حتى تنتهي قبل إرسال رسالة جديدة.");
      };
      utterance.onend = () => {
        if (active) setStatus("انتهى رد توتي. استخدم ميكروفون Gboard لإملاء رسالتك التالية أو اكتبها.");
        finish(true);
      };
      utterance.onerror = event => {
        if (active) setStatus("تعذّر تشغيل الرد الصوتي (" + (event.error || "خطأ صوت") + "). الرد ما زال ظاهرًا مكتوبًا.");
        finish(false);
      };

      try {
        synth.speak(utterance);
        // بعض متصفحات Android قد تترك قائمة النطق معلّقة؛ لا نُبقي واجهة توتي في حالة انتظار إلى الأبد.
        window.setTimeout(() => {
          if (!settled && synth.speaking) return;
          if (!settled) {
            if (active) setStatus("لم يبدأ نطق الرد. جرّب رفع صوت الوسائط أو إعادة فتح جلسة توتي.");
            finish(false);
          }
        }, 12000);
      } catch (error) {
        if (active) setStatus("تعذّر بدء الصوت. الرد متاح مكتوبًا.");
        finish(false);
      }
    });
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

  async function sendMessage() {
    if (!active || processing) return;
    const message = input.value.trim();
    if (!message) {
      setStatus("اكتب رسالتك أو أمْلِها باستخدام ميكروفون Gboard أولًا.");
      input.focus();
      return;
    }

    processing = true;
    sendButton.disabled = true;
    startButton.disabled = true;
    setStatus("وصلت رسالتك. توتي بتفكر في الرد…");

    try {
      const reply = await askToti(message);
      if (!active) return;
      replyBox.value = reply;
      input.value = "";
      await speak(reply);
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
      setStatus("توتي جاهزة. اضغط ميكروفون Gboard داخل خانة الرسالة، ثم اضغط إرسال.");
      input.focus();
    } catch (error) {
      startButton.disabled = false;
      setStatus(error && error.message ? error.message : "تعذر التحقق من صلاحية المدير.");
    }
  });

  sendButton.addEventListener("click", sendMessage);
  input.addEventListener("keydown", event => {
    if (event.key === "Enter" && !event.shiftKey) {
      event.preventDefault();
      sendMessage();
    }
  });
  stopButton.addEventListener("click", stop);
  window.addEventListener("pagehide", () => {
    active = false;
    if ("speechSynthesis" in window) window.speechSynthesis.cancel();
  }, { once: true });
})();
