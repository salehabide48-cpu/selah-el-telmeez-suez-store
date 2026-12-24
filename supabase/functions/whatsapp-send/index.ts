import { createClient } from "npm:@supabase/supabase-js@2";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL") || "";
const PUBLISHABLE_KEYS = JSON.parse(Deno.env.get("SUPABASE_PUBLISHABLE_KEYS") || "{}");
const SUPABASE_KEY = PUBLISHABLE_KEYS.default || Deno.env.get("SUPABASE_ANON_KEY") || "";
const SUPABASE_SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "";
const WHATSAPP_ACCESS_TOKEN = Deno.env.get("WHATSAPP_ACCESS_TOKEN") || "";
const WHATSAPP_PHONE_NUMBER_ID = Deno.env.get("WHATSAPP_PHONE_NUMBER_ID") || "";
const GRAPH_VERSION = Deno.env.get("WHATSAPP_GRAPH_API_VERSION") || "v26.0";
const WEB_ORIGIN = "https://salehabide48-cpu.github.io";
const WINDOW_MS = 24 * 60 * 60 * 1000;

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

function normalizePhone(value: string): string | null {
  const ascii = value.replace(/[٠-٩]/g, digit => String("٠١٢٣٤٥٦٧٨٩".indexOf(digit))).replace(/[۰-۹]/g, digit => String("۰۱۲۳۴۵۶۷۸۹".indexOf(digit)));
  let digits = ascii.replace(/[\s()+.-]/g, "");
  if (digits.startsWith("00")) digits = digits.slice(2);
  if (/^01[0125]\d{8}$/.test(digits)) digits = "20" + digits.slice(1);
  if (!/^[1-9]\d{7,14}$/.test(digits)) return null;
  return digits;
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return json({ error: "Method not allowed." }, 405);
  if (req.headers.get("origin") !== WEB_ORIGIN) return json({ error: "مصدر الطلب غير مسموح." }, 403);

  if (!SUPABASE_URL || !SUPABASE_KEY || !SUPABASE_SERVICE_ROLE_KEY) {
    return json({ error: "إعداد Supabase الخادمي غير مكتمل." }, 503);
  }
  if (!WHATSAPP_ACCESS_TOKEN || !/^\d{8,32}$/.test(WHATSAPP_PHONE_NUMBER_ID)) {
    return json({ error: "ربط WhatsApp Cloud API غير مكتمل. راجع أسرار WHATSAPP_ACCESS_TOKEN وWHATSAPP_PHONE_NUMBER_ID." }, 503);
  }
  if (!/^v\d+\.\d+$/.test(GRAPH_VERSION)) return json({ error: "إصدار WhatsApp Graph API غير صالح." }, 503);

  const authorization = req.headers.get("authorization") || "";
  const token = authorization.startsWith("Bearer ") ? authorization.slice(7) : "";
  if (!token) return json({ error: "يلزم تسجيل الدخول إلى لوحة الإدارة." }, 401);

  try {
    const adminClient = createClient(SUPABASE_URL, SUPABASE_KEY, {
      global: { headers: { Authorization: `Bearer ${token}` } },
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const { data: userData, error: userError } = await adminClient.auth.getUser(token);
    if (userError || !userData.user) return json({ error: "جلسة المدير غير صالحة." }, 401);

    const [{ data: isAdmin, error: adminError }, { data: mfa, error: mfaError }] = await Promise.all([
      adminClient.rpc("is_store_admin"),
      adminClient.rpc("has_store_admin_mfa"),
    ]);
    if (adminError || isAdmin !== true) return json({ error: "هذا الحساب غير مخوّل لإرسال رسائل المتجر." }, 403);
    if (mfaError || mfa !== true) return json({ error: "أكمل التحقق بالبصمة قبل إرسال WhatsApp." }, 403);

    const body = await req.json().catch(() => ({}));
    const rawTo = typeof body.to === "string" ? body.to.trim() : "";
    const message = typeof body.text === "string" ? body.text.trim() : "";
    const templateName = typeof body.templateName === "string" ? body.templateName.trim() : "";
    const templateLanguage = typeof body.templateLanguage === "string" ? body.templateLanguage.trim() : "ar";
    const templateParams = Array.isArray(body.templateParams)
      ? body.templateParams.filter((value: unknown) => typeof value === "string").map((value: string) => value.trim())
      : [];
    if (body.confirm !== true || body.consentConfirmed !== true) {
      return json({ error: "يلزم تأكيد مراجعة الرسالة وموافقة المستلم على استقبال رسائل WhatsApp." }, 400);
    }
    const to = normalizePhone(rawTo);
    if (!to) return json({ error: "رقم الهاتف غير صالح. أدخل رقمًا دوليًا مثل +201xxxxxxxxx." }, 400);

    let outboundPayload: Record<string, unknown>;
    if (templateName) {
      if (!/^[a-z0-9_]{1,512}$/.test(templateName)) {
        return json({ error: "اسم قالب WhatsApp غير صالح." }, 400);
      }
      if (!/^[a-z]{2}(?:_[A-Z]{2})?$/.test(templateLanguage)) {
        return json({ error: "رمز لغة قالب WhatsApp غير صالح، مثل ar أو ar_EG." }, 400);
      }
      if (templateParams.length > 10 || templateParams.some(value => !value || value.length > 1024)) {
        return json({ error: "متغيرات القالب غير صالحة؛ الحد الأقصى 10 متغيرات نصية." }, 400);
      }
      const template: Record<string, unknown> = {
        name: templateName,
        language: { code: templateLanguage },
      };
      if (templateParams.length) {
        template.components = [{
          type: "body",
          parameters: templateParams.map(text => ({ type: "text", text })),
        }];
      }
      outboundPayload = {
        messaging_product: "whatsapp",
        recipient_type: "individual",
        to,
        type: "template",
        template,
      };
    } else {
      if (!message || message.length > 1000) {
        return json({ error: "اكتب رسالة من 1 إلى 1000 حرف، أو أدخل اسم قالب معتمد." }, 400);
      }

      // Free-form text is permitted only while the recipient's 24-hour customer-service
      // window is open. The webhook records inbound messages with this business phone ID.
      const serviceClient = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, {
        auth: { persistSession: false, autoRefreshToken: false },
      });
      const { data: lastInbound, error: inboundError } = await serviceClient
        .from("whatsapp_messages")
        .select("message_timestamp")
        .eq("sender_wa_id", to)
        .eq("business_phone_number_id", WHATSAPP_PHONE_NUMBER_ID)
        .order("message_timestamp", { ascending: false })
        .limit(1)
        .maybeSingle();

      if (inboundError) {
        console.error("WhatsApp inbound-window lookup failed:", inboundError.message);
        return json({ error: "تعذر التحقق من نافذة المحادثة. لم يتم إرسال الرسالة." }, 503);
      }
      const lastInboundMs = lastInbound?.message_timestamp ? Date.parse(lastInbound.message_timestamp) : NaN;
      if (!Number.isFinite(lastInboundMs) || Date.now() - lastInboundMs > WINDOW_MS || lastInboundMs > Date.now() + 60_000) {
        return json({
          error: "لا توجد نافذة محادثة مفتوحة لهذا الرقم. اطلب من المستلم مراسلة رقم المتجر أولًا، أو استخدم قالبًا معتمدًا من Meta.",
          code: "WHATSAPP_24H_WINDOW_CLOSED",
        }, 409);
      }

      outboundPayload = {
        messaging_product: "whatsapp",
        recipient_type: "individual",
        to,
        type: "text",
        text: { preview_url: false, body: message },
      };
    }

    const response = await fetch(`https://graph.facebook.com/${GRAPH_VERSION}/${WHATSAPP_PHONE_NUMBER_ID}/messages`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${WHATSAPP_ACCESS_TOKEN}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(outboundPayload),
      signal: AbortSignal.timeout(20000),
    });
    const result = await response.json().catch(() => ({}));
    if (!response.ok) {
      const providerCode = Number(result?.error?.code);
      console.error("WhatsApp send failed:", response.status, Number.isFinite(providerCode) ? providerCode : "provider error");
      return json({
        error: providerCode === 131047
          ? "انتهت نافذة المحادثة لدى WhatsApp. لم يتم إرسال الرسالة؛ استخدم قالبًا معتمدًا أو اطلب من المستلم مراسلة المتجر."
          : "رفضت WhatsApp إرسال الرسالة. راجع إعدادات الحساب والرقم والقالب أو صلاحية رمز الوصول.",
        providerCode: Number.isFinite(providerCode) ? providerCode : undefined,
      }, 502);
    }

    const messageId = result?.messages?.[0]?.id;
    if (typeof messageId !== "string" || !messageId.startsWith("wamid.")) {
      return json({ error: "لم يصل تأكيد صالح من WhatsApp. راجع سجل الحساب قبل إعادة الإرسال لتجنب التكرار." }, 502);
    }
    return json({ ok: true, accepted: true, messageId, recipient: to });
  } catch (error) {
    console.error("WhatsApp send function failed:", error instanceof Error ? error.message : "unknown error");
    return json({ error: "تعذر إرسال رسالة WhatsApp. لم يتم تشغيل أي قناة بديلة." }, 500);
  }
});
