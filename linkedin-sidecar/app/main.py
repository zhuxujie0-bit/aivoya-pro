import os
import time
from datetime import datetime, timezone
from typing import Callable

from fastapi import FastAPI, Request, Response
from fastapi.responses import JSONResponse
from pydantic import BaseModel

from app import session_store
from app.client import LinkedInClient, RealLinkedInClient
from app.errors import (
    AuthenticationFailedError,
    ChallengeRequiredError,
    NotConnectedError,
    RateLimitedError,
    RecordNotFoundError,
    SidecarError,
    ValidationFailedError,
)

VERSION = "0.1.0"

_STATUS_BY_CATEGORY = {
    "not_connected": 401,
    "authentication_failed": 401,
    "challenge_required": 409,
    "validation_failed": 422,
    "record_not_found": 404,
    "rate_limited": 429,
    "provider_unavailable": 502,
    "unknown_provider_error": 502,
}


class ConnectBody(BaseModel):
    email: str
    password: str


class MessageBody(BaseModel):
    profile_ref: str
    text: str


class InviteBody(BaseModel):
    profile_ref: str
    message: str | None = None


def _error_response(exc: SidecarError) -> JSONResponse:
    status = _STATUS_BY_CATEGORY.get(exc.category, 502)
    return JSONResponse(status_code=status, content={"error": {"category": exc.category, "message": str(exc)}})


def create_app(client_factory: Callable[[], LinkedInClient] | None = None, min_delay_seconds: float | None = None) -> FastAPI:
    factory = client_factory or RealLinkedInClient
    client = factory()
    state = {"email": None, "since": None}
    min_delay = min_delay_seconds if min_delay_seconds is not None else float(os.environ.get("LINKEDIN_SIDECAR_MIN_DELAY_SECONDS", "3"))
    last_outbound = {"at": 0.0}

    def enforce_min_delay() -> None:
        wait = min_delay - (time.monotonic() - last_outbound["at"])
        if last_outbound["at"] and wait > 0:
            raise RateLimitedError(f"Min delay {min_delay}s between LinkedIn actions; retry in {wait:.0f}s")
        last_outbound["at"] = time.monotonic()

    app = FastAPI(title="aivoya-linkedin-sidecar", version=VERSION)

    @app.exception_handler(SidecarError)
    async def sidecar_error_handler(_request: Request, exc: SidecarError) -> JSONResponse:
        if isinstance(exc, ChallengeRequiredError):
            state["email"] = None
            state["since"] = None
        return _error_response(exc)

    @app.get("/health")
    def health() -> dict:
        return {"ok": True, "version": VERSION}

    @app.post("/session")
    def connect(body: ConnectBody) -> dict:
        stored = session_store.load_session(body.email)
        cookies = stored.get("cookies") if stored else None
        client.connect(body.email, body.password, cookies=cookies)
        state["email"] = body.email
        state["since"] = datetime.now(timezone.utc).isoformat()
        cookies_out = client.cookies or {}
        session_store.save_session(body.email, cookies_out, state["since"])
        return {"status": "connected"}

    @app.get("/session/status")
    def session_status() -> dict:
        if client.is_connected() and state["email"]:
            return {"connected": True, "email": state["email"], "since": state["since"]}
        stored = session_store.load_any_session()
        if stored and client.is_connected():
            return {"connected": True, "email": stored.get("email"), "since": stored.get("connected_at")}
        return {"connected": False, "email": None, "since": None}

    @app.delete("/session")
    def disconnect() -> dict:
        if state["email"]:
            session_store.delete_session(state["email"])
        client.disconnect()
        state["email"] = None
        state["since"] = None
        return {"status": "disconnected"}

    @app.get("/profile")
    def profile(ref: str) -> dict:
        raw = client.get_profile(ref)
        public_id = raw.get("public_id") or raw.get("publicId") or ref.rstrip("/").split("/")[-1]
        return {
            "public_id": public_id,
            "full_name": raw.get("full_name") or f"{raw.get('firstName', '')} {raw.get('lastName', '')}".strip(),
            "headline": raw.get("headline") or "",
            "title": raw.get("title"),
            "company_name": raw.get("company_name") or raw.get("companyName"),
            "about": raw.get("about") or raw.get("summary"),
            "location": raw.get("location") or raw.get("geoLocationName"),
            "profile_url": raw.get("profile_url") or f"https://www.linkedin.com/in/{public_id}",
        }

    @app.get("/search/people")
    def search_people(keywords: str, limit: int = 10) -> dict:
        if not 1 <= limit <= 100:
            raise ValidationFailedError("limit must be between 1 and 100")
        results = client.search_people(keywords, limit)
        normalized = []
        for raw in results:
            public_id = raw.get("public_id") or raw.get("public_id".replace("_", "")) or raw.get("urn_id") or ""
            normalized.append({
                "public_id": public_id,
                "full_name": raw.get("full_name") or raw.get("name") or "",
                "headline": raw.get("headline") or raw.get("jobtitle") or "",
                "profile_url": raw.get("profile_url") or (f"https://www.linkedin.com/in/{public_id}" if public_id else ""),
            })
        return {"results": normalized[:limit]}

    @app.get("/conversations")
    def conversations() -> dict:
        return {"conversations": client.list_conversations()}

    @app.get("/conversations/{conversation_id}/messages")
    def conversation_messages(conversation_id: str) -> dict:
        return {"messages": client.get_conversation_messages(conversation_id)}

    @app.get("/media/download")
    def media_download(urn: str | None = None, root_url: str | None = None, artifact: str | None = None):
        data, content_type = client.download_media(urn=urn, root_url=root_url, artifact=artifact)
        return Response(content=data, media_type=content_type or "application/octet-stream")

    @app.post("/messages")
    def send_message(body: MessageBody) -> dict:
        enforce_min_delay()
        return client.send_message(body.profile_ref, body.text)

    @app.post("/invites")
    def send_invite(body: InviteBody) -> dict:
        enforce_min_delay()
        client.send_invite(body.profile_ref, body.message)
        return {"status": "sent"}

    return app


app = create_app()
