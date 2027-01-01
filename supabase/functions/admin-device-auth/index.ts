import { createClient } from "npm:@supabase/supabase-js@2";
import {
  generateAuthenticationOptions,
  generateRegistrationOptions,
  verifyAuthenticationResponse,
  verifyRegistrationResponse,
} from "jsr:@simplewebauthn/server@13.3.3";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const PUBLISHABLE_KEYS = JSON.parse(Deno.env.get("SUPABASE_PUBLISHABLE_KEYS") || "{}");
const SECRET_KEYS = JSON.parse(Deno.env.get("SUPABASE_SECRET_KEYS") || "{}");
const SUPABASE_ANON_KEY = PUBLISHABLE_KEYS.default || Deno.env.get("SUPABASE_ANON_KEY")!;
const SUPABASE_SERVICE_ROLE_KEY = SECRET_KEYS.default || Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const RP_ID = Deno.env.get("ADMIN_WEBAUTHN_RP_ID")!;
const RP_NAME = Deno.env.get("ADMIN_WEBAUTHN_RP_NAME") || "سلاح التلميذ - إدارة المتجر";
const WEB_ORIGIN = Deno.env.get("ADMIN_WEB_ORIGIN")!;
const ENROLLMENT_SECRET = Deno.env.get("ADMIN_WEBAUTHN_ENROLLMENT_SECRET")!;

const corsHeaders = {
  "Access-Control-Allow-Origin": WEB_ORIGIN,
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Vary": "Origin",
};

const json = (data: unknown, status = 200) =>
  new Response(JSON.stringify(data), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });

function toBase64Url(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}
function fromBase64Url(value: string): Uint8Array {
  const base64 = value.replace(/-/g, "+").replace(/_/g, "/");
  const binary = atob(base64 + "=".repeat((4 - base64.length % 4) % 4));
  return Uint8Array.from(binary, (char) => char.charCodeAt(0));
}
function getSessionId(jwt: string): string | null {
  try {
    const payload = jwt.split(".")[1].replace(/-/g, "+").replace(/_/g, "/");
    const claims = JSON.parse(atob(payload + "=".repeat((4 - payload.length % 4) % 4)));
    return typeof claims.session_id === "string" ? claims.session_id : null;
  } catch {
    return null;
  }
}
function safeEqual(a: string, b: string): boolean {
  const left = new TextEncoder().encode(a);
  const right = new TextEncoder().encode(b);
  let diff = left.length ^ right.length;
  const length = Math.max(left.length, right.length);
  for (let i = 0; i < length; i++) diff |= (left[i] || 0) ^ (right[i] || 0);
  return diff === 0;
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return json({ error: "Method not allowed." }, 405);
  const origin = req.headers.get("origin");
  if (!WEB_ORIGIN || origin !== WEB_ORIGIN || !RP_ID || !ENROLLMENT_SECRET) {
    return json({ error: "إعدادات WebAuthn أو مصدر الطلب غير صحيحة." }, 403);
  }
  const authorization = req.headers.get("authorization") || "";
  const token = authorization.startsWith("Bearer ") ? authorization.slice(7) : "";
  if (!token) return json({ error: "يلزم تسجيل الدخول أولًا." }, 401);

  const userClient = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
    global: { headers: { Authorization: `Bearer ${token}` } },
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const service = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  try {
    const { data: userData, error: userError } = await userClient.auth.getUser(token);
    if (userError || !userData.user) return json({ error: "جلسة الدخول غير صالحة." }, 401);
    const user = userData.user;
    const sessionId = getSessionId(token);
    if (!sessionId) return json({ error: "تعذر تحديد جلسة الدخول الحالية. سجّل الدخول مرة أخرى." }, 401);
    const { data: isAdmin, error: adminError } = await userClient.rpc("is_store_admin");
    if (adminError || isAdmin !== true) return json({ error: "هذا الحساب غير مخوّل لإدارة المتجر." }, 403);

    const body = await req.json();
    const action = String(body.action || "");
    const now = new Date();

    if (action === "authentication-options") {
      const { data: credentials, error } = await service
        .from("store_admin_passkeys")
        .select("credential_id, transports")
        .eq("user_id", user.id);
      if (error) throw error;
      if (!credentials?.length) return json({ needsEnrollment: true });
      const options = await generateAuthenticationOptions({
        rpID: RP_ID,
        userVerification: "required",
        allowCredentials: credentials.map((item) => ({
          id: item.credential_id,
          transports: item.transports,
        })),
      });
      await service.from("store_admin_webauthn_challenges").delete()
        .eq("user_id", user.id).eq("purpose", "authentication");
      const { error: saveError } = await service.from("store_admin_webauthn_challenges").insert({
        user_id: user.id, purpose: "authentication", challenge: options.challenge,
        expires_at: new Date(Date.now() + 5 * 60 * 1000).toISOString(),
      });
      if (saveError) throw saveError;
      return json({ options });
    }

    if (action === "registration-options") {
      if (!safeEqual(String(body.enrollmentSecret || ""), ENROLLMENT_SECRET)) {
        return json({ error: "رمز التفعيل غير صحيح." }, 403);
      }
      const { count, error: countError } = await service.from("store_admin_passkeys")
        .select("credential_id", { count: "exact", head: true }).eq("user_id", user.id);
      if (countError) throw countError;
      if ((count || 0) > 0) return json({ error: "تم تسجيل وسيلة تحقق بالفعل. لا يمكن إضافة وسيلة أخرى من هذه الخطوة." }, 403);
      const options = await generateRegistrationOptions({
        rpName: RP_NAME,
        rpID: RP_ID,
        userID: new TextEncoder().encode(user.id),
        userName: user.email || user.id,
        userDisplayName: user.email || "مدير المتجر",
        attestationType: "none",
        timeout: 60000,
        authenticatorSelection: {
          residentKey: "required",
          userVerification: "required",
          authenticatorAttachment: "platform",
        },
        supportedAlgorithmIDs: [-7, -257],
      });
      await service.from("store_admin_webauthn_challenges").delete()
        .eq("user_id", user.id).eq("purpose", "registration");
      const { error: saveError } = await service.from("store_admin_webauthn_challenges").insert({
        user_id: user.id, purpose: "registration", challenge: options.challenge,
        expires_at: new Date(Date.now() + 5 * 60 * 1000).toISOString(),
      });
      if (saveError) throw saveError;
      return json({ options });
    }

    if (action === "registration-verify") {
      const { data: challengeRow, error: challengeError } = await service
        .from("store_admin_webauthn_challenges").select("*")
        .eq("user_id", user.id).eq("purpose", "registration")
        .gt("expires_at", now.toISOString()).order("created_at", { ascending: false }).limit(1).maybeSingle();
      if (challengeError) throw challengeError;
      if (!challengeRow) return json({ error: "انتهت صلاحية طلب التسجيل. ابدأ من جديد." }, 400);
      const { data: consumedChallenge, error: consumeError } = await service
        .from("store_admin_webauthn_challenges").delete()
        .eq("id", challengeRow.id).select("id").maybeSingle();
      if (consumeError) throw consumeError;
      if (!consumedChallenge) return json({ error: "تم استخدام طلب التحقق بالفعل. ابدأ طلبًا جديدًا." }, 409);
      const verification = await verifyRegistrationResponse({
        response: body.response,
        expectedChallenge: challengeRow.challenge,
        expectedOrigin: WEB_ORIGIN,
        expectedRPID: RP_ID,
        requireUserVerification: true,
      });
      if (!verification.verified || !verification.registrationInfo) {
        return json({ error: "لم يتم اعتماد تسجيل وسيلة التحقق." }, 400);
      }
      const info = verification.registrationInfo;
      const credential = info.credential;
      const { error: insertError } = await service.from("store_admin_passkeys").insert({
        credential_id: credential.id,
        user_id: user.id,
        public_key: toBase64Url(credential.publicKey),
        counter: credential.counter,
        transports: credential.transports || [],
        device_type: info.credentialDeviceType,
        backed_up: info.credentialBackedUp,
      });
      if (insertError) throw insertError;
      return json({ verified: true });
    }

    if (action === "authentication-verify") {
      const { data: challengeRow, error: challengeError } = await service
        .from("store_admin_webauthn_challenges").select("*")
        .eq("user_id", user.id).eq("purpose", "authentication")
        .gt("expires_at", now.toISOString()).order("created_at", { ascending: false }).limit(1).maybeSingle();
      if (challengeError) throw challengeError;
      if (!challengeRow) return json({ error: "انتهت صلاحية طلب البصمة. أعد المحاولة." }, 400);
      const { data: consumedChallenge, error: consumeError } = await service
        .from("store_admin_webauthn_challenges").delete()
        .eq("id", challengeRow.id).select("id").maybeSingle();
      if (consumeError) throw consumeError;
      if (!consumedChallenge) return json({ error: "تم استخدام طلب التحقق بالفعل. ابدأ طلبًا جديدًا." }, 409);
      const response = body.response;
      const { data: credentialRow, error: credentialError } = await service
        .from("store_admin_passkeys").select("*")
        .eq("user_id", user.id).eq("credential_id", response?.id).maybeSingle();
      if (credentialError) throw credentialError;
      if (!credentialRow) return json({ error: "وسيلة التحقق هذه غير مسجلة لهذا الحساب." }, 403);
      const verification = await verifyAuthenticationResponse({
        response,
        expectedChallenge: challengeRow.challenge,
        expectedOrigin: WEB_ORIGIN,
        expectedRPID: RP_ID,
        requireUserVerification: true,
        credential: {
          id: credentialRow.credential_id,
          publicKey: fromBase64Url(credentialRow.public_key),
          counter: Number(credentialRow.counter),
          transports: credentialRow.transports,
        },
      });
      if (!verification.verified) return json({ error: "فشل التحقق من التوقيع الحيوي." }, 400);
      const { error: counterUpdateError } = await service.from("store_admin_passkeys").update({
        counter: verification.authenticationInfo.newCounter,
        last_used_at: now.toISOString(),
      }).eq("credential_id", credentialRow.credential_id);
      if (counterUpdateError) throw counterUpdateError;
      const { error: cleanupError } = await service.from("store_admin_mfa_sessions")
        .delete().lt("expires_at", now.toISOString());
      if (cleanupError) throw cleanupError;
      // Keep the verified manager session active for a normal workday, while
      // retaining the server-side expiry and the required PIN + biometric login.
      const ADMIN_MFA_SESSION_TTL_MS = 8 * 60 * 60 * 1000;
      const expiresAt = new Date(Date.now() + ADMIN_MFA_SESSION_TTL_MS).toISOString();
      const { error: sessionError } = await service.from("store_admin_mfa_sessions").upsert({
        user_id: user.id, session_id: sessionId, verified_at: now.toISOString(), expires_at: expiresAt,
      });
      if (sessionError) throw sessionError;
      return json({ verified: true, expiresAt });
    }

    if (action === "logout") {
      const { error } = await service.from("store_admin_mfa_sessions").delete().eq("user_id", user.id).eq("session_id", sessionId);
      if (error) throw error;
      return json({ loggedOut: true });
    }

    return json({ error: "طلب غير معروف." }, 400);
  } catch (error) {
    console.error("admin-webauthn error:", error);
    return json({ error: error instanceof Error ? error.message : "حدث خطأ داخلي." }, 400);
  }
});
