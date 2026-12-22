import { createClient } from "npm:@supabase/supabase-js@2";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL") || "";
const PUBLISHABLE_KEYS = JSON.parse(Deno.env.get("SUPABASE_PUBLISHABLE_KEYS") || "{}");
const SUPABASE_KEY = PUBLISHABLE_KEYS.default || Deno.env.get("SUPABASE_ANON_KEY") || "";
const SHIHAB_API_KEY = Deno.env.get("SHIHAB_API_KEY") || "";
const SHIHAB_ZERO_RETENTION_CONFIRMED = Deno.env.get("SHIHAB_ZERO_RETENTION_CONFIRMED") === "true";
const WEB_ORIGIN = "https://salehabide48-cpu.github.io";
const MAX_BYTES = 10 * 1024 * 1024;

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
  if (!SUPABASE_URL || !SUPABASE_KEY) {
    return json({ error: "إعداد اتصال Supabase غير مكتمل." }, 503);
  }
  if (!SHIHAB_API_KEY || /\s/.test(SHIHAB_API_KEY)) {
    return json({ error: "مفتاح Shihab غير مضبوط على الخادم." }, 503);
  }

  if (!SHIHAB_ZERO_RETENTION_CONFIRMED) return json({ error: "لم يتم تأكيد ضبط الاحتفاظ في Shihab على صفر يوم. أوقفت رفع العينة لحماية الخصوصية." }, 503);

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
    if (adminError || isAdmin !== true) return json({ error: "هذا الحساب غير مخوّل." }, 403);
    if (mfaError || mfa !== true) return json({ error: "أكمل التحقق بالبصمة قبل إعداد صوت توتي." }, 403);

    const form = await req.formData();
    if (form.get("consent") !== "true") {
      return json({ error: "يلزم تأكيد وجود موافقة صريحة من صاحبة الصوت قبل الاستنساخ." }, 400);
    }
    const file = form.get("file");
    if (!(file instanceof File)) return json({ error: "لم يتم إرفاق عينة صوت." }, 400);
    if (file.size < 1024 || file.size > MAX_BYTES) {
      return json({ error: "حجم العينة يجب أن يكون أكبر من 1KB ولا يتجاوز 10MB." }, 400);
    }

    const mime = file.type.toLowerCase().split(";")[0].trim();
    const allowed = new Set(["audio/ogg", "audio/mpeg", "audio/mp3", "audio/wav", "audio/x-wav", "audio/mp4", "audio/webm", "audio/flac"]);
    const isOpusOgg = file.name.toLowerCase().endsWith(".opus") && mime === "audio/ogg";
    if (!allowed.has(mime) || (file.name.toLowerCase().endsWith(".opus") && !isOpusOgg)) {
      return json({ error: "صيغة الصوت غير مدعومة. يقبل Shihab OGG/Opus داخل OGG أو MP3 أو WAV أو M4A أو WebM أو FLAC." }, 415);
    }

    const safeName = isOpusOgg ? "wife-voice-sample.ogg" : file.name.replace(/[^a-zA-Z0-9._-]/g, "_").slice(0, 100);
    const upstream = new FormData();
    upstream.append("file", new File([file], safeName, { type: mime }));
    upstream.append("name", "Toti Private Voice");
    upstream.append("consent", "true");
    upstream.append("dialect", "eg");
    upstream.append("gender", "female");
    upstream.append("remove_noise", "true");
    upstream.append("description", "Private Egyptian Arabic voice for the store assistant Toti.");

    const response = await fetch("https://api.shihab.co.uk/v1/voices", {
      method: "POST",
      headers: { Authorization: `Bearer ${SHIHAB_API_KEY}` },
      body: upstream,
      signal: AbortSignal.timeout(45000),
    });
    const result = await response.json().catch(() => ({}));
    if (!response.ok) {
      const status = response.status === 401 || response.status === 403 ? 502 : response.status === 429 ? 429 : 502;
      console.error("Shihab voice enrollment failed:", response.status, result?.code || "provider_error");
      return json({ error: "تعذر إنشاء بصمة الصوت لدى Shihab. لم يتم حفظ العينة في المتجر." }, status);
    }

    // Do not persist or log the uploaded sample. Store the returned voice ID as
    // a Supabase Function Secret (SHIHAB_CLONED_VOICE_ID) after review.
    return json({
      ok: true,
      voice: {
        id: result.id,
        type: result.type,
        name: result.name,
        dialect: result.dialect,
        gender: result.gender,
        reference_seconds: result.reference_seconds,
      },
      next_step: "Set SHIHAB_CLONED_VOICE_ID as a Supabase Function Secret, then enable it only in the isolated test environment.",
    }, 201);
  } catch (error) {
    console.error("toti-voice-enroll error:", error instanceof Error ? error.message : "unknown error");
    return json({ error: "تعذر إكمال إعداد الصوت. لم يتم نشر أي تغيير على المتجر." }, 500);
  }
});
