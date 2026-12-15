import { createClient } from "npm:@supabase/supabase-js@2";
import {
  generateAuthenticationOptions,
  verifyAuthenticationResponse,
} from "jsr:@simplewebauthn/server@13.3.3";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const PUBLISHABLE_KEYS = JSON.parse(Deno.env.get("SUPABASE_PUBLISHABLE_KEYS") || "{}");
const SECRET_KEYS = JSON.parse(Deno.env.get("SUPABASE_SECRET_KEYS") || "{}");
const ANON_KEY = PUBLISHABLE_KEYS.default || Deno.env.get("SUPABASE_ANON_KEY")!;
const SERVICE_KEY = SECRET_KEYS.default || Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const RP_ID = Deno.env.get("ADMIN_WEBAUTHN_RP_ID")!;
const WEB_ORIGIN = Deno.env.get("ADMIN_WEB_ORIGIN")!;
const ADMIN_USER_ID = Deno.env.get("ADMIN_USER_ID")!;

const corsHeaders = {
  "Access-Control-Allow-Origin": WEB_ORIGIN,
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Vary": "Origin",
};
const json = (data: unknown, status = 200) => new Response(JSON.stringify(data), {
  status, headers: { ...corsHeaders, "Content-Type": "application/json" },
});

function toBase64Url(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}
function fromBase64Url(value: string): Uint8Array {
  const base64 = value.replace(/-/g, "+").replace(/_/g, "/");
  const binary = atob(base64 + "=".repeat((4 - base64.length % 4) % 4));
  return Uint8Array.from(binary, c => c.charCodeAt(0));
}
function getSessionId(jwt: string): string | null {
  try {
    const part = jwt.split(".")[1].replace(/-/g, "+").replace(/_/g, "/");
    const claims = JSON.parse(atob(part + "=".repeat((4 - part.length % 4) % 4)));
    return typeof claims.session_id === "string" ? claims.session_id : null;
  } catch { return null; }
}
async function sha256(value: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return toBase64Url(new Uint8Array(digest));
}
function randomToken(bytes = 32): string {
  const value = new Uint8Array(bytes);
  crypto.getRandomValues(value);
  return toBase64Url(value);
}

Deno.serve(async req => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return json({ error: "Method not allowed." }, 405);
  if (!WEB_ORIGIN || req.headers.get("origin") !== WEB_ORIGIN || !RP_ID || !ADMIN_USER_ID) {
    return json({ error: "إعدادات مصدر الدخول غير صحيحة." }, 403);
  }

  const service = createClient(SUPABASE_URL, SERVICE_KEY, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  try {
    const body = await req.json();
    const action = String(body.action || "");
    const now = new Date();

    // This endpoint intentionally exposes only public credential IDs, never account data.
    if (action === "authentication-options") {
      const { data: credentials, error } = await service
        .from("store_admin_passkeys")
        .select("credential_id, user_id, transports")
        .eq("user_id", ADMIN_USER_ID);
      if (error) throw error;
      if (!credentials?.length) return json({ error: "لا توجد بصمة مسجلة. استخدم طريقة الاسترداد القديمة أولًا." }, 404);

      const options = await generateAuthenticationOptions({
        rpID: RP_ID,
        userVerification: "required",
        allowCredentials: credentials.map(item => ({
          id: item.credential_id,
          transports: item.transports || [],
        })),
      });

      const userIds = [...new Set(credentials.map(item => item.user_id))];
      for (const userId of userIds) {
        await service.from("store_admin_device_auth_challenges").delete().eq("user_id", userId);
        const { error: insertError } = await service.from("store_admin_device_auth_challenges").insert({
          user_id: userId,
          challenge: options.challenge,
          expires_at: new Date(Date.now() + 3 * 60 * 1000).toISOString(),
        });
        if (insertError) throw insertError;
      }
      return json({ options });
    }

    if (action === "authentication-verify") {
      const response = body.response;
      if (!response?.id) return json({ error: "بيانات البصمة غير مكتملة." }, 400);
      const { data: credential, error: credentialError } = await service
        .from("store_admin_passkeys").select("*")
        .eq("user_id", ADMIN_USER_ID).eq("credential_id", response.id).maybeSingle();
      if (credentialError) throw credentialError;
      if (!credential) return json({ error: "هذه البصمة غير مسجلة." }, 403);

      const { data: challenge, error: challengeError } = await service
        .from("store_admin_device_auth_challenges").select("*")
        .eq("user_id", ADMIN_USER_ID).gt("expires_at", now.toISOString())
        .order("created_at", { ascending: false }).limit(1).maybeSingle();
      if (challengeError) throw challengeError;
      if (!challenge) return json({ error: "انتهت صلاحية طلب البصمة. حاول مرة أخرى." }, 400);

      const { data: consumed, error: consumeError } = await service
        .from("store_admin_device_auth_challenges").delete()
        .eq("id", challenge.id).gt("expires_at", now.toISOString()).select("id").maybeSingle();
      if (consumeError) throw consumeError;
      if (!consumed) return json({ error: "تم استخدام طلب التحقق بالفعل." }, 409);

      const verification = await verifyAuthenticationResponse({
        response,
        expectedChallenge: challenge.challenge,
        expectedOrigin: WEB_ORIGIN,
        expectedRPID: RP_ID,
        requireUserVerification: true,
        credential: {
          id: credential.credential_id,
          publicKey: fromBase64Url(credential.public_key),
          counter: Number(credential.counter),
          transports: credential.transports || [],
        },
      });
      if (!verification.verified) return json({ error: "فشل التحقق من البصمة." }, 401);

      const { error: counterError } = await service.from("store_admin_passkeys").update({
        counter: verification.authenticationInfo.newCounter,
        last_used_at: now.toISOString(),
      }).eq("credential_id", credential.credential_id)
        .eq("counter", Number(credential.counter));
      if (counterError) throw counterError;

      const { data: userData, error: userError } = await service.auth.admin.getUserById(credential.user_id);
      if (userError || !userData.user?.email) return json({ error: "تعذر التحقق من حساب المدير." }, 403);
      const { data: linkData, error: linkError } = await service.auth.admin.generateLink({
        type: "magiclink",
        email: userData.user.email,
      });
      if (linkError) throw linkError;
      const tokenHash = linkData.properties?.hashed_token;
      if (!tokenHash) throw new Error("تعذر إنشاء جلسة دخول آمنة.");

      const proof = randomToken();
      const proofHash = await sha256(proof);
      const { error: proofError } = await service.from("store_admin_device_auth_proofs").insert({
        proof_hash: proofHash,
        user_id: credential.user_id,
        expires_at: new Date(Date.now() + 90 * 1000).toISOString(),
      });
      if (proofError) throw proofError;

      return json({ tokenHash, proof });
    }

    if (action === "activate-session") {
      const authorization = req.headers.get("authorization") || "";
      const accessToken = authorization.startsWith("Bearer ") ? authorization.slice(7) : "";
      if (!accessToken) return json({ error: "يلزم إنشاء جلسة الدخول أولًا." }, 401);
      const userClient = createClient(SUPABASE_URL, ANON_KEY, {
        global: { headers: { Authorization: `Bearer ${accessToken}` } },
        auth: { persistSession: false, autoRefreshToken: false },
      });
      const { data: authData, error: authError } = await userClient.auth.getUser(accessToken);
      if (authError || !authData.user) return json({ error: "جلسة الدخول غير صالحة." }, 401);
      const { data: allowed, error: adminError } = await userClient.rpc("is_store_admin");
      if (adminError || allowed !== true) return json({ error: "هذا الحساب غير مخول لإدارة المتجر." }, 403);

      const proof = String(body.proof || "");
      if (proof.length < 30) return json({ error: "إثبات البصمة غير صالح." }, 401);
      const proofHash = await sha256(proof);
      const { data: proofRow, error: proofLookupError } = await service
        .from("store_admin_device_auth_proofs").select("*")
        .eq("proof_hash", proofHash).eq("user_id", authData.user.id)
        .is("used_at", null).gt("expires_at", now.toISOString()).maybeSingle();
      if (proofLookupError) throw proofLookupError;
      if (!proofRow) return json({ error: "انتهت صلاحية إثبات البصمة. أعد المحاولة." }, 401);

      const { data: consumedProof, error: consumeProofError } = await service
        .from("store_admin_device_auth_proofs").update({ used_at: now.toISOString() })
        .eq("proof_hash", proofHash).eq("user_id", authData.user.id)
        .is("used_at", null).gt("expires_at", now.toISOString())
        .select("proof_hash").maybeSingle();
      if (consumeProofError) throw consumeProofError;
      if (!consumedProof) return json({ error: "تم استخدام إثبات البصمة بالفعل." }, 409);

      const sessionId = getSessionId(accessToken);
      if (!sessionId) return json({ error: "تعذر تحديد جلسة المدير." }, 401);
      const expiresAt = new Date(Date.now() + 15 * 60 * 1000).toISOString();
      const { error: mfaError } = await service.from("store_admin_mfa_sessions").upsert({
        user_id: authData.user.id,
        session_id: sessionId,
        verified_at: now.toISOString(),
        expires_at: expiresAt,
      });
      if (mfaError) throw mfaError;
      return json({ verified: true, expiresAt });
    }

    return json({ error: "طلب غير معروف." }, 400);
  } catch (error) {
    console.error("admin-device-auth error:", error);
    return json({ error: "تعذر إتمام طلب الدخول الآمن. حاول مرة أخرى." }, 500);
  }
});
