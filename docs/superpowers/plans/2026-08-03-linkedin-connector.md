# LinkedIn Connector Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Connect the platform's existing LinkedIn features (enrichment, outreach drafts, Unibox, lead search, Settings connector card) to real LinkedIn via a Python `open-linkedin-api` sidecar, following the spec at `docs/superpowers/specs/2026-08-03-linkedin-connector-design.md`.

**Architecture:** A FastAPI sidecar (`linkedin-sidecar/`, localhost-only) wraps `open-linkedin-api`. The TypeScript server gains `linkedin-provider.ts` (mock/live modes, same shape as `buyer-intelligence-provider.ts`), `linkedin-api.ts` + `linkedin-runtime.ts` mounted in the existing Vite middleware. Accounts reuse the `ChannelAccount` table with `provider = "linkedin"`; Unibox reuses `Conversation`/`Message` with `channel = "linkedin"`; outreach uses `Message.status = "pending-approval"` (first real use).

**Tech Stack:** Python ≥3.10, FastAPI, uvicorn, pytest, `open-linkedin-api`; TypeScript, Vite middleware, vitest, Prisma 7 (libSQL adapter), React.

## Global Constraints

- No Prisma schema changes. No migrations. All persistence reuses existing models.
- Never silently fall back to mock data when `LINKEDIN_PROVIDER=live` is configured — live mode errors surface as errors.
- LinkedIn account rows MUST NEVER leak into email sending or the SMTP settings card: every email-side `ChannelAccount` query must exclude `provider = "linkedin"`.
- Sidecar binds `127.0.0.1` only. Session cookies stored under `linkedin-sidecar/.session/` (gitignored, mode 600).
- Sidecar HTTP error contract: JSON `{ "error": { "category": string, "message": string } }`; categories: `not_connected` (401), `authentication_failed` (401), `challenge_required` (409), `validation_failed` (422), `record_not_found` (404), `rate_limited` (429), `provider_unavailable` (502).
- Sidecar success payloads use snake_case; the TS provider converts to camelCase in pure normalizer functions.
- LinkedIn invite note limit: 300 characters. Enforced in the TS API layer.
- UI copy is Simplified Chinese, matching existing components.
- TS tests run with `npm run test` (vitest). Python tests run with `cd linkedin-sidecar && python -m pytest`.
- No real LinkedIn credentials in any automated test. Sidecar tests inject a fake client.
- `open-linkedin-api` method names are isolated inside `linkedin-sidecar/app/client.py` ONLY. Everything else depends on the sidecar's own HTTP contract, so upstream library changes touch one file.

---

### Task 1: Sidecar scaffold + session endpoints

**Files:**
- Create: `linkedin-sidecar/requirements.txt`
- Create: `linkedin-sidecar/.gitignore`
- Create: `linkedin-sidecar/app/__init__.py` (empty)
- Create: `linkedin-sidecar/app/errors.py`
- Create: `linkedin-sidecar/app/session_store.py`
- Create: `linkedin-sidecar/app/client.py`
- Create: `linkedin-sidecar/app/main.py`
- Create: `linkedin-sidecar/tests/__init__.py` (empty)
- Create: `linkedin-sidecar/tests/fakes.py`
- Create: `linkedin-sidecar/tests/test_session.py`
- Test: `cd linkedin-sidecar && python -m pytest`

**Interfaces:**
- Consumes: nothing (first task).
- Produces (used by Tasks 2-3 and the TS provider):
  - `POST /session` body `{"email": str, "password": str}` → `{"status": "connected"}` | error contract
  - `GET /session/status` → `{"connected": bool, "email": str | null, "since": str | null}`
  - `DELETE /session` → `{"status": "disconnected"}`
  - `GET /health` → `{"ok": true, "version": "0.1.0"}`
  - `app.errors.ChallengeRequiredError`, `NotConnectedError`, `AuthenticationFailedError`, `RateLimitedError`, `RecordNotFoundError`
  - `app.client.LinkedInClient` protocol + `app.main.create_app(client_factory)` for test injection

- [ ] **Step 1: Create project files and failing test**

`linkedin-sidecar/requirements.txt`:
```
fastapi>=0.115
uvicorn>=0.30
open-linkedin-api>=0.1
pytest>=8
httpx>=0.27
```

`linkedin-sidecar/.gitignore`:
```
.session/
__pycache__/
.pytest_cache/
.venv/
```

`linkedin-sidecar/app/errors.py`:
```python
class SidecarError(Exception):
    category = "unknown_provider_error"


class NotConnectedError(SidecarError):
    category = "not_connected"


class AuthenticationFailedError(SidecarError):
    category = "authentication_failed"


class ChallengeRequiredError(SidecarError):
    category = "challenge_required"


class RateLimitedError(SidecarError):
    category = "rate_limited"


class RecordNotFoundError(SidecarError):
    category = "record_not_found"


class ValidationFailedError(SidecarError):
    category = "validation_failed"
```

`linkedin-sidecar/app/session_store.py`:
```python
import hashlib
import json
import os
from pathlib import Path

SESSION_DIR = Path(__file__).resolve().parent.parent / ".session"


def _path_for(email: str) -> Path:
    digest = hashlib.sha256(email.strip().lower().encode("utf-8")).hexdigest()[:16]
    return SESSION_DIR / f"{digest}.json"


def save_session(email: str, cookies: dict, connected_at: str) -> None:
    SESSION_DIR.mkdir(parents=True, exist_ok=True)
    path = _path_for(email)
    path.write_text(json.dumps({"email": email, "cookies": cookies, "connected_at": connected_at}))
    os.chmod(path, 0o600)


def load_session(email: str) -> dict | None:
    path = _path_for(email)
    if not path.exists():
        return None
    try:
        return json.loads(path.read_text())
    except (json.JSONDecodeError, OSError):
        return None


def load_any_session() -> dict | None:
    if not SESSION_DIR.exists():
        return None
    for path in sorted(SESSION_DIR.glob("*.json")):
        try:
            return json.loads(path.read_text())
        except (json.JSONDecodeError, OSError):
            continue
    return None


def delete_session(email: str) -> None:
    path = _path_for(email)
    if path.exists():
        path.unlink()
```

`linkedin-sidecar/tests/fakes.py`:
```python
from app.errors import ChallengeRequiredError


class FakeLinkedInClient:
    """Test double for app.client.LinkedInClient. No network."""

    def __init__(self, *, challenge: bool = False, bad_password: bool = False):
        self.challenge = challenge
        self.bad_password = bad_password
        self.connected_email: str | None = None
        self.cookies: dict = {}

    def connect(self, email: str, password: str, cookies: dict | None = None) -> None:
        if self.challenge:
            raise ChallengeRequiredError("challenge")
        if self.bad_password:
            from app.errors import AuthenticationFailedError
            raise AuthenticationFailedError("bad credentials")
        self.connected_email = email
        self.cookies = cookies or {"li_at": "fake"}

    def disconnect(self) -> None:
        self.connected_email = None
        self.cookies = {}

    def is_connected(self) -> bool:
        return self.connected_email is not None
```

`linkedin-sidecar/tests/test_session.py`:
```python
from fastapi.testclient import TestClient

from app.main import create_app
from tests.fakes import FakeLinkedInClient


def make_client(**fake_kwargs) -> TestClient:
    fake = FakeLinkedInClient(**fake_kwargs)
    app = create_app(client_factory=lambda: fake)
    return TestClient(app)


def test_health():
    client = make_client()
    response = client.get("/health")
    assert response.status_code == 200
    assert response.json()["ok"] is True


def test_status_starts_disconnected():
    client = make_client()
    body = client.get("/session/status").json()
    assert body == {"connected": False, "email": None, "since": None}


def test_connect_success():
    client = make_client()
    response = client.post("/session", json={"email": "a@b.com", "password": "pw"})
    assert response.status_code == 200
    assert response.json() == {"status": "connected"}
    status = client.get("/session/status").json()
    assert status["connected"] is True
    assert status["email"] == "a@b.com"
    assert status["since"] is not None


def test_connect_challenge_returns_409():
    client = make_client(challenge=True)
    response = client.post("/session", json={"email": "a@b.com", "password": "pw"})
    assert response.status_code == 409
    assert response.json()["error"]["category"] == "challenge_required"


def test_connect_bad_password_returns_401():
    client = make_client(bad_password=True)
    response = client.post("/session", json={"email": "a@b.com", "password": "pw"})
    assert response.status_code == 401
    assert response.json()["error"]["category"] == "authentication_failed"


def test_disconnect():
    client = make_client()
    client.post("/session", json={"email": "a@b.com", "password": "pw"})
    response = client.delete("/session")
    assert response.json() == {"status": "disconnected"}
    assert client.get("/session/status").json()["connected"] is False
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `cd linkedin-sidecar && python -m venv .venv && .venv/bin/pip install -r requirements.txt && .venv/bin/python -m pytest tests/test_session.py -v`
Expected: FAIL — `ModuleNotFoundError: No module named 'app.main'` (collection error).

- [ ] **Step 3: Implement `app/client.py` and `app/main.py`**

`linkedin-sidecar/app/client.py`:
```python
"""Isolation layer for open-linkedin-api.

Every call into the third-party library lives in this file. If LinkedIn
breaks the library (this happens every few months), this is the ONLY file
that should need changes.
"""
from typing import Protocol

from app import session_store
from app.errors import (
    AuthenticationFailedError,
    ChallengeRequiredError,
    NotConnectedError,
    RecordNotFoundError,
)


class LinkedInClient(Protocol):
    def connect(self, email: str, password: str, cookies: dict | None = None) -> None: ...
    def disconnect(self) -> None: ...
    def is_connected(self) -> bool: ...


class RealLinkedInClient:
    """Wraps open_linkedin_api.Linkedin.

    NOTE: method names follow the open-linkedin-api README
    (Linkedin(email, password), get_profile, search_people, messaging).
    Verify against the installed package during manual testing and adjust
    HERE only.
    """

    def __init__(self) -> None:
        self._api = None
        self._email: str | None = None

    def connect(self, email: str, password: str, cookies: dict | None = None) -> None:
        from open_linkedin_api import Linkedin  # imported lazily so tests never need it

        try:
            kwargs = {"cookies": cookies} if cookies else {}
            self._api = Linkedin(email, password, **kwargs)
        except Exception as exc:  # library raises plain exceptions
            message = str(exc).lower()
            self._api = None
            if "challenge" in message:
                raise ChallengeRequiredError(str(exc)) from exc
            raise AuthenticationFailedError(str(exc)) from exc
        self._email = email

    def disconnect(self) -> None:
        self._api = None
        self._email = None

    def is_connected(self) -> bool:
        return self._api is not None

    def require_api(self):
        if self._api is None:
            raise NotConnectedError("No LinkedIn session. Connect first.")
        return self._api
```

`linkedin-sidecar/app/main.py`:
```python
from datetime import datetime, timezone
from typing import Callable

from fastapi import FastAPI, Request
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


def _error_response(exc: SidecarError) -> JSONResponse:
    status = _STATUS_BY_CATEGORY.get(exc.category, 502)
    return JSONResponse(status_code=status, content={"error": {"category": exc.category, "message": str(exc)}})


def create_app(client_factory: Callable[[], LinkedInClient] | None = None) -> FastAPI:
    factory = client_factory or RealLinkedInClient
    client = factory()
    state = {"email": None, "since": None}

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
        cookies_out = getattr(client, "cookies", None) or {}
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

    return app


app = create_app()
```

- [ ] **Step 4: Run tests to verify they pass**

Run: `cd linkedin-sidecar && .venv/bin/python -m pytest tests/test_session.py -v`
Expected: 6 passed.

- [ ] **Step 5: Commit**

```bash
git add linkedin-sidecar
git commit -m "feat: linkedin sidecar scaffold with session endpoints"
```

---

### Task 2: Sidecar profile + people search endpoints

**Files:**
- Modify: `linkedin-sidecar/app/client.py`
- Modify: `linkedin-sidecar/app/main.py`
- Modify: `linkedin-sidecar/tests/fakes.py`
- Test: `linkedin-sidecar/tests/test_profile_search.py`

**Interfaces:**
- Consumes: `create_app`, error classes, fake client (Task 1).
- Produces (used by TS provider Task 4):
  - `GET /profile?ref=<publicId or profile URL>` → `{"public_id": str, "full_name": str, "headline": str, "title": str | null, "company_name": str | null, "about": str | null, "location": str | null, "profile_url": str}`
  - `GET /search/people?keywords=<str>&limit=<int>` → `{"results": [{"public_id": str, "full_name": str, "headline": str, "profile_url": str}]}`
  - `LinkedInClient.get_profile(ref: str) -> dict`, `LinkedInClient.search_people(keywords: str, limit: int) -> list[dict]`

- [ ] **Step 1: Write the failing test**

`linkedin-sidecar/tests/test_profile_search.py`:
```python
from fastapi.testclient import TestClient

from app.main import create_app
from tests.fakes import FakeLinkedInClient


def make_client(connected: bool = True) -> TestClient:
    fake = FakeLinkedInClient()
    app = create_app(client_factory=lambda: fake)
    client = TestClient(app)
    if connected:
        client.post("/session", json={"email": "a@b.com", "password": "pw"})
    return client


def test_profile_requires_connection():
    client = make_client(connected=False)
    response = client.get("/profile", params={"ref": "morgan-chen"})
    assert response.status_code == 401
    assert response.json()["error"]["category"] == "not_connected"


def test_profile_returns_normalized_shape():
    client = make_client()
    response = client.get("/profile", params={"ref": "morgan-chen"})
    assert response.status_code == 200
    body = response.json()
    assert body["public_id"] == "morgan-chen"
    assert body["full_name"] == "Morgan Chen"
    assert body["profile_url"] == "https://www.linkedin.com/in/morgan-chen"
    assert set(body) == {"public_id", "full_name", "headline", "title", "company_name", "about", "location", "profile_url"}


def test_profile_not_found_returns_404():
    client = make_client()
    response = client.get("/profile", params={"ref": "missing-person"})
    assert response.status_code == 404
    assert response.json()["error"]["category"] == "record_not_found"


def test_search_people_returns_results():
    client = make_client()
    response = client.get("/search/people", params={"keywords": "procurement manager auto parts", "limit": 5})
    assert response.status_code == 200
    results = response.json()["results"]
    assert len(results) >= 1
    first = results[0]
    assert set(first) == {"public_id", "full_name", "headline", "profile_url"}


def test_search_people_limit_is_capped():
    client = make_client()
    response = client.get("/search/people", params={"keywords": "buyer", "limit": 500})
    assert response.status_code == 422
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `cd linkedin-sidecar && .venv/bin/python -m pytest tests/test_profile_search.py -v`
Expected: FAIL — 404/405 on `/profile` and `/search/people` (routes do not exist).

- [ ] **Step 3: Implement**

Extend `tests/fakes.py` `FakeLinkedInClient` with:
```python
    def get_profile(self, ref: str) -> dict:
        from app.errors import NotConnectedError, RecordNotFoundError
        if not self.is_connected():
            raise NotConnectedError("not connected")
        if ref == "missing-person":
            raise RecordNotFoundError(f"No profile for {ref}")
        public_id = ref.rstrip("/").split("/")[-1]
        return {
            "public_id": public_id,
            "full_name": "Morgan Chen",
            "headline": "Procurement Manager at AutoParts Co",
            "title": "Procurement Manager",
            "company_name": "AutoParts Co",
            "about": "Buying interior parts.",
            "location": "Detroit, Michigan",
        }

    def search_people(self, keywords: str, limit: int) -> list[dict]:
        from app.errors import NotConnectedError
        if not self.is_connected():
            raise NotConnectedError("not connected")
        return [
            {"public_id": "morgan-chen", "full_name": "Morgan Chen", "headline": f"Procurement Manager — {keywords}"},
            {"public_id": "jane-doe", "full_name": "Jane Doe", "headline": "Sourcing Director"},
        ][:limit]
```

Extend `app/client.py` `LinkedInClient` protocol and `RealLinkedInClient`:
```python
class LinkedInClient(Protocol):
    def connect(self, email: str, password: str, cookies: dict | None = None) -> None: ...
    def disconnect(self) -> None: ...
    def is_connected(self) -> bool: ...
    def get_profile(self, ref: str) -> dict: ...
    def search_people(self, keywords: str, limit: int) -> list[dict]: ...
```

Add to `RealLinkedInClient`:
```python
    def get_profile(self, ref: str) -> dict:
        api = self.require_api()
        public_id = ref.rstrip("/").split("/")[-1]
        try:
            raw = api.get_profile(public_id)
        except Exception as exc:
            raise RecordNotFoundError(f"No profile for {public_id}") from exc
        if not raw:
            raise RecordNotFoundError(f"No profile for {public_id}")
        return raw

    def search_people(self, keywords: str, limit: int) -> list[dict]:
        api = self.require_api()
        return api.search_people(keywords=keywords, limit=limit) or []
```

Add to `app/main.py` inside `create_app` (after the session routes):
```python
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
```

Also add `ValidationFailedError` to the imports from `app.errors` in `main.py`.

- [ ] **Step 4: Run tests to verify they pass**

Run: `cd linkedin-sidecar && .venv/bin/python -m pytest -v`
Expected: all tests pass (Task 1's 6 + Task 2's 5).

- [ ] **Step 5: Commit**

```bash
git add linkedin-sidecar
git commit -m "feat: sidecar profile and people search endpoints"
```

---

### Task 3: Sidecar conversations + messaging endpoints

**Files:**
- Modify: `linkedin-sidecar/app/client.py`
- Modify: `linkedin-sidecar/app/main.py`
- Modify: `linkedin-sidecar/tests/fakes.py`
- Test: `linkedin-sidecar/tests/test_messaging.py`

**Interfaces:**
- Consumes: `create_app`, errors, fakes (Tasks 1-2).
- Produces (used by TS provider Task 4 and Unibox sync Task 8):
  - `GET /conversations` → `{"conversations": [{"conversation_id": str, "counterpart_name": str, "counterpart_profile_url": str, "preview": str, "last_message_at": str, "unread_count": int}]}`
  - `GET /conversations/{conversation_id}/messages` → `{"messages": [{"message_id": str, "direction": "incoming" | "outgoing", "sender_name": str, "text": str, "sent_at": str}]}`
  - `POST /messages` body `{"profile_ref": str, "text": str}` → `{"message_id": str, "sent_at": str}`
  - `POST /invites` body `{"profile_ref": str, "message": str | null}` → `{"status": "sent"}`
  - Client methods: `list_conversations()`, `get_conversation_messages(conversation_id)`, `send_message(profile_ref, text)`, `send_invite(profile_ref, message | None)`
  - Min-delay: `LINKEDIN_SIDECAR_MIN_DELAY_SECONDS` env (default 3) enforced between outbound calls (`/messages`, `/invites`); violation → 429 `rate_limited`.

- [ ] **Step 1: Write the failing test**

`linkedin-sidecar/tests/test_messaging.py`:
```python
from fastapi.testclient import TestClient

from app.main import create_app
from tests.fakes import FakeLinkedInClient


def make_client(min_delay: float = 0) -> tuple[TestClient, FakeLinkedInClient]:
    fake = FakeLinkedInClient()
    app = create_app(client_factory=lambda: fake, min_delay_seconds=min_delay)
    client = TestClient(app)
    client.post("/session", json={"email": "a@b.com", "password": "pw"})
    return client, fake


def test_conversations_list():
    client, _ = make_client()
    body = client.get("/conversations").json()
    conv = body["conversations"][0]
    assert set(conv) == {"conversation_id", "counterpart_name", "counterpart_profile_url", "preview", "last_message_at", "unread_count"}


def test_conversation_messages():
    client, _ = make_client()
    conversations = client.get("/conversations").json()["conversations"]
    cid = conversations[0]["conversation_id"]
    body = client.get(f"/conversations/{cid}/messages").json()
    message = body["messages"][0]
    assert message["direction"] in ("incoming", "outgoing")
    assert set(message) == {"message_id", "direction", "sender_name", "text", "sent_at"}


def test_send_message():
    client, fake = make_client()
    response = client.post("/messages", json={"profile_ref": "morgan-chen", "text": "您好，方便连接吗？"})
    assert response.status_code == 200
    body = response.json()
    assert body["message_id"]
    assert body["sent_at"]
    assert fake.sent_messages == [("morgan-chen", "您好，方便连接吗？")]


def test_send_invite():
    client, fake = make_client()
    response = client.post("/invites", json={"profile_ref": "morgan-chen", "message": "hi"})
    assert response.status_code == 200
    assert response.json() == {"status": "sent"}
    assert fake.sent_invites == [("morgan-chen", "hi")]


def test_send_requires_connection():
    app = create_app(client_factory=lambda: FakeLinkedInClient())
    client = TestClient(app)
    response = client.post("/messages", json={"profile_ref": "x", "text": "y"})
    assert response.status_code == 401


def test_min_delay_returns_429():
    client, _ = make_client(min_delay=60)
    first = client.post("/messages", json={"profile_ref": "a", "text": "one"})
    assert first.status_code == 200
    second = client.post("/messages", json={"profile_ref": "b", "text": "two"})
    assert second.status_code == 429
    assert second.json()["error"]["category"] == "rate_limited"
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `cd linkedin-sidecar && .venv/bin/python -m pytest tests/test_messaging.py -v`
Expected: FAIL — `create_app() got an unexpected keyword argument 'min_delay_seconds'` and missing routes.

- [ ] **Step 3: Implement**

Extend `tests/fakes.py` `FakeLinkedInClient.__init__` with `self.sent_messages: list[tuple[str, str]] = []` and `self.sent_invites: list[tuple[str, str | None]] = []`, plus:
```python
    def list_conversations(self) -> list[dict]:
        return [{
            "conversation_id": "conv-1",
            "counterpart_name": "Morgan Chen",
            "counterpart_profile_url": "https://www.linkedin.com/in/morgan-chen",
            "preview": "可以，请发资料。",
            "last_message_at": "2026-08-03T08:00:00+00:00",
            "unread_count": 1,
        }]

    def get_conversation_messages(self, conversation_id: str) -> list[dict]:
        return [
            {"message_id": f"{conversation_id}-m1", "direction": "outgoing", "sender_name": "Me", "text": "您好，方便连接吗？", "sent_at": "2026-08-03T07:59:00+00:00"},
            {"message_id": f"{conversation_id}-m2", "direction": "incoming", "sender_name": "Morgan Chen", "text": "可以，请发资料。", "sent_at": "2026-08-03T08:00:00+00:00"},
        ]

    def send_message(self, profile_ref: str, text: str) -> dict:
        from datetime import datetime, timezone
        self.sent_messages.append((profile_ref, text))
        return {"message_id": f"msg-{len(self.sent_messages)}", "sent_at": datetime.now(timezone.utc).isoformat()}

    def send_invite(self, profile_ref: str, message: str | None) -> None:
        self.sent_invites.append((profile_ref, message))
```

Extend `app/client.py` protocol with the four methods (same signatures as the fake), and add to `RealLinkedInClient`:
```python
    def list_conversations(self) -> list[dict]:
        return self.require_api().get_conversations() or []

    def get_conversation_messages(self, conversation_id: str) -> list[dict]:
        return self.require_api().get_conversation_details(conversation_id) or []

    def send_message(self, profile_ref: str, text: str) -> dict:
        self.require_api().send_message(message_body=text, recipients=[profile_ref])
        from datetime import datetime, timezone
        return {"message_id": "", "sent_at": datetime.now(timezone.utc).isoformat()}

    def send_invite(self, profile_ref: str, message: str | None) -> None:
        self.require_api().add_connection(profile_ref, message=message or "")
```

Update `create_app` signature and add routes in `app/main.py`:
```python
import os
import time
...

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
    ...
    @app.get("/conversations")
    def conversations() -> dict:
        return {"conversations": client.list_conversations()}

    @app.get("/conversations/{conversation_id}/messages")
    def conversation_messages(conversation_id: str) -> dict:
        return {"messages": client.get_conversation_messages(conversation_id)}

    class MessageBody(BaseModel):
        profile_ref: str
        text: str

    class InviteBody(BaseModel):
        profile_ref: str
        message: str | None = None

    @app.post("/messages")
    def send_message(body: MessageBody) -> dict:
        enforce_min_delay()
        return client.send_message(body.profile_ref, body.text)

    @app.post("/invites")
    def send_invite(body: InviteBody) -> dict:
        enforce_min_delay()
        client.send_invite(body.profile_ref, body.message)
        return {"status": "sent"}
```

Note: pydantic `BaseModel` is already imported in `main.py`; the two new body classes may be defined next to `ConnectBody` at module level instead (either is fine — routes reference them).

- [ ] **Step 4: Run tests to verify they pass**

Run: `cd linkedin-sidecar && .venv/bin/python -m pytest -v`
Expected: all pass (17 total).

- [ ] **Step 5: Commit**

```bash
git add linkedin-sidecar
git commit -m "feat: sidecar conversations, messaging, invites with min-delay"
```

---

### Task 4: TS LinkedIn provider (mock + live)

**Files:**
- Create: `src/server/linkedin-provider.ts`
- Test: `src/server/linkedin-provider.test.ts`

**Interfaces:**
- Consumes: sidecar HTTP contract (Tasks 1-3).
- Produces (used by Tasks 6-9):
```ts
export type LinkedInErrorCategory = "authentication_failed" | "challenge_required" | "not_connected" | "rate_limited" | "provider_unavailable" | "validation_failed" | "record_not_found" | "unknown_provider_error"
export interface LinkedInProviderEnv { LINKEDIN_PROVIDER?: string; LINKEDIN_SIDECAR_URL?: string }
export interface LinkedInProfile { publicId: string; fullName: string; headline: string; title?: string; companyName?: string; about?: string; location?: string; profileUrl: string }
export interface LinkedInPersonResult { publicId: string; fullName: string; headline: string; profileUrl: string }
export interface LinkedInConversationSummary { conversationId: string; counterpartName: string; counterpartProfileUrl: string; preview: string; lastMessageAt: string; unreadCount: number }
export interface LinkedInMessageItem { messageId: string; direction: "incoming" | "outgoing"; senderName: string; text: string; sentAt: string }
export interface LinkedInSessionStatus { connected: boolean; email?: string; since?: string }
export class LinkedInProviderError extends Error { category: LinkedInErrorCategory; statusCode?: number }
export interface LinkedInProvider {
  mode: "mock" | "live"
  getSessionStatus(): Promise<LinkedInSessionStatus>
  connect(input: { email: string; password: string }): Promise<void>
  disconnect(): Promise<void>
  getProfile(ref: string): Promise<LinkedInProfile>
  searchPeople(input: { keywords: string; limit: number }): Promise<LinkedInPersonResult[]>
  listConversations(): Promise<LinkedInConversationSummary[]>
  getConversationMessages(conversationId: string): Promise<LinkedInMessageItem[]>
  sendMessage(input: { profileRef: string; text: string }): Promise<{ messageId: string; sentAt: string }>
  sendInvite(input: { profileRef: string; message?: string }): Promise<void>
}
export function createLinkedInProvider(context: { env: LinkedInProviderEnv; fetch?: typeof fetch; now?: () => string }): LinkedInProvider
```

- [ ] **Step 1: Write the failing test**

`src/server/linkedin-provider.test.ts`:
```ts
import { describe, expect, it } from "vitest"
import {
  createLinkedInProvider,
  LinkedInProviderError,
  normalizeLinkedInProfile,
} from "./linkedin-provider"

const PROFILE_PAYLOAD = {
  public_id: "morgan-chen",
  full_name: "Morgan Chen",
  headline: "Procurement Manager at AutoParts Co",
  title: "Procurement Manager",
  company_name: "AutoParts Co",
  about: "Buying interior parts.",
  location: "Detroit, Michigan",
  profile_url: "https://www.linkedin.com/in/morgan-chen",
}

function liveProvider(handler: (url: string, init?: RequestInit) => Response | Promise<Response>) {
  return createLinkedInProvider({
    env: { LINKEDIN_PROVIDER: "live", LINKEDIN_SIDECAR_URL: "http://127.0.0.1:8100" },
    fetch: (url, init) => Promise.resolve(handler(String(url), init)),
    now: () => "2026-08-03T00:00:00.000Z",
  })
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } })
}

describe("normalizeLinkedInProfile", () => {
  it("maps snake_case sidecar payloads to camelCase", () => {
    expect(normalizeLinkedInProfile(PROFILE_PAYLOAD)).toEqual({
      publicId: "morgan-chen",
      fullName: "Morgan Chen",
      headline: "Procurement Manager at AutoParts Co",
      title: "Procurement Manager",
      companyName: "AutoParts Co",
      about: "Buying interior parts.",
      location: "Detroit, Michigan",
      profileUrl: "https://www.linkedin.com/in/morgan-chen",
    })
  })
})

describe("mock provider", () => {
  it("returns fixture data without any fetch", async () => {
    const provider = createLinkedInProvider({ env: {}, now: () => "2026-08-03T00:00:00.000Z" })
    expect(provider.mode).toBe("mock")
    const profile = await provider.getProfile("morgan-chen")
    expect(profile.fullName).toBe("Morgan Chen")
    const conversations = await provider.listConversations()
    expect(conversations.length).toBeGreaterThan(0)
    const people = await provider.searchPeople({ keywords: "buyer", limit: 2 })
    expect(people[0]?.profileUrl).toContain("linkedin.com/in/")
  })
})

describe("live provider", () => {
  it("calls the sidecar and normalizes the profile", async () => {
    const provider = liveProvider((url) => {
      expect(url).toBe("http://127.0.0.1:8100/profile?ref=morgan-chen")
      return jsonResponse(PROFILE_PAYLOAD)
    })
    const profile = await provider.getProfile("morgan-chen")
    expect(profile.companyName).toBe("AutoParts Co")
  })

  it("maps sidecar error categories to LinkedInProviderError", async () => {
    const provider = liveProvider(() =>
      jsonResponse({ error: { category: "challenge_required", message: "challenge" } }, 409))
    const error = await provider.getProfile("x").catch((e: unknown) => e)
    expect(error).toBeInstanceOf(LinkedInProviderError)
    expect((error as LinkedInProviderError).category).toBe("challenge_required")
  })

  it("reports provider_unavailable when the sidecar is unreachable (no mock fallback)", async () => {
    const provider = createLinkedInProvider({
      env: { LINKEDIN_PROVIDER: "live", LINKEDIN_SIDECAR_URL: "http://127.0.0.1:8100" },
      fetch: () => Promise.reject(new TypeError("fetch failed")),
      now: () => "2026-08-03T00:00:00.000Z",
    })
    const error = await provider.listConversations().catch((e: unknown) => e)
    expect(error).toBeInstanceOf(LinkedInProviderError)
    expect((error as LinkedInProviderError).category).toBe("provider_unavailable")
  })

  it("sends messages through the sidecar", async () => {
    let seenBody = ""
    const provider = liveProvider((url, init) => {
      expect(url).toBe("http://127.0.0.1:8100/messages")
      seenBody = String(init?.body ?? "")
      return jsonResponse({ message_id: "m1", sent_at: "2026-08-03T01:00:00Z" })
    })
    const result = await provider.sendMessage({ profileRef: "morgan-chen", text: "您好" })
    expect(result.messageId).toBe("m1")
    expect(JSON.parse(seenBody)).toEqual({ profile_ref: "morgan-chen", text: "您好" })
  })
})
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `npx vitest run src/server/linkedin-provider.test.ts`
Expected: FAIL — cannot find module `./linkedin-provider`.

- [ ] **Step 3: Implement `src/server/linkedin-provider.ts`**

```ts
export type LinkedInErrorCategory =
  | "authentication_failed"
  | "challenge_required"
  | "not_connected"
  | "rate_limited"
  | "provider_unavailable"
  | "validation_failed"
  | "record_not_found"
  | "unknown_provider_error"

export interface LinkedInProviderEnv {
  LINKEDIN_PROVIDER?: string
  LINKEDIN_SIDECAR_URL?: string
}

export interface LinkedInProfile {
  publicId: string
  fullName: string
  headline: string
  title?: string
  companyName?: string
  about?: string
  location?: string
  profileUrl: string
}

export interface LinkedInPersonResult {
  publicId: string
  fullName: string
  headline: string
  profileUrl: string
}

export interface LinkedInConversationSummary {
  conversationId: string
  counterpartName: string
  counterpartProfileUrl: string
  preview: string
  lastMessageAt: string
  unreadCount: number
}

export interface LinkedInMessageItem {
  messageId: string
  direction: "incoming" | "outgoing"
  senderName: string
  text: string
  sentAt: string
}

export interface LinkedInSessionStatus {
  connected: boolean
  email?: string
  since?: string
}

export class LinkedInProviderError extends Error {
  category: LinkedInErrorCategory
  statusCode?: number

  constructor(input: { category: LinkedInErrorCategory; message: string; statusCode?: number }) {
    super(input.message)
    this.name = "LinkedInProviderError"
    this.category = input.category
    this.statusCode = input.statusCode
  }
}

export interface LinkedInProvider {
  mode: "mock" | "live"
  getSessionStatus(): Promise<LinkedInSessionStatus>
  connect(input: { email: string; password: string }): Promise<void>
  disconnect(): Promise<void>
  getProfile(ref: string): Promise<LinkedInProfile>
  searchPeople(input: { keywords: string; limit: number }): Promise<LinkedInPersonResult[]>
  listConversations(): Promise<LinkedInConversationSummary[]>
  getConversationMessages(conversationId: string): Promise<LinkedInMessageItem[]>
  sendMessage(input: { profileRef: string; text: string }): Promise<{ messageId: string; sentAt: string }>
  sendInvite(input: { profileRef: string; message?: string }): Promise<void>
}

export interface LinkedInProviderContext {
  env: LinkedInProviderEnv
  fetch?: typeof fetch
  now?: () => string
}

const DEFAULT_SIDECAR_URL = "http://127.0.0.1:8100"

export function createLinkedInProvider(context: LinkedInProviderContext): LinkedInProvider {
  if ((context.env.LINKEDIN_PROVIDER ?? "mock").trim().toLowerCase() === "live") {
    return createLiveProvider(context)
  }
  return createMockProvider()
}

export function normalizeLinkedInProfile(payload: unknown): LinkedInProfile {
  const record = asRecord(payload)
  const publicId = stringValue(record.public_id) ?? ""
  return {
    publicId,
    fullName: stringValue(record.full_name) ?? "",
    headline: stringValue(record.headline) ?? "",
    ...(stringValue(record.title) ? { title: stringValue(record.title) } : {}),
    ...(stringValue(record.company_name) ? { companyName: stringValue(record.company_name) } : {}),
    ...(stringValue(record.about) ? { about: stringValue(record.about) } : {}),
    ...(stringValue(record.location) ? { location: stringValue(record.location) } : {}),
    profileUrl: stringValue(record.profile_url) ?? `https://www.linkedin.com/in/${publicId}`,
  }
}

function createLiveProvider(context: LinkedInProviderContext): LinkedInProvider {
  const baseUrl = (context.env.LINKEDIN_SIDECAR_URL ?? DEFAULT_SIDECAR_URL).replace(/\/+$/, "")
  const now = context.now ?? (() => new Date().toISOString())

  async function call<T>(path: string, init?: RequestInit, map: (payload: unknown) => T = (p) => p as T): Promise<T> {
    if (!context.fetch) {
      throw new LinkedInProviderError({ category: "provider_unavailable", message: "No server-side fetch available for LinkedIn sidecar." })
    }
    let response: Response
    try {
      response = await context.fetch(`${baseUrl}${path}`, {
        ...init,
        headers: { "Content-Type": "application/json", ...(init?.headers ?? {}) },
      })
    } catch {
      throw new LinkedInProviderError({ category: "provider_unavailable", message: "LinkedIn sidecar is unreachable.", statusCode: 502 })
    }
    const payload = await response.json().catch(() => ({}))
    if (!response.ok) {
      const category = stringValue(asRecord(asRecord(payload).error).category) ?? "unknown_provider_error"
      const message = stringValue(asRecord(asRecord(payload).error).message) ?? `LinkedIn sidecar returned HTTP ${response.status}.`
      throw new LinkedInProviderError({ category: category as LinkedInErrorCategory, message, statusCode: response.status })
    }
    return map(payload)
  }

  return {
    mode: "live",
    async getSessionStatus() {
      return call("/session/status", undefined, (payload) => {
        const record = asRecord(payload)
        return {
          connected: record.connected === true,
          ...(stringValue(record.email) ? { email: stringValue(record.email) } : {}),
          ...(stringValue(record.since) ? { since: stringValue(record.since) } : {}),
        }
      })
    },
    async connect(input) {
      await call("/session", { method: "POST", body: JSON.stringify({ email: input.email, password: input.password }) })
    },
    async disconnect() {
      await call("/session", { method: "DELETE" })
    },
    async getProfile(ref) {
      return call(`/profile?ref=${encodeURIComponent(ref)}`, undefined, normalizeLinkedInProfile)
    },
    async searchPeople(input) {
      const limit = Math.max(1, Math.min(100, Math.round(input.limit)))
      return call(`/search/people?keywords=${encodeURIComponent(input.keywords)}&limit=${limit}`, undefined, (payload) =>
        arrayValue(asRecord(payload).results).map((item) => {
          const record = asRecord(item)
          return {
            publicId: stringValue(record.public_id) ?? "",
            fullName: stringValue(record.full_name) ?? "",
            headline: stringValue(record.headline) ?? "",
            profileUrl: stringValue(record.profile_url) ?? "",
          }
        }))
    },
    async listConversations() {
      return call("/conversations", undefined, (payload) =>
        arrayValue(asRecord(payload).conversations).map((item) => {
          const record = asRecord(item)
          return {
            conversationId: stringValue(record.conversation_id) ?? "",
            counterpartName: stringValue(record.counterpart_name) ?? "",
            counterpartProfileUrl: stringValue(record.counterpart_profile_url) ?? "",
            preview: stringValue(record.preview) ?? "",
            lastMessageAt: stringValue(record.last_message_at) ?? now(),
            unreadCount: numberValue(record.unread_count) ?? 0,
          }
        }))
    },
    async getConversationMessages(conversationId) {
      return call(`/conversations/${encodeURIComponent(conversationId)}/messages`, undefined, (payload) =>
        arrayValue(asRecord(payload).messages).map((item) => {
          const record = asRecord(item)
          return {
            messageId: stringValue(record.message_id) ?? "",
            direction: stringValue(record.direction) === "outgoing" ? "outgoing" as const : "incoming" as const,
            senderName: stringValue(record.sender_name) ?? "",
            text: stringValue(record.text) ?? "",
            sentAt: stringValue(record.sent_at) ?? now(),
          }
        }))
    },
    async sendMessage(input) {
      return call("/messages", { method: "POST", body: JSON.stringify({ profile_ref: input.profileRef, text: input.text }) }, (payload) => {
        const record = asRecord(payload)
        return { messageId: stringValue(record.message_id) ?? "", sentAt: stringValue(record.sent_at) ?? now() }
      })
    },
    async sendInvite(input) {
      await call("/invites", { method: "POST", body: JSON.stringify({ profile_ref: input.profileRef, message: input.message ?? null }) })
    },
  }
}

function createMockProvider(): LinkedInProvider {
  const fixtureProfile: LinkedInProfile = {
    publicId: "morgan-chen",
    fullName: "Morgan Chen",
    headline: "Procurement Manager at AutoParts Co",
    title: "Procurement Manager",
    companyName: "AutoParts Co",
    about: "Buying interior parts.",
    location: "Detroit, Michigan",
    profileUrl: "https://www.linkedin.com/in/morgan-chen",
  }
  return {
    mode: "mock",
    async getSessionStatus() {
      return { connected: true, email: "demo@example.com" }
    },
    async connect() {},
    async disconnect() {},
    async getProfile(ref) {
      return { ...fixtureProfile, publicId: ref.split("/").filter(Boolean).pop() ?? ref, profileUrl: `https://www.linkedin.com/in/${ref.split("/").filter(Boolean).pop() ?? ref}` }
    },
    async searchPeople(input) {
      return [
        { publicId: "morgan-chen", fullName: "Morgan Chen", headline: `Procurement Manager — ${input.keywords}`, profileUrl: "https://www.linkedin.com/in/morgan-chen" },
        { publicId: "jane-doe", fullName: "Jane Doe", headline: "Sourcing Director", profileUrl: "https://www.linkedin.com/in/jane-doe" },
      ].slice(0, input.limit)
    },
    async listConversations() {
      return [{
        conversationId: "mock-conv-1",
        counterpartName: "Morgan Chen",
        counterpartProfileUrl: "https://www.linkedin.com/in/morgan-chen",
        preview: "可以，请发资料。",
        lastMessageAt: "2026-08-03T08:00:00.000Z",
        unreadCount: 1,
      }]
    },
    async getConversationMessages(conversationId) {
      return [
        { messageId: `${conversationId}-m1`, direction: "outgoing" as const, senderName: "Me", text: "您好，方便连接吗？", sentAt: "2026-08-03T07:59:00.000Z" },
        { messageId: `${conversationId}-m2`, direction: "incoming" as const, senderName: "Morgan Chen", text: "可以，请发资料。", sentAt: "2026-08-03T08:00:00.000Z" },
      ]
    },
    async sendMessage(input) {
      return { messageId: `mock-msg-${input.profileRef}`, sentAt: "2026-08-03T09:00:00.000Z" }
    },
    async sendInvite() {},
  }
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {}
}

function arrayValue(value: unknown): unknown[] {
  return Array.isArray(value) ? value : []
}

function stringValue(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() ? value.trim() : undefined
}

function numberValue(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) ? value : undefined
}
```

- [ ] **Step 4: Run tests to verify they pass**

Run: `npx vitest run src/server/linkedin-provider.test.ts`
Expected: 6 passed.

- [ ] **Step 5: Commit**

```bash
git add src/server/linkedin-provider.ts src/server/linkedin-provider.test.ts
git commit -m "feat: linkedin provider with mock and sidecar live modes"
```

---

### Task 5: Keep LinkedIn accounts out of email queries

**Files:**
- Modify: `src/server/email-prisma-repository.ts:12-18` (`listChannelAccounts`) and `:64-74` (`getConnectedChannelAccount`)
- Modify: `src/server/email-api.ts:172-174` (in-memory `listChannelAccounts`) and `:208-212` (in-memory `getConnectedChannelAccount`)
- Test: `src/server/email-api.test.ts` (append tests)

**Interfaces:**
- Consumes: nothing new.
- Produces: guarantee relied on by Task 6 — `ChannelAccount` rows with `provider = "linkedin"` are invisible to email listing/sending.

- [ ] **Step 1: Write the failing test**

Append to `src/server/email-api.test.ts` (follow the file's existing test style):
```ts
it("excludes linkedin provider accounts from email account listing and sender selection", async () => {
  const repository = createInMemoryEmailRepository()
  const base = {
    provider: "linkedin",
    email: "linkedin-user@example.com",
    displayName: "LinkedIn",
    authMode: "password",
    smtpHost: null,
    smtpPort: null,
    imapHost: null,
    imapPort: null,
    security: "ssl",
    username: "linkedin-user@example.com",
    encryptedSecret: "secret",
    dailyLimit: 40,
    minDelayMinutes: 6,
    replySyncEnabled: false,
    lastTestAt: new Date("2026-08-03T00:00:00Z"),
  }
  await repository.upsertChannelAccount("default", base)
  expect(await repository.listChannelAccounts("default")).toHaveLength(0)
  expect(await repository.getConnectedChannelAccount("default")).toBeNull()
})
```

If the existing test file does not import `createInMemoryEmailRepository`, import it from `./email-api` at the top. Match the actual `upsertChannelAccount` input type used by neighboring tests — reuse the exact field set they pass (adjust the snippet to compile).

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run src/server/email-api.test.ts`
Expected: FAIL — `toHaveLength(0)` receives 1.

- [ ] **Step 3: Implement the provider exclusion**

In `src/server/email-api.ts` in-memory repository:
```ts
    async listChannelAccounts(tenantId) {
      return [...accounts.values()].filter((account) => account.tenantId === tenantId && account.provider !== "linkedin")
    },
```
and in `getConnectedChannelAccount` change the filter to:
```ts
      const connected = [...accounts.values()].filter((account) =>
        account.tenantId === tenantId && account.provider !== "linkedin" && (account.status === "connected" || account.status === "warming"))
```

In `src/server/email-prisma-repository.ts`:
```ts
    async listChannelAccounts(tenantId) {
      const rows = await prisma.channelAccount.findMany({
        where: { tenantId, provider: { not: "linkedin" } },
        orderBy: [{ status: "asc" }, { updatedAt: "desc" }],
      })
      return rows.map(toChannelAccountRecord)
    },
```
and in `getConnectedChannelAccount` add `provider: { not: "linkedin" },` to the `where` clause.

- [ ] **Step 4: Run tests to verify they pass**

Run: `npx vitest run src/server/email-api.test.ts src/server/email-service.test.ts src/server/email-runtime.test.ts`
Expected: all pass, including the new test.

- [ ] **Step 5: Commit**

```bash
git add src/server/email-api.ts src/server/email-api.test.ts src/server/email-prisma-repository.ts
git commit -m "fix: exclude linkedin accounts from email account queries"
```

---

### Task 6: LinkedIn API core — status, account, enrich, search

**Files:**
- Create: `src/server/linkedin-api.ts`
- Create: `src/server/linkedin-prisma-repository.ts`
- Create: `src/server/linkedin-runtime.ts`
- Modify: `vite.config.ts` (wire runtime)
- Test: `src/server/linkedin-api.test.ts`

**Interfaces:**
- Consumes: `LinkedInProvider` (Task 4); `encryptEmailSecret`/`decryptEmailSecret` from `./email-service`; `ChannelAccountRecord` from `./email-service`; `prisma` from `./db`; `ContactRecord` type from `./search-leads-api`; `SearchLeadsRepository` (existing, passed in from vite.config for `/search/save`).
- Produces (used by Tasks 7-10 and frontend):
  - `isLinkedInApiPath(pathname: string): boolean` — prefix `/api/v1/linkedin`
  - `createLinkedInRuntime(options: { env?, fetch?, repository?, searchLeadsRepository?, now? }): { handle(request): Promise<Response> }`
  - `LinkedInRepository` interface with in-memory (`createInMemoryLinkedInRepository`, exported from `linkedin-api.ts`) and Prisma (`createPrismaLinkedInRepository`) implementations:
```ts
export interface LinkedInOutreachItem {
  id: string
  conversationId: string
  contactName: string
  profileRef: string
  kind: "invite" | "message"        // stored in Conversation.subject
  text: string
  status: "pending-approval" | "sent" | "rejected"
  createdAt: string
  sentAt?: string
}
export interface LinkedInRepository {
  getAccount(tenantId: string): Promise<ChannelAccountRecord | null>
  saveAccount(tenantId: string, input: { email: string; encryptedSecret: string; dailyLimit: number }): Promise<ChannelAccountRecord>
  updateAccountStatus(tenantId: string, accountId: string, status: string, lastError: string | null): Promise<void>
  deleteAccount(tenantId: string, accountId: string): Promise<void>
  incrementSentToday(tenantId: string, accountId: string, sentAt: Date, count: number): Promise<void>
  findContactByLinkedInUrl(linkedinUrl: string): Promise<ContactRecord | null>
  updateContactEnrichment(contactId: string, input: { fullName?: string; title?: string }, now: string): Promise<ContactRecord | null>
  upsertLinkedInConversation(input: { tenantId: string; externalThreadId: string; customerName: string; customerHandle: string; preview: string; subject: string; lastMessageAt: Date }): Promise<{ id: string }>
  insertLinkedInMessageIfNew(input: { tenantId: string; conversationId: string; channelAccountId?: string; direction: "incoming" | "outgoing"; fromName: string; toHandle: string; text: string; providerMessageId: string; sentAt: Date }): Promise<boolean>
  createOutreach(input: { tenantId: string; contactName: string; profileRef: string; kind: "invite" | "message"; text: string; channelAccountId?: string; createdAt: Date }): Promise<LinkedInOutreachItem>
  listOutreach(tenantId: string): Promise<LinkedInOutreachItem[]>
  getOutreach(tenantId: string, id: string): Promise<LinkedInOutreachItem | null>
  updateOutreachStatus(tenantId: string, id: string, status: "sent" | "rejected", sentAt?: Date): Promise<void>
  getConversationForReply(tenantId: string, conversationId: string): Promise<{ channel: string; customerHandle: string; customerName: string } | null>
}
```
  - API routes (all under `/api/v1/linkedin`, JSON `{ ok, ... }` / `{ ok: false, error: { message } }` matching existing style):
    - `GET /status` → `{ ok, status: { configured, health: "connected"|"challenge_required"|"offline"|"error"|"not_configured", email?, sentToday?, dailyLimit?, sidecar: "up"|"down", message? } }`
    - `POST /account/test` `{ email, password }` → `{ ok: true }` or `{ ok: false, error: { category, message } }`
    - `POST /account` `{ email, password, dailyLimit? }` → saves encrypted, 201
    - `DELETE /account` → disconnect
    - `POST /enrich-contact` `{ linkedinUrl }` → `{ ok, profile, contact: ContactRecord | null }`
    - `POST /search` `{ keywords, limit? }` → `{ ok, results: LinkedInPersonResult[] }`
    - `POST /search/save` `{ publicId, fullName, headline, profileUrl, companyName? }` → `{ ok, leadId, contactId, companyId, duplicate }` (via injected `SearchLeadsRepository`)

- [ ] **Step 1: Write the failing test**

`src/server/linkedin-api.test.ts`:
```ts
import { describe, expect, it } from "vitest"
import {
  createInMemoryLinkedInRepository,
  createLinkedInServerContext,
  handleLinkedInApiRequest,
} from "./linkedin-api"
import { createLinkedInProvider } from "./linkedin-provider"

function context(overrides: Record<string, unknown> = {}) {
  const repository = createInMemoryLinkedInRepository()
  return {
    repository,
    ctx: createLinkedInServerContext({
      env: { EMAIL_CREDENTIAL_KEY: "test-key", ...(overrides.env as Record<string, string> | undefined) },
      provider: (overrides.provider as ReturnType<typeof createLinkedInProvider>) ?? createLinkedInProvider({ env: {} }),
      repository,
      now: () => "2026-08-03T00:00:00.000Z",
      ...("searchLeadsRepository" in overrides ? { searchLeadsRepository: overrides.searchLeadsRepository as never } : {}),
    }),
  }
}

function post(path: string, body: unknown): Request {
  return new Request(`http://localhost${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  })
}

describe("account routes", () => {
  it("reports not_configured before any account is saved", async () => {
    const { ctx } = context()
    const response = await handleLinkedInApiRequest(new Request("http://localhost/api/v1/linkedin/status"), ctx)
    const body = await response.json()
    expect(body.ok).toBe(true)
    expect(body.status.health).toBe("not_configured")
    expect(body.status.configured).toBe(false)
  })

  it("saves an account with an encrypted secret and reports connected", async () => {
    const { ctx, repository } = context()
    const save = await handleLinkedInApiRequest(post("/api/v1/linkedin/account", { email: "me@example.com", password: "pw" }), ctx)
    expect(save.status).toBe(201)
    const account = await repository.getAccount("default")
    expect(account?.provider).toBe("linkedin")
    expect(account?.email).toBe("me@example.com")
    expect(account?.encryptedSecret).not.toContain("pw")
    const status = await handleLinkedInApiRequest(new Request("http://localhost/api/v1/linkedin/status"), ctx)
    const body = await status.json()
    expect(body.status.health).toBe("connected")
    expect(body.status.email).toBe("me@example.com")
    expect(body.status.dailyLimit).toBe(40)
  })

  it("test connection surfaces provider challenge as 409", async () => {
    const failing = createLinkedInProvider({ env: {} })
    failing.connect = async () => {
      const { LinkedInProviderError } = await import("./linkedin-provider")
      throw new LinkedInProviderError({ category: "challenge_required", message: "challenge" })
    }
    const { ctx } = context({ provider: failing })
    const response = await handleLinkedInApiRequest(post("/api/v1/linkedin/account/test", { email: "a@b.com", password: "x" }), ctx)
    expect(response.status).toBe(409)
    const body = await response.json()
    expect(body.error.category).toBe("challenge_required")
  })
})

describe("enrich + search routes", () => {
  it("enriches a stored contact by linkedin url", async () => {
    const { ctx, repository } = context()
    await repository.seedContact({
      id: "contact-1",
      companyId: "company-1",
      fullName: "M Chen",
      linkedinUrl: "https://www.linkedin.com/in/morgan-chen",
      verificationStatus: "unknown",
      sourceIds: [],
      createdAt: "2026-08-01T00:00:00.000Z",
      updatedAt: "2026-08-01T00:00:00.000Z",
    })
    const response = await handleLinkedInApiRequest(post("/api/v1/linkedin/enrich-contact", { linkedinUrl: "https://www.linkedin.com/in/morgan-chen" }), ctx)
    const body = await response.json()
    expect(body.ok).toBe(true)
    expect(body.profile.fullName).toBe("Morgan Chen")
    expect(body.contact.title).toBe("Procurement Manager")
    expect(body.contact.fullName).toBe("Morgan Chen")
  })

  it("returns profile with null contact when the url is unknown", async () => {
    const { ctx } = context()
    const response = await handleLinkedInApiRequest(post("/api/v1/linkedin/enrich-contact", { linkedinUrl: "https://www.linkedin.com/in/stranger" }), ctx)
    const body = await response.json()
    expect(body.ok).toBe(true)
    expect(body.contact).toBeNull()
  })

  it("searches people", async () => {
    const { ctx } = context()
    const response = await handleLinkedInApiRequest(post("/api/v1/linkedin/search", { keywords: "buyer auto parts", limit: 2 }), ctx)
    const body = await response.json()
    expect(body.ok).toBe(true)
    expect(body.results.length).toBeGreaterThan(0)
    expect(body.results[0].profileUrl).toContain("linkedin.com/in/")
  })

  it("validates search input", async () => {
    const { ctx } = context()
    const response = await handleLinkedInApiRequest(post("/api/v1/linkedin/search", { keywords: "", limit: 5 }), ctx)
    expect(response.status).toBe(400)
  })
})
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `npx vitest run src/server/linkedin-api.test.ts`
Expected: FAIL — cannot find module `./linkedin-api`.

- [ ] **Step 3: Implement**

`src/server/linkedin-api.ts`:
```ts
import { decryptEmailSecret, encryptEmailSecret, type ChannelAccountRecord } from "./email-service"
import { LinkedInProviderError, type LinkedInPersonResult, type LinkedInProvider } from "./linkedin-provider"
import type { ContactRecord, SearchLeadsRepository } from "./search-leads-api"

const TENANT_ID = "default"
const LINKEDIN_PROVIDER_ID = "linkedin"
const DEFAULT_DAILY_LIMIT = 40

export interface LinkedInServerEnv {
  EMAIL_CREDENTIAL_KEY?: string
}

export interface LinkedInOutreachItem {
  id: string
  conversationId: string
  contactName: string
  profileRef: string
  kind: "invite" | "message"
  text: string
  status: "pending-approval" | "sent" | "rejected"
  createdAt: string
  sentAt?: string
}

export interface LinkedInRepository {
  getAccount(tenantId: string): Promise<ChannelAccountRecord | null>
  saveAccount(tenantId: string, input: { email: string; encryptedSecret: string; dailyLimit: number }): Promise<ChannelAccountRecord>
  updateAccountStatus(tenantId: string, accountId: string, status: string, lastError: string | null): Promise<void>
  deleteAccount(tenantId: string, accountId: string): Promise<void>
  incrementSentToday(tenantId: string, accountId: string, sentAt: Date, count: number): Promise<void>
  findContactByLinkedInUrl(linkedinUrl: string): Promise<ContactRecord | null>
  updateContactEnrichment(contactId: string, input: { fullName?: string; title?: string }, now: string): Promise<ContactRecord | null>
  upsertLinkedInConversation(input: {
    tenantId: string
    externalThreadId: string
    customerName: string
    customerHandle: string
    preview: string
    subject: string
    lastMessageAt: Date
  }): Promise<{ id: string }>
  insertLinkedInMessageIfNew(input: {
    tenantId: string
    conversationId: string
    channelAccountId?: string
    direction: "incoming" | "outgoing"
    fromName: string
    toHandle: string
    text: string
    providerMessageId: string
    sentAt: Date
  }): Promise<boolean>
  createOutreach(input: {
    tenantId: string
    contactName: string
    profileRef: string
    kind: "invite" | "message"
    text: string
    channelAccountId?: string
    createdAt: Date
  }): Promise<LinkedInOutreachItem>
  listOutreach(tenantId: string): Promise<LinkedInOutreachItem[]>
  getOutreach(tenantId: string, id: string): Promise<LinkedInOutreachItem | null>
  updateOutreachStatus(tenantId: string, id: string, status: "sent" | "rejected", sentAt?: Date): Promise<void>
  getConversationForReply(tenantId: string, conversationId: string): Promise<{ channel: string; customerHandle: string; customerName: string } | null>
}

export interface LinkedInServerContext {
  env: LinkedInServerEnv
  provider: LinkedInProvider
  repository: LinkedInRepository
  searchLeadsRepository?: SearchLeadsRepository
  now: () => string
}

export function createLinkedInServerContext(input: {
  env?: LinkedInServerEnv
  provider?: LinkedInProvider
  repository?: LinkedInRepository
  searchLeadsRepository?: SearchLeadsRepository
  now?: () => string
}): LinkedInServerContext {
  return {
    env: input.env ?? {},
    provider: input.provider ?? (() => { throw new Error("LinkedIn provider is required") })(),
    repository: input.repository ?? createInMemoryLinkedInRepository(),
    ...(input.searchLeadsRepository ? { searchLeadsRepository: input.searchLeadsRepository } : {}),
    now: input.now ?? (() => new Date().toISOString()),
  }
}

export function isLinkedInApiPath(pathname: string): boolean {
  return pathname === "/api/v1/linkedin" || pathname.startsWith("/api/v1/linkedin/")
}

export async function handleLinkedInApiRequest(request: Request, context: LinkedInServerContext): Promise<Response> {
  const url = new URL(request.url)
  const pathname = url.pathname.replace(/\/+$/, "")
  try {
    if (pathname === "/api/v1/linkedin/status" && request.method === "GET") return handleStatus(context)
    if (pathname === "/api/v1/linkedin/account/test" && request.method === "POST") return handleAccountTest(request, context)
    if (pathname === "/api/v1/linkedin/account" && request.method === "POST") return handleAccountSave(request, context)
    if (pathname === "/api/v1/linkedin/account" && request.method === "DELETE") return handleAccountDelete(context)
    if (pathname === "/api/v1/linkedin/enrich-contact" && request.method === "POST") return handleEnrichContact(request, context)
    if (pathname === "/api/v1/linkedin/search" && request.method === "POST") return handleSearch(request, context)
    if (pathname === "/api/v1/linkedin/search/save" && request.method === "POST") return handleSearchSave(request, context)
    return json({ ok: false, error: { message: "LinkedIn 接口不存在" } }, 404)
  } catch (error) {
    return providerErrorResponse(error)
  }
}

async function handleStatus(context: LinkedInServerContext): Promise<Response> {
  const account = await context.repository.getAccount(TENANT_ID)
  if (!account) {
    return json({ ok: true, status: { configured: false, health: "not_configured", sidecar: await sidecarState(context) } })
  }
  try {
    const session = await context.provider.getSessionStatus()
    return json({
      ok: true,
      status: {
        configured: true,
        health: account.status === "challenge_required" ? "challenge_required" : session.connected ? "connected" : "error",
        email: account.email,
        sentToday: account.sentToday,
        dailyLimit: account.dailyLimit,
        sidecar: "up",
        ...(session.connected ? {} : { message: "已保存账号但 helper 未登录，请重新连接。" }),
      },
    })
  } catch (error) {
    if (error instanceof LinkedInProviderError && error.category === "challenge_required") {
      return json({ ok: true, status: { configured: true, health: "challenge_required", email: account.email, sentToday: account.sentToday, dailyLimit: account.dailyLimit, sidecar: "up", message: "LinkedIn 需要安全验证，请在浏览器登录 LinkedIn 后重新连接。" } })
    }
    return json({ ok: true, status: { configured: true, health: "offline", email: account.email, sentToday: account.sentToday, dailyLimit: account.dailyLimit, sidecar: "down", message: "LinkedIn helper 未运行，请在电脑上启动 linkedin-sidecar。" } })
  }
}

async function sidecarState(context: LinkedInServerContext): Promise<"up" | "down"> {
  try {
    await context.provider.getSessionStatus()
    return "up"
  } catch {
    return "down"
  }
}

async function handleAccountTest(request: Request, context: LinkedInServerContext): Promise<Response> {
  const body = await readJson(request)
  const email = stringValue(body.email)
  const password = stringValue(body.password)
  if (!email || !password) return json({ ok: false, error: { message: "请输入 LinkedIn 登录邮箱和密码。" } }, 400)
  try {
    await context.provider.connect({ email, password })
    return json({ ok: true })
  } catch (error) {
    if (error instanceof LinkedInProviderError) {
      const status = error.category === "challenge_required" ? 409 : error.category === "authentication_failed" ? 401 : 502
      return json({ ok: false, error: { category: error.category, message: chineseProviderMessage(error) } }, status)
    }
    throw error
  }
}

async function handleAccountSave(request: Request, context: LinkedInServerContext): Promise<Response> {
  const body = await readJson(request)
  const email = stringValue(body.email)
  const password = stringValue(body.password)
  if (!email || !password) return json({ ok: false, error: { message: "请输入 LinkedIn 登录邮箱和密码。" } }, 400)
  const dailyLimitRaw = Number(body.dailyLimit)
  const dailyLimit = Number.isFinite(dailyLimitRaw) ? Math.max(1, Math.min(100, Math.round(dailyLimitRaw))) : DEFAULT_DAILY_LIMIT
  try {
    await context.provider.connect({ email, password })
  } catch (error) {
    if (error instanceof LinkedInProviderError) {
      const status = error.category === "challenge_required" ? 409 : error.category === "authentication_failed" ? 401 : 502
      return json({ ok: false, error: { category: error.category, message: chineseProviderMessage(error) } }, status)
    }
    throw error
  }
  const account = await context.repository.saveAccount(TENANT_ID, {
    email,
    encryptedSecret: encryptEmailSecret(password, context.env.EMAIL_CREDENTIAL_KEY),
    dailyLimit,
  })
  return json({ ok: true, account: { id: account.id, email: account.email, dailyLimit: account.dailyLimit, status: account.status } }, 201)
}

async function handleAccountDelete(context: LinkedInServerContext): Promise<Response> {
  const account = await context.repository.getAccount(TENANT_ID)
  if (account) {
    await context.provider.disconnect().catch(() => undefined)
    await context.repository.deleteAccount(TENANT_ID, account.id)
  }
  return json({ ok: true })
}

async function handleEnrichContact(request: Request, context: LinkedInServerContext): Promise<Response> {
  const body = await readJson(request)
  const linkedinUrl = stringValue(body.linkedinUrl)
  if (!linkedinUrl) return json({ ok: false, error: { message: "缺少 linkedinUrl。" } }, 400)
  const profile = await context.provider.getProfile(linkedinUrl)
  const existing = await context.repository.findContactByLinkedInUrl(linkedinUrl)
  const contact = existing
    ? await context.repository.updateContactEnrichment(existing.id, {
        fullName: profile.fullName || existing.fullName,
        ...(profile.title ? { title: profile.title } : {}),
      }, context.now())
    : null
  return json({ ok: true, profile, contact })
}

async function handleSearch(request: Request, context: LinkedInServerContext): Promise<Response> {
  const body = await readJson(request)
  const keywords = stringValue(body.keywords)
  if (!keywords) return json({ ok: false, error: { message: "请输入搜索关键词。" } }, 400)
  const limitRaw = Number(body.limit)
  const limit = Number.isFinite(limitRaw) ? Math.max(1, Math.min(25, Math.round(limitRaw))) : 10
  const results = await context.provider.searchPeople({ keywords, limit })
  return json({ ok: true, results })
}

async function handleSearchSave(request: Request, context: LinkedInServerContext): Promise<Response> {
  if (!context.searchLeadsRepository) {
    return json({ ok: false, error: { message: "线索存储未启用（需要 DATABASE_URL）。" } }, 503)
  }
  const body = await readJson(request)
  const fullName = stringValue(body.fullName)
  const profileUrl = stringValue(body.profileUrl)
  if (!fullName || !profileUrl) return json({ ok: false, error: { message: "缺少联系人姓名或职业网络链接。" } }, 400)
  const now = context.now()
  const companyName = stringValue(body.companyName) ?? stringValue(body.headline)?.split(/\s+(?:at|@|·)\s+/i).pop() ?? "未知公司"
  const normalizedName = companyName.trim().toLowerCase()
  const { company } = await context.searchLeadsRepository.upsertCompany({
    name: companyName,
    normalizedName,
    sourceIds: [],
    createdAt: now,
    updatedAt: now,
  } as never)
  const { contact, duplicate } = await context.searchLeadsRepository.upsertContact({
    companyId: company.id,
    fullName,
    linkedinUrl: profileUrl,
    verificationStatus: "unknown",
    sourceIds: [],
  } as never)
  const { lead } = await context.searchLeadsRepository.upsertLead({
    companyId: company.id,
    contactId: contact.id,
    stage: "new",
    sourceIds: [],
    evidenceIds: [],
    scores: { credibility: 0, maturity: 0, priority: 0, reasons: ["LinkedIn 搜索导入"] },
    verificationStatus: "unknown",
  } as never)
  return json({ ok: true, leadId: lead.id, contactId: contact.id, companyId: company.id, duplicate })
}

function providerErrorResponse(error: unknown): Response {
  if (error instanceof LinkedInProviderError) {
    const status = error.category === "challenge_required" ? 409
      : error.category === "authentication_failed" || error.category === "not_connected" ? 401
      : error.category === "record_not_found" ? 404
      : error.category === "validation_failed" ? 422
      : error.category === "rate_limited" ? 429
      : 502
    return json({ ok: false, error: { category: error.category, message: chineseProviderMessage(error) } }, status)
  }
  return json({ ok: false, error: { message: error instanceof Error ? error.message : "LinkedIn 服务暂时不可用。" } }, 500)
}

function chineseProviderMessage(error: LinkedInProviderError): string {
  switch (error.category) {
    case "challenge_required": return "LinkedIn 需要安全验证。请在浏览器中登录 LinkedIn 完成验证后重试连接。"
    case "authentication_failed": return "LinkedIn 登录失败，请检查邮箱和密码。"
    case "not_connected": return "LinkedIn helper 尚未登录，请先连接账号。"
    case "provider_unavailable": return "LinkedIn helper 未运行，请在电脑上启动 linkedin-sidecar 后重试。"
    case "rate_limited": return "操作太频繁，请稍后再试。"
    default: return error.message
  }
}

export function createInMemoryLinkedInRepository(): LinkedInRepository & {
  seedContact(contact: ContactRecord): Promise<void>
} {
  let account: ChannelAccountRecord | null = null
  const contacts = new Map<string, ContactRecord>()
  const conversations = new Map<string, { id: string; tenantId: string; channel: string; externalThreadId: string; customerName: string; customerHandle: string; subject: string; preview: string; lastMessageAt: Date }>()
  const messages: Array<LinkedInOutreachItem & { tenantId: string }> = []
  let counter = 0
  const nextId = (prefix: string) => `${prefix}-${++counter}`

  return {
    async seedContact(contact) { contacts.set(contact.id, contact) },
    async getAccount(tenantId) { return account && account.tenantId === tenantId ? account : null },
    async saveAccount(tenantId, input) {
      const now = new Date()
      account = {
        id: account?.id ?? nextId("linkedin-account"),
        tenantId,
        provider: LINKEDIN_PROVIDER_ID,
        email: input.email,
        displayName: input.email,
        status: "connected",
        authMode: "password",
        smtpHost: null,
        smtpPort: null,
        imapHost: null,
        imapPort: null,
        security: "ssl",
        username: input.email,
        encryptedSecret: input.encryptedSecret,
        dailyLimit: input.dailyLimit,
        minDelayMinutes: 6,
        replySyncEnabled: true,
        sentToday: account?.sentToday ?? 0,
        sentTodayDate: account?.sentTodayDate ?? "",
        lastSentAt: account?.lastSentAt ?? null,
        timezone: "Asia/Shanghai",
        lastError: null,
        lastTestAt: now,
        createdAt: account?.createdAt ?? now,
        updatedAt: now,
      }
      return account
    },
    async updateAccountStatus(tenantId, accountId, status, lastError) {
      if (account && account.tenantId === tenantId && account.id === accountId) account = { ...account, status, lastError }
    },
    async deleteAccount(tenantId, accountId) {
      if (account && account.tenantId === tenantId && account.id === accountId) account = null
    },
    async incrementSentToday(tenantId, accountId, sentAt, count) {
      if (!account || account.tenantId !== tenantId || account.id !== accountId) return
      const day = sentAt.toISOString().slice(0, 10)
      account = { ...account, sentTodayDate: day, sentToday: account.sentTodayDate === day ? account.sentToday + count : count, lastSentAt: sentAt }
    },
    async findContactByLinkedInUrl(linkedinUrl) {
      const normalized = linkedinUrl.trim().toLowerCase().replace(/\/+$/, "")
      return [...contacts.values()].find((contact) => contact.linkedinUrl?.trim().toLowerCase().replace(/\/+$/, "") === normalized) ?? null
    },
    async updateContactEnrichment(contactId, input, now) {
      const existing = contacts.get(contactId)
      if (!existing) return null
      const updated = { ...existing, ...(input.fullName ? { fullName: input.fullName } : {}), ...(input.title ? { title: input.title } : {}), updatedAt: now }
      contacts.set(contactId, updated)
      return updated
    },
    async upsertLinkedInConversation(input) {
      const key = `${input.tenantId}:linkedin:${input.externalThreadId}`
      const existing = [...conversations.values()].find((row) => `${row.tenantId}:linkedin:${row.externalThreadId}` === key)
      if (existing) {
        conversations.set(existing.id, { ...existing, preview: input.preview, lastMessageAt: input.lastMessageAt })
        return { id: existing.id }
      }
      const id = nextId("conversation")
      conversations.set(id, { id, tenantId: input.tenantId, channel: "linkedin", externalThreadId: input.externalThreadId, customerName: input.customerName, customerHandle: input.customerHandle, subject: input.subject, preview: input.preview, lastMessageAt: input.lastMessageAt })
      return { id }
    },
    async insertLinkedInMessageIfNew() { return true },
    async createOutreach(input) {
      const conversation = await this.upsertLinkedInConversation({
        tenantId: input.tenantId,
        externalThreadId: `outreach:${input.profileRef}`,
        customerName: input.contactName,
        customerHandle: input.profileRef,
        preview: input.text.slice(0, 80),
        subject: input.kind,
        lastMessageAt: input.createdAt,
      })
      const item: LinkedInOutreachItem & { tenantId: string } = {
        id: nextId("outreach"),
        tenantId: input.tenantId,
        conversationId: conversation.id,
        contactName: input.contactName,
        profileRef: input.profileRef,
        kind: input.kind,
        text: input.text,
        status: "pending-approval",
        createdAt: input.createdAt.toISOString(),
      }
      messages.push(item)
      return item
    },
    async listOutreach(tenantId) { return messages.filter((message) => message.tenantId === tenantId) },
    async getOutreach(tenantId, id) { return messages.find((message) => message.tenantId === tenantId && message.id === id) ?? null },
    async updateOutreachStatus(tenantId, id, status, sentAt) {
      const index = messages.findIndex((message) => message.tenantId === tenantId && message.id === id)
      if (index >= 0) messages[index] = { ...messages[index]!, status, ...(sentAt ? { sentAt: sentAt.toISOString() } : {}) }
    },
    async getConversationForReply(tenantId, conversationId) {
      const row = conversations.get(conversationId)
      return row && row.tenantId === tenantId ? { channel: row.channel, customerHandle: row.customerHandle, customerName: row.customerName } : null
    },
  }
}

async function readJson(request: Request): Promise<Record<string, unknown>> {
  try {
    const body = await request.json()
    return body && typeof body === "object" && !Array.isArray(body) ? body as Record<string, unknown> : {}
  } catch {
    return {}
  }
}

function stringValue(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() ? value.trim() : undefined
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8" },
  })
}
```

`src/server/linkedin-prisma-repository.ts` — mirror the in-memory implementation using `prisma` from `./db`. Key mappings (full file should follow the style of `email-prisma-repository.ts`):
- `getAccount` → `prisma.channelAccount.findFirst({ where: { tenantId, provider: "linkedin" } })`
- `saveAccount` → `prisma.channelAccount.upsert({ where: { tenantId_email: { tenantId, email } }, create: { tenantId, provider: "linkedin", email, displayName: email, authMode: "password", username: email, encryptedSecret, dailyLimit, replySyncEnabled: true }, update: { encryptedSecret, dailyLimit, status: "connected", lastError: null } })`
- `findContactByLinkedInUrl` → `prisma.contact.findFirst({ where: { linkedinUrl: { contains: publicId } } })` where `publicId` is the last path segment of the URL; map row to `ContactRecord` (fields exist on the Prisma `Contact` model — check `prisma/schema.prisma` `Contact` for exact nullability, convert `null` → `undefined`).
- `updateContactEnrichment` → `prisma.contact.update({ where: { id: contactId }, data: { ...(fullName ? { fullName } : {}), ...(title ? { title } : {}) } })`
- `upsertLinkedInConversation` → `prisma.conversation.upsert({ where: { tenantId_channel_externalThreadId: { tenantId, channel: "linkedin", externalThreadId } }, create: { tenantId, channel: "linkedin", externalThreadId, customerName, customerHandle, subject, preview, lastMessageAt }, update: { preview, lastMessageAt } })`
- `insertLinkedInMessageIfNew` → `prisma.message.findFirst({ where: { tenantId, channel: "linkedin", providerMessageId } })` then create if absent with `channel: "linkedin"`, `status: direction === "incoming" ? "received" : "sent"`, `originalText: text`, `receivedAt`/`sentAt`; return whether inserted.
- `createOutreach` → upsert outreach conversation (`externalThreadId: "outreach:" + profileRef`, `subject: kind`) then `prisma.message.create({ data: { tenantId, conversationId, channelAccountId, channel: "linkedin", direction: "outgoing", toHandle: profileRef, originalText: text, status: "pending-approval" } })`
- `listOutreach`/`getOutreach`/`updateOutreachStatus` → queries over `prisma.message` where `channel: "linkedin"` and `status` in `pending-approval|sent|rejected`, joining `conversation` for `customerName`/`customerHandle` and `subject` for kind.
- `incrementSentToday` → same day-rollover logic as the in-memory version using `prisma.channelAccount.update`.
- `getConversationForReply` → `prisma.conversation.findFirst({ where: { id: conversationId, tenantId }, select: { channel: true, customerHandle: true, customerName: true } })`

`src/server/linkedin-runtime.ts`:
```ts
import {
  createInMemoryLinkedInRepository,
  createLinkedInServerContext,
  handleLinkedInApiRequest,
  isLinkedInApiPath,
  type LinkedInRepository,
} from "./linkedin-api"
import { createLinkedInProvider, type LinkedInProviderEnv } from "./linkedin-provider"
import type { SearchLeadsRepository } from "./search-leads-api"

export interface LinkedInRuntimeEnv extends LinkedInProviderEnv {
  EMAIL_CREDENTIAL_KEY?: string
}

export interface LinkedInRuntimeOptions {
  env?: LinkedInRuntimeEnv
  fetch?: typeof fetch
  now?: () => string
  repository?: LinkedInRepository
  searchLeadsRepository?: SearchLeadsRepository
}

export interface LinkedInRuntime {
  handle(request: Request): Promise<Response>
}

export { isLinkedInApiPath }

export function createLinkedInRuntime(options: LinkedInRuntimeOptions = {}): LinkedInRuntime {
  const env = options.env ?? {}
  const provider = createLinkedInProvider({ env, fetch: options.fetch, ...(options.now ? { now: options.now } : {}) })
  const context = createLinkedInServerContext({
    env: { EMAIL_CREDENTIAL_KEY: env.EMAIL_CREDENTIAL_KEY },
    provider,
    repository: options.repository ?? createInMemoryLinkedInRepository(),
    ...(options.searchLeadsRepository ? { searchLeadsRepository: options.searchLeadsRepository } : {}),
    ...(options.now ? { now: options.now } : {}),
  })
  return {
    handle(request) {
      return handleLinkedInApiRequest(request, context)
    },
  }
}
```

In `vite.config.ts`: add imports and route — after the `searchLeadsRuntime` creation:
```ts
import { createLinkedInRuntime, isLinkedInApiPath } from "./src/server/linkedin-runtime"
...
  const linkedinRuntime = createLinkedInRuntime({
    repository: env.DATABASE_URL ? createPrismaLinkedInRepository() : undefined,
    searchLeadsRepository,
    env: {
      LINKEDIN_PROVIDER: env.LINKEDIN_PROVIDER,
      LINKEDIN_SIDECAR_URL: env.LINKEDIN_SIDECAR_URL,
      EMAIL_CREDENTIAL_KEY: env.EMAIL_CREDENTIAL_KEY,
    },
    fetch: typeof fetch === "function" ? fetch.bind(globalThis) : undefined,
  })
```
and in the middleware runtime selection add a branch before `isEmailApiPath`:
```ts
      : isLinkedInApiPath(pathname)
        ? linkedinRuntime
```
(import `createPrismaLinkedInRepository` from `./src/server/linkedin-prisma-repository`.)

- [ ] **Step 4: Run tests to verify they pass**

Run: `npx vitest run src/server/linkedin-api.test.ts src/server/linkedin-provider.test.ts`
Expected: all pass.

- [ ] **Step 5: Commit**

```bash
git add src/server/linkedin-api.ts src/server/linkedin-api.test.ts src/server/linkedin-prisma-repository.ts src/server/linkedin-runtime.ts vite.config.ts
git commit -m "feat: linkedin api core with account, enrich, and search routes"
```

---

### Task 7: Outreach approve-before-send

**Files:**
- Modify: `src/server/linkedin-api.ts` (add routes + handlers)
- Test: `src/server/linkedin-api.test.ts` (append describe block)

**Interfaces:**
- Consumes: `LinkedInRepository` outreach methods (Task 6), `decryptEmailSecret` (for future per-account sends — not needed since provider holds the session), provider `sendInvite`/`sendMessage` (Task 4).
- Produces (used by Task 10 UI):
  - `POST /api/v1/linkedin/outreach` `{ contactName, profileRef, kind: "invite"|"message", text }` → `{ ok, outreach: LinkedInOutreachItem }`; invite text > 300 chars → 400
  - `GET /api/v1/linkedin/outreach` → `{ ok, items: LinkedInOutreachItem[] }`
  - `POST /api/v1/linkedin/outreach/{id}/approve` → `{ ok, outreach }`; 429 when daily cap reached; 409 when account `challenge_required`
  - `POST /api/v1/linkedin/outreach/{id}/reject` → `{ ok }`

- [ ] **Step 1: Write the failing test**

Append to `src/server/linkedin-api.test.ts`:
```ts
describe("outreach approval flow", () => {
  async function savedAccountContext() {
    const { ctx, repository } = context()
    await handleLinkedInApiRequest(post("/api/v1/linkedin/account", { email: "me@example.com", password: "pw", dailyLimit: 2 }), ctx)
    return { ctx, repository }
  }

  it("creates a pending-approval outreach item", async () => {
    const { ctx } = await savedAccountContext()
    const response = await handleLinkedInApiRequest(post("/api/v1/linkedin/outreach", {
      contactName: "Morgan Chen",
      profileRef: "https://www.linkedin.com/in/morgan-chen",
      kind: "invite",
      text: "您好，方便连接吗？",
    }), ctx)
    const body = await response.json()
    expect(body.ok).toBe(true)
    expect(body.outreach.status).toBe("pending-approval")
    expect(body.outreach.kind).toBe("invite")
  })

  it("rejects invite text over 300 characters", async () => {
    const { ctx } = await savedAccountContext()
    const response = await handleLinkedInApiRequest(post("/api/v1/linkedin/outreach", {
      contactName: "M", profileRef: "https://www.linkedin.com/in/m", kind: "invite", text: "x".repeat(301),
    }), ctx)
    expect(response.status).toBe(400)
  })

  it("approve sends via provider and flips status to sent", async () => {
    const { ctx, repository } = await savedAccountContext()
    const created = await (await handleLinkedInApiRequest(post("/api/v1/linkedin/outreach", {
      contactName: "Morgan Chen", profileRef: "https://www.linkedin.com/in/morgan-chen", kind: "message", text: "您好",
    }), ctx)).json()
    const approve = await handleLinkedInApiRequest(post(`/api/v1/linkedin/outreach/${created.outreach.id}/approve`, {}), ctx)
    const body = await approve.json()
    expect(body.ok).toBe(true)
    const item = await repository.getOutreach("default", created.outreach.id)
    expect(item?.status).toBe("sent")
    expect(item?.sentAt).toBeTruthy()
    const account = await repository.getAccount("default")
    expect(account?.sentToday).toBe(1)
  })

  it("approve returns 429 when the daily cap is reached and nothing sends", async () => {
    const { ctx } = await savedAccountContext() // dailyLimit: 2
    for (let i = 0; i < 2; i += 1) {
      const created = await (await handleLinkedInApiRequest(post("/api/v1/linkedin/outreach", {
        contactName: `Person ${i}`, profileRef: `https://www.linkedin.com/in/p${i}`, kind: "message", text: "hi",
      }), ctx)).json()
      await handleLinkedInApiRequest(post(`/api/v1/linkedin/outreach/${created.outreach.id}/approve`, {}), ctx)
    }
    const third = await (await handleLinkedInApiRequest(post("/api/v1/linkedin/outreach", {
      contactName: "Person 3", profileRef: "https://www.linkedin.com/in/p3", kind: "message", text: "hi",
    }), ctx)).json()
    const approve = await handleLinkedInApiRequest(post(`/api/v1/linkedin/outreach/${third.outreach.id}/approve`, {}), ctx)
    expect(approve.status).toBe(429)
    const body = await approve.json()
    expect(body.error.message).toContain("明日")
  })

  it("reject marks the item rejected", async () => {
    const { ctx, repository } = await savedAccountContext()
    const created = await (await handleLinkedInApiRequest(post("/api/v1/linkedin/outreach", {
      contactName: "Morgan Chen", profileRef: "https://www.linkedin.com/in/morgan-chen", kind: "invite", text: "hi",
    }), ctx)).json()
    await handleLinkedInApiRequest(post(`/api/v1/linkedin/outreach/${created.outreach.id}/reject`, {}), ctx)
    expect((await repository.getOutreach("default", created.outreach.id))?.status).toBe("rejected")
  })
})
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `npx vitest run src/server/linkedin-api.test.ts`
Expected: FAIL — 404 on `/api/v1/linkedin/outreach`.

- [ ] **Step 3: Implement**

Add to the router in `handleLinkedInApiRequest` (before the 404 fallback):
```ts
    if (pathname === "/api/v1/linkedin/outreach" && request.method === "POST") return handleOutreachCreate(request, context)
    if (pathname === "/api/v1/linkedin/outreach" && request.method === "GET") return handleOutreachList(context)
    const outreachAction = pathname.match(/^\/api\/v1\/linkedin\/outreach\/([^/]+)\/(approve|reject)$/)
    if (outreachAction && request.method === "POST") {
      return outreachAction[2] === "approve"
        ? handleOutreachApprove(decodeURIComponent(outreachAction[1]!), context)
        : handleOutreachReject(decodeURIComponent(outreachAction[1]!), context)
    }
```

Add handlers:
```ts
const INVITE_TEXT_LIMIT = 300

async function handleOutreachCreate(request: Request, context: LinkedInServerContext): Promise<Response> {
  const body = await readJson(request)
  const contactName = stringValue(body.contactName)
  const profileRef = stringValue(body.profileRef)
  const text = stringValue(body.text)
  const kind = body.kind === "invite" ? "invite" : body.kind === "message" ? "message" : null
  if (!contactName || !profileRef || !text || !kind) {
    return json({ ok: false, error: { message: "缺少联系人、职业网络链接或文案。" } }, 400)
  }
  if (kind === "invite" && text.length > INVITE_TEXT_LIMIT) {
    return json({ ok: false, error: { message: `邀请附言不能超过 ${INVITE_TEXT_LIMIT} 字符（当前 ${text.length}）。` } }, 400)
  }
  const account = await context.repository.getAccount(TENANT_ID)
  const outreach = await context.repository.createOutreach({
    tenantId: TENANT_ID,
    contactName,
    profileRef,
    kind,
    text,
    ...(account ? { channelAccountId: account.id } : {}),
    createdAt: new Date(context.now()),
  })
  return json({ ok: true, outreach }, 201)
}

async function handleOutreachList(context: LinkedInServerContext): Promise<Response> {
  return json({ ok: true, items: await context.repository.listOutreach(TENANT_ID) })
}

async function handleOutreachApprove(id: string, context: LinkedInServerContext): Promise<Response> {
  const item = await context.repository.getOutreach(TENANT_ID, id)
  if (!item) return json({ ok: false, error: { message: "未找到该审批项。" } }, 404)
  if (item.status !== "pending-approval") return json({ ok: false, error: { message: "该审批项已处理。" } }, 409)
  const account = await context.repository.getAccount(TENANT_ID)
  if (!account) return json({ ok: false, error: { message: "请先在系统设置中连接 LinkedIn 账号。" } }, 400)
  if (account.status === "challenge_required") {
    return json({ ok: false, error: { message: "LinkedIn 需要安全验证，请重新连接后再发送。" } }, 409)
  }
  const now = new Date(context.now())
  const sentToday = account.sentTodayDate === now.toISOString().slice(0, 10) ? account.sentToday : 0
  if (sentToday >= account.dailyLimit) {
    return json({ ok: false, error: { message: "今日 LinkedIn 发送额度已用完，请明日再发送。" } }, 429)
  }
  try {
    if (item.kind === "invite") {
      await context.provider.sendInvite({ profileRef: item.profileRef, message: item.text })
    } else {
      await context.provider.sendMessage({ profileRef: item.profileRef, text: item.text })
    }
  } catch (error) {
    if (error instanceof LinkedInProviderError && error.category === "challenge_required") {
      await context.repository.updateAccountStatus(TENANT_ID, account.id, "challenge_required", error.message)
    }
    throw error
  }
  await context.repository.updateOutreachStatus(TENANT_ID, id, "sent", now)
  await context.repository.incrementSentToday(TENANT_ID, account.id, now, 1)
  const updated = await context.repository.getOutreach(TENANT_ID, id)
  return json({ ok: true, outreach: updated })
}

async function handleOutreachReject(id: string, context: LinkedInServerContext): Promise<Response> {
  const item = await context.repository.getOutreach(TENANT_ID, id)
  if (!item) return json({ ok: false, error: { message: "未找到该审批项。" } }, 404)
  await context.repository.updateOutreachStatus(TENANT_ID, id, "rejected")
  return json({ ok: true })
}
```

- [ ] **Step 4: Run tests to verify they pass**

Run: `npx vitest run src/server/linkedin-api.test.ts`
Expected: all pass.

- [ ] **Step 5: Commit**

```bash
git add src/server/linkedin-api.ts src/server/linkedin-api.test.ts
git commit -m "feat: linkedin outreach pending-approval flow with daily cap"
```

---

### Task 8: Unibox sync + reply dispatch

**Files:**
- Modify: `src/server/linkedin-runtime.ts` (add `start()`/`stop()`/`syncNow()` sync loop, mirroring `email-runtime.ts:98-126`)
- Modify: `src/server/linkedin-api.ts` (add `syncLinkedInConversations(context)` + `POST /api/v1/linkedin/sync` route + `handleLinkedInReply(conversationId, request, context)` exported for email-runtime delegation)
- Modify: `src/server/inbound-email-prisma-repository.ts` (`LiveConversationRecord` + query: include `channel`)
- Modify: `src/server/inbound-email-api.ts` (no change needed — records serialize directly)
- Modify: `src/lib/email/inbox-client.ts:3-37` (`LiveConversationDto` gains `channel: string`)
- Modify: `src/components/pages/inbox/live-data.ts:13` (map `channel` from DTO)
- Modify: `src/server/email-runtime.ts` (reply dispatch by conversation channel)
- Modify: `src/lib/email/client.ts` (add `sendConversationReply`)
- Modify: `src/pages/Inbox.tsx:119-162` (linkedin branch in `doSend`)
- Modify: `vite.config.ts` (wire `linkedinReply` into email runtime + `linkedinRuntime.start()`)
- Test: `src/server/linkedin-sync.test.ts` (new), `src/components/pages/inbox/live-data.test.ts` (new), extend `src/server/email-runtime.test.ts`

**Interfaces:**
- Consumes: provider conversation methods (Task 4), repository conversation/message methods (Task 6).
- Produces:
  - `syncLinkedInConversations(context: LinkedInServerContext): Promise<{ imported: number; conversations: number }>` — pulls provider conversations + messages into `Conversation`/`Message` (`channel="linkedin"`)
  - `handleLinkedInConversationReply(conversationId: string, request: Request, context: LinkedInServerContext): Promise<Response>` — sends Unibox reply via LinkedIn
  - `EmailRuntimeOptions.linkedinReply?: (conversationId: string, request: Request) => Promise<Response>`
  - `sendConversationReply(input: { conversationId: string; body: string }, config?): Promise<EmailApiResponse<{ summary: { sent: number } }>>` in `src/lib/email/client.ts`

- [ ] **Step 1: Write the failing tests**

`src/server/linkedin-sync.test.ts`:
```ts
import { describe, expect, it } from "vitest"
import {
  createInMemoryLinkedInRepository,
  createLinkedInServerContext,
  syncLinkedInConversations,
  handleLinkedInConversationReply,
} from "./linkedin-api"
import { createLinkedInProvider } from "./linkedin-provider"

function setup() {
  const repository = createInMemoryLinkedInRepository()
  const ctx = createLinkedInServerContext({
    env: {},
    provider: createLinkedInProvider({ env: {} }),
    repository,
    now: () => "2026-08-03T09:00:00.000Z",
  })
  return { ctx, repository }
}

describe("syncLinkedInConversations", () => {
  it("imports conversations and messages as channel=linkedin", async () => {
    const { ctx } = setup()
    const summary = await syncLinkedInConversations(ctx)
    expect(summary.conversations).toBe(1)
    expect(summary.imported).toBe(2) // two fixture messages
  })

  it("is idempotent across runs", async () => {
    const { ctx } = setup()
    await syncLinkedInConversations(ctx)
    const second = await syncLinkedInConversations(ctx)
    expect(second.imported).toBe(0)
  })
})

describe("handleLinkedInConversationReply", () => {
  it("sends a reply to the conversation counterpart and records it", async () => {
    const { ctx, repository } = setup()
    await syncLinkedInConversations(ctx)
    const conversationId = (await repository.listOutreach("default"), await listConversationIds(repository))[0]!
    const request = new Request("http://localhost/api/v1/conversations/x/reply", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ body: "好的，明天发您资料。" }),
    })
    const response = await handleLinkedInConversationReply(conversationId, request, ctx)
    const body = await response.json()
    expect(body.ok).toBe(true)
    expect(body.summary.sent).toBe(1)
  })

  it("returns 404 for unknown conversations", async () => {
    const { ctx } = setup()
    const request = new Request("http://localhost/reply", { method: "POST", body: JSON.stringify({ body: "hi" }), headers: { "Content-Type": "application/json" } })
    const response = await handleLinkedInConversationReply("nope", request, ctx)
    expect(response.status).toBe(404)
  })
})

async function listConversationIds(repository: ReturnType<typeof createInMemoryLinkedInRepository>): Promise<string[]> {
  // helper: sync stores conversations; expose via getConversationForReply is awkward,
  // so the in-memory repository gains a test helper `listConversationIds()`.
  return repository.listConversationIds()
}
```

Note: add `listConversationIds(): Promise<string[]>` to the in-memory repository (test helper, also used by sync tests).

`src/components/pages/inbox/live-data.test.ts`:
```ts
import { describe, expect, it } from "vitest"
import { mapLiveConversation } from "./live-data"
import type { LiveConversationDto } from "@/lib/email/inbox-client"

function dto(channel: string): LiveConversationDto {
  return {
    id: "c1",
    externalThreadId: "t1",
    channel,
    subject: "",
    customerName: "Morgan Chen",
    customerCompany: "AutoParts Co",
    customerHandle: "https://www.linkedin.com/in/morgan-chen",
    intent: "一般沟通",
    language: "zh",
    preview: "可以",
    unread: 1,
    aiNote: "",
    confidence: 0.5,
    lastMessageAt: "2026-08-03T08:00:00.000Z",
    draft: null,
    messages: [],
  } as LiveConversationDto
}

describe("mapLiveConversation channel", () => {
  it("maps linkedin conversations to the linkedin channel", () => {
    expect(mapLiveConversation(dto("linkedin")).channel).toBe("linkedin")
  })
  it("keeps email for email conversations", () => {
    expect(mapLiveConversation(dto("email")).channel).toBe("email")
  })
})
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `npx vitest run src/server/linkedin-sync.test.ts src/components/pages/inbox/live-data.test.ts`
Expected: FAIL — `syncLinkedInConversations` not exported; DTO has no `channel`.

- [ ] **Step 3: Implement**

1. `src/lib/email/inbox-client.ts`: add `channel: string` to `LiveConversationDto` (after `externalThreadId`).

2. `src/server/inbound-email-prisma-repository.ts`:
   - Add `channel: string` to `LiveConversationRecord` (after `externalThreadId`).
   - In `listLiveConversations`, change the where clause to `where: { tenantId, channel: { in: ["email", "linkedin"] } }` and add `channel: row.channel,` to the object pushed into `result`.
   - Any in-memory/test builders of `LiveConversationRecord` must add `channel: "email"` (run `npx tsc -b` to find them).

3. `src/components/pages/inbox/live-data.ts:13`: replace `channel: 'email',` with:
```ts
    channel: dto.channel === 'linkedin' ? 'linkedin' : dto.channel === 'whatsapp' ? 'whatsapp' : 'email',
```

4. `src/server/linkedin-api.ts` — add exports:
```ts
export async function syncLinkedInConversations(context: LinkedInServerContext): Promise<{ imported: number; conversations: number }> {
  const conversations = await context.provider.listConversations()
  let imported = 0
  for (const conversation of conversations) {
    const stored = await context.repository.upsertLinkedInConversation({
      tenantId: TENANT_ID,
      externalThreadId: conversation.conversationId,
      customerName: conversation.counterpartName,
      customerHandle: conversation.counterpartProfileUrl,
      preview: conversation.preview,
      subject: "LinkedIn 会话",
      lastMessageAt: new Date(conversation.lastMessageAt),
    })
    const messages = await context.provider.getConversationMessages(conversation.conversationId)
    for (const message of messages) {
      const inserted = await context.repository.insertLinkedInMessageIfNew({
        tenantId: TENANT_ID,
        conversationId: stored.id,
        direction: message.direction,
        fromName: message.senderName,
        toHandle: conversation.counterpartProfileUrl,
        text: message.text,
        providerMessageId: message.messageId,
        sentAt: new Date(message.sentAt),
      })
      if (inserted) imported += 1
    }
  }
  return { imported, conversations: conversations.length }
}

export async function handleLinkedInConversationReply(conversationId: string, request: Request, context: LinkedInServerContext): Promise<Response> {
  const conversation = await context.repository.getConversationForReply(TENANT_ID, conversationId)
  if (!conversation) return json({ ok: false, error: { message: "未找到该会话。" } }, 404)
  if (conversation.channel !== "linkedin") return json({ ok: false, error: { message: "该会话不是 LinkedIn 渠道。" } }, 400)
  const body = await readJson(request)
  const text = stringValue(body.body)
  if (!text) return json({ ok: false, error: { message: "请输入回复内容。" } }, 400)
  const account = await context.repository.getAccount(TENANT_ID)
  if (account && account.status === "challenge_required") {
    return json({ ok: false, error: { message: "LinkedIn 需要安全验证，请重新连接后再发送。" } }, 409)
  }
  const result = await context.provider.sendMessage({ profileRef: conversation.customerHandle, text })
  const now = new Date(context.now())
  await context.repository.insertLinkedInMessageIfNew({
    tenantId: TENANT_ID,
    conversationId,
    direction: "outgoing",
    fromName: "我",
    toHandle: conversation.customerHandle,
    text,
    providerMessageId: result.messageId || `local-${now.getTime()}`,
    sentAt: now,
  })
  if (account) await context.repository.incrementSentToday(TENANT_ID, account.id, now, 1)
  return json({ ok: true, summary: { sent: 1 } })
}
```
Add the `POST /api/v1/linkedin/sync` route to the router:
```ts
    if (pathname === "/api/v1/linkedin/sync" && request.method === "POST") {
      return json({ ok: true, summary: await syncLinkedInConversations(context) })
    }
```
Add `listConversationIds` to the in-memory repository:
```ts
    async listConversationIds() { return [...conversations.keys()] },
```

5. `src/server/linkedin-runtime.ts` — add sync loop (mirror `email-runtime.ts:47-130`): options gain nothing new; runtime gains `start()`, `stop()`, `syncNow()` calling `syncLinkedInConversations(context)` with interval `LINKEDIN_SYNC_INTERVAL_SECONDS` (default 300). Extend `LinkedInRuntimeEnv` with `LINKEDIN_SYNC_INTERVAL_SECONDS?: string`.

6. `src/server/email-runtime.ts` — reply dispatch:
   - `EmailRuntimeOptions` gains `linkedinReply?: (conversationId: string, request: Request) => Promise<Response>`
   - `InboundEmailRepository` (in `inbound-email-prisma-repository.ts`) gains `getConversationChannel(conversationId: string): Promise<string | null>`; Prisma impl: `const row = await client.conversation.findUnique({ where: { id: conversationId }, select: { channel: true } }); return row?.channel ?? null`
   - In `createEmailRuntime().handle`, before delegating to `handleEmailApiRequest`, add:
```ts
      const replyMatch = pathname.match(/^\/api\/v1\/conversations\/([^/]+)\/reply$/)
      if (replyMatch && request.method === "POST" && options.linkedinReply && inboundRepository) {
        const channel = await inboundRepository.getConversationChannel(decodeURIComponent(replyMatch[1]!))
        if (channel === "linkedin") return options.linkedinReply(decodeURIComponent(replyMatch[1]!), request)
      }
```

7. `src/lib/email/client.ts` — add:
```ts
export async function sendConversationReply(
  input: { conversationId: string; body: string },
  config: EmailClientConfig = {},
): Promise<EmailApiResponse<{ summary: { sent: number } }>> {
  return requestEmailApi(`/api/v1/conversations/${encodeURIComponent(input.conversationId)}/reply`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      ...(config.idempotencyKey ? { "Idempotency-Key": config.idempotencyKey } : {}),
    },
    body: JSON.stringify({ body: input.body }),
  }, config)
}
```
(Match the actual `requestEmailApi` signature used by `sendConversationEmailReply` in that file.)

8. `src/pages/Inbox.tsx` — in `doSend`, after the email block, add a linkedin branch (and remove linkedin from the silent local-only path):
```ts
    if (selectedConv.channel === 'linkedin') {
      setSendingReply(true)
      const result = await sendConversationReply(
        { conversationId: selectedConv.customerId, body: text },
        { idempotencyKey: `li-reply-${selectedConv.customerId}-${Date.now()}` },
      )
      setSendingReply(false)
      if (!result.ok || !result.summary || result.summary.sent <= 0) {
        toast.error('LinkedIn 消息未发送', {
          description: result.error?.message ?? '请先在系统设置中连接 LinkedIn 账号。',
        })
        return
      }
    }
```
Import `sendConversationReply` from `@/lib/email/client`.

9. `vite.config.ts` — pass the reply handler and start the sync loop:
```ts
  const emailRuntime = createEmailRuntime({
    ...
    linkedinReply: (conversationId, request) => linkedinRuntime.handleReply(conversationId, request),
  })
```
`linkedinRuntime` gains `handleReply(conversationId, request)` delegating to `handleLinkedInConversationReply(conversationId, request, context)`. In `configureServer`/`configurePreviewServer`, call `linkedinRuntime.start()` and stop it on close, next to `emailRuntime.start()`. Only start when `env.DATABASE_URL` is set (persistence required), matching the repository condition.

- [ ] **Step 4: Run tests to verify they pass**

Run: `npx vitest run src/server/linkedin-sync.test.ts src/components/pages/inbox/live-data.test.ts src/server/email-runtime.test.ts src/server/inbound-email-api.test.ts`
Expected: all pass. Also run the full suite: `npm run test` — fix any `LiveConversationRecord` builders missing `channel`.

- [ ] **Step 5: Commit**

```bash
git add src/server/linkedin-api.ts src/server/linkedin-runtime.ts src/server/linkedin-sync.test.ts src/server/inbound-email-prisma-repository.ts src/server/email-runtime.ts src/lib/email/inbox-client.ts src/lib/email/client.ts src/components/pages/inbox/live-data.ts src/components/pages/inbox/live-data.test.ts src/pages/Inbox.tsx vite.config.ts
git commit -m "feat: sync linkedin conversations into unibox with reply support"
```

---

### Task 9: Settings — real LinkedIn connection card

**Files:**
- Create: `src/lib/linkedin/client.ts`
- Create: `src/components/pages/settings/LinkedInConnectionDialog.tsx`
- Modify: `src/components/pages/settings/IntegrationsSection.tsx`
- Test: `src/lib/linkedin/client.test.ts` (request-shape tests with injected fetch, mirroring existing client tests if any; otherwise verify via type-check + manual test)

**Interfaces:**
- Consumes: Task 6 routes; `EmailConnectionDialog.tsx` as the UI pattern.
- Produces:
```ts
export interface LinkedInStatusDto {
  configured: boolean
  health: "connected" | "challenge_required" | "offline" | "error" | "not_configured"
  email?: string
  sentToday?: number
  dailyLimit?: number
  sidecar: "up" | "down"
  message?: string
}
export function getLinkedInStatus(config?: LinkedInClientConfig): Promise<LinkedInApiResponse<{ status: LinkedInStatusDto }>>
export function testLinkedInAccount(input: { email: string; password: string }, config?): Promise<LinkedInApiResponse<Record<string, never>>>
export function saveLinkedInAccount(input: { email: string; password: string; dailyLimit?: number }, config?): Promise<LinkedInApiResponse<{ account: { id: string; email: string; dailyLimit: number } }>>
export function disconnectLinkedInAccount(config?): Promise<LinkedInApiResponse<Record<string, never>>>
```

- [ ] **Step 1: Implement the API client**

`src/lib/linkedin/client.ts` (mirror the request helper style of `src/lib/email/inbox-client.ts`):
```ts
export interface LinkedInClientConfig {
  apiBaseUrl?: string
  fetch?: typeof fetch
}

export type LinkedInApiResponse<T extends Record<string, unknown>> =
  | ({ ok: true } & T)
  | { ok: false; error: { category?: string; message: string } }

export interface LinkedInStatusDto {
  configured: boolean
  health: "connected" | "challenge_required" | "offline" | "error" | "not_configured"
  email?: string
  sentToday?: number
  dailyLimit?: number
  sidecar: "up" | "down"
  message?: string
}

export function getLinkedInStatus(config: LinkedInClientConfig = {}): Promise<LinkedInApiResponse<{ status: LinkedInStatusDto }>> {
  return request("/api/v1/linkedin/status", { method: "GET" }, config)
}

export function testLinkedInAccount(input: { email: string; password: string }, config: LinkedInClientConfig = {}): Promise<LinkedInApiResponse<Record<string, never>>> {
  return request("/api/v1/linkedin/account/test", { method: "POST", body: JSON.stringify(input) }, config)
}

export function saveLinkedInAccount(input: { email: string; password: string; dailyLimit?: number }, config: LinkedInClientConfig = {}): Promise<LinkedInApiResponse<{ account: { id: string; email: string; dailyLimit: number } }>> {
  return request("/api/v1/linkedin/account", { method: "POST", body: JSON.stringify(input) }, config)
}

export function disconnectLinkedInAccount(config: LinkedInClientConfig = {}): Promise<LinkedInApiResponse<Record<string, never>>> {
  return request("/api/v1/linkedin/account", { method: "DELETE" }, config)
}

async function request<T extends Record<string, unknown>>(path: string, init: RequestInit, config: LinkedInClientConfig): Promise<LinkedInApiResponse<T>> {
  const requestFetch = config.fetch ?? fetch
  const baseUrl = (config.apiBaseUrl ?? import.meta.env.VITE_API_BASE_URL)?.trim().replace(/\/+$/, "") ?? ""
  try {
    const response = await requestFetch(`${baseUrl}${path}`, {
      ...init,
      headers: { "Content-Type": "application/json", ...(init.headers ?? {}) },
    })
    return await response.json() as LinkedInApiResponse<T>
  } catch {
    return { ok: false, error: { message: "无法连接 LinkedIn 服务，请确认服务正在运行后重试。" } }
  }
}
```

- [ ] **Step 2: Implement `LinkedInConnectionDialog.tsx`**

Model on `EmailConnectionDialog.tsx` (same Dialog primitives). Fields: 登录邮箱 (email), 密码 (password, `type="password"`), 每日发送上限 (number, default 40). Buttons: 测试连接 → `testLinkedInAccount` (toast result; on `challenge_required` show the 安全验证 guidance); 保存 → `saveLinkedInAccount` then `onSaved()`. Props: `{ open, onOpenChange, status: LinkedInStatusDto | null, onSaved: () => void }`. All copy in Chinese; never log or display the password.

- [ ] **Step 3: Wire `IntegrationsSection.tsx`**

- Add state: `const [linkedInDialogOpen, setLinkedInDialogOpen] = useState(false)` and `const [linkedInStatus, setLinkedInStatus] = useState<LinkedInStatusDto | null>(null)`.
- Extend the mount effect to also call `getLinkedInStatus()` → `setLinkedInStatus(result.status)` when `result.ok`.
- In `testConnection` and `startConnect`, add before the generic fallback: `if (item.id === 'linkedin') { setLinkedInDialogOpen(true); return }`.
- Card status/details for `item.id === 'linkedin'`:
```ts
const isConnected = item.id === 'smtp' ? Boolean(smtpConnection)
  : item.id === 'linkedin' ? linkedInStatus?.health === 'connected'
  : connected[item.id]
const details = item.id === 'smtp' && smtpConnection ? [...]
  : item.id === 'linkedin' && linkedInStatus?.configured
    ? [
        `${linkedInStatus.email} · 今日 ${linkedInStatus.sentToday ?? 0}/${linkedInStatus.dailyLimit ?? 40}`,
        linkedInStatus.health === 'challenge_required'
          ? '需要安全验证：请在浏览器登录 LinkedIn 后重新连接'
          : linkedInStatus.health === 'offline'
            ? 'LinkedIn helper 未运行（请在电脑上启动 linkedin-sidecar）'
            : '真实职业网络触达通道',
      ]
  : item.details
```
- Badge: when `linkedInStatus?.health === 'challenge_required'` show an amber `需要验证` badge instead of 已连接/未连接 (add a ternary alongside the existing badge span).
- The `重新配置` button for linkedin opens the dialog (same condition as smtp).
- Render `<LinkedInConnectionDialog open={linkedInDialogOpen} onOpenChange={setLinkedInDialogOpen} status={linkedInStatus} onSaved={() => { setLinkedInDialogOpen(false); void getLinkedInStatus().then((r) => r.ok && setLinkedInStatus(r.status)) }} />` next to `EmailConnectionDialog`.

- [ ] **Step 4: Verify**

Run: `npx tsc -b` and `npm run lint`. Expected: no errors. (Component wiring is verified manually in Task 11.)

- [ ] **Step 5: Commit**

```bash
git add src/lib/linkedin src/components/pages/settings/LinkedInConnectionDialog.tsx src/components/pages/settings/IntegrationsSection.tsx
git commit -m "feat: real linkedin connection card in settings"
```

---

### Task 10: CompanyDrawer — enrich, account search, submit for approval

**Files:**
- Modify: `src/components/pages/search/CompanyDrawer.tsx`
- Modify: `src/lib/linkedin/client.ts` (add three functions)
- Test: `src/components/pages/search/company-drawer-links.test.ts` already exists for link helpers — add `extractPublicId` tests there if a new helper is added to `company-drawer-links.ts`

**Interfaces:**
- Consumes: Task 6-7 routes; existing helpers `extractLinkedInUrl`, `normalizeExternalUrl`, `linkedinSearchUrl` in `./company-drawer-links` (or wherever they are imported from in CompanyDrawer).
- Produces (client additions):
```ts
export function enrichLinkedInContact(input: { linkedinUrl: string }, config?): Promise<LinkedInApiResponse<{ profile: unknown; contact: unknown }>>
export function searchLinkedInPeople(input: { keywords: string; limit?: number }, config?): Promise<LinkedInApiResponse<{ results: Array<{ publicId: string; fullName: string; headline: string; profileUrl: string }> }>>
export function createLinkedInOutreach(input: { contactName: string; profileRef: string; kind: "invite" | "message"; text: string }, config?): Promise<LinkedInApiResponse<{ outreach: { id: string; status: string } }>>
```

- [ ] **Step 1: Add client functions**

Append to `src/lib/linkedin/client.ts`:
```ts
export function enrichLinkedInContact(input: { linkedinUrl: string }, config: LinkedInClientConfig = {}) {
  return request<{ profile: unknown; contact: unknown }>("/api/v1/linkedin/enrich-contact", { method: "POST", body: JSON.stringify(input) }, config)
}

export function searchLinkedInPeople(input: { keywords: string; limit?: number }, config: LinkedInClientConfig = {}) {
  return request<{ results: Array<{ publicId: string; fullName: string; headline: string; profileUrl: string }> }>("/api/v1/linkedin/search", { method: "POST", body: JSON.stringify(input) }, config)
}

export function createLinkedInOutreach(input: { contactName: string; profileRef: string; kind: "invite" | "message"; text: string }, config: LinkedInClientConfig = {}) {
  return request<{ outreach: { id: string; status: string } }>("/api/v1/linkedin/outreach", { method: "POST", body: JSON.stringify(input) }, config)
}
```

- [ ] **Step 2: Contact card — enrich / account-search buttons**

In `CompanyDrawer.tsx` contact card (the linkedin branch around lines 144-160), below the profile link add:
- When a real LinkedIn URL exists (`extractLinkedInUrl(ct.value)` truthy): a `补全资料` button → `enrichLinkedInContact({ linkedinUrl })` → toast success `已补全：{profile.fullName} · {profile.title ?? ''}` (read from `result.profile as { fullName?: string; title?: string }`) or error toast with `result.error.message`.
- When no URL (the current `搜索职业网络` fallback): keep the external link, and add a `用账号搜索` button → `searchLinkedInPeople({ keywords: \`${ct.name} ${customer.company}\`, limit: 5 })` → show results in a small popover/inline list; each result has a `保存线索` button → `saveLinkedInPerson` (add to client: `POST /api/v1/linkedin/search/save` with `{ publicId, fullName, headline, profileUrl, companyName: customer.company }`) → toast `已保存到线索池` / error. Add `saveLinkedInPerson` to `src/lib/linkedin/client.ts` in the same style as Step 1.

- [ ] **Step 3: Draft card — submit for approval**

In the 职业网络草稿 card (lines 355-372), next to the existing `复制` button add a `提交审批` button:
- Disabled with tooltip `缺少职业网络链接，无法提交` when the contact has no LinkedIn URL.
- On click: `createLinkedInOutreach({ contactName: <linkedin contact name>, profileRef: <linkedin url>, kind: 'invite', text: dossier.outreachDrafts?.linkedin ?? '' })` → success toast `已提交审批，将在你确认后发送` (`description: '审批入口：收件箱 → 待审批'`) / error toast with message.
- After success, replace the button label with `已提交审批` and disable it (local state keyed by company id).

The LinkedIn contact name/URL come from `profile.contacts.find((c) => c.channel === 'linkedin')` and `extractLinkedInUrl(ct.value)` — compute once at the top of the dossier drafts block.

- [ ] **Step 4: Verify**

Run: `npx tsc -b && npm run lint && npm run test`. Expected: all green.

- [ ] **Step 5: Commit**

```bash
git add src/components/pages/search/CompanyDrawer.tsx src/lib/linkedin/client.ts
git commit -m "feat: enrich, account search, and approval actions in company drawer"
```

---

### Task 11: Docs, env template, final verification

**Files:**
- Create: `linkedin-sidecar/README.md`
- Modify: `README.md` (add LinkedIn section)
- Modify: root `.gitignore` (ensure `linkedin-sidecar/.session/` covered — the sidecar's own `.gitignore` handles it; confirm)
- Test: full suite + manual checklist

**Interfaces:**
- Consumes: everything.
- Produces: operator documentation.

- [ ] **Step 1: Write `linkedin-sidecar/README.md`**

```markdown
# Aivoya LinkedIn Sidecar

Local helper that connects the Aivoya platform to LinkedIn via `open-linkedin-api`.
Binds to 127.0.0.1 only. Session cookies are stored in `.session/` (never committed).

## Setup

    python -m venv .venv
    .venv/bin/pip install -r requirements.txt

## Run

    .venv/bin/uvicorn app.main:app --host 127.0.0.1 --port 8100

## Environment

- `LINKEDIN_SIDECAR_MIN_DELAY_SECONDS` — min seconds between outbound LinkedIn actions (default 3)

## Platform env (root .env)

- `LINKEDIN_PROVIDER=live` — without this the platform serves demo data
- `LINKEDIN_SIDECAR_URL=http://127.0.0.1:8100`
- `LINKEDIN_SYNC_INTERVAL_SECONDS=300` — Unibox sync interval
- `DATABASE_URL` — required for account persistence and Unibox sync

## Warning

This uses an unofficial library that violates LinkedIn's Terms of Service.
The connected account can be restricted or banned. Daily caps apply (default 40/day).
If LinkedIn shows a security challenge, log into LinkedIn in your browser,
then reconnect in Settings → API 集成 → 职业网络.
```

Add the same env bullets to the root `README.md` under a `## LinkedIn 集成` heading.

- [ ] **Step 2: Run the full verification**

Run: `npm run test && npx tsc -b && npm run lint && cd linkedin-sidecar && .venv/bin/python -m pytest`
Expected: all green.

- [ ] **Step 3: Manual checklist (real account, user performs)**

1. Start sidecar (`uvicorn app.main:app --host 127.0.0.1 --port 8100`) and dev server (`npm run dev`).
2. Settings → API 集成 → 职业网络 → 立即连接: enter credentials → 测试连接 → 保存. Card shows 已连接 with email and 今日 0/40.
3. Search results → open a company drawer → contact with LinkedIn URL → 补全资料 → toast shows enriched name/title.
4. Contact without URL → 用账号搜索 → pick a person → 保存线索 → appears in 线索池.
5. 职业网络草稿 → 提交审批 → toast confirms. (Approval list: `GET /api/v1/linkedin/outreach`.)
6. Approve via `POST /api/v1/linkedin/outreach/{id}/approve` (curl) → check the invite/message arrived on LinkedIn.
7. Have the counterpart reply → wait ≤5 min (or `POST /api/v1/linkedin/sync`) → conversation appears in 收件箱 under the LinkedIn filter → reply from Unibox → appears on LinkedIn.

- [ ] **Step 4: Commit**

```bash
git add linkedin-sidecar/README.md README.md
git commit -m "docs: linkedin sidecar setup and platform env"
```

---

## Self-Review Notes

- **Spec coverage:** enrich (Tasks 2/6/10), send with approval (3/7/10), Unibox sync + reply (3/8), search as lead source (2/6/10), Settings card (9), account storage reuse + email exclusion (5/6), no-silent-mock (4, sidecar 401s), challenge surfacing (1/6/7/9), docs (11). All spec sections map to a task.
- **Type consistency:** `LinkedInOutreachItem`, `LinkedInRepository`, provider method names, and client function names are identical across Tasks 6-10. `kind` is stored in `Conversation.subject` — noted in both the interface (Task 6) and handlers (Task 7).
- **Known soft spot (intentional):** `RealLinkedInClient` method names (`get_profile`, `search_people`, `get_conversations`, `get_conversation_details`, `send_message`, `add_connection`) follow the open-linkedin-api README and must be verified against the installed package during Task 11 Step 3; any adjustment stays inside `app/client.py`. Automated tests never touch the real library.
