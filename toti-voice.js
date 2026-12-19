(() => {
  "use strict";

  const adminMain = document.getElementById("adminMain");
  const host = document.getElementById("aiAdmin");
  if (!adminMain || !host || document.getElementById("totiVoicePanel")) return;

  const panel = document.createElement("section");
  panel.className = "panel";
  panel.id = "totiVoicePanel";
  panel.innerHTML = `
    <h2>توتي – المحادثة الصوتية</h2>
    <p class="muted">تجربة الصوت العربي: تتكلم توتي ثم تستمع لردك، وتكرر ذلك حتى توقفها.</p>
    <div class="admin-actions">
      <button class="btn primary" id="totiStart" type="button">ابدأ المحادثة</button>
      <button class="btn secondary" id="totiStop" type="button" disabled>إيقاف الاستماع</button>
    </div>
    <p id="totiVoiceStatus" class="muted" role="status" aria-live="polite">توتي متوقفة. لن يعمل الميكروفون قبل الضغط على «ابدأ المحادثة».</p>
    <label for="totiTranscript">آخر كلام سمعته توتي</label>
    <textarea id="totiTranscript" rows="3" readonly style="width:100%;margin-top:8px" placeholder="سيظهر الكلام العربي هنا بعد التعرف عليه."></textarea>
    <small class="muted">تنبيه خصوصية: هذه مرحلة اختبار صوت فقط ولا ترسل الكلام إلى Gemini. لكن واجهة التعرف على الكلام في المتصفح قد تستخدم خدمة النظام أو مزودًا خارجيًا؛ لا تختبر ببيانات عملاء أو كلمات مرور. لم يتم ربط تنفيذ أوامر المتجر بعد.</small>
  `;
  host.insertAdjacentElement("afterend", panel);

  const startButton = panel.querySelector("#totiStart");
  const stopButton = panel.querySelector("#totiStop");
  const status = panel.querySelector("#totiVoiceStatus");
  const transcriptBox = panel.querySelector("#totiTranscript");

  const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
  let recognition = null;
  let active = false;
  let speaking = false;
  let restartAfterSpeech = false;

  function setStatus(message) {
    status.textContent = message;
  }

  function speak(text, resumeListening = true) {
    if (!("speechSynthesis" in window) || !("SpeechSynthesisUtterance" in window)) {
      setStatus("تحويل النص إلى كلام غير متاح في هذا المتصفح.");
      if (resumeListening) startRecognition();
      return;
    }
    window.speechSynthesis.cancel();
    speaking = true;
    restartAfterSpeech = resumeListening;
    const utterance = new SpeechSynthesisUtterance(text);
    utterance.lang = "ar-EG";
    utterance.rate = 0.96;
    utterance.pitch = 1.05;
    const voices = window.speechSynthesis.getVoices();
    const arabicVoice = voices.find(voice => /^ar([-_]|$)/i.test(voice.lang));
    if (arabicVoice) utterance.voice = arabicVoice;
    utterance.onend = () => {
      speaking = false;
      if (active && restartAfterSpeech) startRecognition();
    };
    utterance.onerror = () => {
      speaking = false;
      if (active && restartAfterSpeech) startRecognition();
    };
    window.speechSynthesis.speak(utterance);
  }

  function startRecognition() {
    if (!active || speaking || !recognition) return;
    try {
      recognition.start();
      setStatus("توتي بتسمعك الآن… اتكلم بالعربية.");
    } catch (error) {
      if (error && error.name !== "InvalidStateError") {
        setStatus("تعذر تشغيل الميكروفون: " + (error.message || "تحقق من إذن الميكروفون."));
      }
    }
  }

  function stop() {
    active = false;
    speaking = false;
    restartAfterSpeech = false;
    if (recognition) {
      try { recognition.stop(); } catch (_) {}
    }
    if ("speechSynthesis" in window) window.speechSynthesis.cancel();
    startButton.disabled = false;
    stopButton.disabled = true;
    setStatus("توتي متوقفة. الميكروفون غير نشط.");
  }

  if (!SpeechRecognition) {
    startButton.disabled = true;
    setStatus("المتصفح لا يوفّر واجهة التعرف على الكلام. لم يتم تشغيل الميكروفون.");
  } else {
    recognition = new SpeechRecognition();
    recognition.lang = "ar-EG";
    recognition.continuous = false;
    recognition.interimResults = false;
    recognition.maxAlternatives = 1;

    recognition.onresult = event => {
      const result = event.results && event.results[event.results.length - 1];
      const phrase = result && result[0] ? result[0].transcript.trim() : "";
      if (!phrase) return;
      transcriptBox.value = phrase;
      try { recognition.stop(); } catch (_) {}
      speak("سمعتك. ظهر كلامك في شاشة الاختبار. أنا جاهزة أسمعك مرة تانية.", true);
    };

    recognition.onerror = event => {
      if (!active) return;
      const messages = {
        "not-allowed": "إذن الميكروفون مرفوض. اسمح للمتصفح باستخدام الميكروفون ثم حاول مجددًا.",
        "service-not-allowed": "خدمة التعرف على الكلام غير متاحة لهذا الموقع.",
        "language-not-supported": "حزمة التعرف على العربية غير متاحة في محرك المتصفح.",
        "audio-capture": "لم يتم العثور على ميكروفون متاح."
      };
      setStatus(messages[event.error] || ("تعذر التعرف على الكلام: " + event.error));
    };

    recognition.onend = () => {
      if (active && !speaking) {
        window.setTimeout(() => {
          if (active && !speaking) startRecognition();
        }, 250);
      }
    };
  }

  startButton.addEventListener("click", () => {
    if (!recognition) return;
    active = true;
    startButton.disabled = true;
    stopButton.disabled = false;
    transcriptBox.value = "";
    speak("أهلًا، أنا توتي. اتفضل، أنا سامعاك.", true);
  });

  stopButton.addEventListener("click", stop);
  window.addEventListener("pagehide", stop, { once: true });
})();
