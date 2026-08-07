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
