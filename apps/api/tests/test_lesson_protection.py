"""Proteção de Aula sem banco: contratos de entrada e tradução de erros do banco."""

import pytest
from pydantic import ValidationError

from app.errors import ApiError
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
