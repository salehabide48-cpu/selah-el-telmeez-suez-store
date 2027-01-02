import hmac
import os
from typing import AsyncIterator

import edge_tts
from fastapi import FastAPI, Header, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import StreamingResponse
from pydantic import BaseModel, Field

VOICE = "ar-EG-SalmaNeural"
MAX_TEXT_LENGTH = 1200
EXPECTED_API_KEY = os.environ.get("TTS_API_KEY", "")
SAMPLE_TEXT = "أهلاً وسهلاً يا صالح، أنا توتي، مساعدتك في متجر سلاح التلميذ. أنا معاكي خطوة بخطوة، ونخلّي شغلنا منظم وسهل."

app = FastAPI(title="Toti Edge TTS Test", docs_url=None, redoc_url=None)

app.add_middleware(
    CORSMiddleware,
    allow_origins=[
        "https://salehabide48-cpu.github.io",
    ],
    allow_credentials=False,
    allow_methods=["GET", "POST", "OPTIONS"],
    allow_headers=["Authorization", "Content-Type"],
)


class SpeechRequest(BaseModel):
    text: str = Field(min_length=1, max_length=MAX_TEXT_LENGTH)


def require_api_key(authorization: str | None) -> None:
    if not EXPECTED_API_KEY:
        raise HTTPException(status_code=503, detail="TTS service is not configured")
    supplied = authorization.removeprefix("Bearer ").strip() if authorization else ""
    if not authorization or not authorization.startswith("Bearer ") or not hmac.compare_digest(supplied, EXPECTED_API_KEY):
        raise HTTPException(status_code=401, detail="Unauthorized")


async def stream_speech(text: str) -> AsyncIterator[bytes]:
    communicate = edge_tts.Communicate(text, VOICE)
    async for chunk in communicate.stream():
        if chunk.get("type") == "audio":
            yield chunk["data"]


@app.get("/health")
async def health():
    return {"ok": True, "voice": VOICE}


@app.get("/sample.mp3")
async def sample_mp3():
    return StreamingResponse(
        stream_speech(SAMPLE_TEXT),
        media_type="audio/mpeg",
        headers={
            "Cache-Control": "no-store",
            "X-Content-Type-Options": "nosniff",
            "Content-Disposition": 'inline; filename="toti-salma-sample.mp3"',
        },
    )


@app.post("/tts")
async def text_to_speech(payload: SpeechRequest, authorization: str | None = Header(default=None)):
    require_api_key(authorization)
    text = payload.text.strip()
    if not text:
        raise HTTPException(status_code=400, detail="Text is empty")

    return StreamingResponse(
        stream_speech(text),
        media_type="audio/mpeg",
        headers={
            "Cache-Control": "no-store",
            "X-Content-Type-Options": "nosniff",
            "Content-Disposition": 'inline; filename="toti-test.mp3"',
        },
    )
