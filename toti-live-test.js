import { storeSupabase, SUPABASE_PUBLISHABLE_KEY } from "./store-api.js";

const STAGING_URL = "https://asgrkljcnruvnqlfavnq.supabase.co";
const STAGING_PUBLISHABLE_KEY = "sb_publishable__cLEY_VfGcxWgWY29CHfMA_JpkGt78K";
const statusNode = document.querySelector("#status");
const transcriptNode = document.querySelector("#transcript");
const startButton = document.querySelector("#start");
const stopButton = document.querySelector("#stop");
const remoteAudio = document.querySelector("#remoteAudio");
let peer = null;
let micStream = null;
let dataChannel = null;
let sessionStarted = false;

function setStatus(message) {
  statusNode.textContent = message;
}
function addTranscript(message) {
  if (transcriptNode.textContent === "سيظهر هنا نص الحوار عند توفره.") transcriptNode.textContent = "";
  transcriptNode.textContent += (transcriptNode.textContent ? "\n" : "") + message;
  transcriptNode.scrollTop = transcriptNode.scrollHeight;
}
function waitForIceGathering(pc, timeoutMs = 8000) {
  if (pc.iceGatheringState === "complete") return Promise.resolve();
  return new Promise(resolve => {
    const timer = setTimeout(() => {
      pc.removeEventListener("icegatheringstatechange", check);
      resolve();
    }, timeoutMs);
    function check() {
      if (pc.iceGatheringState === "complete") {
        clearTimeout(timer);
        pc.removeEventListener("icegatheringstatechange", check);
        resolve();
      }
    }
    pc.addEventListener("icegatheringstatechange", check);
  });
}

async function startLive() {
  if (sessionStarted) return;
  startButton.disabled = true;
  setStatus("بنتحقق من جلسة المدير ونجهز اتصال Gemini Live…");
  try {
    const { data: { session }, error: sessionError } = await storeSupabase.auth.getSession();
    if (sessionError || !session?.access_token) throw new Error("افتح لوحة الإدارة في نفس المتصفح وسجّل الدخول بالبصمة أولًا.");

    const tokenResponse = await fetch(STAGING_URL + "/functions/v1/toti-live-session", {
      method: "POST",
      headers: {
        "Authorization": "Bearer " + session.access_token,
        "apikey": STAGING_PUBLISHABLE_KEY,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ mode: "voice-test" }),
    });
    const tokenData = await tokenResponse.json().catch(() => ({}));
    if (!tokenResponse.ok) throw new Error(tokenData.error || "تعذر تجهيز جلسة توتي Live.");

    setStatus("اطلب إذن الميكروفون، وبعدها ابدأ الكلام مع توتي.");
    micStream = await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
    });
    peer = new RTCPeerConnection();
    peer.addEventListener("track", event => {
      const [stream] = event.streams;
      if (stream) {
        remoteAudio.srcObject = stream;
        remoteAudio.play().catch(() => setStatus("اضغط تشغيل الصوت في مشغل الصوت إذا لم يبدأ تلقائيًا."));
      }
    });
    peer.addEventListener("connectionstatechange", () => {
      if (peer?.connectionState === "connected") setStatus("توتي معاك دلوقتي. اتكلم براحتك.");
      if (peer?.connectionState === "failed" || peer?.connectionState === "disconnected") {
        setStatus("اتصال الصوت انقطع. أنهِ الجلسة وابدأ من جديد.");
      }
    });
    micStream.getTracks().forEach(track => peer.addTrack(track, micStream));
    dataChannel = peer.createDataChannel("events");
    dataChannel.addEventListener("open", () => setStatus("الاتصال جاهز؛ توتي بتسمعك."));
    dataChannel.addEventListener("message", event => {
      try {
        const item = JSON.parse(event.data);
        if (item.event_type === "output.transcript.delta" && item.text && item.transcription_type !== "interim") {
          addTranscript((item.source === "user" ? "أنت: " : "توتي: ") + item.text);
        } else if (item.event_type === "error") {
          setStatus("Gemini أبلغ عن خطأ في جلسة الصوت.");
        } else if (item.event_type === "interaction.requires_reconnection") {
          setStatus("Gemini يطلب إعادة الاتصال. أنهِ الجلسة وابدأ من جديد.");
        }
      } catch (_) {}
    });

    const offer = await peer.createOffer();
    await peer.setLocalDescription(offer);
    await waitForIceGathering(peer);
    const sdpResponse = await fetch(
      "https://generativelanguage.googleapis.com/v1beta/interactions/" +
      encodeURIComponent(tokenData.interactionId) +
      ":webrtc?auth_token=" + encodeURIComponent(tokenData.authToken),
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ offer_sdp: peer.localDescription.sdp }),
      },
    );
    const answer = await sdpResponse.json().catch(() => ({}));
    if (!sdpResponse.ok || !answer.answer_sdp) {
      throw new Error("تعذر تأسيس قناة الصوت مع Gemini. راجع حدود الحساب أو إعداد النموذج.");
    }
    await peer.setRemoteDescription({ type: "answer", sdp: answer.answer_sdp });
    sessionStarted = true;
    stopButton.disabled = false;
    setStatus("تم الاتصال. قول لتوتي: اختبار توتي.");
  } catch (error) {
    await stopLive();
    setStatus(error?.message || "تعذر بدء تجربة توتي Live.");
  } finally {
    startButton.disabled = false;
  }
}

async function stopLive() {
  sessionStarted = false;
  if (dataChannel) { try { dataChannel.close(); } catch (_) {} dataChannel = null; }
  if (peer) { try { peer.close(); } catch (_) {} peer = null; }
  if (micStream) {
    micStream.getTracks().forEach(track => track.stop());
    micStream = null;
  }
  remoteAudio.pause();
  remoteAudio.srcObject = null;
  stopButton.disabled = true;
  startButton.disabled = false;
  setStatus("انتهت المحادثة وتم إيقاف الميكروفون.");
}

startButton.addEventListener("click", startLive);
stopButton.addEventListener("click", stopLive);
window.addEventListener("pagehide", stopLive);

(async () => {
  const { data: { session } } = await storeSupabase.auth.getSession();
  setStatus(session?.access_token
    ? "جلسة الدخول موجودة. ابدأ التجربة عندما تكون جاهزًا."
    : "افتح لوحة الإدارة في نفس المتصفح وسجّل الدخول بالبصمة، ثم ارجع لهذه الصفحة.");
})();