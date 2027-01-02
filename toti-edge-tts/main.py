import os
from typing import AsyncIterator

import edge_tts
import httpx
from fastapi import FastAPI, Header, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import StreamingResponse
from pydantic import BaseModel, Field

VOICE = "ar-SY-AmanyNeural"
MAX_TEXT_LENGTH = 1200
SUPABASE_URL = os.environ.get("SUPABASE_URL", "").rstrip("/")
SUPABASE_ANON_KEY = os.environ.get("SUPABASE_ANON_KEY", "")

app = FastAPI(title="Toti Amany Edge TTS", docs_url=None, redoc_url=None)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["https://salehabide48-cpu.github.io"],
    allow_credentials=False,
    allow_methods=["GET", "POST", "OPTIONS"],
    allow_headers=["Authorization", "Content-Type", "apikey"],
)


class SpeechRequest(BaseModel):
    text: str = Field(min_length=1, max_length=MAX_TEXT_LENGTH)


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


async def stream_speech(text: str) -> AsyncIterator[bytes]:
    communicate = edge_tts.Communicate(text, VOICE)
    async for chunk in communicate.stream():
        if chunk.get("type") == "audio":
            yield chunk["data"]


@app.get("/health")
async def health():
    # Public only for Railway's deployment healthcheck; no speech is generated here.
    return {"ok": True, "voice": VOICE}


@app.post("/tts")
async def text_to_speech(payload: SpeechRequest, authorization: str | None = Header(default=None)):
    await require_admin_token(authorization)
    text = payload.text.strip()
    if not text:
        raise HTTPException(status_code=400, detail="Text is empty")

    return StreamingResponse(
        stream_speech(text),
        media_type="audio/mpeg",
        headers={
            "Cache-Control": "no-store, no-transform",
            "X-Content-Type-Options": "nosniff",
            "X-Toti-Voice": VOICE,
            "Content-Disposition": 'inline; filename="toti-amany.mp3"',
        },
    )
