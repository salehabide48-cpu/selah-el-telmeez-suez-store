import asyncio
import os
from pathlib import Path

import httpx
from fastapi import FastAPI, Header, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import Response
from pydantic import BaseModel, Field
from gradio_client import Client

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

def generate_mariam_audio(text: str) -> bytes:
    # VoiceTut documented Gradio API:
    # /synthesize(text, language, voice_mode, speaker, ref_audio, ref_text,
    #             num_step, guidance, speed, normalize)
    result = get_voice_client().predict(
        text,
        LANGUAGE,
        "speaker",
        VOICE,
        None,
        "",
        32,
        2.0,
        1.0,
        True,
        api_name="/synthesize",
    )
    output = result[0] if isinstance(result, (tuple, list)) else result
    if isinstance(output, dict):
        output = output.get("path") or output.get("name")
    else:
        output = getattr(output, "path", output)
    if not output:
        raise RuntimeError("VoiceTut returned no audio file")
    audio_path = Path(str(output))
    if not audio_path.is_file():
        raise RuntimeError("VoiceTut audio file is unavailable")
    return audio_path.read_bytes()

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
        raise HTTPException(status_code=504, detail="VoiceTut took too long to generate Mariam's voice") from exc
    except Exception as exc:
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
