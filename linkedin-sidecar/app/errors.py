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


class ProviderUnavailableError(SidecarError):
    category = "provider_unavailable"
