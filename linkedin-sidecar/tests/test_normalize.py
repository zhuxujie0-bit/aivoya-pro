"""Tests for voyager payload normalization and real-client adaptation helpers."""
from fastapi.testclient import TestClient

from app.client import (
    RealLinkedInClient,
    dict_from_jar,
    extract_profile_urn_id,
    jar_from_dict,
    map_library_error,
    normalize_conversations,
    normalize_messages,
    strip_public_id,
)
from app.errors import (
    AuthenticationFailedError,
    ChallengeRequiredError,
    ProviderUnavailableError,
    RecordNotFoundError,
)
from app.main import create_app

SELF_IDS = {"urn:li:fs_miniProfile:ME", "urn:li:member:1", "winston-su", "ME"}

VOYAGER_CONVERSATIONS = {
    "elements": [
        {
            "entityUrn": "urn:li:fs_conversation:CONVO1",
            "unreadCount": 2,
            "participants": [
                {
                    "com.linkedin.voyager.messaging.MessagingMember": {
                        "miniProfile": {
                            "entityUrn": "urn:li:fs_miniProfile:ME",
                            "objectUrn": "urn:li:member:1",
                            "firstName": "Winston",
                            "lastName": "Su",
                            "publicIdentifier": "winston-su",
                        }
                    }
                },
                {
                    "com.linkedin.voyager.messaging.MessagingMember": {
                        "miniProfile": {
                            "entityUrn": "urn:li:fs_miniProfile:OTHER",
                            "objectUrn": "urn:li:member:2",
                            "firstName": "Morgan",
                            "lastName": "Chen",
                            "publicIdentifier": "morgan-chen",
                        }
                    }
                },
            ],
            "events": [
                {
                    "entityUrn": "urn:li:fs_event:EVT2",
                    "createdAt": 1754203200000,
                    "eventContent": {
                        "com.linkedin.voyager.messaging.event.MessageEvent": {
                            "attributedBody": {"text": "可以，请发资料。", "attributes": []}
                        }
                    },
                }
            ],
        },
        {
            "entityUrn": "urn:li:fs_conversation:CONVO_EMPTY"
            # no participants / events / unreadCount — must not crash
        },
    ],
    "paging": {"count": 10, "start": 0},
}

VOYAGER_EVENTS = {
    "elements": [
        {
            "entityUrn": "urn:li:fs_event:EVT1",
            "createdAt": 1754203140000,
            "from": {
                "com.linkedin.voyager.messaging.MessagingMember": {
                    "miniProfile": {
                        "entityUrn": "urn:li:fs_miniProfile:ME",
                        "objectUrn": "urn:li:member:1",
                        "firstName": "Winston",
                        "lastName": "Su",
                        "publicIdentifier": "winston-su",
                    }
                }
            },
            "eventContent": {
                "com.linkedin.voyager.messaging.event.MessageEvent": {
                    "attributedBody": {"text": "您好，方便连接吗？", "attributes": []}
                }
            },
        },
        {
            "entityUrn": "urn:li:fs_event:EVT2",
            "createdAt": 1754203200000,
            "from": {
                "com.linkedin.voyager.messaging.MessagingMember": {
                    "miniProfile": {
                        "entityUrn": "urn:li:fs_miniProfile:OTHER",
                        "firstName": "Morgan",
                        "lastName": "Chen",
                        "publicIdentifier": "morgan-chen",
                    }
                }
            },
            "eventContent": {
                "com.linkedin.voyager.messaging.event.MessageEvent": {
                    "attributedBody": {"text": "可以，请发资料。", "attributes": []}
                }
            },
        },
        {
            "entityUrn": "urn:li:fs_event:EVT3"
            # no sender / createdAt / content — must not crash
        },
    ]
}


class TestNormalizeConversations:
    def test_extracts_contract_shape(self):
        result = normalize_conversations(VOYAGER_CONVERSATIONS, session_user_ids=SELF_IDS)
        assert len(result) == 2
        conv = result[0]
        assert set(conv) == {
            "conversation_id", "counterpart_name", "counterpart_profile_url",
            "preview", "last_message_at", "unread_count",
        }
        assert conv["conversation_id"] == "CONVO1"
        assert conv["counterpart_name"] == "Morgan Chen"
        assert conv["counterpart_profile_url"] == "https://www.linkedin.com/in/morgan-chen"
        assert conv["preview"] == "可以，请发资料。"
        assert conv["last_message_at"] == "2025-08-03T06:40:00+00:00"
        assert conv["unread_count"] == 2

    def test_missing_fields_default_safely(self):
        result = normalize_conversations(VOYAGER_CONVERSATIONS, session_user_ids=SELF_IDS)
        empty = result[1]
        assert empty["conversation_id"] == "CONVO_EMPTY"
        assert empty["counterpart_name"] == ""
        assert empty["counterpart_profile_url"] == ""
        assert empty["preview"] == ""
        assert empty["last_message_at"] == ""
        assert empty["unread_count"] == 0

    def test_without_session_user_still_picks_a_counterpart(self):
        result = normalize_conversations(VOYAGER_CONVERSATIONS)
        assert result[0]["counterpart_name"] == "Morgan Chen"

    def test_non_dict_input_returns_empty_list(self):
        assert normalize_conversations(None) == []
        assert normalize_conversations("junk") == []
        assert normalize_conversations({}) == []


class TestNormalizeMessages:
    def test_extracts_contract_shape_and_direction(self):
        result = normalize_messages(VOYAGER_EVENTS, session_user_ids=SELF_IDS)
        assert len(result) == 3
        assert set(result[0]) == {"message_id", "direction", "sender_name", "text", "sent_at", "attachments"}
        outgoing, incoming, broken = result
        assert outgoing["message_id"] == "EVT1"
        assert outgoing["direction"] == "outgoing"
        assert outgoing["sender_name"] == "Winston Su"
        assert outgoing["text"] == "您好，方便连接吗？"
        assert outgoing["sent_at"] == "2025-08-03T06:39:00+00:00"
        assert incoming["direction"] == "incoming"
        assert incoming["sender_name"] == "Morgan Chen"

    def test_indeterminable_direction_defaults_to_incoming(self):
        broken = normalize_messages(VOYAGER_EVENTS, session_user_ids=SELF_IDS)[2]
        assert broken["direction"] == "incoming"
        assert broken["message_id"] == "EVT3"
        assert broken["sender_name"] == ""
        assert broken["text"] == ""
        assert broken["sent_at"] == ""

    def test_unknown_session_user_defaults_everything_incoming(self):
        result = normalize_messages(VOYAGER_EVENTS)
        assert all(message["direction"] == "incoming" for message in result)

    def test_non_dict_input_returns_empty_list(self):
        assert normalize_messages(None) == []
        assert normalize_messages([]) == []


VOYAGER_EVENTS_WITH_ATTACHMENTS = {
    "elements": [
        {
            "entityUrn": "urn:li:fs_event:EVT_FILE",
            "createdAt": 1754203200000,
            "eventContent": {
                "com.linkedin.voyager.messaging.event.MessageEvent": {
                    "attributedBody": {"text": "报价单见附件", "attributes": []},
                    "attachments": [
                        {
                            "urn": "urn:li:msg_externalFile:FILE123",
                            "name": "quote.pdf",
                            "byteSize": 20480,
                            "mediaType": "application/pdf",
                        }
                    ],
                }
            },
        },
        {
            "entityUrn": "urn:li:fs_event:EVT_IMAGE",
            "createdAt": 1754203200000,
            "eventContent": {
                "com.linkedin.voyager.messaging.event.MessageEvent": {
                    "attributedBody": {"text": "", "attributes": []},
                    "attachments": [
                        {
                            "media": {
                                "com.linkedin.common.VectorImage": {
                                    "rootUrl": "https://media.licdn.com/dms/image/v2/ABC/",
                                    "artifacts": [
                                        {"width": 100, "height": 75, "fileIdentifyingUrlPathSegment": "100-small"},
                                        {"width": 800, "height": 600, "fileIdentifyingUrlPathSegment": "800-large"},
                                    ],
                                }
                            }
                        }
                    ],
                }
            },
        },
        {
            "entityUrn": "urn:li:fs_event:EVT_WEIRD",
            "createdAt": 1754203200000,
            "eventContent": {
                "com.linkedin.voyager.messaging.event.MessageEvent": {
                    "attributedBody": {"text": "unknown shapes must not break sync", "attributes": []},
                    "attachments": [
                        {"totally": "unknown"},
                        "not-a-dict",
                        None,
                        {"media": {"com.linkedin.common.VectorImage": {"rootUrl": "https://x/", "artifacts": []}}},
                    ],
                }
            },
        },
    ]
}


class TestNormalizeAttachments:
    def test_file_attachment_is_extracted(self):
        result = normalize_messages(VOYAGER_EVENTS_WITH_ATTACHMENTS, session_user_ids=SELF_IDS)
        attachments = result[0]["attachments"]
        assert attachments == [{
            "type": "file",
            "urn": "urn:li:msg_externalFile:FILE123",
            "name": "quote.pdf",
            "byte_size": 20480,
            "content_type": "application/pdf",
            "root_url": None,
            "artifact": None,
        }]

    def test_vector_image_picks_largest_artifact(self):
        result = normalize_messages(VOYAGER_EVENTS_WITH_ATTACHMENTS, session_user_ids=SELF_IDS)
        attachments = result[1]["attachments"]
        assert attachments == [{
            "type": "image",
            "urn": None,
            "name": None,
            "byte_size": None,
            "content_type": None,
            "root_url": "https://media.licdn.com/dms/image/v2/ABC/",
            "artifact": "800-large",
        }]

    def test_unknown_attachment_shapes_are_skipped_not_fatal(self):
        result = normalize_messages(VOYAGER_EVENTS_WITH_ATTACHMENTS, session_user_ids=SELF_IDS)
        weird = result[2]
        assert weird["text"] == "unknown shapes must not break sync"
        assert weird["attachments"] == []

    def test_text_only_messages_have_empty_attachments(self):
        result = normalize_messages(VOYAGER_EVENTS, session_user_ids=SELF_IDS)
        assert all(message["attachments"] == [] for message in result)


class TestIdentifierHelpers:
    def test_strip_public_id_from_url_variants(self):
        assert strip_public_id("morgan-chen") == "morgan-chen"
        assert strip_public_id("https://www.linkedin.com/in/morgan-chen") == "morgan-chen"
        assert strip_public_id("https://www.linkedin.com/in/morgan-chen/") == "morgan-chen"

    def test_extract_profile_urn_id_prefers_massaged_fields(self):
        assert extract_profile_urn_id({"urn_id": "ACoAAA123"}) == "ACoAAA123"
        assert extract_profile_urn_id({"profile_id": "ACoAAA123"}) == "ACoAAA123"
        assert extract_profile_urn_id({"entityUrn": "urn:li:fs_profile:ACoAAA123"}) == "ACoAAA123"
        assert extract_profile_urn_id({"profile_urn": "urn:li:fs_miniProfile:ACoAAA123"}) == "ACoAAA123"
        assert extract_profile_urn_id({"member_urn": "urn:li:member:999"}) == "999"
        assert extract_profile_urn_id({}) is None
        assert extract_profile_urn_id(None) is None


class TestCookieJarRoundTrip:
    def test_dict_to_jar_to_dict_preserves_all_cookies(self):
        stored = {"li_at": "token-value", "JSESSIONID": '"ajax:123"', "bcookie": "b"}
        jar = jar_from_dict(stored)
        linkedin_cookies = [c for c in jar if c.name == "li_at"]
        assert linkedin_cookies[0].domain == ".linkedin.com"
        assert linkedin_cookies[0].path == "/"
        assert dict_from_jar(jar) == stored

    def test_jar_from_dict_tolerates_empty(self):
        assert dict_from_jar(jar_from_dict({})) == {}
        assert dict_from_jar(jar_from_dict(None)) == {}


class TestErrorMapping:
    def test_challenge_maps_to_challenge_required(self):
        assert isinstance(map_library_error(Exception("CHALLENGE required by LinkedIn")), ChallengeRequiredError)

    def test_authish_maps_to_authentication_failed(self):
        assert isinstance(map_library_error(Exception("401 Unauthorized")), AuthenticationFailedError)
        assert isinstance(map_library_error(Exception("login failed: bad credentials")), AuthenticationFailedError)

    def test_not_found_maps_only_when_allowed(self):
        assert isinstance(map_library_error(Exception("404 Not Found"), allow_not_found=True), RecordNotFoundError)
        assert isinstance(map_library_error(Exception("404 Not Found")), ProviderUnavailableError)

    def test_anything_else_maps_to_provider_unavailable(self):
        assert isinstance(map_library_error(Exception("boom")), ProviderUnavailableError)
        assert map_library_error(Exception("boom")).category == "provider_unavailable"


class FakeLibraryApi:
    """Mimics open_linkedin_api.Linkedin behavior for RealLinkedInClient tests."""

    def __init__(self, *, send_returns=True, profile=None, raise_on=None):
        self.send_returns = send_returns
        self.profile = profile if profile is not None else {"urn_id": "ACoAAA123"}
        self.raise_on = raise_on or {}
        self.sent = []
        self.invites = []
        self.conversations_requested = 0

    def _maybe_raise(self, method):
        if method in self.raise_on:
            raise Exception(self.raise_on[method])

    def get_profile(self, public_id):
        self._maybe_raise("get_profile")
        return self.profile

    def get_user_profile(self, use_cache=True):
        return {"miniProfile": {"entityUrn": "urn:li:fs_miniProfile:ME", "publicIdentifier": "winston-su"}}

    def send_message(self, message_body, conversation_urn_id=None, recipients=None):
        self._maybe_raise("send_message")
        self.sent.append({"message_body": message_body, "recipients": recipients})
        return self.send_returns  # library returns True on ERROR (inverted)

    def add_connection(self, profile_public_id, message="", profile_urn=None):
        self._maybe_raise("add_connection")
        self.invites.append({"public_id": profile_public_id, "message": message})
        return self.send_returns

    def get_conversations(self):
        self._maybe_raise("get_conversations")
        return VOYAGER_CONVERSATIONS

    def get_conversation(self, conversation_urn_id):
        self._maybe_raise("get_conversation")
        self.conversations_requested += 1
        return VOYAGER_EVENTS


def make_real_client(api) -> RealLinkedInClient:
    client = RealLinkedInClient()
    client._api = api
    client._email = "a@b.com"
    return client


class TestRealClientSendPath:
    def test_send_message_resolves_url_to_urn_id(self):
        api = FakeLibraryApi(send_returns=False)
        result = make_real_client(api).send_message("https://www.linkedin.com/in/morgan-chen/", "hi")
        assert api.sent == [{"message_body": "hi", "recipients": ["ACoAAA123"]}]
        assert result["sent_at"]

    def test_send_message_truthy_return_means_error(self):
        api = FakeLibraryApi(send_returns=True)
        try:
            make_real_client(api).send_message("morgan-chen", "hi")
        except ProviderUnavailableError as exc:
            assert exc.category == "provider_unavailable"
        else:
            raise AssertionError("expected ProviderUnavailableError")

    def test_send_message_missing_urn_maps_to_not_found(self):
        api = FakeLibraryApi(send_returns=False, profile={})
        try:
            make_real_client(api).send_message("ghost", "hi")
        except RecordNotFoundError:
            pass
        else:
            raise AssertionError("expected RecordNotFoundError")

    def test_send_invite_strips_url_to_public_id(self):
        api = FakeLibraryApi(send_returns=False)
        make_real_client(api).send_invite("https://www.linkedin.com/in/morgan-chen/", "hi")
        assert api.invites == [{"public_id": "morgan-chen", "message": "hi"}]

    def test_send_invite_truthy_return_means_error(self):
        api = FakeLibraryApi(send_returns=True)
        try:
            make_real_client(api).send_invite("morgan-chen", None)
        except ProviderUnavailableError:
            pass
        else:
            raise AssertionError("expected ProviderUnavailableError")


class TestRealClientReads:
    def test_list_conversations_normalizes_voyager_dict(self):
        api = FakeLibraryApi(send_returns=False)
        result = make_real_client(api).list_conversations()
        assert result[0]["conversation_id"] == "CONVO1"
        assert result[0]["counterpart_name"] == "Morgan Chen"

    def test_get_conversation_messages_uses_get_conversation(self):
        api = FakeLibraryApi(send_returns=False)
        result = make_real_client(api).get_conversation_messages("CONVO1")
        assert api.conversations_requested == 1
        assert result[0]["direction"] == "outgoing"
        assert result[1]["direction"] == "incoming"

    def test_library_errors_map_to_taxonomy(self):
        cases = [
            ("get_conversations", "CHALLENGE issued", ChallengeRequiredError),
            ("get_conversations", "401 Unauthorized", AuthenticationFailedError),
            ("get_conversations", "timeout", ProviderUnavailableError),
            ("get_conversation", "404 Not Found", RecordNotFoundError),
            ("get_profile", "boom", ProviderUnavailableError),
        ]
        for method, message, expected in cases:
            api = FakeLibraryApi(raise_on={method: message})
            client = make_real_client(api)
            try:
                if method == "get_conversations":
                    client.list_conversations()
                elif method == "get_conversation":
                    client.get_conversation_messages("c1")
                else:
                    client.get_profile("morgan-chen")
            except expected:
                pass
            else:
                raise AssertionError(f"{method} raising '{message}' should map to {expected.__name__}")

    def test_get_profile_empty_result_maps_to_not_found(self):
        api = FakeLibraryApi(profile={})
        try:
            make_real_client(api).get_profile("ghost")
        except RecordNotFoundError:
            pass
        else:
            raise AssertionError("expected RecordNotFoundError")


class TestEndpointErrorContract:
    """RealLinkedInClient behind the HTTP app maps library errors to status codes."""

    def make_app_client(self, api) -> TestClient:
        real = make_real_client(api)
        return TestClient(create_app(client_factory=lambda: real, min_delay_seconds=0))

    def test_challenge_from_library_returns_409(self):
        client = self.make_app_client(FakeLibraryApi(raise_on={"get_conversations": "please solve the CHALLENGE"}))
        response = client.get("/conversations")
        assert response.status_code == 409
        assert response.json()["error"]["category"] == "challenge_required"

    def test_auth_error_from_library_returns_401(self):
        client = self.make_app_client(FakeLibraryApi(raise_on={"get_conversations": "403 Forbidden"}))
        response = client.get("/conversations")
        assert response.status_code == 401
        assert response.json()["error"]["category"] == "authentication_failed"

    def test_generic_library_error_returns_502(self):
        client = self.make_app_client(FakeLibraryApi(raise_on={"get_profile": "proxy exploded"}))
        response = client.get("/profile", params={"ref": "morgan-chen"})
        assert response.status_code == 502
        assert response.json()["error"]["category"] == "provider_unavailable"

    def test_inverted_send_boolean_returns_502(self):
        client = self.make_app_client(FakeLibraryApi(send_returns=True))
        response = client.post("/messages", json={"profile_ref": "morgan-chen", "text": "hi"})
        assert response.status_code == 502
        assert response.json()["error"]["category"] == "provider_unavailable"

    def test_missing_conversation_returns_404(self):
        client = self.make_app_client(FakeLibraryApi(raise_on={"get_conversation": "404 Not Found"}))
        response = client.get("/conversations/CONVO_MISSING/messages")
        assert response.status_code == 404
        assert response.json()["error"]["category"] == "record_not_found"
