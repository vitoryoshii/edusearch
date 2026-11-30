"""Regra de pendência de aceite e contrato da rota (sem banco)."""

import pytest
from pydantic import ValidationError

from app.legal import TITLES, pending_versions
from app.schemas.legal import LegalAcceptIn


def v(doc, vid, *, audience="all", kind="accept", reaccept=False):
    return {
        "id": vid,
        "document": doc,
        "audience": audience,
        "acceptance_kind": kind,
        "requires_reacceptance": reaccept,
    }


def a(doc, vid):
    return {"document": doc, "document_version_id": vid}


def test_new_user_must_accept_applicable_documents_only() -> None:
    current = [
        v("termos-de-uso", "t2"),
        v("politica-de-privacidade", "p2", kind="acknowledge"),
        v("politica-de-cookies", "c2", kind="informative"),
        v("termos-do-professor", "tp2", audience="teacher"),
        v("cancelamento-reembolso", "cr2", audience="student"),
    ]
    student = [x["document"] for x in pending_versions(current, [], ["student"])]
    assert student == ["termos-de-uso", "politica-de-privacidade", "cancelamento-reembolso"]
    teacher = [x["document"] for x in pending_versions(current, [], ["teacher"])]
    assert teacher == ["termos-de-uso", "politica-de-privacidade", "termos-do-professor"]
    assert [x["document"] for x in pending_versions(current, [], [])] == [
        "termos-de-uso",
        "politica-de-privacidade",
    ]


def test_reacceptance_only_when_the_new_version_requires_it() -> None:
    accepted = [a("termos-de-uso", "t1"), a("diretrizes-da-comunidade", "d1")]
    current = [
        v("termos-de-uso", "t2", reaccept=True),
        v("diretrizes-da-comunidade", "d2", reaccept=False),
    ]
    assert [x["id"] for x in pending_versions(current, accepted, ["student"])] == ["t2"]
    # Depois de aceitar a nova versão, nada fica pendente (a anterior continua no histórico).
    accepted.append(a("termos-de-uso", "t2"))
    assert pending_versions(current, accepted, ["student"]) == []


def test_accepting_the_current_version_clears_it() -> None:
    current = [v("termos-de-uso", "t1")]
    assert pending_versions(current, [a("termos-de-uso", "t1")], ["student"]) == []


def test_acceptance_payload_is_strict() -> None:
    ok = LegalAcceptIn(documents=["termos-de-uso"], context="signup")
    assert ok.documents == ["termos-de-uso"]
    for bad in (
        {"documents": [], "context": "signup"},
        {"documents": ["termos-de-uso", "termos-de-uso"], "context": "signup"},
        {"documents": ["contrato-inventado"], "context": "signup"},
        {"documents": ["termos-de-uso"], "context": "qualquer"},
        {"documents": ["termos-de-uso"], "context": "signup", "accepted_at": "2020-01-01"},
        {"documents": ["termos-de-uso"], "context": "signup", "version": "0.1"},
    ):
        with pytest.raises(ValidationError):
            LegalAcceptIn(**bad)


def test_seven_documents_are_known() -> None:
    assert set(TITLES) == {
        "termos-de-uso",
        "politica-de-privacidade",
        "politica-de-cookies",
        "termos-do-professor",
        "cancelamento-reembolso",
        "protecao-de-aula",
        "diretrizes-da-comunidade",
    }
