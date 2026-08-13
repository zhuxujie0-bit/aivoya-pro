"""Tests for authenticated media downloads (client.download_media + /media/download)."""
import pytest
from fastapi.testclient import TestClient

from app.client import MAX_MEDIA_BYTES, RealLinkedInClient
from app.errors import ProviderUnavailableError, RecordNotFoundError, ValidationFailedError
from app.main import create_app


class FakeResponse:
    def __init__(self, *, status_code=200, chunks=None, headers=None):
        self.status_code = status_code
        self._chunks = chunks if chunks is not None else [b"media-bytes"]
        self.headers = headers or {"Content-Type": "image/png"}
        self.closed = False

    def iter_content(self, chunk_size=65536):
        return iter(self._chunks)

    def close(self):
        self.closed = True


class FakeSession:
    def __init__(self, response=None, raise_on_get=None):
        self.response = response or FakeResponse()
        self.raise_on_get = raise_on_get
        self.requested = []

    def get(self, url, stream=False, timeout=None):
        self.requested.append(url)
        if self.raise_on_get:
            raise Exception(self.raise_on_get)
        return self.response


class FakeApi:
    def __init__(self, session):
        self.client = type("LibClient", (), {"session": session})()


def make_client(session) -> RealLinkedInClient:
    client = RealLinkedInClient()
    client._api = FakeApi(session)
    client._email = "a@b.com"
    return client


class TestDownloadMedia:
    def test_file_urn_download_uses_external_file_endpoint(self):
        session = FakeSession()
        data, content_type = make_client(session).download_media(urn="urn:li:msg_externalFile:FILE123")
        assert session.requested == ["https://www.linkedin.com/voyager/api/messaging/externalFile/FILE123"]
        assert data == b"media-bytes"
        assert content_type == "image/png"

    def test_image_download_composes_root_url_and_artifact(self):
        session = FakeSession()
        data, _ = make_client(session).download_media(
            root_url="https://media.licdn.com/dms/image/v2/ABC/", artifact="800-large")
        assert session.requested == ["https://media.licdn.com/dms/image/v2/ABC/800-large"]
        assert data == b"media-bytes"

    def test_missing_reference_is_a_validation_error(self):
        with pytest.raises(ValidationFailedError):
            make_client(FakeSession()).download_media()

    def test_oversized_media_is_rejected(self):
        too_big = FakeResponse(headers={"Content-Type": "application/pdf",
                                        "Content-Length": str(MAX_MEDIA_BYTES + 1)})
        with pytest.raises(ProviderUnavailableError):
            make_client(FakeSession(response=too_big)).download_media(urn="urn:li:msg_externalFile:X")

    def test_oversized_stream_without_content_length_is_rejected(self):
        chunk = b"x" * (MAX_MEDIA_BYTES // 2 + 1)
        response = FakeResponse(chunks=[chunk, chunk])
        with pytest.raises(ProviderUnavailableError):
            make_client(FakeSession(response=response)).download_media(urn="urn:li:msg_externalFile:X")

    def test_http_error_maps_to_taxonomy(self):
        response = FakeResponse(status_code=404)
        with pytest.raises(RecordNotFoundError):
            make_client(FakeSession(response=response)).download_media(urn="urn:li:msg_externalFile:X")

    def test_transport_error_maps_to_provider_unavailable(self):
        session = FakeSession(raise_on_get="connection reset")
        with pytest.raises(ProviderUnavailableError):
            make_client(session).download_media(urn="urn:li:msg_externalFile:X")


class TestMediaDownloadEndpoint:
    def make_app_client(self, session) -> TestClient:
        real = make_client(session)
        return TestClient(create_app(client_factory=lambda: real, min_delay_seconds=0))

    def test_streams_bytes_and_content_type(self):
        client = self.make_app_client(FakeSession())
        response = client.get("/media/download", params={"urn": "urn:li:msg_externalFile:FILE123"})
        assert response.status_code == 200
        assert response.content == b"media-bytes"
        assert response.headers["content-type"].startswith("image/png")

    def test_image_params_stream_bytes(self):
        client = self.make_app_client(FakeSession())
        response = client.get("/media/download", params={
            "root_url": "https://media.licdn.com/dms/image/v2/ABC/", "artifact": "800-large"})
        assert response.status_code == 200
        assert response.content == b"media-bytes"

    def test_missing_params_returns_422_contract(self):
        client = self.make_app_client(FakeSession())
        response = client.get("/media/download")
        assert response.status_code == 422
        assert response.json()["error"]["category"] == "validation_failed"

    def test_download_error_returns_502(self):
        client = self.make_app_client(FakeSession(raise_on_get="boom"))
        response = client.get("/media/download", params={"urn": "urn:li:msg_externalFile:X"})
        assert response.status_code == 502
