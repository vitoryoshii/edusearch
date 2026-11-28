"""Proteção de Aula sem banco: contratos de entrada e tradução de erros do banco."""

from collections.abc import Iterator
from contextlib import contextmanager

import pytest
from fastapi.testclient import TestClient
from pydantic import SecretStr, ValidationError

from app.config import Settings
from app.errors import ApiError
from app.main import create_app
from app.notifications import TEMPLATE_VARIABLES
from app.schemas.lesson_protection import (
    AdminLessonResolutionIn,
    CompletionReportIn,
    DisputeIn,
    RescheduleIn,
)
from app.services import lesson_protection as lp


class _Diag:
    def __init__(self, message: str) -> None:
        self.message_primary = message


class _DbError(Exception):
    def __init__(self, sqlstate: str, message: str) -> None:
        super().__init__(message)
        self.sqlstate = sqlstate
        self.diag = _Diag(message)


def test_inputs_reject_client_time_and_unknown_fields() -> None:
    with pytest.raises(ValidationError):
        DisputeIn(reason="teacher_absent", description="curto")
    with pytest.raises(ValidationError):
        DisputeIn.model_validate(
            {"reason": "other", "description": "x" * 20, "checked_in_at": "2020-01-01T00:00:00Z"}
        )
    with pytest.raises(ValidationError):
        RescheduleIn.model_validate({"starts_at": "2026-12-01T14:00:00"})  # sem fuso
    with pytest.raises(ValidationError):
        CompletionReportIn(topics=["a" * 121])
    with pytest.raises(ValidationError):
        CompletionReportIn(topics=["t"] * 21)
    assert CompletionReportIn(topics=["  Frações ", " "]).topics == ["Frações"]


def test_admin_cannot_execute_refunds_or_arbitrary_resolutions() -> None:
    for resolution in ("refund_executed", "approve", "completed"):
        with pytest.raises(ValidationError):
            AdminLessonResolutionIn(resolution=resolution, justification="justificativa")
    ok = AdminLessonResolutionIn(resolution="refund_due", justification="Aula não realizada")
    assert ok.resolution == "refund_due"


@pytest.mark.parametrize(
    ("sqlstate", "message", "status", "code"),
    [
        ("P0002", "lesson_not_found", 404, "lesson_not_found"),
        ("P0001", "checkin_window_closed", 409, "checkin_window_closed"),
        ("P0001", "contest_window_closed", 409, "contest_window_closed"),
        ("P0001", "dispute_reason_invalid", 422, "dispute_reason_invalid"),
        ("P0001", "algo_inesperado", 409, "lesson_action_not_allowed"),
    ],
)
def test_database_errors_become_stable_codes(sqlstate, message, status, code) -> None:
    err = lp._translate(_DbError(sqlstate, message))  # type: ignore[arg-type]
    assert isinstance(err, ApiError) and (err.status_code, err.code) == (status, code)


def test_contest_window_message_preserves_consumer_rights() -> None:
    _, message = lp._ERRORS["contest_window_closed"]
    assert "direitos" in message and "suporte" in message


# ------------------------------------------------------------------ varredura agendada


class _SweepDatabase:
    def __init__(self) -> None:
        self.calls: list[tuple] = []

    @contextmanager
    def service_transaction(self) -> Iterator["_SweepDatabase"]:
        yield self

    def execute(self, sql: str, params: tuple) -> "_SweepDatabase":
        self.calls.append((sql, params))
        return self

    def fetchone(self) -> dict:
        return {"data": {"checked": 3, "changed": 2, "completed": 1}}


SWEEP_SECRET = "v" * 40


def test_sweep_endpoint_requires_its_own_secret(settings: Settings) -> None:
    settings.lesson_protection_sweep_secret = SecretStr(SWEEP_SECRET)
    settings.trust_dispatch_secret = SecretStr("t" * 40)
    db = _SweepDatabase()
    client = TestClient(create_app(settings, database=db, check_connection_role=False))
    url = "/v1/internal/lessons/protection-sweep"
    assert client.post(url).status_code == 401
    assert client.post(url, headers={"X-Lesson-Sweep-Secret": "x"}).status_code == 401
    # O segredo do Trust Engine não abre a varredura.
    assert client.post(url, headers={"X-Trust-Dispatch-Secret": "t" * 40}).status_code == 401
    assert db.calls == []
    ok = client.post(url, headers={"X-Lesson-Sweep-Secret": SWEEP_SECRET})
    assert ok.status_code == 200 and ok.json() == {"checked": 3, "changed": 2, "completed": 1}
    assert db.calls == [("select private.lesson_protection_sweep(%s) as data", (100,))]


def test_sweep_endpoint_is_closed_without_configured_secret(settings: Settings) -> None:
    client = TestClient(
        create_app(settings, database=_SweepDatabase(), check_connection_role=False)
    )
    response = client.post(
        "/v1/internal/lessons/protection-sweep", headers={"X-Lesson-Sweep-Secret": ""}
    )
    assert response.status_code == 401


def test_sweep_secret_must_be_long_and_distinct() -> None:
    with pytest.raises(ValidationError):
        Settings(_env_file=None, lesson_protection_sweep_secret=SecretStr("curto"))
    with pytest.raises(ValidationError):
        Settings(
            _env_file=None,
            lesson_protection_sweep_secret=SecretStr("x" * 40),
            trust_dispatch_secret=SecretStr("x" * 40),
        )


def test_lesson_templates_have_stable_contracts() -> None:
    assert TEMPLATE_VARIABLES["edusearch-aula-confirmar-v1"] == {"NOME", "DISCIPLINA"}
    assert TEMPLATE_VARIABLES["edusearch-aula-contestada-v1"] == {"NOME", "DISCIPLINA"}
    assert TEMPLATE_VARIABLES["edusearch-aula-resolvida-v1"] == {"NOME", "DISCIPLINA", "RESULTADO"}
