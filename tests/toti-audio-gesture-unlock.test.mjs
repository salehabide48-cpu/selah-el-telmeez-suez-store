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

// Unlock playback synchronously from a real gesture before async work begins.
orderedWithin(ui, 'toggle?.addEventListener("click", async () => {', "prepareTotiAudioPlayback();", "if (!await isAuthorizedAdmin())");
orderedWithin(ui, 'replayGreetingButton?.addEventListener("click", () => {', "prepareTotiAudioPlayback();", "speak(TOTI_GREETING)");
orderedWithin(ui, 'form?.addEventListener("submit", event => {', "prepareTotiAudioPlayback();", "askToti(question)");
orderedWithin(ui, 'micStart?.addEventListener("click", () => {', "prepareTotiAudioPlayback();", "startListening()");
orderedWithin(ui, 'geminiTestButton?.addEventListener("click", async () => {', "prepareTotiAudioPlayback();", "if (busy) return");

assert.match(ui, /remoteTotiAudioContext\.resume\(\)/);
assert.ok(admin.includes('new Event("toti:prepare-speech")'));
assert.ok(admin.includes('new Event("toti:admin-ready")'));

// One fixed voice only: Mariam, with no browser/device or legacy voice fallback.
assert.match(ui, /const TOTI_VOICE = "VoiceTut-Mariam"/);
assert.match(ui, /fetch\("https:\/\/toti-edge-tts-test-production\.up\.railway\.app\/tts"/);
assert.ok(ui.includes("session.access_token"));
assert.ok(ui.includes("SUPABASE_PUBLISHABLE_KEY"));
assert.match(ui, /const TOTI_GREETING = "أهلاً يا حبيبي/);
assert.doesNotMatch(ui, /يا صالح|يا باشا/);
assert.doesNotMatch(ui, /speechSynthesis|SpeechSynthesisUtterance|ar-EG-SalmaNeural|Shihab/i);
assert.ok(ui.includes("addMessage(TOTI_GREETING)"));
assert.ok(ui.includes("speak(TOTI_GREETING)"));

// VoiceTut returns WAV, so use the safe AudioContext decode path rather than treating it as MP3.
assert.match(ui, /window\.MediaSource\.isTypeSupported\("audio\/mpeg"\)/);
assert.match(ui, /response\.body\.getReader\(\)/);
assert.match(ui, /appendTotiAudioChunk\(sourceBuffer, value\)/);
assert.match(ui, /playPromise = audio\.play\(\)/);
assert.match(ui, /playDecodedTotiAudio\(new Blob\(chunks, \{ type: "audio\/mpeg" \}\), generation\)/);
assert.match(ui, /await playDecodedTotiAudio\(blob, generation\)/);

assert.match(edge, /VOICE = "Mariam"/);\nassert.match(edge, /LANGUAGE = "arz"/);\nassert.match(edge, /api_name="\\/synthesize"/);\nassert.match(edge, /media_type="audio\\/wav"/);
assert.match(edge, /allow_headers=\["Authorization", "Content-Type", "apikey"\]/);
assert.match(edge, /async def require_admin_token/);
assert.ok(edge.includes('"is_store_admin", "has_store_admin_mfa"'));
assert.match(edge, /async for chunk in communicate\.stream\(\)/);
assert.match(edge, /yield chunk\["data"\]/);
assert.match(edge, /await require_admin_token\(authorization\)/);
assert.match(edge, /@app.get\("\/health"\)/);
assert.doesNotMatch(edge, /@app.get\("\/[^"]*sample/);
assert.doesNotMatch(edge, /@app.get\("\/amany-check/);

assert.match(html, /id="aiAssistantVoiceAmany"/);
assert.match(html, /صوت توتي: أماني السورية/);
assert.match(html, /toti-admin\.js\?v=20270102-safe-report-voice-v2/);
console.log("Toti Mariam WAV playback and admin gesture tests passed.");
