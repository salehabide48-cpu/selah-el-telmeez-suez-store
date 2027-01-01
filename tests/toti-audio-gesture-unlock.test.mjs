import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const ui = readFileSync(new URL("../toti-admin.js", import.meta.url), "utf8");
const before = (source, first, second) => {
  const a = source.indexOf(first);
  const b = source.indexOf(second);
  assert.notEqual(a, -1, "missing: " + first);
  assert.notEqual(b, -1, "missing: " + second);
  assert.ok(a < b, first + " must happen before " + second);
};

// Android Chrome requires AudioContext.resume() during a trusted user gesture.
// Unlock on each direct entry point before auth, chat, or report network awaits.
before(ui, 'toggle?.addEventListener("click", async () => {', "prepareTotiAudioPlayback();");
before(ui, 'replayGreetingButton?.addEventListener("click", () => {', "prepareTotiAudioPlayback();");
before(ui, 'form?.addEventListener("submit", event => {', "prepareTotiAudioPlayback();");
before(ui, 'micStart?.addEventListener("click", () => {', "prepareTotiAudioPlayback();");
before(ui, 'geminiTestButton?.addEventListener("click", async () => {', "prepareTotiAudioPlayback();");
assert.match(ui, /remoteTotiAudioContext\.resume\(\)/);
assert.match(ui, /decodeAudioData/);
assert.match(ui, /voice: "eg-f3"/);
assert.doesNotMatch(ui, /speechSynthesis|SpeechSynthesisUtterance/);
const html = readFileSync(new URL("../admin.html", import.meta.url), "utf8");
assert.match(html, /toti-admin\.js\?v=20270102-audio-gesture-unlock-v7/);
console.log("Toti Android audio gesture unlock tests passed.");
