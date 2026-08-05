from app.errors import ChallengeRequiredError


class FakeLinkedInClient:
    """Test double for app.client.LinkedInClient. No network."""

    def __init__(self, *, challenge: bool = False, bad_password: bool = False):
        self.challenge = challenge
        self.bad_password = bad_password
        self.connected_email: str | None = None
        self.cookies: dict = {}
        self.sent_messages: list[tuple[str, str]] = []
        self.sent_invites: list[tuple[str, str | None]] = []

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

    def list_conversations(self) -> list[dict]:
        from app.errors import NotConnectedError
        if not self.is_connected():
            raise NotConnectedError("not connected")
        return [{
            "conversation_id": "conv-1",
            "counterpart_name": "Morgan Chen",
            "counterpart_profile_url": "https://www.linkedin.com/in/morgan-chen",
            "preview": "可以，请发资料。",
            "last_message_at": "2026-08-03T08:00:00+00:00",
            "unread_count": 1,
        }]

    def get_conversation_messages(self, conversation_id: str) -> list[dict]:
        from app.errors import NotConnectedError
        if not self.is_connected():
            raise NotConnectedError("not connected")
        return [
            {"message_id": f"{conversation_id}-m1", "direction": "outgoing", "sender_name": "Me", "text": "您好，方便连接吗？", "sent_at": "2026-08-03T07:59:00+00:00"},
            {"message_id": f"{conversation_id}-m2", "direction": "incoming", "sender_name": "Morgan Chen", "text": "可以，请发资料。", "sent_at": "2026-08-03T08:00:00+00:00"},
        ]

    def send_message(self, profile_ref: str, text: str) -> dict:
        from datetime import datetime, timezone
        from app.errors import NotConnectedError
        if not self.is_connected():
            raise NotConnectedError("not connected")
        self.sent_messages.append((profile_ref, text))
        return {"message_id": f"msg-{len(self.sent_messages)}", "sent_at": datetime.now(timezone.utc).isoformat()}

    def send_invite(self, profile_ref: str, message: str | None) -> None:
        from app.errors import NotConnectedError
        if not self.is_connected():
            raise NotConnectedError("not connected")
        self.sent_invites.append((profile_ref, message))

    def download_media(self, *, urn: str | None = None, root_url: str | None = None,
                       artifact: str | None = None) -> tuple[bytes, str]:
        from app.errors import NotConnectedError, ValidationFailedError
        if not self.is_connected():
            raise NotConnectedError("not connected")
        if not urn and not (root_url and artifact):
            raise ValidationFailedError("missing media reference")
        return b"fake-media-bytes", "image/png"
