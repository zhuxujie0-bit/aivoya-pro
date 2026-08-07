from fastapi.testclient import TestClient

from app import session_store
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


def test_connect_persists_client_cookies():
    client = make_client()
    response = client.post("/session", json={"email": "a@b.com", "password": "pw"})
    assert response.status_code == 200
    stored = session_store.load_session("a@b.com")
    assert stored is not None
    assert stored["cookies"] == {"li_at": "fake"}


def test_disconnect():
    client = make_client()
    client.post("/session", json={"email": "a@b.com", "password": "pw"})
    response = client.delete("/session")
    assert response.json() == {"status": "disconnected"}
    assert client.get("/session/status").json()["connected"] is False
