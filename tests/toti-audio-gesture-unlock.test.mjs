import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const ui = readFileSync(new URL("../toti-admin.js", import.meta.url), "utf8");
const admin = readFileSync(new URL("../admin.js", import.meta.url), "utf8");
const edge = readFileSync(new URL("../toti-edge-tts/main.py", import.meta.url), "utf8");
const html = readFileSync(new URL("../admin.html", import.meta.url), "utf8");

function orderedWithin(source, startToken, firstToken, secondToken) {
  const start = source.indexOf(startToken);
  assert.notEqual(start, -1, "missing handler: " + startToken);
  const first = source.indexOf(firstToken, start);
  const second = source.indexOf(secondToken, start);
  assert.notEqual(first, -1, "missing in handler: " + firstToken);
  assert.notEqual(second, -1, "missing in handler: " + secondToken);
  assert.ok(first < second, firstToken + " must precede " + secondToken);
}

orderedWithin(ui, 'toggle?.addEventListener("click", async () => {', "prepareTotiAudioPlayback();", "if (!await isAuthorizedAdmin())");
orderedWithin(ui, 'replayGreetingButton?.addEventListener("click", () => {', "prepareTotiAudioPlayback();", "speak(TOTI_GREETING)");
orderedWithin(ui, 'form?.addEventListener("submit", event => {', "prepareTotiAudioPlayback();", "askToti(question)");
orderedWithin(ui, 'micStart?.addEventListener("click", () => {', "prepareTotiAudioPlayback();", "startListening()");
orderedWithin(ui, 'geminiTestButton?.addEventListener("click", async () => {', "prepareTotiAudioPlayback();", "if (busy) return");

assert.ok(ui.includes("remoteTotiAudioContext.resume()"));
assert.ok(admin.includes('new Event("toti:prepare-speech")'));
assert.ok(admin.includes('new Event("toti:admin-ready")'));

assert.ok(ui.includes('const TOTI_VOICE = "VoiceTut-Mariam"'));
assert.ok(ui.includes('https://toti-edge-tts-test-production.up.railway.app/tts'));
assert.ok(ui.includes("session.access_token"));
assert.ok(ui.includes("SUPABASE_PUBLISHABLE_KEY"));
assert.ok(ui.includes('const TOTI_GREETING = "أهلاً يا حبيبي'));
assert.doesNotMatch(ui, /يا صالح|يا باشا/);
assert.doesNotMatch(ui, /speechSynthesis|SpeechSynthesisUtterance|ar-EG-SalmaNeural|Shihab/i);
assert.ok(ui.includes("addMessage(TOTI_GREETING)"));
assert.ok(ui.includes("speak(TOTI_GREETING)"));

// VoiceTut returns WAV; only MPEG responses may use the MP3 streaming pipeline.
assert.ok(ui.includes('response.headers.get("content-type")'));
assert.ok(ui.includes('responseType.includes("audio/mpeg")'));
assert.ok(ui.includes("await playDecodedTotiAudio(blob, generation)"));

assert.ok(edge.includes('VOICE = "Mariam"'));
assert.ok(edge.includes('LANGUAGE = "arz"'));
assert.ok(edge.includes('api_name="/synthesize"'));
assert.ok(edge.includes('media_type="audio/wav"'));
assert.ok(edge.includes('allow_headers=["Authorization", "Content-Type", "apikey"]'));
assert.ok(edge.includes("async def require_admin_token"));
assert.ok(edge.includes('"is_store_admin", "has_store_admin_mfa"'));
assert.ok(edge.includes("get_voice_client().predict("));
assert.ok(edge.includes("VoiceTut-TTS"));
assert.doesNotMatch(edge, /edge_tts|StreamingResponse/);
assert.ok(edge.includes("await require_admin_token(authorization)"));
assert.ok(edge.includes('@app.get("/health")'));
assert.doesNotMatch(edge, /@app.get\("/[^"]*sample/);
assert.doesNotMatch(edge, /@app.get\("/amany-check/);

assert.ok(html.includes('id="aiAssistantVoiceMariam"'));
assert.ok(html.includes("صوت توتي: مريم المصرية"));
assert.ok(html.includes("toti-admin.js?v=20270102-mariam-voicetut-v1"));
console.log("Toti Mariam WAV playback and admin gesture tests passed.");
