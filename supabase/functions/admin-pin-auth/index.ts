import { createClient } from "npm:@supabase/supabase-js@2";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SECRET_KEYS = JSON.parse(Deno.env.get("SUPABASE_SECRET_KEYS") || "{}");
const SUPABASE_SERVICE_ROLE_KEY = SECRET_KEYS.default || Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "";
const SUPABASE_ANON_KEY = Deno.env.get("SUPABASE_ANON_KEY") || "";
const WEB_ORIGIN = "https://salehabide48-cpu.github.io";
const ADMIN_PIN = Deno.env.get("ADMIN_PIN") || "";
const ADMIN_LOGIN_EMAIL = (Deno.env.get("ADMIN_LOGIN_EMAIL") || "").trim().toLowerCase();

const corsHeaders = {
  "Access-Control-Allow-Origin": WEB_ORIGIN,
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Vary": "Origin",
};
const json = (data: unknown, status = 200) =>
  new Response(JSON.stringify(data), { status, headers: { ...corsHeaders, "Content-Type": "application/json" } });

function constantTimeEqual(a: string, b: string) {
  const x = new TextEncoder().encode(a);
  const y = new TextEncoder().encode(b);
  let diff = x.length ^ y.length;
  for (let i = 0; i < Math.max(x.length, y.length); i++) diff |= (x[i] || 0) ^ (y[i] || 0);
  return diff === 0;
}
async function sha256(value: string) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return [...new Uint8Array(digest)].map(v => v.toString(16).padStart(2, "0")).join("");
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return json({ error: "Method not allowed." }, 405);
  if (req.headers.get("origin") !== WEB_ORIGIN) return json({ error: "مصدر الطلب غير مسموح." }, 403);
  if (!ADMIN_PIN || !ADMIN_LOGIN_EMAIL || !SUPABASE_SERVICE_ROLE_KEY) {
    return json({ error: "إعدادات دخول PIN غير مكتملة في Supabase Secrets." }, 503);
  }

  try {
    const body = await req.json();
    const pin = String(body.pin || "");
    if (!/^\d{4,12}$/.test(pin)) return json({ error: "رمز PIN غير صحيح." }, 400);

    const forwarded = req.headers.get("x-forwarded-for") || "unknown";
    const ip = forwarded.split(",")[0].trim().slice(0, 100) || "unknown";
    const ipHash = await sha256(ip);
    const service = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, {
      auth: { persistSession: false, autoRefreshToken: false },
    });

    const { count, error: countError } = await service.from("store_admin_pin_attempts")
      .select("id", { count: "exact", head: true })
      .eq("ip_hash", ipHash)
      .gte("attempted_at", new Date(Date.now() - 15 * 60 * 1000).toISOString());
    if (countError) throw countError;
    if ((count || 0) >= 5) return json({ error: "تم تجاوز عدد المحاولات. انتظر 15 دقيقة ثم حاول مجددًا." }, 429);

    const { error: logError } = await service.from("store_admin_pin_attempts").insert({ ip_hash: ipHash });
    if (logError) throw logError;

    if (!constantTimeEqual(pin, ADMIN_PIN)) {
      return json({ error: "رمز PIN غير صحيح." }, 401);
    }

    const { data: linkData, error: linkError } = await service.auth.admin.generateLink({
      type: "magiclink",
      email: ADMIN_LOGIN_EMAIL,
    });
    if (linkError) throw linkError;
    const userId = linkData.user?.id;
    const tokenHash = linkData.properties?.hashed_token;
    if (!userId || !tokenHash) throw new Error("تعذر إنشاء جلسة دخول المدير.");

    const { data: adminRow, error: adminError } = await service.from("store_admins")
      .select("user_id").eq("user_id", userId).maybeSingle();
    if (adminError) throw adminError;
    if (!adminRow) return json({ error: "الحساب المحدد غير موجود في قائمة مديري المتجر." }, 403);

    await service.from("store_admin_pin_attempts")
      .delete().lt("attempted_at", new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString());

    return json({ email: ADMIN_LOGIN_EMAIL, token_hash: tokenHash });
  } catch (error) {
    console.error("admin-pin-auth:", error);
    return json({ error: "تعذر إتمام تسجيل الدخول الآمن. راجع إعدادات Supabase." }, 500);
  }
});
