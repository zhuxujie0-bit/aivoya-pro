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
