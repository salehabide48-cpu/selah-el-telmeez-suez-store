import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const ui = readFileSync(new URL("../toti-admin.js", import.meta.url), "utf8");
const admin = readFileSync(new URL("../admin.js", import.meta.url), "utf8");
const edge = readFileSync(new URL("../supabase/functions/toti-voice/index.ts", import.meta.url), "utf8");
function orderedWithin(source, startToken, firstToken, secondToken) {
  const start = source.indexOf(startToken);
  assert.notEqual(start, -1, "missing handler: " + startToken);
  const first = source.indexOf(firstToken, start);
  const second = source.indexOf(secondToken, start);
  assert.notEqual(first, -1, "missing in handler: " + firstToken);
  assert.notEqual(second, -1, "missing in handler: " + secondToken);
  assert.ok(first < second, firstToken + " must precede " + secondToken);
}

// Android Chrome requires AudioContext.resume() during a trusted user gesture,
// before asynchronous auth/chat/report requests can consume the activation.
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
assert.match(ui, /function refreshVoiceQuotaBlock\(\)/);
assert.match(ui, /if \(voiceQuotaBlock && refreshVoiceQuotaBlock\(\)\) return;/);
assert.match(ui, /وصل صوت توتي للحد المتاح حاليًا/);
assert.doesNotMatch(ui, /تم بلوغ حد الصوت المجاني لتوتي \(5000 حرف يوميًا أو 100000 حرف شهريًا\)/);
assert.ok(edge.includes('quotaCheck: "unavailable"'));
assert.ok(edge.includes('quotaCheck: "limit_reached"'));
assert.match(edge, /balance\.plan\.toLowerCase\(\) : ""/);
assert.match(edge, /shihabPlan !== "free"/);
assert.match(edge, /freeCredits < text\.length/);
assert.match(edge, /لن تستخدم أي رصيد مدفوع أو تشحن الحساب/);
assert.doesNotMatch(edge, /SAFETY_RESERVE_USD|balanceUsd/);
assert.ok(edge.includes("toti-voice quota reservation failed"));
assert.match(ui, /decodeAudioData/);
assert.match(ui, /voice: "eg-f3"/);
assert.doesNotMatch(ui, /speechSynthesis|SpeechSynthesisUtterance/);
const html = readFileSync(new URL("../admin.html", import.meta.url), "utf8");
assert.match(html, /toti-admin\.js\?v=20270102-voice-quota-block-refresh-v3/);
console.log("Toti Android audio gesture unlock tests passed.");
