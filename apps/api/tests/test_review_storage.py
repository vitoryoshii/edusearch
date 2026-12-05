"""Assinatura de URL de documento para revisão: JWT do revisor, TTL curto, host fixo."""

import json

import httpx
import pytest

from app.trust.review_storage import (
    SIGNED_URL_TTL_SECONDS,
    SignedUrlDeniedError,
    SignedUrlUnavailableError,
    StorageDocumentSigner,
)

BASE = "https://proj.supabase.test"


def signer(handler) -> StorageDocumentSigner:
    return StorageDocumentSigner(BASE, "pk_test", transport=httpx.MockTransport(handler))


def test_signs_with_reviewer_token_and_short_ttl() -> None:
    seen: dict = {}

    def handler(request: httpx.Request) -> httpx.Response:
        seen["url"] = str(request.url)
        seen["auth"] = request.headers["authorization"]
        seen["body"] = json.loads(request.content)
        return httpx.Response(
            200, json={"signedURL": "/object/sign/teacher-verification/a?token=t"}
        )

    url = signer(handler).sign("u1/doc 1.pdf", "jwt-revisor")
    assert seen["url"] == f"{BASE}/storage/v1/object/sign/teacher-verification/u1/doc%201.pdf"
    assert seen["auth"] == "Bearer jwt-revisor"
    assert seen["body"] == {"expiresIn": SIGNED_URL_TTL_SECONDS} and SIGNED_URL_TTL_SECONDS <= 60
    assert url == f"{BASE}/storage/v1/object/sign/teacher-verification/a?token=t"


@pytest.mark.parametrize("status", [400, 401, 403, 404])
def test_policy_denial_is_reported_as_denied(status: int) -> None:
    with pytest.raises(SignedUrlDeniedError):
        signer(lambda r: httpx.Response(status, json={})).sign("u1/a.pdf", "t")


@pytest.mark.parametrize(
    "response",
    [
        httpx.Response(500, json={}),
        httpx.Response(200, json={}),
        httpx.Response(200, json={"signedURL": "https://evil.test/object/sign/x"}),
        httpx.Response(200, content=b"not json"),
    ],
)
def test_unexpected_responses_fail_closed(response: httpx.Response) -> None:
    with pytest.raises(SignedUrlUnavailableError):
        signer(lambda r: response).sign("u1/a.pdf", "t")


def test_network_errors_fail_closed() -> None:
    def boom(request: httpx.Request) -> httpx.Response:
        raise httpx.ConnectError("down")

    with pytest.raises(SignedUrlUnavailableError):
        signer(boom).sign("u1/a.pdf", "t")
