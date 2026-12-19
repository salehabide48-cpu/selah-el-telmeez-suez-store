import { createClient } from "npm:@supabase/supabase-js@2";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL") || "";
const PUBLISHABLE_KEYS = JSON.parse(Deno.env.get("SUPABASE_PUBLISHABLE_KEYS") || "{}");
const SUPABASE_KEY = PUBLISHABLE_KEYS.default || Deno.env.get("SUPABASE_ANON_KEY") || "";
const GEMINI_API_KEY = Deno.env.get("GEMINI_API_KEY") || "";
// Fail closed until the owner verifies that this Google AI project has no billing account attached.
const FREE_TIER_CONFIRMED = Deno.env.get("GEMINI_FREE_TIER_CONFIRMED") === "true";
const WEB_ORIGIN = "https://salehabide48-cpu.github.io";
const MODEL = "gemini-2.5-flash";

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

function containsSensitiveData(value: string): boolean {
  const normalized = value
    .replace(/[٠-٩]/g, digit => String("٠١٢٣٤٥٦٧٨٩".indexOf(digit)))
    .replace(/[۰-۹]/g, digit => String("۰۱۲۳۴۵۶۷۸۹".indexOf(digit)));
  const compact = normalized.replace(/[\s().-]/g, "");
  return /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i.test(value)
    || /(?:\+?20)?0?1[0125]\d{8}/.test(compact)
    || /\d{14}/.test(compact)
    || /\b(?:pin|password|passcode|api[_ -]?key|access[_ -]?token|refresh[_ -]?token)\b/i.test(value)
    || /(?:sk-[A-Za-z0-9_-]{12,}|eyJ[A-Za-z0-9_-]{20,})/.test(value)
    || /(?:اسم\s*(?:العميل|الطالب|ولي\s*الأمر)|بيانات\s*(?:العميل|الطالب)|عنوان\s*(?:العميل|التوصيل)|رقم\s*(?:الطلب|الفاتورة)|تفاصيل\s*(?:الطلب|الفاتورة))/i.test(value);
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return json({ error: "Method not allowed." }, 405);
  if (req.headers.get("origin") !== WEB_ORIGIN) return json({ error: "مصدر الطلب غير مسموح." }, 403);
  if (!SUPABASE_URL || !SUPABASE_KEY) return json({ error: "إعداد اتصال Supabase غير مكتمل." }, 503);
  if (!FREE_TIER_CONFIRMED) return json({ error: "توتي متوقفة لحماية رصيدك. يلزم التأكد أولًا أن مشروع Gemini لا يحتوي على وسيلة فوترة مفعّلة." }, 503);
  if (!GEMINI_API_KEY || /\s/.test(GEMINI_API_KEY)) return json({ error: "مفتاح Gemini غير مضبوط. أضف المفتاح وحده في أسرار Supabase بعد إلغاء المفتاح القديم." }, 503);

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
    if (mfaError || mfa !== true) return json({ error: "أكمل التحقق بالبصمة قبل استخدام توتي." }, 403);

    const body = await req.json().catch(() => ({}));
    const message = typeof body.message === "string" ? body.message.trim() : "";
    if (!message || message.length > 1200) return json({ error: "اكتب سؤالًا لا يتجاوز 1200 حرف." }, 400);
    if (containsSensitiveData(message)) return json({ error: "للحفاظ على الخصوصية، لا ترسل بيانات عملاء أو أرقام هواتف أو كلمات مرور أو PIN أو مفاتيح سرية." }, 400);

    const response = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${MODEL}:generateContent`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-goog-api-key": GEMINI_API_KEY },
      body: JSON.stringify({
        system_instruction: { parts: [{ text: "أنتِ توتي، المساعدة الصوتية العربية الخاصة بمدير متجر سلاح التلميذ في السويس. تحدثي بلهجة مصرية مهذبة وودودة، وخاطبي المدير بصيغة المذكر. أجيبي بإيجاز ووضوح. ساعدي في الشرح والتخطيط فقط اعتمادًا على المعلومات التي يذكرها المدير في رسالته. لا تدّعي قراءة قاعدة بيانات المتجر أو الطلبات أو العملاء أو تنفيذ أي إجراء. لا تطلبي بيانات شخصية أو كلمات مرور أو PIN أو مفاتيح سرية. لا تملكين صلاحية تعديل الأسعار أو المخزون أو الطلبات أو إرسال رسائل." }] },
        contents: [{ role: "user", parts: [{ text: message }] }],
        generationConfig: { temperature: 0.4, maxOutputTokens: 500 },
      }),
      signal: AbortSignal.timeout(20000),
    });
    const result = await response.json().catch(() => ({}));
    if (!response.ok) {
      const status = response.status === 429 ? 429 : 502;
      console.error("Gemini request failed:", response.status, result?.error?.status || "provider error");
      return json({ error: response.status === 429
        ? "انتهت الحصة المجانية أو حد الاستخدام. أوقفت توتي الطلب ولن تحاول التحويل إلى خدمة مدفوعة."
        : "تعذر الحصول على رد من Gemini. لم يتم التحويل إلى نموذج أو خدمة مدفوعة." }, status);
    }
    const reply = result?.candidates?.[0]?.content?.parts?.map((part: { text?: string }) => part.text || "").join("").trim();
    if (!reply) return json({ error: "لم يصل رد نصي من Gemini. حاول مرة أخرى." }, 502);
    return json({ reply, model: MODEL });
  } catch (error) {
    console.error("toti-chat error:", error instanceof Error ? error.message : "unknown error");
    return json({ error: "حدث خطأ أثناء معالجة سؤال توتي." }, 500);
  }
});
