import hmac
import os
import httpx
from typing import AsyncIterator

import edge_tts
from fastapi import FastAPI, Header, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import StreamingResponse
from pydantic import BaseModel, Field

VOICE = "ar-SY-AmanyNeural"
HODA_VOICE = "ar-EG-Hoda:DragonLatestNeural"
LAYLA_VOICE = "ar-LB-LaylaNeural"
SHAM_VOICE = "ar-SY-ShamNeural"
AMANY_VOICE = "ar-SY-AmanyNeural"
MAX_TEXT_LENGTH = 1200
EXPECTED_API_KEY = os.environ.get("TTS_API_KEY", "")
SUPABASE_URL = os.environ.get("SUPABASE_URL", "").rstrip("/")
SUPABASE_ANON_KEY = os.environ.get("SUPABASE_ANON_KEY", "")
SAMPLE_TEXT = "أهلاً وسهلاً يا صالح، أنا توتي، مساعدتك في متجر سلاح التلميذ. أنا معاكي خطوة بخطوة، ونخلّي شغلنا منظم وسهل."

app = FastAPI(title="Toti Edge TTS Test", docs_url=None, redoc_url=None)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["https://salehabide48-cpu.github.io"],
    allow_credentials=False,
    allow_methods=["GET", "POST", "OPTIONS"],
    allow_headers=["Authorization", "Content-Type"],
)


class SpeechRequest(BaseModel):
    text: str = Field(min_length=1, max_length=MAX_TEXT_LENGTH)


async def require_admin_token(authorization: str | None) -> None:
    if not SUPABASE_URL or not SUPABASE_ANON_KEY:
        raise HTTPException(status_code=503, detail="Admin authentication is not configured")
    if not authorization or not authorization.startswith("Bearer "):
        raise HTTPException(status_code=401, detail="Unauthorized")
    headers = {"apikey": SUPABASE_ANON_KEY, "Authorization": authorization, "Content-Type": "application/json"}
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


async def voice_is_available(voice: str) -> bool:
    voices = await edge_tts.list_voices()
    return any(item.get("ShortName") == voice for item in voices)


async def stream_speech(text: str, voice: str) -> AsyncIterator[bytes]:
    communicate = edge_tts.Communicate(text, voice)
    async for chunk in communicate.stream():
        if chunk.get("type") == "audio":
            yield chunk["data"]


@app.get("/health")
async def health():
    return {"ok": True, "voice": VOICE, "hoda_check": "/hoda-check", "layla_check": "/layla-check", "sham_check": "/sham-check", "amany_check": "/amany-check"}


@app.get("/hoda-check")
async def hoda_check():
    try:
        available = await voice_is_available(HODA_VOICE)
    except Exception:
        return {"ok": False, "voice": HODA_VOICE, "supported_by_edge_tts": False, "reason": "Could not verify the Edge TTS voice catalogue"}
    return {
        "ok": True,
        "voice": HODA_VOICE,
        "supported_by_edge_tts": available,
        "sample_url": "/hoda-sample.mp3" if available else None,
        "note": "The Azure voice listing alone does not guarantee Edge TTS compatibility.",
    }


@app.get("/sample.mp3")
async def sample_mp3():
    return StreamingResponse(
        stream_speech(SAMPLE_TEXT, VOICE),
        media_type="audio/mpeg",
        headers={
            "Cache-Control": "no-store",
            "X-Content-Type-Options": "nosniff",
            "Content-Disposition": 'inline; filename="toti-salma-sample.mp3"',
        },
    )



@app.get("/layla-check")
async def layla_check():
    try:
        available = await voice_is_available(LAYLA_VOICE)
    except Exception:
        return {"ok": False, "voice": LAYLA_VOICE, "supported_by_edge_tts": False, "reason": "Could not verify the Edge TTS voice catalogue"}
    return {
        "ok": True,
        "voice": LAYLA_VOICE,
        "supported_by_edge_tts": available,
        "sample_url": "/layla-sample.mp3" if available else None,
    }


@app.get("/layla-sample.mp3")
async def layla_sample_mp3():
    if not await voice_is_available(LAYLA_VOICE):
        raise HTTPException(status_code=404, detail="This Layla voice is not available through the Edge TTS service.")
    return StreamingResponse(
        stream_speech(SAMPLE_TEXT, LAYLA_VOICE),
        media_type="audio/mpeg",
        headers={
            "Cache-Control": "no-store",
            "X-Content-Type-Options": "nosniff",
            "Content-Disposition": 'inline; filename="toti-layla-sample.mp3"',
        },
    )


@app.get("/hoda-sample.mp3")
async def hoda_sample_mp3():
    if not await voice_is_available(HODA_VOICE):
        raise HTTPException(status_code=404, detail="This Hoda voice is not available through the Edge TTS service.")
    return StreamingResponse(
        stream_speech(SAMPLE_TEXT, HODA_VOICE),
        media_type="audio/mpeg",
        headers={
            "Cache-Control": "no-store",
            "X-Content-Type-Options": "nosniff",
            "Content-Disposition": 'inline; filename="toti-hoda-sample.mp3"',
        },
    )


@app.get("/sham-check")
async def sham_check():
    try:
        available = await voice_is_available(SHAM_VOICE)
    except Exception:
        return {"ok": False, "voice": SHAM_VOICE, "supported_by_edge_tts": False, "reason": "Could not verify the Edge TTS voice catalogue"}
    return {
        "ok": True,
        "voice": SHAM_VOICE,
        "supported_by_edge_tts": available,
        "sample_url": "/sham-sample.mp3" if available else None,
    }


@app.get("/sham-sample.mp3")
async def sham_sample_mp3():
    if not await voice_is_available(SHAM_VOICE):
        raise HTTPException(status_code=404, detail="This Sham voice is not available through the Edge TTS service.")
    return StreamingResponse(
        stream_speech(SAMPLE_TEXT, SHAM_VOICE),
        media_type="audio/mpeg",
        headers={
            "Cache-Control": "no-store",
            "X-Content-Type-Options": "nosniff",
            "Content-Disposition": 'inline; filename="toti-sham-sample.mp3"',
        },
    )


@app.get("/amany-check")
async def amany_check():
    try:
        available = await voice_is_available(AMANY_VOICE)
    except Exception:
        return {"ok": False, "voice": AMANY_VOICE, "supported_by_edge_tts": False, "reason": "Could not verify the Edge TTS voice catalogue"}
    return {
        "ok": True,
        "voice": AMANY_VOICE,
        "supported_by_edge_tts": available,
        "sample_url": "/amany-sample.mp3" if available else None,
    }


@app.get("/amany-sample.mp3")
async def amany_sample_mp3():
    if not await voice_is_available(AMANY_VOICE):
        raise HTTPException(status_code=404, detail="This Amany voice is not available through the Edge TTS service.")
    return StreamingResponse(
        stream_speech(SAMPLE_TEXT, AMANY_VOICE),
        media_type="audio/mpeg",
        headers={
            "Cache-Control": "no-store",
            "X-Content-Type-Options": "nosniff",
            "Content-Disposition": 'inline; filename="toti-amany-sample.mp3"',
        },
    )


@app.post("/tts")
async def text_to_speech(payload: SpeechRequest, authorization: str | None = Header(default=None)):
    await require_admin_token(authorization)
    text = payload.text.strip()
    if not text:
        raise HTTPException(status_code=400, detail="Text is empty")

    return StreamingResponse(
        stream_speech(text, AMANY_VOICE),
        media_type="audio/mpeg",
        headers={
            "Cache-Control": "no-store, no-transform",
            "X-Content-Type-Options": "nosniff",
            "X-Toti-Voice": AMANY_VOICE,
            "Content-Disposition": 'inline; filename="toti-amany.mp3"',
        },
    )
