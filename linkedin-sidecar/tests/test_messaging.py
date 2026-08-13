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
