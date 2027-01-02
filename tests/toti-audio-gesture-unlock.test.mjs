import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const ui = readFileSync(new URL("../toti-admin.js", import.meta.url), "utf8");
const admin = readFileSync(new URL("../admin.js", import.meta.url), "utf8");
const storefront = readFileSync(new URL("../app.js", import.meta.url), "utf8");
const edge = readFileSync(new URL("../supabase/functions/toti-voice/index.ts", import.meta.url), "utf8");
const html = readFileSync(new URL("../admin.html", import.meta.url), "utf8");
const catalogReadMigration = readFileSync(new URL("../supabase/migrations/20270102022919_public_subjects_catalog_read_access.sql", import.meta.url), "utf8");

function orderedWithin(source, startToken, firstToken, secondToken) {
  const start = source.indexOf(startToken);
  assert.notEqual(start, -1, "missing handler: " + startToken);
  const first = source.indexOf(firstToken, start);
  const second = source.indexOf(secondToken, start);
  assert.notEqual(first, -1, "missing in handler: " + firstToken);
  assert.notEqual(second, -1, "missing in handler: " + secondToken);
  assert.ok(first < second, firstToken + " must precede " + secondToken);
}

// Android Chrome requires Web Audio to be resumed inside the trusted gesture.
orderedWithin(ui, 'toggle?.addEventListener("click", async () => {', "prepareTotiAudioPlayback();", "if (!await isAuthorizedAdmin())");
orderedWithin(ui, 'replayGreetingButton?.addEventListener("click", () => {', "prepareTotiAudioPlayback();", "speak(TOTI_GREETING)");
orderedWithin(ui, 'form?.addEventListener("submit", event => {', "prepareTotiAudioPlayback();", "askToti(question)");
orderedWithin(ui, 'micStart?.addEventListener("click", () => {', "prepareTotiAudioPlayback();", "startListening()");
orderedWithin(ui, 'geminiTestButton?.addEventListener("click", async () => {', "prepareTotiAudioPlayback();", "if (busy) return");
assert.match(ui, /remoteTotiAudioContext\.resume\(\)/);
assert.ok(admin.includes('new Event("toti:prepare-speech")'));
assert.ok(admin.includes('new Event("toti:admin-ready")'));
assert.ok(ui.includes("addMessage(TOTI_GREETING)"));
assert.ok(ui.includes("speak(TOTI_GREETING)"));
assert.match(ui, /payload\?\.quotaCheck === "limit_reached"/);
assert.match(ui, /VOICE_QUOTA_STORAGE_KEY/);
assert.match(ui, /function showVoiceQuotaNotice\(scope\)/);
assert.match(ui, /if \(!text \|\| voiceQuotaBlock\) return;/);
assert.match(ui, /وصل صوت توتي للحد المتاح حاليًا/);
assert.doesNotMatch(ui, /function refreshVoiceQuotaBlock\(\)/);
assert.ok(edge.includes('quotaCheck: "unavailable"'));
assert.ok(edge.includes('quotaCheck: "limit_reached"'));
assert.ok(edge.includes('reserve_toti_voice_usage'));
assert.match(edge, /balance\.balance_usd/);
assert.match(edge, /SAFETY_RESERVE_USD/);
assert.doesNotMatch(edge, /shihabPlan !== "free"|freeCredits/);
assert.ok(edge.includes('voice, dialect: "eg", format: "mp3", model: "shihab-tts-v1"'));
assert.match(ui, /decodeAudioData/);
assert.match(ui, /voice: "eg-f3"/);
assert.doesNotMatch(ui, /speechSynthesis|SpeechSynthesisUtterance/);
assert.match(html, /toti-admin\.js\?v=20270102-voice-quota-invoice-v2/);
// Product edits and the customer catalog must share Subjects as the source of truth.
assert.ok(admin.includes('rpc("save_store_product_admin_v2"'));
assert.ok(admin.includes('rpc("get_admin_product_costs"'));
assert.ok(admin.includes("loadSharedProductCatalog()"));
assert.ok(storefront.includes('from("Subjects")'));
assert.ok(storefront.includes("loadSharedProductRows"));
assert.ok(storefront.includes("customerSafeCachedProduct"));
assert.ok(storefront.includes("costPrice: _privateCostPrice"));
assert.doesNotMatch(admin, /originalPrice \* 0\.7/);
assert.doesNotMatch(storefront, /originalPrice \* 0\.7/);
assert.match(catalogReadMigration, /grant select on table public\."Subjects" to anon, authenticated/i);
assert.match(catalogReadMigration, /using \(is_active is distinct from false\)/i);
console.log("Toti restored audio gesture and quota tests passed.");
