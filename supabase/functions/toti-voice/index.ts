import { createClient } from "npm:@supabase/supabase-js@2";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL") || "";
const PUBLISHABLE_KEYS = JSON.parse(Deno.env.get("SUPABASE_PUBLISHABLE_KEYS") || "{}");
const SUPABASE_KEY = PUBLISHABLE_KEYS.default || Deno.env.get("SUPABASE_ANON_KEY") || "";
const SUPABASE_SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "";
const SHIHAB_API_KEY = Deno.env.get("SHIHAB_API_KEY") || "";
const WEB_ORIGIN = "https://salehabide48-cpu.github.io";
const ALLOWED_VOICES = new Set(["eg-f3"]);
const MAX_TEXT_CHARS = 1000;

const corsHeaders = {
  "Access-Control-Allow-Origin": WEB_ORIGIN,
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Expose-Headers": "Server-Timing, X-Request-Id",
  "Vary": "Origin",
};
const json = (data: unknown, status = 200) => new Response(JSON.stringify(data), {
  status,
  headers: { ...corsHeaders, "Content-Type": "application/json", "Cache-Control": "no-store" },
});

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return json({ error: "Method not allowed." }, 405);
  if (req.headers.get("origin") !== WEB_ORIGIN) return json({ error: "مصدر الطلب غير مسموح." }, 403);
  if (!SUPABASE_URL || !SUPABASE_KEY || !SUPABASE_SERVICE_ROLE_KEY) {
    return json({ error: "إعداد اتصال Supabase غير مكتمل." }, 503);
  }
  if (!SHIHAB_API_KEY || /\\s/.test(SHIHAB_API_KEY)) {
    return json({ error: "مفتاح خدمة Shihab غير مضبوط في أسرار Supabase." }, 503);
  }

  const authorization = req.headers.get("authorization") || "";
  const token = authorization.startsWith("Bearer ") ? authorization.slice(7) : "";
  if (!token) return json({ error: "يلزم تسجيل الدخول إلى لوحة الإدارة." }, 401);

  try {
    const client = createClient(SUPABASE_URL, SUPABASE_KEY, {
      global: { headers: { Authorization: `Bearer ${token}` } },
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const { data: userData, error: userError } = await client.auth.getUser(token);
    if (userError || !userData.user) return json({ error: "جلسة المدير غير صالحة." }, 401);

    const [{ data: isAdmin, error: adminError }, { data: mfa, error: mfaError }] = await Promise.all([
      client.rpc("is_store_admin"),
      client.rpc("has_store_admin_mfa"),
    ]);
    if (adminError || isAdmin !== true) return json({ error: "هذا الحساب غير مخوّل لاستخدام توتي." }, 403);
    if (mfaError || mfa !== true) return json({ error: "أكمل التحقق بالبصمة قبل استخدام الصوت المصري." }, 403);

    const body = await req.json().catch(() => ({}));
    const text = typeof body.text === "string" ? body.text.trim() : "";
    const voice = typeof body.voice === "string" ? body.voice : "eg-f3";
    if (!text || text.length > MAX_TEXT_CHARS) return json({ error: "النص المطلوب نطقه يجب ألا يتجاوز 1000 حرف." }, 400);
    if (!ALLOWED_VOICES.has(voice)) return json({ error: "الصوت المختار غير مسموح." }, 400);

    const serviceClient = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const { data: usageRows, error: usageError } = await serviceClient.rpc("reserve_toti_voice_usage", {
      p_characters: text.length,
    });
    const usage = Array.isArray(usageRows) ? usageRows[0] : null;
    if (usageError) {
      console.error("toti-voice quota reservation failed:", JSON.stringify({
        code: usageError.code || null,
        message: usageError.message || "unknown quota RPC error",
      }));
      return json({
        error: "تعذر التحقق من سجل الحصة المجانية في قاعدة البيانات. لم يتم طلب صوت من Shihab؛ حاول مرة أخرى لاحقًا.",
        quotaCheck: "unavailable",
      }, 503);
    }
    if (usage?.allowed !== true) {
      console.warn("toti-voice quota limit reached:", JSON.stringify({
        daily_used: Number.isFinite(usage?.daily_used) ? usage.daily_used : null,
        monthly_used: Number.isFinite(usage?.monthly_used) ? usage.monthly_used : null,
      }));
      return json({
        error: "تم بلوغ حد الصوت المجاني لتوتي (5000 حرف يوميًا أو 100000 حرف شهريًا). لم يتم طلب صوت من Shihab.",
        quotaCheck: "limit_reached",
        dailyUsed: Number.isFinite(usage?.daily_used) ? usage.daily_used : null,
        monthlyUsed: Number.isFinite(usage?.monthly_used) ? usage.monthly_used : null,
      }, 429);
    }

    const balanceStartedAt = performance.now();
    const balanceResponse = await fetch("https://api.shihab.co.uk/v1/balance", {
      headers: { Authorization: `Bearer ${SHIHAB_API_KEY}` },
      signal: AbortSignal.any([req.signal, AbortSignal.timeout(12000)]),
    });
    const balanceMs = Math.round(performance.now() - balanceStartedAt);
    console.info("toti-voice balance check:", JSON.stringify({ status: balanceResponse.status, duration_ms: balanceMs }));
    if (!balanceResponse.ok) {
      console.error("Shihab balance check failed:", balanceResponse.status);
      return json({ error: "تعذر التحقق من رصيد Shihab. لم يتم تشغيل أي صوت بديل." }, 503);
    }
    const balance = await balanceResponse.json().catch(() => ({}));
    // Shihab's current plans use credits, not the legacy dollar balance.
    // Toti is intentionally restricted to the Free plan: never spend legacy
    // dollar balances, paid-plan credits, or trigger a top-up.
    const shihabPlan = typeof balance.plan === "string" ? balance.plan.toLowerCase() : "";
    const freeCredits = Number(balance.credits);
    if (shihabPlan !== "free" || !Number.isFinite(freeCredits)) {
      return json({
        error: "لم يتم تأكيد أن حساب Shihab على الخطة المجانية. أوقفت توتي الصوت لحماية رصيدك؛ لن تستخدم أي رصيد مدفوع أو تشحن الحساب.",
        freePlanOnly: true,
      }, 402);
    }
    if (freeCredits < text.length) {
      return json({
        error: "رصيد Shihab المجاني المتبقي لا يكفي لهذا الرد. لم يتم استخدام رصيد مدفوع أو شحن الحساب.",
        freePlanOnly: true,
        freeCreditsRemaining: Math.max(0, Math.floor(freeCredits)),
      }, 402);
    }
    const estimatedCost = 0;

    // The private database guard has reserved this request within the 5,000/day and 100,000/month limits.
    const speechStartedAt = performance.now();
    const speechResponse = await fetch("https://api.shihab.co.uk/v1/speak", {
      method: "POST",
      headers: { Authorization: `Bearer ${SHIHAB_API_KEY}`, "Content-Type": "application/json" },
      body: JSON.stringify({ text, voice, dialect: "eg", format: "mp3", model: "shihab-tts-v1" }),
      signal: AbortSignal.any([req.signal, AbortSignal.timeout(75000)]),
    });
    const speechMs = Math.round(performance.now() - speechStartedAt);
    console.info("toti-voice speech response:", JSON.stringify({ status: speechResponse.status, duration_ms: speechMs, request_id: speechResponse.headers.get("x-request-id") || null }));

    if (!speechResponse.ok) {
      const providerError = await speechResponse.json().catch(() => ({}));
      const status = speechResponse.status === 402 ? 402 : speechResponse.status === 429 ? 429 : 502;
      return json({
        error: status === 402
          ? "انتهى رصيد Shihab. لم يتم شحن الرصيد أو التحويل إلى خدمة مدفوعة."
          : status === 429
            ? "Shihab مشغول حاليًا ورفض طلب نورهان (429). انتظر قليلًا ثم أعد المحاولة؛ لم يتم تشغيل صوت بديل."
            : "Shihab لم يتمكن من توليد صوت نورهان. لم يتم تشغيل صوت بديل.",
        providerCode: typeof providerError.code === "string" ? providerError.code : undefined,
      }, status);
    }

    if (!speechResponse.body) return json({ error: "لم يصل ملف صوت من Shihab. لم يتم تشغيل صوت بديل." }, 502);
    return new Response(speechResponse.body, {
      status: 200,
      headers: {
        ...corsHeaders,
        "Content-Type": speechResponse.headers.get("content-type") || "audio/mpeg",
        "Cache-Control": "no-store, no-transform",
        "X-Toti-Voice": voice,
        "X-Toti-Estimated-Cost-Usd": estimatedCost.toFixed(6),
        "Server-Timing": `shihab_balance;dur=${balanceMs}, shihab_speak;dur=${speechMs}`,
        "X-Request-Id": speechResponse.headers.get("x-request-id") || "",
      },
    });
  } catch (error) {
    if (req.signal.aborted) return new Response(null, { status: 499 });
    console.error("toti-voice error:", error instanceof Error ? error.message : "unknown error");
    return json({ error: "تعذر تشغيل صوت نورهان من Shihab. لم يتم تشغيل صوت بديل." }, 500);
  }
});
