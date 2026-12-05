"""Endpoints internos (Cron → API): credencial inválida é sempre 401, nunca erro 500."""

import pytest
from fastapi.testclient import TestClient
from pydantic import SecretStr

from app.auth.service import service_secret_matches
from app.config import Settings
from app.main import create_app

SECRET = "s" * 40
# Cabeçalhos HTTP chegam decodificados em latin-1: bytes acima de 0x7F viram caracteres não ASCII.
NON_ASCII = b"s" * 39 + b"\xe9"

ENDPOINTS = [
    ("/v1/internal/trust/dispatch", "X-Trust-Dispatch-Secret", "trust_dispatch_secret"),
    (
        "/v1/internal/notifications/dispatch",
        "X-Notifications-Dispatch-Secret",
        "notifications_dispatch_secret",
    ),
    (
        "/v1/internal/lessons/protection-sweep",
        "X-Lesson-Sweep-Secret",
        "lesson_protection_sweep_secret",
    ),
]


class _UntouchableDatabase:
    """Banco falso: qualquer uso falha o teste (credencial inválida não pode chegar ao banco)."""

    def __getattr__(self, name: str) -> object:
        raise AssertionError(f"banco acessado sem credencial válida: {name}")


def test_service_secret_matches() -> None:
    assert service_secret_matches(SECRET, SecretStr(SECRET))
    assert not service_secret_matches(None, SecretStr(SECRET))
    assert not service_secret_matches("", SecretStr(SECRET))
    assert not service_secret_matches(SECRET, None)
    assert not service_secret_matches("s" * 39 + "é", SecretStr(SECRET))


@pytest.mark.parametrize(("url", "header", "field"), ENDPOINTS)
def test_non_ascii_secret_is_unauthorized(
    settings: Settings, url: str, header: str, field: str
) -> None:
    setattr(settings, field, SecretStr(SECRET))
    app = create_app(settings, database=_UntouchableDatabase(), check_connection_role=False)
    client = TestClient(app)
    response = client.post(url, headers={header: NON_ASCII})
    assert response.status_code == 401
