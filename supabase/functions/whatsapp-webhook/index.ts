import { createClient } from "npm:@supabase/supabase-js@2";

type JsonRecord = Record<string, unknown>;

function asRecord(value: unknown): JsonRecord | null {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return null;
  return value as JsonRecord;
}

function records(value: unknown): JsonRecord[] {
  if (!Array.isArray(value)) return [];
  return value.map(asRecord).filter((item): item is JsonRecord => item !== null);
}

function stringValue(value: unknown): string | null {
  return typeof value === "string" && value.length > 0 ? value : null;
}

function secureEquals(left: string, right: string): boolean {
  if (left.length !== right.length) return false;
  let difference = 0;
  for (let index = 0; index < left.length; index += 1) {
    difference |= left.charCodeAt(index) ^ right.charCodeAt(index);
  }
  return difference === 0;
}

async function validSignature(body: Uint8Array, header: string | null, appSecret: string): Promise<boolean> {
  const match = header?.match(/^sha256=([a-f0-9]{64})$/i);
  if (!match) return false;

  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(appSecret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const digest = new Uint8Array(await crypto.subtle.sign("HMAC", key, body));
  const expected = Array.from(digest, byte => byte.toString(16).padStart(2, "0")).join("");
  return secureEquals(expected, match[1].toLowerCase());
}

function messagesFromWebhook(payload: JsonRecord): JsonRecord[] {
  const messages: JsonRecord[] = [];

  for (const entry of records(payload.entry)) {
    for (const change of records(entry.changes)) {
      const value = asRecord(change.value);
      if (!value) continue;

      const metadata = asRecord(value.metadata);
      const phoneNumberId = stringValue(metadata?.phone_number_id);
      const contactsByWaId = new Map<string, string>();
      for (const contact of records(value.contacts)) {
        const waId = stringValue(contact.wa_id);
        const profile = asRecord(contact.profile);
        const name = stringValue(profile?.name);
        if (waId && name) contactsByWaId.set(waId, name);
      }

      for (const message of records(value.messages)) {
        const messageId = stringValue(message.id);
        const sender = stringValue(message.from);
        const type = stringValue(message.type);
        const timestamp = Number(message.timestamp);
        const messageDate = new Date(timestamp * 1000);
        if (!messageId || !sender || !type || !phoneNumberId || !Number.isFinite(timestamp) ||
            Number.isNaN(messageDate.getTime())) continue;

        messages.push({
          whatsapp_message_id: messageId,
          sender_wa_id: sender,
          sender_name: contactsByWaId.get(sender) ?? null,
          business_phone_number_id: phoneNumberId,
          message_type: type,
          message_content: message,
          message_timestamp: messageDate.toISOString(),
        });
      }
    }
  }

  return messages;
}

Deno.serve(async request => {
  if (request.method === "GET") {
    const url = new URL(request.url);
    const mode = url.searchParams.get("hub.mode");
    const token = url.searchParams.get("hub.verify_token");
    const challenge = url.searchParams.get("hub.challenge");
    const verifyToken = Deno.env.get("WHATSAPP_VERIFY_TOKEN");

    if (mode === "subscribe" && token && challenge && verifyToken && secureEquals(token, verifyToken)) {
      return new Response(challenge, { status: 200, headers: { "content-type": "text/plain" } });
    }
    return new Response("Webhook verification failed.", { status: 403 });
  }

  if (request.method !== "POST") {
    return new Response("Method not allowed.", { status: 405, headers: { allow: "GET, POST" } });
  }

  const appSecret = Deno.env.get("WHATSAPP_APP_SECRET");
  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!appSecret || !supabaseUrl || !serviceRoleKey) {
    console.error("WhatsApp webhook is missing required server configuration.");
    return new Response("Webhook is not configured.", { status: 500 });
  }

  const body = new Uint8Array(await request.arrayBuffer());
  try {
    if (!await validSignature(body, request.headers.get("x-hub-signature-256"), appSecret)) {
      return new Response("Invalid webhook signature.", { status: 401 });
    }
  } catch (error) {
    console.error("WhatsApp webhook signature validation failed:", error);
    return new Response("Unable to validate webhook signature.", { status: 500 });
  }

  let payload: JsonRecord;
  try {
    const parsed: unknown = JSON.parse(new TextDecoder().decode(body));
    const record = asRecord(parsed);
    if (!record) throw new Error("Webhook payload must be a JSON object.");
    payload = record;
  } catch (error) {
    console.error("WhatsApp webhook received invalid JSON:", error);
    return new Response("Invalid JSON payload.", { status: 400 });
  }

  const messages = messagesFromWebhook(payload);
  if (!messages.length) return new Response("EVENT_RECEIVED", { status: 200 });

  const supabase = createClient(supabaseUrl, serviceRoleKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  });
  const { error } = await supabase
    .from("whatsapp_messages")
    .upsert(messages, { onConflict: "whatsapp_message_id", ignoreDuplicates: true });

  if (error) {
    console.error("WhatsApp messages could not be stored:", error.message);
    return new Response("Unable to store messages.", { status: 500 });
  }

  return new Response("EVENT_RECEIVED", { status: 200 });
});
