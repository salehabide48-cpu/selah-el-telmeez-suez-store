import { createClient } from "npm:@supabase/supabase-js@2";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL") || "";
const PUBLISHABLE_KEYS = JSON.parse(Deno.env.get("SUPABASE_PUBLISHABLE_KEYS") || "{}");
const SUPABASE_KEY = PUBLISHABLE_KEYS.default || Deno.env.get("SUPABASE_ANON_KEY") || "";
const SUPABASE_SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "";
const SHIHAB_API_KEY = Deno.env.get("SHIHAB_API_KEY") || "";
const WEB_ORIGIN = "https://salehabide48-cpu.github.io";
const ALLOWED_VOICE = "eg-f3"; // نورهان فقط
const MAX_TEXT_CHARS = 1000;
const SAFETY_RESERVE_USD = 0.01;
let requestInFlight = false;

const corsHeaders = {
  "Access-Control-Allow-Origin": WEB_ORIGIN,
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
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
  if (!SUPABASE_URL || !SUPABASE_KEY || !SUPABASE_SERVICE_ROLE_KEY) return json({ error: "إعداد اتصال Supabase غير مكتمل." }, 503);
  if (!SHIHAB_API_KEY || /\s/.test(SHIHAB_API_KEY)) return json({ error: "الصوت المصري غير متاح حاليًا. الرد النصي فقط؛ لا يوجد تحويل إلى صوت آخر." }, 503);
  if (requestInFlight) return json({ error: "توتي تنطق ردًا آخر الآن. انتظر لحظة." }, 429);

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
    const voice = typeof body.voice === "string" ? body.voice : ALLOWED_VOICE;
    if (!text || text.length > MAX_TEXT_CHARS) return json({ error: "النص المطلوب نطقه يجب ألا يتجاوز 1000 حرف." }, 400);
    if (voice !== ALLOWED_VOICE) return json({ error: "الصوت المعتمد لتوتي هو نورهان فقط." }, 400);

    requestInFlight = true;
    let streamOwnsLock = false;
    try {
      const balanceResponse = await fetch("https://api.shihab.co.uk/v1/balance", {
        headers: { Authorization: `Bearer ${SHIHAB_API_KEY}` },
        signal: AbortSignal.timeout(8000),
      });
      if (!balanceResponse.ok) {
        console.error("Shihab balance check failed:", balanceResponse.status);
        return json({ error: "تعذر التأكد من الرصيد المجاني. أوقفت الصوت المصري لحماية رصيدك." }, 503);
      }
      const balance = await balanceResponse.json().catch(() => ({}));
      const balanceUsd = Number(balance.balance_usd);
      if (!Number.isFinite(balanceUsd)) return json({ error: "تعذر قراءة رصيد Shihab. أوقفت الطلب لحمايتك." }, 503);
      const estimatedCost = text.length * 0.00003;
      if (balanceUsd < estimatedCost + SAFETY_RESERVE_USD) {
        return json({ error: "رصيد Shihab المجاني غير كافٍ لهذا الرد. لم أرسل طلب توليد الصوت؛ الرد النصي فقط." }, 402);
      }

      // Atomic server-side character caps: 5,000/day and 100,000/month.
      const serviceClient = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, {
        auth: { persistSession: false, autoRefreshToken: false },
      });
      const { data: usageRows, error: usageError } = await serviceClient.rpc("reserve_toti_voice_usage", {
        p_characters: text.length,
      });
      const usage = Array.isArray(usageRows) ? usageRows[0] : usageRows;
      if (usageError || !usage || usage.allowed !== true) {
        return json({
          error: usageError
            ? "تعذر التأكد من حد الاستخدام الآمن. أوقفت الصوت المصري لحماية رصيدك."
            : "توتي وصلت للحد الآمن للصوت المصري: 5,000 حرف يوميًا أو 100,000 حرف شهريًا. الرد النصي فقط.",
        }, usageError ? 503 : 429);
      }

      const speechResponse = await fetch("https://api.shihab.co.uk/v1/speak", {
        method: "POST",
        headers: { Authorization: `Bearer ${SHIHAB_API_KEY}`, "Content-Type": "application/json" },
        body: JSON.stringify({ text, voice, dialect: "eg", format: "mp3", model: "shihab-tts-v1" }),
        signal: AbortSignal.timeout(30000),
      });
      if (!speechResponse.ok) {
        const providerError = await speechResponse.json().catch(() => ({}));
        const status = speechResponse.status === 402 ? 402 : speechResponse.status === 429 ? 429 : 502;
        return json({
          error: status === 402
            ? "انتهى رصيد Shihab المجاني. لم يتم شحن الرصيد أو التحويل إلى خدمة مدفوعة."
            : status === 429
              ? "خدمة الصوت مشغولة حاليًا. الرد النصي فقط؛ لا يوجد تحويل إلى صوت آخر."
              : "تعذر توليد الصوت المصري. الرد النصي فقط؛ لا يوجد تحويل إلى صوت آخر.",
          providerCode: typeof providerError.code === "string" ? providerError.code : undefined,
        }, status);
      }
      if (!speechResponse.body) return json({ error: "لم يصل بث صوتي من Shihab." }, 502);
      // Keep the per-isolate lock until the browser finishes reading or cancels the audio stream.
      const upstreamReader = speechResponse.body.getReader();
      let lockReleased = false;
      const releaseStreamLock = () => {
        if (lockReleased) return;
        lockReleased = true;
        requestInFlight = false;
      };
      const streamedBody = new ReadableStream<Uint8Array>({
        async pull(controller) {
          try {
            const { done, value } = await upstreamReader.read();
            if (done) {
              controller.close();
              releaseStreamLock();
            } else {
              controller.enqueue(value);
            }
          } catch (streamError) {
            controller.error(streamError);
            releaseStreamLock();
          }
        },
        async cancel(reason) {
          try {
            await upstreamReader.cancel(reason);
          } finally {
            releaseStreamLock();
          }
        },
      });
      const streamedResponse = new Response(streamedBody, {
        status: 200,
        headers: {
          ...corsHeaders,
          "Content-Type": speechResponse.headers.get("content-type") || "audio/mpeg",
          "Cache-Control": "no-store, no-transform",
          "X-Toti-Voice": voice,
          "X-Toti-Estimated-Cost-Usd": estimatedCost.toFixed(6),
          "X-Request-Id": speechResponse.headers.get("x-request-id") || "",
        },
      });
      streamOwnsLock = true;
      return streamedResponse;
    } finally {
      if (!streamOwnsLock) requestInFlight = false;
    }
  } catch (error) {
    console.error("toti-voice error:", error instanceof Error ? error.message : "unknown error");
    return json({ error: "تعذر تشغيل الصوت المصري. الرد النصي فقط؛ لا يوجد تحويل إلى صوت آخر." }, 500);
  }
});
