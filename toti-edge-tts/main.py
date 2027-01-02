import asyncio
import io
import logging
import os
import re
import wave
from pathlib import Path

import httpx
from fastapi import FastAPI, Header, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import Response
from pydantic import BaseModel, Field
from gradio_client import Client

logger = logging.getLogger("toti.voice")
VOICE = "Mariam"
LANGUAGE = "arz"
SPACE_ID = os.environ.get("VOICETUT_SPACE_ID", "a7mid/VoiceTut-TTS").strip()
MAX_TEXT_LENGTH = 1200
SUPABASE_URL = os.environ.get("SUPABASE_URL", "").rstrip("/")
SUPABASE_ANON_KEY = os.environ.get("SUPABASE_ANON_KEY", "")
HF_TOKEN = os.environ.get("HF_TOKEN", "").strip() or None

app = FastAPI(title="Toti Mariam VoiceTut TTS", docs_url=None, redoc_url=None)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["https://salehabide48-cpu.github.io"],
    allow_credentials=False,
    allow_methods=["GET", "POST", "OPTIONS"],
    allow_headers=["Authorization", "Content-Type", "apikey"],
)

class SpeechRequest(BaseModel):
    text: str = Field(min_length=1, max_length=MAX_TEXT_LENGTH)

_client = None
_client_lock = asyncio.Lock()

def get_voice_client():
    global _client
    if _client is None:
        _client = Client(SPACE_ID, hf_token=HF_TOKEN, verbose=False)
    return _client

async def require_admin_token(authorization: str | None) -> None:
    if not SUPABASE_URL or not SUPABASE_ANON_KEY:
        raise HTTPException(status_code=503, detail="Admin authentication is not configured")
    if not authorization or not authorization.startswith("Bearer "):
        raise HTTPException(status_code=401, detail="Unauthorized")

    headers = {
        "apikey": SUPABASE_ANON_KEY,
        "Authorization": authorization,
        "Content-Type": "application/json",
    }
    try:
        async with httpx.AsyncClient(timeout=8.0) as client:
            user_response = await client.get(f"{SUPABASE_URL}/auth/v1/user", headers=headers)
            if user_response.status_code != 200:
                raise HTTPException(status_code=401, detail="Invalid admin session")

            for rpc_name in ("is_store_admin", "has_store_admin_mfa"):
                rpc_response = await client.post(
                    f"{SUPABASE_URL}/rest/v1/rpc/{rpc_name}",
                    headers=headers,
                    json={},
                )
                if rpc_response.status_code != 200 or rpc_response.json() is not True:
                    raise HTTPException(status_code=403, detail="Admin or device verification required")
    except HTTPException:
        raise
    except Exception as exc:
        raise HTTPException(status_code=503, detail="Could not verify admin session") from exc

def _encode_audio_tuple(sample_rate, samples) -> bytes:
    """Encode Gradio's (sample_rate, numpy_audio) result as a WAV in memory."""
    import numpy as np

    audio = np.asarray(samples)
    if audio.size == 0:
        raise RuntimeError("VoiceTut returned an empty audio array")
    if audio.ndim == 1:
        channels = 1
    elif audio.ndim == 2:
        # TTS normally returns [samples, channels]; normalize channel-first arrays.
        if audio.shape[0] <= 8 and audio.shape[1] > audio.shape[0]:
            audio = audio.T
        channels = int(audio.shape[1])
    else:
        raise RuntimeError("VoiceTut returned an unsupported audio array shape")

    if np.issubdtype(audio.dtype, np.floating):
        pcm = (np.clip(audio, -1.0, 1.0) * 32767.0).astype("<i2")
    elif audio.dtype == np.int16:
        pcm = audio.astype("<i2", copy=False)
    else:
        pcm = np.clip(audio, -32768, 32767).astype("<i2")

    buffer = io.BytesIO()
    with wave.open(buffer, "wb") as wav_file:
        wav_file.setnchannels(channels)
        wav_file.setsampwidth(2)
        wav_file.setframerate(int(sample_rate))
        wav_file.writeframes(pcm.tobytes())
    return buffer.getvalue()


def _extract_audio_bytes(output) -> bytes:
    # Gradio may return its native (sample_rate, ndarray) Audio tuple.
    if isinstance(output, (tuple, list)) and len(output) == 2:
        sample_rate, samples = output
        if isinstance(sample_rate, (int, float)):
            return _encode_audio_tuple(sample_rate, samples)

    if isinstance(output, dict):
        path = output.get("path") or output.get("name")
        url = output.get("url")
        if path:
            candidate = Path(str(path))
            if candidate.is_file():
                data = candidate.read_bytes()
                if data.startswith(b"RIFF") and data[8:12] == b"WAVE":
                    return data
        if url:
            response = httpx.get(str(url), timeout=30.0, follow_redirects=True)
            response.raise_for_status()
            data = response.content
            if data.startswith(b"RIFF") and data[8:12] == b"WAVE":
                return data
            raise RuntimeError("VoiceTut audio URL did not return a WAV file")

    path = getattr(output, "path", output)
    if isinstance(path, (str, os.PathLike)):
        audio_path = Path(path)
        if audio_path.is_file():
            data = audio_path.read_bytes()
            if data.startswith(b"RIFF") and data[8:12] == b"WAVE":
                return data
            raise RuntimeError("VoiceTut returned an audio file that is not WAV")

    if isinstance(output, (bytes, bytearray)):
        data = bytes(output)
        if data.startswith(b"RIFF") and data[8:12] == b"WAVE":
            return data

    raise RuntimeError(
        f"Unsupported VoiceTut audio result type: {type(output).__name__}"
    )


def _safe_error_message(exc: Exception, request_text: str | None = None) -> str:
    """Return useful upstream diagnostics without logging request text or credentials."""
    message = str(exc)
    if request_text:
        message = message.replace(request_text, "[request text redacted]")
    for secret in (HF_TOKEN, SUPABASE_ANON_KEY):
        if secret:
            message = message.replace(secret, "[secret redacted]")
    message = re.sub(r"(?i)Bearer\\s+[^\\s,;]+", "Bearer [redacted]", message)
    message = re.sub(r"(?i)\\bhf_[A-Za-z0-9]{10,}", "[HF token redacted]", message)
    message = re.sub(r"(?i)(token|api[_-]?key|authorization|secret)([=:\\s]+)[^,\\s]+", r"\\1\\2[redacted]", message)
    message = " ".join(message.split())
    return message[:1200] or "[empty upstream error message]"

def generate_mariam_audio(text: str) -> bytes:
    # Match the live Space app.py event:
    # gen_b.click(run_b_oneshot, [speaker, text, language, ns, gs, sp, nm], ...)
    # The app exposes run_b_oneshot, not a /synthesize endpoint.
    try:
        result = get_voice_client().predict(
            VOICE,
            text,
            "العربية (Egyptian)",
            32,
            2.0,
            1.0,
            True,
            api_name="/run_b_oneshot",
        )
    except Exception as exc:
        logger.error("VoiceTut predict failed (%s): %s", type(exc).__name__, _safe_error_message(exc, text))
        raise

    output = result[0] if isinstance(result, (tuple, list)) else result
    logger.info("VoiceTut predict completed; audio result type=%s", type(output).__name__)
    return _extract_audio_bytes(output)

@app.get("/health")
async def health():
    return {"ok": True, "voice": VOICE, "provider": "VoiceTut-TTS", "space": SPACE_ID}

@app.post("/tts")
async def text_to_speech(payload: SpeechRequest, authorization: str | None = Header(default=None)):
    await require_admin_token(authorization)
    text = payload.text.strip()
    if not text:
        raise HTTPException(status_code=400, detail="Text is empty")

    try:
        async with _client_lock:
            audio_bytes = await asyncio.wait_for(
                asyncio.to_thread(generate_mariam_audio, text),
                timeout=90,
            )
    except asyncio.TimeoutError as exc:
        logger.error("Toti TTS timed out while waiting for VoiceTut")
        raise HTTPException(status_code=504, detail="VoiceTut took too long to generate Mariam's voice") from exc
    except Exception as exc:
        # Log a redacted upstream message only; never log request text or credentials.
        logger.error(
            "Toti TTS failed (%s): %s",
            type(exc).__name__,
            _safe_error_message(exc, text),
        )
        # No device voice or alternate provider is used if the Space is paused or unavailable.
        raise HTTPException(status_code=503, detail="VoiceTut Mariam is temporarily unavailable; no fallback voice was used") from exc

    return Response(
        content=audio_bytes,
        media_type="audio/wav",
        headers={
            "Cache-Control": "no-store, no-transform",
            "X-Content-Type-Options": "nosniff",
            "X-Toti-Voice": "Mariam",
            "X-Toti-TTS-Provider": "VoiceTut-TTS",
            "Content-Disposition": 'inline; filename="toti-mariam.wav"',
        },
    )
