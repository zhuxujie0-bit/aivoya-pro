"""Isolation layer for open-linkedin-api.

Every call into the third-party library lives in this file. If LinkedIn
breaks the library (this happens every few months), this is the ONLY file
that should need changes.

Verified against open-linkedin-api 2.3.1:
- get_conversations() returns a raw voyager DICT ({"elements": [...]}), not a list.
- get_conversation(conversation_urn_id) returns one conversation WITH its events.
- get_conversation_details(profile_urn_id) takes a PROFILE urn (not used here).
- send_message(...) returns True ON ERROR (inverted boolean).
- add_connection(profile_public_id, ...) takes a public id and also returns True on error.
- Linkedin(..., cookies=...) expects a RequestsCookieJar and reads JSESSIONID.
"""
from datetime import datetime, timezone
from typing import Protocol

from app.errors import (
    AuthenticationFailedError,
    ChallengeRequiredError,
    NotConnectedError,
    ProviderUnavailableError,
    RecordNotFoundError,
    SidecarError,
    ValidationFailedError,
)

MAX_MEDIA_BYTES = 50 * 1024 * 1024

LINKEDIN_COOKIE_DOMAIN = ".linkedin.com"

_AUTH_TOKENS = ("unauthorized", "forbidden", "credentials", "authentication", "login", "401", "403")
_NOT_FOUND_TOKENS = ("not found", "404")


class LinkedInClient(Protocol):
    @property
    def cookies(self) -> dict: ...
    def connect(self, email: str, password: str, cookies: dict | None = None) -> None: ...
    def disconnect(self) -> None: ...
    def is_connected(self) -> bool: ...
    def get_profile(self, ref: str) -> dict: ...
    def search_people(self, keywords: str, limit: int) -> list[dict]: ...
    def list_conversations(self) -> list[dict]: ...
    def get_conversation_messages(self, conversation_id: str) -> list[dict]: ...
    def download_media(self, *, urn: str | None = None, root_url: str | None = None,
                       artifact: str | None = None) -> tuple[bytes, str]: ...
    def send_message(self, profile_ref: str, text: str) -> dict: ...
    def send_invite(self, profile_ref: str, message: str | None) -> None: ...


# ---------------------------------------------------------------------------
# Pure helpers (module level so they are trivially testable)
# ---------------------------------------------------------------------------

def map_library_error(exc: Exception, *, allow_not_found: bool = False) -> SidecarError:
    """Map a library exception onto the sidecar error taxonomy."""
    message = str(exc).lower()
    if "challenge" in message:
        return ChallengeRequiredError(str(exc))
    if any(token in message for token in _AUTH_TOKENS):
        return AuthenticationFailedError(str(exc))
    if allow_not_found and any(token in message for token in _NOT_FOUND_TOKENS):
        return RecordNotFoundError(str(exc))
    return ProviderUnavailableError(str(exc))


def strip_public_id(ref: str) -> str:
    """Reduce a profile URL or public id to the bare public id."""
    return str(ref or "").rstrip("/").split("/")[-1]


def extract_profile_urn_id(profile: dict | None) -> str | None:
    """Pull a profile URN id out of a library profile payload, defensively."""
    if not isinstance(profile, dict):
        return None
    for key in ("urn_id", "profile_id"):
        value = profile.get(key)
        if value:
            return str(value)
    for key in ("entityUrn", "profile_urn", "member_urn"):
        value = profile.get(key)
        if isinstance(value, str) and value:
            return value.split(":")[-1]
    return None


def jar_from_dict(cookies: dict | None):
    """Build a RequestsCookieJar the library can resume a session from."""
    from requests.cookies import RequestsCookieJar

    jar = RequestsCookieJar()
    for name, value in (cookies or {}).items():
        jar.set(name, value, domain=LINKEDIN_COOKIE_DOMAIN, path="/")
    return jar


def dict_from_jar(jar) -> dict:
    """Persist every cookie in a jar as a plain name -> value dict."""
    result: dict = {}
    if jar is None:
        return result
    try:
        for cookie in jar:
            if cookie.name is not None:
                result[cookie.name] = cookie.value
        return result
    except TypeError:
        pass
    try:
        return dict(jar)
    except Exception:
        return {}


def _mini_profile(participant: dict) -> dict | None:
    if not isinstance(participant, dict):
        return None
    if isinstance(participant.get("miniProfile"), dict):
        return participant["miniProfile"]
    for value in participant.values():
        if isinstance(value, dict) and isinstance(value.get("miniProfile"), dict):
            return value["miniProfile"]
    return None


def _profile_name(mini: dict) -> str:
    occupation = mini.get("occupation")
    name = f"{mini.get('firstName', '')} {mini.get('lastName', '')}".strip()
    return name or (occupation if isinstance(occupation, str) else "")


def _profile_url(mini: dict) -> str:
    public_id = mini.get("publicIdentifier")
    return f"https://www.linkedin.com/in/{public_id}" if public_id else ""


def _mini_profile_ids(mini: dict) -> set[str]:
    ids = set()
    for key in ("entityUrn", "objectUrn", "publicIdentifier"):
        value = mini.get(key)
        if isinstance(value, str) and value:
            ids.add(value)
            ids.add(value.split(":")[-1])
    return ids


def _event_text(event: dict) -> str:
    content = event.get("eventContent")
    if isinstance(content, dict):
        for value in content.values():
            if isinstance(value, dict):
                body = value.get("attributedBody")
                if isinstance(body, dict) and isinstance(body.get("text"), str):
                    return body["text"]
    return ""


def _message_event(event: dict) -> dict | None:
    content = event.get("eventContent")
    if isinstance(content, dict):
        for value in content.values():
            if isinstance(value, dict):
                return value
    return None


def _find_vector_image(node) -> dict | None:
    """Locate a VectorImage dict (rootUrl + artifacts) at any depth, defensively."""
    if not isinstance(node, dict):
        return None
    vector = node.get("com.linkedin.common.VectorImage")
    if isinstance(vector, dict):
        return vector
    if isinstance(node.get("rootUrl"), str) and isinstance(node.get("artifacts"), list):
        return node
    for value in node.values():
        found = _find_vector_image(value)
        if found is not None:
            return found
    return None


def _largest_artifact(vector: dict) -> str | None:
    best_segment = None
    best_width = -1
    for artifact in vector.get("artifacts") or []:
        if not isinstance(artifact, dict):
            continue
        segment = artifact.get("fileIdentifyingUrlPathSegment")
        if not isinstance(segment, str) or not segment:
            continue
        try:
            width = int(artifact.get("width") or 0)
        except (TypeError, ValueError):
            width = 0
        if width >= best_width:
            best_width = width
            best_segment = segment
    return best_segment


def _find_file_urn(node, depth: int = 0):
    """Locate a file attachment URN in a voyager attachment blob, defensively."""
    if depth > 3 or not isinstance(node, dict):
        return None
    for key in ("urn", "fileUrn", "assetUrn", "mediaUrn"):
        value = node.get(key)
        if isinstance(value, str) and value.startswith("urn:li:"):
            return value
    for value in node.values():
        found = _find_file_urn(value, depth + 1)
        if found is not None:
            return found
    return None


def _first_string(node: dict, *keys: str) -> str | None:
    for key in keys:
        value = node.get(key)
        if isinstance(value, str) and value:
            return value
    return None


def _parse_attachment(item) -> dict | None:
    """One voyager attachment blob -> sidecar contract, or None to skip it.

    Real attachment event shapes were never observed in fixtures, so this is
    deliberately tolerant: anything unrecognized is skipped instead of
    breaking the whole message sync.
    """
    if not isinstance(item, dict):
        return None
    vector = _find_vector_image(item)
    if vector is not None:
        artifact = _largest_artifact(vector)
        root_url = vector.get("rootUrl")
        if not isinstance(root_url, str) or not root_url or artifact is None:
            return None
        return {
            "type": "image",
            "urn": None,
            "name": None,
            "byte_size": None,
            "content_type": None,
            "root_url": root_url,
            "artifact": artifact,
        }
    urn = _find_file_urn(item)
    if urn is None:
        return None
    byte_size = item.get("byteSize", item.get("size"))
    return {
        "type": "file",
        "urn": urn,
        "name": _first_string(item, "name", "fileName"),
        "byte_size": byte_size if isinstance(byte_size, int) and byte_size >= 0 else None,
        "content_type": _first_string(item, "mediaType", "contentType", "mimeType"),
        "root_url": None,
        "artifact": None,
    }


def _event_attachments(event: dict) -> list[dict]:
    message_event = _message_event(event)
    if not isinstance(message_event, dict):
        return []
    raw = message_event.get("attachments")
    if not isinstance(raw, list):
        return []
    parsed = []
    for item in raw:
        attachment = _parse_attachment(item)
        if attachment is not None:
            parsed.append(attachment)
    return parsed


def _epoch_ms_to_iso(value) -> str:
    try:
        millis = int(value)
    except (TypeError, ValueError):
        return ""
    return datetime.fromtimestamp(millis / 1000, tz=timezone.utc).isoformat()


def _elements(raw) -> list[dict]:
    if isinstance(raw, list):
        candidates = raw
    elif isinstance(raw, dict):
        candidates = raw.get("elements") or []
    else:
        return []
    return [element for element in candidates if isinstance(element, dict)]


def normalize_conversations(raw: dict, session_user_ids: set[str] | None = None) -> list[dict]:
    """Voyager conversations payload -> sidecar conversation contract."""
    result = []
    for element in _elements(raw):
        entity_urn = element.get("entityUrn") or ""
        conversation_id = entity_urn.split(":")[-1] if isinstance(entity_urn, str) and entity_urn else ""
        minis = [mini for mini in (_mini_profile(p) for p in element.get("participants") or []) if mini]
        counterpart = None
        if session_user_ids:
            counterpart = next((m for m in minis if not (_mini_profile_ids(m) & session_user_ids)), None)
        if counterpart is None and minis:
            counterpart = minis[-1]
        events = [event for event in (element.get("events") or []) if isinstance(event, dict)]
        last_event = events[0] if events else {}
        result.append({
            "conversation_id": conversation_id,
            "counterpart_name": _profile_name(counterpart) if counterpart else "",
            "counterpart_profile_url": _profile_url(counterpart) if counterpart else "",
            "preview": _event_text(last_event),
            "last_message_at": _epoch_ms_to_iso(last_event.get("createdAt")),
            "unread_count": element.get("unreadCount") or 0,
        })
    return result


def normalize_messages(raw: dict, session_user_ids: set[str] | None = None) -> list[dict]:
    """Voyager conversation events payload -> sidecar message contract."""
    result = []
    for event in _elements(raw):
        entity_urn = event.get("entityUrn") or ""
        sender = _mini_profile(event.get("from") or {})
        direction = "incoming"
        if sender is not None and session_user_ids and (_mini_profile_ids(sender) & session_user_ids):
            direction = "outgoing"
        result.append({
            "message_id": entity_urn.split(":")[-1] if isinstance(entity_urn, str) and entity_urn else "",
            "direction": direction,
            "sender_name": _profile_name(sender) if sender else "",
            "text": _event_text(event),
            "sent_at": _epoch_ms_to_iso(event.get("createdAt")),
            "attachments": _event_attachments(event),
        })
    return result


# ---------------------------------------------------------------------------
# Real client
# ---------------------------------------------------------------------------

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
        self._session_user_ids: set[str] | None = None

    def connect(self, email: str, password: str, cookies: dict | None = None) -> None:
        from open_linkedin_api import Linkedin  # imported lazily so tests never need it

        try:
            if cookies:
                # The library expects a RequestsCookieJar and reads JSESSIONID
                # for the CSRF token, so rebuild a real jar from the persisted
                # name -> value dict.
                jar = jar_from_dict(cookies)
                try:
                    self._api = Linkedin(email, password, cookies=jar)
                except TypeError:
                    # Older/newer library without cookie support in __init__.
                    self._api = Linkedin(email, password)
            else:
                self._api = Linkedin(email, password)
        except Exception as exc:  # library raises plain exceptions
            message = str(exc).lower()
            self._api = None
            if "challenge" in message:
                raise ChallengeRequiredError(str(exc)) from exc
            raise AuthenticationFailedError(str(exc)) from exc
        self._email = email
        self._session_user_ids = None

    def disconnect(self) -> None:
        self._api = None
        self._email = None
        self._session_user_ids = None

    def is_connected(self) -> bool:
        return self._api is not None

    @property
    def cookies(self) -> dict:
        api = self._api
        if api is None:
            return {}
        session = getattr(getattr(api, "client", None), "session", None)
        jar = getattr(session, "cookies", None)
        if jar is None:
            jar = getattr(api, "cookies", None)
        return dict_from_jar(jar)

    def require_api(self):
        if self._api is None:
            raise NotConnectedError("No LinkedIn session. Connect first.")
        return self._api

    def _session_ids(self, api) -> set[str] | None:
        """Best-effort ids of the logged-in user, for message direction."""
        if self._session_user_ids is not None:
            return self._session_user_ids
        ids: set[str] = set()
        try:
            me = api.get_user_profile()
        except Exception:
            return None
        if isinstance(me, dict):
            mini = me.get("miniProfile") if isinstance(me.get("miniProfile"), dict) else me
            ids = _mini_profile_ids(mini)
        self._session_user_ids = ids or None
        return self._session_user_ids

    def get_profile(self, ref: str) -> dict:
        api = self.require_api()
        public_id = strip_public_id(ref)
        try:
            raw = api.get_profile(public_id)
        except Exception as exc:
            raise map_library_error(exc, allow_not_found=True) from exc
        if not raw:
            raise RecordNotFoundError(f"No profile for {public_id}")
        return raw

    def search_people(self, keywords: str, limit: int) -> list[dict]:
        api = self.require_api()
        try:
            return api.search_people(keywords=keywords, limit=limit) or []
        except Exception as exc:
            raise map_library_error(exc) from exc

    def list_conversations(self) -> list[dict]:
        api = self.require_api()
        try:
            raw = api.get_conversations()
        except Exception as exc:
            raise map_library_error(exc) from exc
        return normalize_conversations(raw, session_user_ids=self._session_ids(api))

    def get_conversation_messages(self, conversation_id: str) -> list[dict]:
        api = self.require_api()
        try:
            raw = api.get_conversation(conversation_id)
        except Exception as exc:
            raise map_library_error(exc, allow_not_found=True) from exc
        return normalize_messages(raw, session_user_ids=self._session_ids(api))

    def download_media(self, *, urn: str | None = None, root_url: str | None = None,
                       artifact: str | None = None) -> tuple[bytes, str]:
        """Fetch media bytes through the authenticated library session.

        CDN URLs are signed and expire, so callers must download at sync time
        and persist bytes — never the composed URL.
        """
        api = self.require_api()
        session = getattr(getattr(api, "client", None), "session", None)
        if session is None:
            raise ProviderUnavailableError("LinkedIn session has no HTTP client for media downloads.")
        if urn:
            file_id = str(urn).split(":")[-1]
            url = f"https://www.linkedin.com/voyager/api/messaging/externalFile/{file_id}"
        elif root_url and artifact:
            url = f"{root_url}{artifact}"
        else:
            raise ValidationFailedError("Media download requires a file urn or root_url + artifact.")
        try:
            response = session.get(url, stream=True, timeout=30)
        except Exception as exc:
            raise map_library_error(exc) from exc
        try:
            if response.status_code != 200:
                raise map_library_error(Exception(f"media download failed: HTTP {response.status_code}"),
                                         allow_not_found=True)
            content_length = response.headers.get("Content-Length")
            if content_length and content_length.isdigit() and int(content_length) > MAX_MEDIA_BYTES:
                raise ProviderUnavailableError("LinkedIn media exceeds the 50MB limit.")
            chunks: list[bytes] = []
            total = 0
            for chunk in response.iter_content(chunk_size=65536):
                total += len(chunk)
                if total > MAX_MEDIA_BYTES:
                    raise ProviderUnavailableError("LinkedIn media exceeds the 50MB limit.")
                chunks.append(chunk)
            content_type = response.headers.get("Content-Type", "application/octet-stream").split(";")[0].strip()
            return b"".join(chunks), content_type or "application/octet-stream"
        finally:
            close = getattr(response, "close", None)
            if callable(close):
                close()

    def _resolve_profile_urn_id(self, api, profile_ref: str) -> str:
        public_id = strip_public_id(profile_ref)
        try:
            profile = api.get_profile(public_id)
        except Exception as exc:
            raise map_library_error(exc, allow_not_found=True) from exc
        urn_id = extract_profile_urn_id(profile)
        if not urn_id:
            raise RecordNotFoundError(f"No profile for {public_id}")
        return urn_id

    def send_message(self, profile_ref: str, text: str) -> dict:
        api = self.require_api()
        urn_id = self._resolve_profile_urn_id(api, profile_ref)
        try:
            error = api.send_message(message_body=text, recipients=[urn_id])
        except Exception as exc:
            raise map_library_error(exc) from exc
        if error:  # the library returns True ON ERROR (inverted boolean)
            raise ProviderUnavailableError("LinkedIn reported an error while sending the message.")
        return {"message_id": "", "sent_at": datetime.now(timezone.utc).isoformat()}

    def send_invite(self, profile_ref: str, message: str | None) -> None:
        api = self.require_api()
        public_id = strip_public_id(profile_ref)
        try:
            error = api.add_connection(public_id, message=message or "")
        except Exception as exc:
            raise map_library_error(exc) from exc
        if error:  # inverted boolean here as well
            raise ProviderUnavailableError("LinkedIn reported an error while sending the invite.")
