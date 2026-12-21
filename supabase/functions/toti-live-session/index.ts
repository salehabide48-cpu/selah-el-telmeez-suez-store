import { createClient } from "npm:@supabase/supabase-js@2";

const PRODUCTION_URL = "https://ysqmjfwddmztwtpwfnma.supabase.co";
const PRODUCTION_PUBLISHABLE_KEY = "sb_publishable_kF_gfmZ91FsNDHUMSt4h_A_7cW5953d";
const GEMINI_API_KEY = Deno.env.get("GEMINI_API_KEY") || "";
const FREE_TIER_CONFIRMED = Deno.env.get("GEMINI_FREE_TIER_CONFIRMED") === "true" && Deno.env.get("GEMINI_LIVE_FREE_TRIAL_ENABLED") === "true";
const isAllowedOrigin = (origin: string | null) =>
  origin === "https://salehabide48-cpu.github.io" ||
  Boolean(origin && /^https:\/\/selah-el-telmeez-suez-store-preview-[a-z0-9-]+-salehabide48-cpu\.vercel\.app$/.test(origin));
const recentSessions = new Map<string, number>();

const corsHeaders = (origin: string | null) => ({
  "Access-Control-Allow-Origin": origin && isAllowedOrigin(origin) ? origin : "null",
  "Access-Control-Allow-Headers": "authorization, apikey, x-client-info, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Vary": "Origin",
});
const json = (body: unknown, status = 200, origin: string | null = null) => new Response(JSON.stringify(body), {
  status,
  headers: { ...corsHeaders(origin), "Content-Type": "application/json", "Cache-Control": "no-store" },
});

Deno.serve(async (req: Request) => {
  const origin = req.headers.get("origin");
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders(origin) });
  if (req.method !== "POST") return json({ error: "Method not allowed." }, 405, origin);
  if (!origin || !isAllowedOrigin(origin)) return json({ error: "مصدر الطلب غير مسموح." }, 403, origin);

  const authorization = req.headers.get("authorization") || "";
  const accessToken = authorization.startsWith("Bearer ") ? authorization.slice(7) : "";
  if (!accessToken) return json({ error: "افتح لوحة الإدارة وسجّل الدخول أولًا." }, 401, origin);

  try {
    // Authenticate against the production admin identity only. No production business data is read or changed.
    const adminClient = createClient(PRODUCTION_URL, PRODUCTION_PUBLISHABLE_KEY, {
      global: { headers: { Authorization: `Bearer ${accessToken}` } },
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const { data: userData, error: userError } = await adminClient.auth.getUser(accessToken);
    if (userError || !userData.user) return json({ error: "جلسة المدير غير صالحة. سجّل الدخول مرة أخرى." }, 401, origin);

    const [{ data: isAdmin, error: adminError }, { data: hasMfa, error: mfaError }] = await Promise.all([
      adminClient.rpc("is_store_admin"),
      adminClient.rpc("has_store_admin_access"),
    ]);
    if (adminError || isAdmin !== true) return json({ error: "هذه التجربة متاحة لمدير المتجر فقط." }, 403, origin);
    if (mfaError || hasMfa !== true) return json({ error: "أكمل التحقق بالبصمة قبل تشغيل توتي Live." }, 401, origin);

    const now = Date.now();
    const last = recentSessions.get(userData.user.id) || 0;
    if (now - last < 15_000) return json({ error: "انتظر 15 ثانية قبل بدء جلسة صوتية جديدة." }, 429, origin);
    recentSessions.set(userData.user.id, now);

    if (!FREE_TIER_CONFIRMED) {
      return json({ error: "التجربة متوقفة للحماية: لم يتم تأكيد إعداد Gemini على الخطة المجانية في أسرار Supabase." }, 503, origin);
    }
    if (!GEMINI_API_KEY) {
      return json({ error: "مفتاح GEMINI_API_KEY غير موجود في أسرار مشروع Supabase التجريبي." }, 503, origin);
    }

    const systemInstruction = [
      "أنتِ توتي، مساعدة إدارية مصرية ودودة لمتجر سلاح التلميذ.",
      "هذه جلسة اختبار صوتي مستقلة فقط؛ لا تملكين في هذه الجلسة أي اتصال ببيانات المتجر أو المدرسين أو العملاء أو المبيعات أو المخزون.",
      "تحدثي بعربية مصرية طبيعية بصوت أنثوي دافئ وهادئ، بخفة دم محترمة دون غزل أو مبالغة.",
      "ابدئي بتحية قصيرة: أهلاً يا صالح، أنا توتي. سامعك كويس، ونجرب نتكلم بشكل مباشر.",
      "لا تطلبي أي بيانات شخصية أو أسرار، ولا تدّعي أنك قرأت بيانات المتجر."
    ].join(" ");

    const createResponse = await fetch("https://generativelanguage.googleapis.com/v1beta/interactions", {
      method: "POST",
      signal: AbortSignal.timeout(20_000),
      headers: { "x-goog-api-key": GEMINI_API_KEY, "Content-Type": "application/json" },
      body: JSON.stringify({
        model: "gemini-live-1",
        store: false,
        system_instruction: systemInstruction,
        generation_config: {
          thinking_level: "minimal",
          speech_config: [{ voice: "Kore", language: "ar-EG" }],
        },
      }),
    });
    const created = await createResponse.json().catch(() => ({}));
    if (!createResponse.ok || typeof created.id !== "string") {
      console.error("toti-live-session create status:", createResponse.status);
      return json({
        error: createResponse.status === 429
          ? "وصل Gemini إلى حد الطلبات المجاني حاليًا. جرّب لاحقًا."
          : "تعذر إنشاء جلسة Gemini Live. راجع حالة المفتاح وإتاحة النموذج.",
      }, createResponse.status === 429 ? 429 : 502, origin);
    }

    const tokenResponse = await fetch(`https://generativelanguage.googleapis.com/v1beta/interactions/${encodeURIComponent(created.id)}/auth_tokens`, {
      method: "POST",
      signal: AbortSignal.timeout(15_000),
      headers: { "x-goog-api-key": GEMINI_API_KEY, "Content-Type": "application/json" },
      body: JSON.stringify({ expire_time: new Date(Date.now() + 10 * 60_000).toISOString() }),
    });
    const tokenData = await tokenResponse.json().catch(() => ({}));
    if (!tokenResponse.ok || typeof tokenData.auth_token !== "string") {
      console.error("toti-live-session token status:", tokenResponse.status);
      return json({ error: "تم إنشاء جلسة Gemini لكن تعذر إصدار رمز الاتصال المؤقت." }, 502, origin);
    }

    return json({
      interactionId: created.id,
      authToken: tokenData.auth_token,
      model: "gemini-live-1",
      voice: "Kore",
      expiresAt: tokenData.expires_at || null,
      dataMode: "voice-only-test-no-store-no-store-data",
    }, 200, origin);
  } catch (error) {
    console.error("toti-live-session:", error);
    return json({ error: "تعذر تجهيز جلسة توتي Live. حاول مرة أخرى." }, 500, origin);
  }
});