import { createClient } from "npm:@supabase/supabase-js@2";

const VERIFY_TOKEN = Deno.env.get("WHATSAPP_WEBHOOK_VERIFY_TOKEN") || "";
const APP_SECRET = Deno.env.get("WHATSAPP_APP_SECRET") || "";
const SUPABASE_URL = Deno.env.get("SUPABASE_URL") || "";
const SECRET_KEYS = JSON.parse(Deno.env.get("SUPABASE_SECRET_KEYS") || "{}");
const SERVICE_ROLE_KEY = SECRET_KEYS.default || Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "";

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", "Cache-Control": "no-store" },
  });

function hex(bytes: Uint8Array): string {
  return [...bytes].map((value) => value.toString(16).padStart(2, "0")).join("");
}

async function validMetaSignature(rawBody: string, signature: string): Promise<boolean> {
  if (!APP_SECRET || !signature.startsWith("sha256=")) return false;
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(APP_SECRET),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const digest = new Uint8Array(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(rawBody)));
  const expected = "sha256=" + hex(digest);
  if (expected.length !== signature.length) return false;
  let mismatch = 0;
  for (let i = 0; i < expected.length; i++) mismatch |= expected.charCodeAt(i) ^ signature.charCodeAt(i);
  return mismatch === 0;
}

Deno.serve(async (req: Request) => {
  if (req.method === "GET") {
    const url = new URL(req.url);
    const mode = url.searchParams.get("hub.mode");
    const token = url.searchParams.get("hub.verify_token");
    const challenge = url.searchParams.get("hub.challenge");
    if (!VERIFY_TOKEN || mode !== "subscribe" || token !== VERIFY_TOKEN || !challenge) {
      return new Response("Forbidden", { status: 403 });
    }
    return new Response(challenge, { status: 200, headers: { "Content-Type": "text/plain" } });
  }

  if (req.method !== "POST") return new Response("Method not allowed", { status: 405 });
  if (!SUPABASE_URL || !SERVICE_ROLE_KEY || !APP_SECRET) {
    console.error("WhatsApp webhook secrets are not configured.");
    return json({ error: "Webhook is not configured." }, 503);
  }

  const rawBody = await req.text();
  const signature = req.headers.get("x-hub-signature-256") || "";
  if (!await validMetaSignature(rawBody, signature)) {
    return json({ error: "Invalid webhook signature." }, 401);
  }

  let payload: any;
  try { payload = JSON.parse(rawBody); }
  catch { return json({ error: "Invalid JSON." }, 400); }

  const messages: Array<Record<string, unknown>> = [];
  for (const entry of Array.isArray(payload?.entry) ? payload.entry : []) {
    for (const change of Array.isArray(entry?.changes) ? entry.changes : []) {
      const value = change?.value || {};
      const contacts = Array.isArray(value.contacts) ? value.contacts : [];
      for (const message of Array.isArray(value.messages) ? value.messages : []) {
        const contact = contacts.find((item: any) => item?.wa_id === message?.from);
        const textBody = typeof message?.text?.body === "string" ? message.text.body : "";
        messages.push({
          wa_message_id: String(message?.id || ""),
          direction: "inbound",
          customer_wa_id: String(message?.from || ""),
          customer_name: typeof contact?.profile?.name === "string" ? contact.profile.name.slice(0, 160) : null,
          message_type: String(message?.type || "unknown").slice(0, 40),
          message_text: textBody.slice(0, 8000),
          message_timestamp: Number.isFinite(Number(message?.timestamp))
            ? new Date(Number(message.timestamp) * 1000).toISOString()
            : null,
          delivery_status: "received",
          raw_payload: message,
        });
      }
    }
  }

  if (!messages.length) return json({ received: true, stored: 0 });

  const validMessages = messages.filter((message) =>
    typeof message.wa_message_id === "string" && message.wa_message_id.length > 0 &&
    typeof message.customer_wa_id === "string" && message.customer_wa_id.length > 0
  );
  const admin = createClient(SUPABASE_URL, SERVICE_ROLE_KEY, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { error } = await admin.from("store_whatsapp_messages")
    .upsert(validMessages, { onConflict: "wa_message_id", ignoreDuplicates: true });
  if (error) {
    console.error("WhatsApp inbound persistence failed:", error.message);
    return json({ error: "Could not persist webhook event." }, 500);
  }
  return json({ received: true, stored: validMessages.length });
});
