import { storeSupabase, SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY } from "./store-api.js?v=20261223-toti-audio-interrupt-v4";
import { buildStorePeriodReport, filterLowStockBooks, stockThresholdFor } from "./toti-reporting.mjs";
import { parseTotiInvoiceRequest, resolveTotiInvoiceItems, formatTotiInvoiceDraft } from "./toti-invoice-draft.mjs";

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
const CHAT_TIMEOUT_MS = 35000;

async function requestTotiChat(message) {
  const { data: { session }, error: sessionError } = await storeSupabase.auth.getSession();
  if (sessionError || !session?.access_token) {
    throw new Error("انتهت جلسة المدير. سجّل الدخول مرة أخرى.");
  }

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), CHAT_TIMEOUT_MS);
  try {
    const response = await fetch(`${SUPABASE_URL}/functions/v1/toti-chat`, {
      method: "POST",
      headers: {
        "Authorization": `Bearer ${session.access_token}`,
        "apikey": SUPABASE_PUBLISHABLE_KEY,
        "Content-Type": "application/json"
      },
      body: JSON.stringify({ message }),
      signal: controller.signal
    });
    const payload = await response.json().catch(() => ({}));
    if (!response.ok) {
      throw new Error(typeof payload?.error === "string"
        ? payload.error
        : "تعذر الحصول على رد من توتي (HTTP " + response.status + ").");
    }
    if (!payload?.reply || typeof payload.reply !== "string") {
      throw new Error(payload?.error || "لم يصل رد نصي من توتي.");
    }
    return payload;
  } catch (error) {
    if (controller.signal.aborted) {
      throw new Error("توتي لم تُكمل الرد خلال 35 ثانية. أوقفت الانتظار؛ جرّب سؤالًا أقصر أو أعد المحاولة.");
    }
    throw error;
  } finally {
    clearTimeout(timeoutId);
  }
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
const TOTI_VOICE = "ar-SY-AmanyNeural";
const VOICE_STATUS_IDLE = "صوت توتي: أماني السورية.";
const amanyVoiceButton = $("#aiAssistantVoiceAmany");
amanyVoiceButton?.setAttribute("aria-pressed", "true");
sayStatus(VOICE_STATUS_IDLE);
let remoteTotiAudioSource = null;
let remoteTotiAudioContext = null;
let remoteTotiAudioElement = null;
let remoteTotiAudioObjectUrl = null;
let totiAudioUnlockPromise = null;
let remoteTotiAbortController = null;
let speechGeneration = 0;

// Prime Web Audio synchronously from a real user tap. The report itself is
// loaded asynchronously, so waiting until its data arrives can lose autoplay
// permission on Android Chrome.
function prepareTotiAudioPlayback() {
  const AudioContextClass = window.AudioContext || window.webkitAudioContext;
  if (!AudioContextClass) return;
  try {
    if (!remoteTotiAudioContext) remoteTotiAudioContext = new AudioContextClass();
    if (remoteTotiAudioContext.state === "suspended") {
      totiAudioUnlockPromise = remoteTotiAudioContext.resume();
      totiAudioUnlockPromise.catch(() => {});
    } else {
      totiAudioUnlockPromise = Promise.resolve();
    }
  } catch (error) {
    totiAudioUnlockPromise = Promise.reject(error);
    totiAudioUnlockPromise.catch(() => {});
  }
}
window.addEventListener("toti:prepare-speech", prepareTotiAudioPlayback);

function releaseTotiAudioElement(audio, objectUrl) {
  if (remoteTotiAudioElement === audio) remoteTotiAudioElement = null;
  if (remoteTotiAudioObjectUrl === objectUrl) remoteTotiAudioObjectUrl = null;
  try { audio.pause(); } catch (_) {}
  try { audio.removeAttribute("src"); audio.load(); } catch (_) {}
  if (objectUrl) URL.revokeObjectURL(objectUrl);
}

function stopTotiSpeech() {
  // Invalidate every pending fetch/decode/play continuation before stopping media.
  speechGeneration += 1;
  if (remoteTotiAbortController) {
    remoteTotiAbortController.abort();
    remoteTotiAbortController = null;
  }
  const source = remoteTotiAudioSource;
  remoteTotiAudioSource = null;
  if (source) {
    source.onended = null;
    try { source.stop(); } catch (_) {}
    try { source.disconnect(); } catch (_) {}
  }
  if (remoteTotiAudioElement) {
    const audio = remoteTotiAudioElement;
    const objectUrl = remoteTotiAudioObjectUrl;
    releaseTotiAudioElement(audio, objectUrl);
  }
  speaking = false;
}

async function playDecodedTotiAudio(blob, generation) {
  const AudioContextClass = window.AudioContext || window.webkitAudioContext;
  if (!AudioContextClass) throw new Error("المتصفح لا يدعم تشغيل الصوت المطلوب.");
  if (!remoteTotiAudioContext) remoteTotiAudioContext = new AudioContextClass();
  if (remoteTotiAudioContext.state !== "running") {
    if (totiAudioUnlockPromise) await totiAudioUnlockPromise;
    if (remoteTotiAudioContext.state !== "running") {
      throw new Error("المتصفح منع تشغيل الصوت. اضغط زر الترحيب مرة واحدة لتفعيل الصوت.");
    }
  }
  if (!blob.size) throw new Error("لم يصل ملف صوت توتي كاملًا.");
  const audioBuffer = await remoteTotiAudioContext.decodeAudioData(await blob.arrayBuffer());
  if (generation !== speechGeneration) return;
  const source = remoteTotiAudioContext.createBufferSource();
  source.buffer = audioBuffer;
  source.connect(remoteTotiAudioContext.destination);
  remoteTotiAudioSource = source;
  source.onended = () => {
    if (remoteTotiAudioSource === source) remoteTotiAudioSource = null;
    try { source.disconnect(); } catch (_) {}
    if (generation === speechGeneration) speaking = false;
  };
  sayStatus("توتي بتتكلم بصوت أماني السورية… اضغط التسجيل لمقاطعتها والتحدث.");
  source.start();
}

function waitForSourceBufferIdle(sourceBuffer) {
  if (!sourceBuffer.updating) return Promise.resolve();
  return new Promise((resolve, reject) => {
    sourceBuffer.addEventListener("updateend", resolve, { once: true });
    sourceBuffer.addEventListener("error", () => reject(new Error("تعذر تجهيز جزء من صوت أماني.")), { once: true });
  });
}

async function appendTotiAudioChunk(sourceBuffer, chunk) {
  await waitForSourceBufferIdle(sourceBuffer);
  await new Promise((resolve, reject) => {
    sourceBuffer.addEventListener("updateend", resolve, { once: true });
    sourceBuffer.addEventListener("error", () => reject(new Error("تعذر استقبال تدفق صوت أماني.")), { once: true });
    try { sourceBuffer.appendBuffer(chunk); }
    catch (error) { reject(error); }
  });
}

async function playTotiAudioStream(response, generation) {
  sayStatus("توتي استلمت الرد. جاري بدء صوت أماني…");
  const supportsMpegStreaming = window.MediaSource
    && typeof window.MediaSource.isTypeSupported === "function"
    && window.MediaSource.isTypeSupported("audio/mpeg")
    && response.body
    && typeof response.body.getReader === "function";

  if (supportsMpegStreaming) {
    const chunks = [];
    let reader = null;
    let mediaSource = null;
    let audio = null;
    let objectUrl = null;
    try {
      mediaSource = new MediaSource();
      audio = new Audio();
      audio.preload = "auto";
      audio.playsInline = true;
      objectUrl = URL.createObjectURL(mediaSource);
      remoteTotiAudioElement = audio;
      remoteTotiAudioObjectUrl = objectUrl;
      audio.src = objectUrl;
      await new Promise((resolve, reject) => {
        if (mediaSource.readyState === "open") return resolve();
        mediaSource.addEventListener("sourceopen", resolve, { once: true });
        mediaSource.addEventListener("error", () => reject(new Error("تعذر فتح تدفق صوت أماني.")), { once: true });
      });
      const sourceBuffer = mediaSource.addSourceBuffer("audio/mpeg");
      reader = response.body.getReader();
      let playbackStarted = false;
      let playbackError = null;
      let playPromise = null;
      audio.addEventListener("ended", () => {
        releaseTotiAudioElement(audio, objectUrl);
        if (generation === speechGeneration) speaking = false;
      }, { once: true });
      audio.addEventListener("error", () => {
        releaseTotiAudioElement(audio, objectUrl);
        if (generation === speechGeneration) speaking = false;
      }, { once: true });

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (generation !== speechGeneration) {
          await reader.cancel().catch(() => {});
          return;
        }
        chunks.push(value);
        await appendTotiAudioChunk(sourceBuffer, value);
        if (!playPromise) {
          sayStatus("وصل أول جزء من صوت أماني؛ ببدأ التشغيل الآن…");
          playPromise = audio.play().then(() => {
            playbackStarted = true;
            sayStatus("توتي بتتكلم بصوت أماني السورية… اضغط التسجيل لمقاطعتها والتحدث.");
          }).catch(error => { playbackError = error; });
        }
      }
      await waitForSourceBufferIdle(sourceBuffer);
      if (mediaSource.readyState === "open") mediaSource.endOfStream();
      if (playPromise) await playPromise;
      if (playbackStarted && generation === speechGeneration) return;
      throw playbackError || new Error("لم يبدأ تشغيل تدفق صوت أماني.");
    } catch (streamError) {
      if (reader) {
        try {
          while (true) {
            const { done, value } = await reader.read();
            if (done) break;
            chunks.push(value);
          }
        } catch (_) {}
      }
      if (audio && objectUrl) releaseTotiAudioElement(audio, objectUrl);
      if (generation !== speechGeneration) return;
      if (chunks.length) {
        sayStatus("أكمل تجهيز الصوت بالطريقة الاحتياطية…");
        return playDecodedTotiAudio(new Blob(chunks, { type: "audio/mpeg" }), generation);
      }
      throw streamError;
    }
  }

  const blob = await response.blob();
  if (generation !== speechGeneration) return;
  sayStatus("جاري تشغيل صوت أماني…");
  await playDecodedTotiAudio(blob, generation);
}

// A page or installed PWA may stay open across the UTC quota rollover.
// Re-check the persisted block on every speech attempt so a stale in-memory
// block cannot mute Toti until the manager manually reloads the app.
function refreshVoiceQuotaBlock() {
  if (!voiceQuotaBlock) return false;
  if (voiceQuotaBlock.period === utcVoicePeriod(voiceQuotaBlock.scope)) return true;
  voiceQuotaBlock = null;
  try { localStorage.removeItem(VOICE_QUOTA_STORAGE_KEY); } catch (_) {}
  return false;
}

async function speak(text) {
  if (!text) return;
  // Gemini Free Tier content may be used to improve Google's products.
  // Never send teacher/customer identifiers, debt/invoice/complaint details, or phone numbers to TTS.
  const privateSpeech = /(مدرس|مدرسة|مدرسين|مديون|فاتورة|عميل|شكوى|تليفون|هاتف|رقم|حساب)/i.test(String(text))
    || /[0-9٠-٩]{5,}/.test(String(text));
  if (privateSpeech) {
    sayStatus("توتي تعرض التفاصيل على الشاشة فقط حفاظًا على خصوصية البيانات.");
    return;
  }
  // Edge TTS Amany is independent of the former Gemini/Shihab quota block.
  stopTotiSpeech();
  const generation = speechGeneration;
  const controller = new AbortController();
  remoteTotiAbortController = controller;
  speaking = true;
  stopListening();
  try {
    sayStatus("توتي بتحضّر صوت أماني السورية…");
    const { data: { session }, error: sessionError } = await storeSupabase.auth.getSession();
    if (generation !== speechGeneration) return;
    if (sessionError || !session?.access_token) throw new Error("انتهت جلسة المدير. سجّل الدخول مرة أخرى.");
    const response = await fetch("https://toti-edge-tts-test-production.up.railway.app/tts", {
      method: "POST",
      headers: {
        "Authorization": `Bearer ${session.access_token}`,
        "apikey": SUPABASE_PUBLISHABLE_KEY,
        "Content-Type": "application/json"
      },
      body: JSON.stringify({ text: String(text).slice(0, 1000) }),
      signal: AbortSignal.any([controller.signal, AbortSignal.timeout(45000)])
    });
    if (generation !== speechGeneration) return;
    if (!response.ok) {
      const payload = await response.clone().json().catch(() => ({}));
      const detail = typeof payload?.error === "string"
        ? payload.error
        : response.status === 429
          ? "خدمة صوت أماني مشغولة مؤقتًا. سأحاول مرة أخرى عند طلبك."
          : "تعذر توليد صوت توتي من أماني.";
      throw new Error(detail);
    }
    await playTotiAudioStream(response, generation);
  } catch (error) {
    if (generation !== speechGeneration || error?.name === "AbortError") return;
    speaking = false;
    const detail = error?.name === "TimeoutError"
      ? "استغرق تجهيز صوت أماني وقتًا أطول من المتوقع؛ حاول مرة أخرى."
      : (error?.message || "تعذر تشغيل صوت توتي من أماني.");
    sayStatus(detail + " لم يتم تشغيل أي صوت بديل.");
  } finally {
    if (remoteTotiAbortController === controller) remoteTotiAbortController = null;
  }
}
window.addEventListener("toti:speak", event => {
  const text = typeof event.detail?.text === "string" ? event.detail.text.trim() : "";
  if (text) speak(text);
});

window.addEventListener("toti:cash-reminder", event => {
  const detail=event.detail||{};
  const orders=Array.isArray(detail.orders)?detail.orders:[];
  const message=orders.length
    ? `تنبيه: عندك ${detail.count||orders.length} طلب نقدي تم تسليمه ولم يُسجل قبضه في درج الخزينة. ${orders.join("؛ ")}. راجع هل استلمت المبالغ فعلًا، ولا تسجل أي مبلغ إلا بعد تأكيدك.`
    : "تنبيه: توجد طلبات نقدية تم تسليمها وتحتاج مراجعة تسجيل المقبوض في درج الخزينة.";
  addMessage(message);
  toggle?.classList.add("has-alert");
  toggle?.setAttribute("aria-label","توتي — توجد معاملات نقدية تحتاج مراجعة");
  speak("تنبيه إداري: توجد طلبات نقدية مسلّمة تحتاج مراجعة درج الخزينة.");
});

window.addEventListener("toti:survey-complaint", event => {
  const c = event.detail || {};
  const message = `تنبيه: وصلت شكوى جديدة من المدرس ${c.teacherName || "بدون اسم"}، رقم التليفون ${c.teacherPhone || "غير مسجل"}، التقييم ${c.rating || ""} من 5. الملاحظة: ${c.comment || "لا توجد ملاحظة"}`;
  addMessage(message);
  toggle?.classList.add("has-alert");
  toggle?.setAttribute("aria-label", "توتي — توجد شكوى جديدة");
  speak("وصل تنبيه جديد. افتح لوحة المراجعة للتفاصيل.");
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
        addMessage(message);speak("تم تحديث تسجيل المقبوض بعد تأكيدك.");chooser.remove();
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

const moneyEGP = value => Number(value || 0).toLocaleString("ar-EG",{minimumFractionDigits:2,maximumFractionDigits:2})+" جنيه";

async function fetchAllTotiRows(query, pageSize = 500, maxRows = 50000) {
  const rows = [];
  for (let offset = 0; offset < maxRows; offset += pageSize) {
    const { data, error } = await query.range(offset, offset + pageSize - 1);
    if (error) throw error;
    const page = Array.isArray(data) ? data : [];
    rows.push(...page);
    if (page.length < pageSize) return rows;
  }
  throw new Error("عدد السجلات تجاوز الحد الآمن للتقرير؛ قسّم الاستعلام حسب الفترة حتى لا أعرض إجماليًا ناقصًا.");
}

async function handleTeacherDebtCommand(question) {
  const q = String(question || "").trim();
  const debtTopic = /(مديون|مستحقات|متأخرات|فلوس المدرس|حساب المدرس)/i.test(q);
  if (!debtTopic || !/(مدرس|مدرسين|مدرسة|المدرسين|المدرس|جهز|جهزي|حضّر|حضري|رسالة|فكرني|ذكرني|تذكير|ابعت|ابعث|سجل)/i.test(q)) return null;
  let debts, teachers;
  try {
    [debts, teachers] = await Promise.all([
      fetchAllTotiRows(storeSupabase.from("sales_teacher_debts")
        .select("id,teacher_id,amount,paid_amount,due_date,description,status,reminder_count,last_reminded_at")
        .eq("status", "open").order("due_date", { ascending: true })),
      fetchAllTotiRows(storeSupabase.from("sales_teachers")
        .select("id,full_name,teacher_category,is_active,is_placeholder"))
    ]);
  } catch (error) {
    if (["42P01","PGRST205"].includes(error?.code)) {
      throw new Error("سجل مديونيات المدرسين لم يُفعّل بعد. يلزم تطبيق ترحيل مديونيات المدرسين في Supabase أولًا.");
    }
    throw error;
  }
  const teacherById = new Map((teachers || []).map(t => [t.id, t]));
  const active = (debts || []).map(d => ({...d, teacher: teacherById.get(d.teacher_id), remaining: Math.max(0, Number(d.amount) - Number(d.paid_amount || 0))}))
    .filter(d => d.teacher && d.teacher.is_active !== false && !d.teacher.is_placeholder && d.remaining > 0.009);
  const today = new Date(); today.setHours(0,0,0,0);
  const reminderDue = d => {
    if (!d.reminder_count) return new Date(d.due_date + "T00:00:00").getTime() <= today.getTime() - 7 * 86400000;
    return !!d.last_reminded_at && new Date(d.last_reminded_at).getTime() <= Date.now() - 10 * 86400000;
  };
  const wantsDraft = /(جهز|جهزي|حضّر|حضري|صيّغ|صيغ|رسالة)/i.test(q);
  const wantsMarkSent = /(سجل|أكد|اثبت).*(اترسلت|اتبعت|أرسلت|بعت|إرسال)/i.test(q);
  const namedTeachers = (teachers || []).filter(t => !t.is_placeholder && t.is_active !== false && String(t.full_name || "").trim().length >= 2 && q.includes(String(t.full_name).trim()));
  if (wantsDraft) {
    if (namedTeachers.length !== 1) return namedTeachers.length ? "وجدت أكثر من مدرس مطابق. اكتب الاسم بشكل أوضح حتى لا أجهز رسالة على حساب الشخص الخطأ." : "حدد اسم المدرس كما هو مسجل في لوحة الإدارة، وسأجهز الرسالة من مديونيته الفعلية دون افتراض مرحلته أو تخصصه.";
    const matches = namedTeachers;
    const rows = active.filter(d => d.teacher_id === matches[0].id);
    if (!rows.length) return "لم أجد مديونية مفتوحة مسجلة لهذا المدرس. لن أخمّن أي مبلغ.";
    const total = rows.reduce((sum,d) => sum + d.remaining, 0);
    const debtLines = rows.map(d => (d.description ? d.description + ": " : "") + moneyEGP(d.remaining) + " (استحقاق " + d.due_date + ")");
    const message = "صباح الخير يا أستاذنا، أتمنى تكون بخير. بنراجع الحساب، وظهر عندنا مبلغ مستحق متبقٍ قدره " + moneyEGP(total) + ". نرجو من حضرتك مراجعته وإفادتنا بموعد السداد المناسب. ولو تم السداد بالفعل، برجاء إبلاغنا لتحديث الحساب. شكرًا لحضرتك.";
    input.value = [
      "أنت Gemini على هاتف صالح. أريد إرسال رسالة واتساب تذكير بمستحق مالي.",
      "لا أرسل لك اسم المدرس أو رقم هاتفه أو بيانات CRM. اسألني عن جهة الاتصال المقصودة واخترها من جهات الاتصال على الهاتف.",
      "اعرض نص الرسالة التالي واسم جهة الاتصال المختارة عليّ، ولا ترسل إلا بعد موافقتي الصريحة. لا تدّعِ الإرسال قبل تنفيذه.",
      "نص الرسالة:",
      message
    ].join("\n");
    return "جهزت رسالة تذكير حسب الرصيد المسجل، من غير افتراض مرحلة أو تخصص. إجمالي المتبقي: " + moneyEGP(total) + ". وضعت تعليمات الإرسال في خانة توتي؛ اضغط «إرسال المهمة إلى Gemini على الهاتف» بعد مراجعة النص.";
  }
  if (wantsMarkSent) {
    const matches = namedTeachers;
    if (matches.length !== 1) return "حدد اسم المدرس كما هو مسجل في لوحة الإدارة؛ لم أغيّر سجل التذكير.";
    const rows = active.filter(d => d.teacher_id === matches[0].id);
    if (!rows.length) return "لا توجد مديونية مفتوحة لتحديث تذكيرها.";
    if (!window.confirm("هل أرسلت بالفعل تذكير المديونية لهذا المدرس؟ سأحدّث سجل التذكير فقط.")) return "لم أغيّر سجل التذكير.";
    for (const d of rows) {
      const { error } = await storeSupabase.from("sales_teacher_debts").update({
        reminder_count: Number(d.reminder_count || 0) + 1, last_reminded_at: new Date().toISOString(), updated_at: new Date().toISOString()
      }).eq("id", d.id);
      if (error) throw error;
    }
    return "تم تسجيل وقت إرسال التذكير للمدرس. المتابعة التالية ستكون بعد 10 أيام إذا ظلت المديونية مفتوحة.";
  }
  const wantsReminderCheck = /(فكرني|فكّرني|ذكرني|ذكّرني|تذكير|موعد التذكير|حان موعد التذكير)/i.test(q);
  if (!wantsReminderCheck) {
    if (!active.length) return "راجعت سجل مديونيات المدرسين المفتوحة بنجاح، ولم أجد أي رصيد متبقٍ مسجل على مدرس نشط. هذا لا يشمل السجلات المسددة أو الملغاة.";
    const totalRemaining = active.reduce((sum, d) => sum + d.remaining, 0);
    const debtLines = active.slice(0, 30).map(d => {
      const days = Math.floor((today.getTime() - new Date(d.due_date + "T00:00:00").getTime()) / 86400000);
      return d.teacher.full_name + " — " + (d.teacher.teacher_category || "تصنيف غير محدد") + " — متبقي " + moneyEGP(d.remaining) + " — تاريخ الاستحقاق " + d.due_date + (days > 0 ? " — متأخر " + days + " يوم" : "");
    });
    return "راجعت سجل المديونيات المفتوحة مباشرةً بنجاح.\nعدد المدرسين أصحاب الأرصدة المتبقية: " + new Set(active.map(d => d.teacher_id)).size + "\nعدد سجلات المديونية المفتوحة: " + active.length + "\nإجمالي المبالغ المتبقية: " + moneyEGP(totalRemaining) + "\nالتفاصيل:\n" + debtLines.join("\n") + (active.length > 30 ? "\nتم عرض أول 30 سجلًا فقط؛ الإجمالي محسوب على كل السجلات." : "") + "\nملحوظة: وجود مديونية شيء، وموعد إرسال التذكير شيء آخر.";
  }
  const due = active.filter(reminderDue);
  const lines = due.slice(0, 20).map(d => {
    const days = Math.floor((today.getTime() - new Date(d.due_date + "T00:00:00").getTime()) / 86400000);
    return d.teacher.full_name + " — " + d.teacher.teacher_category + " — متبقي " + moneyEGP(d.remaining) + " — متأخر " + Math.max(0, days) + " يوم";
  });
  if (!due.length) return "راجعت سجل المديونيات المفتوحة بنجاح. توجد أرصدة قد تكون قائمة، لكن لا يوجد تذكير مستحق الآن حسب الجدول (أول تذكير بعد 7 أيام من الاستحقاق، والمتابعة بعد 10 أيام من تسجيل إرسال التذكير السابق).";
  return "توجد " + due.length + " مديونية حان موعد تذكيرها. لم أرسل أي رسائل:\n" + lines.join("\n") + "\nقل: جهزي رسالة مديونية للمدرس [الاسم]، وسأجهزها من رصيده المسجل.";
}

async function loadTeacherDebtReminderCards() {
  const { data: reminders, error: reminderError } = await storeSupabase
    .from("sales_teacher_debt_reminders")
    .select("id,debt_id,teacher_id,reminder_number,scheduled_for")
    .eq("status", "pending")
    .lte("scheduled_for", new Date().toISOString())
    .order("scheduled_for", { ascending: true })
    .limit(30);
  if (reminderError) throw reminderError;
  if (!reminders?.length) {
    addMessage("راجعت تنبيهات المديونيات المجدولة. لا يوجد تذكير مستحق حاليًا.");
    return;
  }

  const [debtRows, teacherRows] = await Promise.all([
    fetchAllTotiRows(storeSupabase.from("sales_teacher_debts")
      .select("id,teacher_id,amount,paid_amount,due_date,status")
      .in("id", [...new Set(reminders.map(r => r.debt_id))])),
    fetchAllTotiRows(storeSupabase.from("sales_teachers")
      .select("id,full_name,phone,teacher_category,is_active,is_placeholder")
      .in("id", [...new Set(reminders.map(r => r.teacher_id))]))
  ]);
  const debtById = new Map((debtRows || []).map(d => [d.id, d]));
  const teacherById = new Map((teacherRows || []).map(t => [t.id, t]));
  const dueCards = reminders.map(r => {
    const debt = debtById.get(r.debt_id);
    const teacher = teacherById.get(r.teacher_id);
    if (!debt || !teacher || debt.status !== "open" || teacher.is_active === false || teacher.is_placeholder) return null;
    const remaining = Math.max(0, Number(debt.amount) - Number(debt.paid_amount || 0));
    if (remaining <= 0.009) return null;
    const message = "صباح الخير يا أستاذ " + teacher.full_name + "، أتمنى تكون بخير. بنراجع الحساب، وظهر عندنا مبلغ مستحق متبقٍ قدره " + moneyEGP(remaining) + ". نرجو من حضرتك مراجعته وإفادتنا بموعد السداد المناسب. ولو تم السداد بالفعل، برجاء إبلاغنا لتحديث الحساب. شكرًا لحضرتك.";
    const rawPhone = String(teacher.phone || "").replace(/[^0-9]/g, "");
    const waPhone = rawPhone.startsWith("00") ? rawPhone.slice(2)
      : rawPhone.startsWith("20") ? rawPhone
      : rawPhone.startsWith("0") ? "2" + rawPhone
      : rawPhone.startsWith("1") && rawPhone.length === 10 ? "20" + rawPhone
      : rawPhone;
    return { reminder: r, debt, teacher, remaining, message, waPhone };
  }).filter(Boolean);

  if (!dueCards.length) {
    addMessage("لا توجد تنبيهات مستحقة مرتبطة بمديونيات ما زالت مفتوحة. لم يتم إرسال أي رسالة.");
    return;
  }

  const summary = "عندك " + dueCards.length + " تنبيه مديونية مستحق. جهزت الرسائل للمراجعة فقط؛ لن يتم الإرسال إلا بضغطك على زر واتساب.";
  addMessage(summary);
  toggle?.classList.add("has-alert");
  toggle?.setAttribute("aria-label", "توتي — توجد تذكيرات مديونيات مستحقة");

  for (const item of dueCards) {
    const card = document.createElement("div");
    card.className = "ai-message";
    const heading = document.createElement("strong");
    heading.textContent = item.teacher.full_name + " — " + moneyEGP(item.remaining);
    const detail = document.createElement("div");
    detail.textContent = "الهاتف: " + (item.teacher.phone || "غير مسجل") + " | الاستحقاق: " + item.debt.due_date + " | التذكير رقم " + item.reminder.reminder_number;
    const draft = document.createElement("p");
    draft.textContent = item.message;
    card.append(heading, detail, draft);

    let sendButton = null;
    if (item.waPhone.length >= 10) {
      sendButton = document.createElement("button");
      sendButton.type = "button";
      sendButton.className = "btn secondary";
      sendButton.textContent = "فتح واتساب ومراجعة الرسالة";
      sendButton.addEventListener("click", () => {
        const url = "https://wa.me/" + item.waPhone + "?text=" + encodeURIComponent(item.message);
        window.open(url, "_blank", "noopener");
      });
      card.append(sendButton);
    } else {
      const missingPhone = document.createElement("div");
      missingPhone.textContent = "لا يوجد رقم هاتف صالح؛ حدّث بيانات المدرس قبل الإرسال.";
      card.append(missingPhone);
    }

    const confirmButton = document.createElement("button");
    confirmButton.type = "button";
    confirmButton.className = "btn primary";
    confirmButton.textContent = "تأكيد أن الرسالة أُرسلت";
    confirmButton.addEventListener("click", async () => {
      if (!window.confirm("هل أرسلت الرسالة بالفعل إلى المدرس عبر واتساب؟ لن يتم تحديث موعد المتابعة إلا بعد تأكيدك.")) return;
      confirmButton.disabled = true;
      try {
        const { data, error } = await storeSupabase.rpc("mark_sales_teacher_debt_reminder_sent", {
          p_reminder_id: item.reminder.id
        });
        if (error) throw error;
        if (data?.status !== "sent" && data?.status !== "already_sent") throw new Error("لم يؤكد النظام تسجيل الإرسال.");
        confirmButton.textContent = "تم تسجيل الإرسال";
        sendButton && (sendButton.disabled = true);
        card.dataset.reminderStatus = "sent";
      } catch (error) {
        confirmButton.disabled = false;
        addMessage("تعذر تسجيل التذكير: " + (error?.message || "خطأ غير معروف"));
      }
    });
    card.append(confirmButton);
    messages?.append(card);
  }
  if (messages) messages.scrollTop = messages.scrollHeight;
}

async function refreshTeacherDebtReminderBadge() {
  try {
    const { data: { session }, error: sessionError } = await storeSupabase.auth.getSession();
    if (sessionError || !session?.access_token) return;
    const { count, error } = await storeSupabase
      .from("sales_teacher_debt_reminders")
      .select("id", { count: "exact", head: true })
      .eq("status", "pending")
      .lte("scheduled_for", new Date().toISOString());
    if (error) return;
    if (Number(count || 0) > 0) {
      toggle?.classList.add("has-alert");
      toggle?.setAttribute("aria-label", "توتي — توجد تذكيرات مديونيات مستحقة");
    }
  } catch (_) {}
}
refreshTeacherDebtReminderBadge();
setInterval(refreshTeacherDebtReminderBadge, 5 * 60 * 1000);
storeSupabase.auth.onAuthStateChange(() => refreshTeacherDebtReminderBadge());

async function handleStoreReadCommand(question) {
  const q=String(question||"").trim();
  const asksToRecord=/(سجل|سجلي|تسجيل|ضيف|ضيفي|اثبت|اثبتي|قيد|قيّدي)/i.test(q);
  const mentionsDrawer=/(درج|الخزين|قبض|مقبوض|نقدي)/i.test(q);
  if(asksToRecord&&mentionsDrawer)return null;

  const periodMatch = q.match(/(اليوم|الأسبوع|الاسبوع|الشهر)/i);
  const periodWord = periodMatch ? periodMatch[1] : "";
  const asksForPeriodReport = /(تقرير|ملخص|مبيعات|المبيعات|الطلبات|طلبات|قيمة الطلبات|النسخ)/i.test(q);
  if (periodWord && asksForPeriodReport) {
    const period = /اليوم/i.test(periodWord) ? "day" : /شهر/i.test(periodWord) ? "month" : "week";
    // Period reports are based on the same store_orders rows shown in Admin.
    // This query is deliberately bounded and direct; do not silently turn a paging issue into a zero report.
    const { data, error } = await storeSupabase.from("store_orders")
      .select("status,total,book_quantity,total_quantity,created_at,delivered_at")
      .order("created_at", { ascending: false })
      .limit(5000);
    if (error) throw error;
    const report = buildStorePeriodReport(data || [], period, new Date());
    const labels = { day: "اليوم", week: "الأسبوع الحالي", month: "الشهر الحالي" };
    const range = report.start.toLocaleDateString("ar-EG") + " حتى " + report.end.toLocaleDateString("ar-EG");
    return "تقرير " + labels[period] + " (" + range + "):\n" +
      "الطلبات التي سُجلت خلال الفترة: " + report.orders_created + "\n" +
      "الفواتير التي تم تسليمها خلال الفترة: " + report.delivered_orders + "\n" +
      "قيمة الفواتير المسلّمة: " + moneyEGP(report.delivered_value) + "\n" +
      "عدد النسخ المسلّمة: " + report.delivered_copies + "\n" +
      "طلبات معتمدة تنتظر التسليم: " + report.approved_waiting_delivery_orders + " بقيمة " + moneyEGP(report.approved_waiting_delivery_value) + "\n" +
      "طلبات مؤجلة: " + report.postponed_orders + " بقيمة " + moneyEGP(report.postponed_value) + "\n" +
      "طلبات بانتظار المراجعة: " + report.pending_approval_orders + "\n" +
      "تنبيه: قيمة الفواتير المسلّمة ليست بالضرورة تحصيلًا نقديًا؛ هذا تقرير للطلبات والتسليمات حسب تاريخها.";
  }

  if(/(مخزون|رصيد الكتب|كمية الكتب|الكتب المتاحة|الكتب الناقصة|قربت تخلص|قربت تخلص)/i.test(q)) {
    const [booksResult,thresholdsResult]=await Promise.all([
      storeSupabase.from("Subjects").select("id,Name,Price,Stock,education,grade,category,is_active")
        .eq("is_active",true).order("Name").limit(1000),
      storeSupabase.from("store_inventory_alert_thresholds").select("product_id,threshold")
    ]);
    if(booksResult.error)throw booksResult.error;
    if(thresholdsResult.error)throw thresholdsResult.error;
    const books=booksResult.data||[];
    const thresholdRows=thresholdsResult.data||[];
    const total=books.reduce((sum,row)=>sum+Math.max(0,Number(row.Stock)||0),0);
    const low=filterLowStockBooks(books,thresholdRows);
    const lines=low.slice(0,12).map(row=>row.Name+" — "+(row.education||"مرحلة غير محددة")+" — المتبقي "+(Number(row.Stock)||0)+" نسخة — حد التنبيه "+stockThresholdFor(row.id,thresholdRows)+" — السعر "+moneyEGP(row.Price));
    return "راجعت مخزون الكتب النشطة من عمود Stock الأساسي.\nعدد الأصناف: "+books.length+"\nإجمالي النسخ المتاحة: "+total+"\nأصناف وصلت إلى حد التنبيه الخاص بها أو أقل: "+low.length+(lines.length?"\n"+lines.join("\n"):"\nلا توجد أصناف منخفضة المخزون ضمن حدود التنبيه المخصصة.");
  }

  if(/(المبالغ المتبقية|المديونية|المتأخرات|المبالغ المستحقة|تحصيل ناقص)/i.test(q)) {
    const [orders,receipts]=await Promise.all([
      fetchAllTotiRows(storeSupabase.from("store_orders")
        .select("id,customer_name,status,total,cash_received_total,created_at")
        .eq("status","delivered").order("created_at",{ascending:false})),
      fetchAllTotiRows(storeSupabase.from("store_payment_receipts")
        .select("order_id,entry_type,payment_method,amount,status")
        .order("created_at",{ascending:false}))
    ]).catch(error=>{
      if(["42P01","PGRST205"].includes(error?.code)) {
        throw new Error("دفتر التحصيل الموحد لم يُفعّل في قاعدة البيانات بعد؛ لن أحسب المديونية من النقدية وحدها حتى لا أعطيك رصيدًا ناقصًا أو مضللًا.");
      }
      throw error;
    });
    const byOrder=new Map();
    for(const receipt of receipts||[]) {
      const row=byOrder.get(receipt.order_id)||{electronic:0,refunds:0};
      if(receipt.entry_type==="refund"&&receipt.status==="refunded") row.refunds+=Number(receipt.amount||0);
      else if(receipt.entry_type==="collection"&&receipt.status==="confirmed"&&receipt.payment_method!=="cod") row.electronic+=Number(receipt.amount||0);
      byOrder.set(receipt.order_id,row);
    }
    const pending=(orders||[]).map(row=>{
      const ledger=byOrder.get(row.id)||{electronic:0,refunds:0};
      const paid=Number(row.cash_received_total||0)+ledger.electronic-ledger.refunds;
      return {...row,remaining:Math.max(0,Number(row.total)-paid)};
    }).filter(row=>row.remaining>0.009);
    const total=pending.reduce((sum,row)=>sum+row.remaining,0);
    const lines=pending.slice(0,10).map(row=>"طلب "+String(row.id).slice(0,8)+" — "+(row.customer_name||"بدون اسم")+" — متبقٍ "+moneyEGP(row.remaining));
    return "راجعت "+orders.length+" طلبًا مسلّمًا، واحتسبت النقدية والتحويلات الإلكترونية المؤكدة بعد خصم المرتجعات.\\nعدد الطلبات التي بها مبالغ متبقية: "+pending.length+"\\nإجمالي المتبقي: "+moneyEGP(total)+(lines.length?"\\n"+lines.join("\\n"):"\\nلا توجد مبالغ متبقية مسجلة على طلبات مسلّمة.");
  }

  if(/(رصيد الخزينة|حركة الخزينة|درج الخزينة|الخزينة كام|رصيد الدرج)/i.test(q)) {
    const {data:sessions,error}=await storeSupabase.from("store_cash_drawer_sessions")
      .select("id,opened_at,opening_balance,status").eq("status","open")
      .order("opened_at",{ascending:false}).limit(1);
    if(error)throw error;
    if(!sessions?.length)return "لا توجد جلسة خزينة مفتوحة حاليًا.";
    const session=sessions[0];
    const {data:movements,error:movementError}=await storeSupabase.from("store_cash_drawer_movements")
      .select("direction,amount,movement_type,description,created_at")
      .eq("session_id",session.id).order("created_at",{ascending:false}).limit(1000);
    if(movementError)throw movementError;
    let balance=Number(session.opening_balance)||0;
    for(const row of movements||[])balance+=(row.direction==="in"?1:-1)*Number(row.amount||0);
    const incoming=(movements||[]).filter(x=>x.direction==="in").reduce((a,x)=>a+Number(x.amount||0),0);
    const outgoing=(movements||[]).filter(x=>x.direction==="out").reduce((a,x)=>a+Number(x.amount||0),0);
    return "ملخص جلسة الخزينة المفتوحة:\nرصيد بداية الجلسة: "+moneyEGP(session.opening_balance)+"\nإجمالي الداخل: "+moneyEGP(incoming)+"\nإجمالي الخارج: "+moneyEGP(outgoing)+"\nالرصيد الدفتري الحالي: "+moneyEGP(balance)+"\nعدد الحركات المقروءة: "+(movements||[]).length+". هذا رصيد دفتري وليس جردًا نقديًا فعليًا.";
  }

  if(/(الطلبات|طلبات اليوم|الطلبات الجديدة|أوردر|اوردر|الفواتير|آخر الطلبات)/i.test(q) && !/(قيمة الطلبات|إجمالي الطلبات|اجمالي الطلبات|المبيعات المسجلة|عدد الطلبات المعتمدة)/i.test(q)) {
    const {data,error}=await storeSupabase.from("store_orders")
      .select("id,customer_name,status,payment_method,total,book_quantity,created_at")
      .order("created_at",{ascending:false}).limit(12);
    if(error)throw error;
    if(!data?.length)return "لا توجد طلبات مسجلة حاليًا.";
    const statusNames={pending_approval:"بانتظار المراجعة",approved:"معتمد",rejected:"مرفوض",delivered:"تم التسليم",cancelled:"ملغي"};
    const lines=data.slice(0,8).map(row=>"طلب "+String(row.id).slice(0,8)+" — "+(statusNames[row.status]||row.status)+" — "+moneyEGP(row.total)+" — "+new Date(row.created_at).toLocaleDateString("ar-EG"));
    return "أحدث الطلبات المسجلة (حتى 8 من أصل "+data.length+" طلب معروض):\n"+lines.join("\n")+"\nلم أغيّر أي حالة أو بيانات.";
  }

  if(/(قيمة الطلبات|إجمالي الطلبات|اجمالي الطلبات|المبيعات المسجلة|عدد الطلبات المعتمدة)/i.test(q)) {
    const {data,error}=await storeSupabase.from("store_orders")
      .select("status,total,book_quantity,cash_received_total").eq("status","approved").limit(5000);
    if(error)throw error;
    const rows=data||[];
    const value=rows.reduce((sum,row)=>sum+Number(row.total||0),0);
    const quantity=rows.reduce((sum,row)=>sum+Number(row.book_quantity||0),0);
    const collected=rows.reduce((sum,row)=>sum+Number(row.cash_received_total||0),0);
    return "ملخص الطلبات المعتمدة المسجلة:\nعدد الطلبات: "+rows.length+"\nقيمة الطلبات المعتمدة: "+moneyEGP(value)+"\nعدد النسخ المسجلة: "+quantity+"\nالمبالغ المسجلة كتحصيل نقدي: "+moneyEGP(collected)+"\nتنبيه: قيمة الطلبات المعتمدة ليست بالضرورة مبيعات محصلة أو طلبات مسلّمة.";
  }
  return null;
}

async function loadTotiDirectives() {
  const { data, error } = await storeSupabase.from("toti_owner_directives")
    .select("id,instruction,category,created_at")
    .eq("active", true)
    .order("created_at", { ascending: false })
    .limit(50);
  if (error) throw error;
  return data || [];
}

function showTotiDirectives(rows) {
  const card = document.createElement("div");
  card.className = "ai-message";
  const heading = document.createElement("strong");
  heading.textContent = "التوجيهات المحفوظة لتوتي";
  card.append(heading);
  if (!rows.length) {
    const empty = document.createElement("p");
    empty.textContent = "لسه مفيش توجيهات دائمة محفوظة.";
    card.append(empty);
  }
  rows.forEach((row, index) => {
    const line = document.createElement("div");
    line.className = "toti-directive-row";
    const text = document.createElement("span");
    text.textContent = (index + 1) + ". " + row.instruction;
    const remove = document.createElement("button");
    remove.type = "button";
    remove.className = "btn secondary";
    remove.textContent = "إلغاء";
    remove.addEventListener("click", async () => {
      if (!confirm("إلغاء هذا التوجيه من ذاكرة توتي؟\n\n" + row.instruction)) return;
      remove.disabled = true;
      try {
        const { error } = await storeSupabase.from("toti_owner_directives")
          .update({ active: false }).eq("id", row.id);
        if (error) throw error;
        line.remove();
        addMessage("تم إلغاء التوجيه من ذاكرة توتي.");
        speak("حاضر، ألغيت التوجيه ده من ذاكرتي.");
      } catch (error) {
        remove.disabled = false;
        addMessage("ماقدرتش ألغي التوجيه: " + (error?.message || "حصل خطأ."));
      }
    });
    line.append(text, remove);
    card.append(line);
  });
  messages?.append(card);
  if (messages) messages.scrollTop = messages.scrollHeight;
}

async function handleTotiDirectiveCommand(question) {
  const q = String(question || "").trim();
  const command = q.replace(/^(?:يا\s+)?توتي[،: ]*/i, "").trim();
  if (/^(?:وريني|اعرضي|اعرض|عرض|قوليلي|ما هي|ايه|إيه)?\s*(?:كل\s*)?(?:التوجيهات|تعليمات توتي|ذاكرة توتي)(?:\s*(?:المحفوظة|عندي|بتاعتي))?[؟?!.، ]*$/i.test(command)) {
    const rows = await loadTotiDirectives();
    showTotiDirectives(rows);
    return "أهو عرضت لك التوجيهات المحفوظة. تقدر تلغي أي توجيه من زر «إلغاء»، أو تطلب مني إلغاء توجيه برقم.";
  }

  const removeMatch = command.match(/^(?:احذفي|امسحي|الغ[ىي]|ألغ[ىي]|أوقفي)\s+(?:التوجيه|التعليمة)\s+(?:رقم\s*)?(\d+)$/i);
  if (removeMatch) {
    const rows = await loadTotiDirectives();
    const index = Number(removeMatch[1]) - 1;
    const row = rows[index];
    if (!row) return "مش لاقية توجيه بالرقم ده. قولي «وريني التوجيهات» عشان نراجع القائمة.";
    if (!confirm("أُلغي التوجيه ده من ذاكرة توتي؟\n\n" + row.instruction)) {
      return "تمام، ما ألغيتش أي توجيه.";
    }
    const { error } = await storeSupabase.from("toti_owner_directives")
      .update({ active: false }).eq("id", row.id);
    if (error) throw error;
    return "حاضر، ألغيت التوجيه رقم " + removeMatch[1] + " من ذاكرتي.";
  }

  const saveMatch = command.match(/^(?:افتكري|احفظي|سجلي كتوجيه|خلي بالك|من دلوقتي|من الآن|من النهارده|دايمًا|دائماً|عايزك دايمًا|عايزك دائمًا|ما تعمليش|ماتعمليش|ما تبعتيش|ماتبعتش|ما ترسليش|ماترسليش|ما تسجليش|ماتسجليش|ما تعدليش|ماتعدليش|ما تغيريش|ماتغيريش|ما تلمسيش|ماتلمسيش)\s*[:،-]?\s*(.+)$/i);
  if (!saveMatch) return null;
  const isDirectRestriction = /^(?:ما\s*(?:تعمليش|تبعتيش|ترسليش|تسجليش|تعدليش|تغيريش|تلمسيش)|مات(?:عمليش|بعتيش|رسليش|سجليش|عدليش|غيريش|لمسيش))/i.test(command);
  const instruction = (isDirectRestriction ? command : saveMatch[1]).trim().replace(/[.!؟?]+$/, "");
  if (instruction.length < 3 || instruction.length > 500) {
    return "التوجيه لازم يكون واضحًا، وطوله من 3 إلى 500 حرف.";
  }
  if (/(كلمة السر|كلمة المرور|رمز\s*pin|كود التحقق|مفتاح\s*api|access[_ -]?token|refresh[_ -]?token|password|secret|api[_ -]?key)/i.test(instruction)
    || /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i.test(instruction)
    || /(?:\+?20)?0?1[0125]\d{8}/.test(instruction.replace(/[\s().-]/g, ""))
    || /\d{14}/.test(instruction.replace(/[\s().-]/g, ""))) {
    return "مش هاحفظ كلمات مرور أو أرقام PIN أو رموز تحقق أو مفاتيح سرية. دي تفضل خارج ذاكرة توتي حفاظًا على أمان المتجر.";
  }
  if (!confirm("أحفظ التوجيه ده في ذاكرة توتي الدائمة؟\n\n" + instruction)) {
    return "ولا يهمك، ما حفظتش أي حاجة.";
  }
  const category = /(أسلوب|نبرة|لهجة|مرحة|رسمية|ودودة|طريقة كلام)/i.test(instruction)
    ? "style"
    : /(أمان|موافقة|تأكيد|صلاحية|سرية)/i.test(instruction) ? "safety" : "workflow";
  const { error } = await storeSupabase.from("toti_owner_directives").insert({
    instruction, category, active: true
  });
  if (error) throw error;
  return "اتحفظ التوجيه في ذاكرتي يا صالح. هارجع له في المحادثات الجاية، وتقدر تراجعه أو تلغيه وقت ما تحب.";
}

let pendingTotiInvoiceDraft = null;
async function handleTotiInvoiceDraft(question) {
  if (pendingTotiInvoiceDraft && /^(?:الغاء|إلغاء|خلاص|سيبك)(?:\s|$)/i.test(question.trim())) {
    pendingTotiInvoiceDraft = null;
    return "تمام، ألغيت تجهيز مسودة الفاتورة. لم يتم حفظ أو تغيير أي بيانات.";
  }
  const request = parseTotiInvoiceRequest(question, pendingTotiInvoiceDraft);
  if (!request) return null;
  if (request.needs === "customer") {
    pendingTotiInvoiceDraft = { stage: "customer" };
    return request.error;
  }
  if (request.needs === "items") {
    pendingTotiInvoiceDraft = { stage: "items", customerName: request.customerName };
    return request.error;
  }
  if (request.error) return request.error;
  pendingTotiInvoiceDraft = null;
  const products = await fetchAllTotiRows(
    storeSupabase.from("Subjects")
      .select("id,Name,Price,Stock")
      .eq("is_active", true)
      .order("Name", { ascending: true })
  );
  const { resolved, issues } = resolveTotiInvoiceItems(request, products);
  if (issues.length) {
    pendingTotiInvoiceDraft = { stage: "items", customerName: request.customerName };
    const details = issues.map(issue => {
      if (issue.reason === "ambiguous") return "اسم «" + issue.query + "» مطابق لأكثر من كتاب: " + issue.matches.join(" / ") + ". اكتب اسم الكتاب كاملًا.";
      if (issue.reason === "not_found") return "لم أجد كتابًا مطابقًا للاسم «" + issue.query + "». راجع الاسم كما يظهر في كتالوج المتجر.";
      if (issue.reason === "insufficient_stock") return "الكمية المطلوبة من «" + issue.matches[0] + "» هي " + issue.quantity + "، والمتاح حاليًا " + issue.available + ".";
      return "تعذر اعتماد سعر «" + issue.query + "» من كتالوج المتجر.";
    });
    return "لم أجهز الفاتورة حتى لا أضع صنفًا أو سعرًا غير صحيح:\n" + details.join("\n");
  }
  if (!resolved.length) {
    pendingTotiInvoiceDraft = { stage: "items", customerName: request.customerName };
    return "لم أتمكن من تحديد أصناف الفاتورة. اكتب أسماء الكتب والكميات مرة أخرى.";
  }
  const draft = formatTotiInvoiceDraft(request.customerName, resolved);
  const handoff = [
    "أنت Gemini على هاتف صالح. أريد إرسال فاتورة متجر سلاح التلميذ عبر WhatsApp.",
    "استخدم اسم العميل أدناه للعثور على جهة الاتصال في الهاتف. لا تخمّن رقم هاتف ولا تختَر جهة اتصال غير مؤكدة.",
    "اعرض الفاتورة والجهة المختارة عليّ، ثم انتظر موافقتي الصريحة قبل الإرسال. لا تدّعِ الإرسال قبل إتمامه.",
    "",
    draft.invoice
  ].join("\n");
  if (input) input.value = handoff;
  addMessage(draft.invoice);
  const note = "جهزت الفاتورة من كتالوج المتجر والأسعار الحالية، وتحققت من المخزون. لم أرسلها ولم أخصم أي كمية. لو راجعتها، اضغط «إرسال المهمة إلى Gemini على الهاتف» لإكمال الإرسال عبر الربط الموجود.";
  return note;
}

async function askToti(question) {
  if (busy || !question.trim()) return;
  // أوقف الميكروفون فور وصول الرسالة، سواء جاءت من الصوت أو الكتابة.
  stopListening();
  busy = true; addMessage(question, true);
  const pending = document.createElement("div"); pending.className = "ai-message"; pending.textContent = "توتي بتفكر…"; messages?.append(pending);
  try {
    if (!await isAuthorizedAdmin()) throw new Error("الدخول لتوتي يتطلب إكمال PIN والتحقق بالبصمة من لوحة الإدارة.");
    const invoiceReply = await handleTotiInvoiceDraft(question);
    if (invoiceReply) { pending.remove(); addMessage(invoiceReply); speak("جهزت المسودة على الشاشة. راجع البيانات قبل الاعتماد."); return; }
    const directiveReply = await handleTotiDirectiveCommand(question);
    if (directiveReply) { pending.remove(); addMessage(directiveReply); speak(directiveReply); return; }
    const teacherDebtReply = await handleTeacherDebtCommand(question);
    if (teacherDebtReply) { pending.remove(); addMessage(teacherDebtReply); speak("جهزت الملخص على الشاشة. راجعه قبل إرسال أي تذكير."); return; }
    const storeReadReply = await handleStoreReadCommand(question);
    if (storeReadReply) { pending.remove(); addMessage(storeReadReply); speak(storeReadReply); return; }
    if (await handleCashDrawerCommand(question)) { pending.remove(); return; }
    const data = await requestTotiChat(question);
    pending.remove(); addMessage(data.reply);
    speak(/(مدرس|مديون|فاتورة|عميل|شكوى|تليفون|هاتف|رقم)/i.test(question) || /[0-9٠-٩]{5,}/.test(question)
      ? "جهزت الرد على الشاشة. راجع التفاصيل هنا."
      : data.reply);
  } catch (error) {
    let message = error?.message || "تعذر الاتصال بتوتي.";
    try {
      if (error?.context && typeof error.context.clone === "function") {
        const payload = await error.context.clone().json();
        if (typeof payload?.error === "string") message = payload.error;
      }
    } catch (_) {}
    pending.remove(); addMessage(message); speak(message);
  } finally {
    busy = false;
  }
}
let recognitionSilenceTimer = null;
function clearRecognitionSilenceTimer() {
  if (recognitionSilenceTimer !== null) clearTimeout(recognitionSilenceTimer);
  recognitionSilenceTimer = null;
}
function stopListening() {
  clearRecognitionSilenceTimer();
  listening = false;
  if (micStart) micStart.hidden = false;
  if (micStop) micStop.hidden = true;
  try { recognition?.stop(); } catch (_) {}
  sayStatus("تم إيقاف الاستماع الصوتي.");
}
let recognitionActive = false;

async function startListening() {
  // The microphone button is also an explicit "interrupt Toti and listen" action.
  // Never capture the user's speech over Norhan's playback.
  stopTotiSpeech();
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
    let finalTranscript = "";
    let interimTranscript = "";
    const submitAfterSilence = () => {
      clearRecognitionSilenceTimer();
      recognitionSilenceTimer = setTimeout(() => {
        const transcript = [finalTranscript, interimTranscript].filter(Boolean).join(" ").trim();
        if (!transcript) {
          stopListening();
          sayStatus("ما وصلنيش كلام واضح. اضغط التسجيل وحاول مرة تانية.");
          return;
        }
        if (input) input.value = "";
        sayStatus("انتهى التسجيل بعد فترة صمت. توتي بتحضّر الرد…");
        stopListening();
        askToti(transcript);
      }, 1400);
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
      if (finalText) finalTranscript = [finalTranscript, finalText].filter(Boolean).join(" ");
      interimTranscript = interim;
      const visibleTranscript = [finalTranscript, interimTranscript].filter(Boolean).join(" ");
      if (visibleTranscript && input) input.value = visibleTranscript;
      if (visibleTranscript) submitAfterSilence();
    };
    instance.onspeechend = submitAfterSilence;
    instance.onerror = event => {
      const errors = {
        "not-allowed": "لم يُسمح باستخدام الميكروفون. فعّل إذن الميكروفون لهذا الموقع.",
        "service-not-allowed": "خدمة التعرف الصوتي غير مسموح بها في المتصفح أو الجهاز.",
        "language-not-supported": "خدمة التعرف الصوتي لا تدعم العربية على هذا المتصفح.",
        "no-speech": "ما وصلنيش كلام. اضغط «ابدأ المحادثة الصوتية» وحاول مرة تانية.",
        "audio-capture": "تعذر الوصول إلى ميكروفون الهاتف.",
        "network": "تعذر الاتصال بخدمة التعرف الصوتي. تحقق من الإنترنت وحاول مرة أخرى."
      };
      if (event.error === "no-speech") {
        stopListening();
        sayStatus(errors[event.error]);
        return;
      }
      if (event.error === "not-allowed" || event.error === "service-not-allowed" || event.error === "audio-capture") {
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
    sayStatus("تم تشغيل المحادثة الصوتية. تحدث بالعربية؛ سيُعالج الصوت بواسطة خدمة التعرف في المتصفح، ويصل النص فقط إلى Gemini.");
    instance.start();
  } catch (error) {
    stopListening();
    sayStatus("تعذر تشغيل الميكروفون: " + (error?.message || "تحقق من إذن الميكروفون."));
  }
}

const TOTI_GREETING = "أهلاً يا حبيبي، أنا توتي مساعدتك في متجر سلاح التلميذ. عامل إيه النهارده؟";
let totiGreetingShown = false;
let teacherDebtReminderChecked = false;
window.addEventListener("toti:admin-ready", () => {
  if (totiGreetingShown) return;
  totiGreetingShown = true;
  panel?.classList.add("open");
  panel?.setAttribute("aria-hidden", "false");
  toggle?.setAttribute("aria-expanded", "true");
  addMessage(TOTI_GREETING);
  speak(TOTI_GREETING);
});
const replayGreetingButton = $("#aiAssistantReplayGreeting");
replayGreetingButton?.addEventListener("click", () => { prepareTotiAudioPlayback(); speak(TOTI_GREETING); });

toggle?.addEventListener("click", async () => {
  // Unlock audio immediately in the trusted tap, before the MFA network checks.
  prepareTotiAudioPlayback();
  if (!await isAuthorizedAdmin()) { addMessage("افتح توتي بعد إكمال تسجيل الدخول والتحقق بالبصمة."); return; }
  const open = panel.classList.toggle("open");
  toggle.setAttribute("aria-expanded", String(open));
  panel.setAttribute("aria-hidden", String(!open));
  if (open && !totiGreetingShown) {
    totiGreetingShown = true;
    addMessage(TOTI_GREETING);
    speak(TOTI_GREETING);
  }
  if (open && !teacherDebtReminderChecked) {
    teacherDebtReminderChecked = true;
    loadTeacherDebtReminderCards().catch(error => addMessage("تعذر تحميل تنبيهات مديونيات المدرسين: " + (error.message || "خطأ غير معروف")));
  }
});
$("#aiAssistantClose")?.addEventListener("click", () => {
  stopListening();
  panel?.classList.remove("open"); panel?.setAttribute("aria-hidden", "true"); toggle?.setAttribute("aria-expanded", "false");
});
form?.addEventListener("submit", event => {
  event.preventDefault(); const question = input?.value.trim(); if (!question) return;
  // Preserve Android Chrome user activation before chat/auth requests await.
  prepareTotiAudioPlayback();
  input.value = ""; askToti(question);
});

// Android handoff: use the native share sheet so the owner can choose Gemini.
// No teacher CRM rows, phone numbers, email addresses, or store records are attached.
const sendToGeminiButton = $("#aiAssistantSendToGemini");
sendToGeminiButton?.addEventListener("click", async () => {
  if (busy) return;
  if (!await isAuthorizedAdmin()) {
    sayStatus("يلزم إكمال تسجيل الدخول والتحقق بالبصمة أولًا.");
    return;
  }
  const task = input?.value.trim() || "";
  if (!task) {
    sayStatus("اكتب المهمة أولًا. اكتب المطلوب دون أرقام هواتف أو بريد إلكتروني؛ اختر جهة الاتصال من Gemini على الهاتف.");
    input?.focus();
    return;
  }
  const normalized = task
    .replace(/[٠-٩]/g, digit => String("٠١٢٣٤٥٦٧٨٩".indexOf(digit)))
    .replace(/[۰-۹]/g, digit => String("۰۱۲۳۴۵۶۷۸۹".indexOf(digit)));
  const compact = normalized.replace(/[\s().-]/g, "");
  if (/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i.test(task)
      || /(?:\+?20)?0?1[0125]\d{8}/.test(compact)) {
    sayStatus("حمايةً للخصوصية، لا ترسل أرقام هواتف أو بريدًا إلكترونيًا إلى Gemini. اطلب منه اختيار جهة الاتصال من تطبيق جهات الاتصال.");
    return;
  }
  if (!navigator.share) {
    sayStatus("المتصفح لا يدعم قائمة المشاركة على هذا الجهاز. افتح Gemini يدويًا واكتب المهمة هناك.");
    return;
  }
  const handoff = [
    "أنت Gemini على هاتف صالح. هذه مهمة واردة من واجهة توتي لمتجر سلاح التلميذ.",
    "استخدم تطبيقات الهاتف المرتبطة بك عند الحاجة، مثل جهات الاتصال وWhatsApp.",
    "لا تطلب أو تستخدم أي رقم هاتف مكتوب في الرسالة. اختر جهة الاتصال من تطبيق جهات الاتصال بعد أن تسأل صالح عن الشخص المقصود إذا لم يكن واضحًا.",
    "اعرض نص الرسالة على صالح واطلب موافقته الصريحة قبل الإرسال. لا تدّعِ الإرسال قبل إتمامه.",
    "لا تعدّل بيانات المتجر أو ترسل رسالة خارجية دون موافقة صريحة.",
    "",
    "المهمة:",
    task
  ].join("\n");
  try {
    await navigator.share({ title: "مهمة من توتي إلى Gemini", text: handoff });
    sayStatus("تم تسليم النص إلى قائمة مشاركة Android. اختر Gemini لإكمال المهمة هناك.");
  } catch (error) {
    if (error?.name === "AbortError") {
      sayStatus("أُغلقت قائمة المشاركة دون إرسال المهمة إلى Gemini.");
    } else {
      sayStatus("تعذرت مشاركة المهمة: " + (error?.message || "خطأ غير معروف."));
    }
  }
});
micStart?.addEventListener("click", () => { prepareTotiAudioPlayback(); startListening(); });
micStop?.addEventListener("click", stopListening);


const geminiTestButton = $("#testGeminiConnection");
const geminiConnectionStatus = $("#geminiConnectionStatus");
geminiTestButton?.addEventListener("click", async () => {
  // The test button is a real user gesture; unlock before any async checks.
  prepareTotiAudioPlayback();
  if (busy) return;
  geminiTestButton.disabled = true;
  if (geminiConnectionStatus) geminiConnectionStatus.textContent = "جارٍ تشغيل توتي واختبار اتصال Gemini…";
  try {
    if (!await isAuthorizedAdmin()) throw new Error("يلزم إكمال PIN والتحقق بالبصمة أولًا.");

    // زر الاختبار هو نقطة تشغيل تجربة توتي: افتح نافذة المحادثة أولًا.
    panel?.classList.add("open");
    panel?.setAttribute("aria-hidden", "false");
    toggle?.setAttribute("aria-expanded", "true");

    // أوقف أي تسجيل سابق، ثم اعرض ترحيب توتي وشغّله بصوت Gemini.
    stopListening();
    const greeting = "أهلاً وسهلاً يا صالح، أنا توتي، مساعدتك في إدارة متجر سلاح التلميذ. جاهزة أساعدك.";
    addMessage(greeting);
    speak(greeting);

    const data = await requestTotiChat("اختبار اتصال توتي. أجيبي بجملة قصيرة تؤكد نجاح الاختبار.");
    const success = "اتصال Gemini ناجح. " + (data.model ? "النموذج: " + data.model : "");
    if (geminiConnectionStatus) geminiConnectionStatus.textContent = success;
    addMessage("نتيجة اختبار Gemini: " + data.reply);
    await speak(data.reply);
  } catch (error) {
    const message = error?.message || "فشل اختبار الاتصال.";
    if (geminiConnectionStatus) geminiConnectionStatus.textContent = message;
    addMessage("تعذر إكمال اختبار Gemini: " + message);
  } finally {
    geminiTestButton.disabled = false;
  }
});
