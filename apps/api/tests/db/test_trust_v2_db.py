"""Trust Engine V2: revisão humana auditável no PostgreSQL real (RLS, RBAC, concorrência).

Fluxo coberto: onboarding → envio → motor automático sem provedor oficial (pending_external) →
revisor autorizado abre o documento (concessão auditada + policy do Storage) → registra evidência
fundamentada → aprovação só com todos os requisitos → vitrine/Smart Match/agendamento.
Todos os professores são fictícios e vivem só no banco descartável dos testes.
"""

import base64
import json
import threading
import uuid
from typing import Any

import psycopg
import pytest
from fastapi.testclient import TestClient

from app.db import Database
from app.main import create_app
from app.trust.review_storage import SignedUrlDeniedError
from tests.db.test_onboarding_db import auth
from tests.db.test_trust_engine_db import (
    FakeInspector,
    _pdf,
    grant_admin,
    run_only,
    state,
    submitted_teacher,
    upload,
)

IDENTITY_CHECKS = [
    "name_matches_profile",
    "document_authentic_features",
    "document_valid",
    "no_tampering_signs",
]
ACADEMIC_CHECKS = [
    "holder_matches_identity",
    "institution_recognized",
    "qualification_matches_declaration",
    "source_confirms_record",
]
JUSTIFICATION = "Documento conferido integralmente contra o cadastro e a fonte indicada."


@pytest.fixture
def database(api_database_url):
    return Database(api_database_url, min_size=0, max_size=4, connect_timeout=5)


@pytest.fixture
def client(settings, verifier, database):
    with TestClient(create_app(settings, token_verifier=verifier, database=database)) as c:
        c.app.state.document_inspector = FakeInspector()
        yield c


class StoragePolicySigner:
    """Emula o endpoint de assinatura do Storage: só assina se a RLS do revisor permitir SELECT."""

    def __init__(self, as_user) -> None:
        self._as_user = as_user
        self.signed: list[str] = []

    def sign(self, storage_path: str, reviewer_token: str) -> str:
        payload = reviewer_token.split(".")[1]
        sub = json.loads(base64.urlsafe_b64decode(payload + "=" * (-len(payload) % 4)))["sub"]
        visible = self._as_user(uuid.UUID(sub)).rows(
            "select name from storage.objects where bucket_id = 'teacher-verification' "
            "and name = %s",
            (storage_path,),
        )
        if not visible:
            raise SignedUrlDeniedError
        self.signed.append(storage_path)
        return f"https://storage.test/object/sign/teacher-verification/x?token={uuid.uuid4().hex}"


@pytest.fixture
def signer(client, as_user):
    s = StoragePolicySigner(as_user)
    client.app.state.document_signer = s
    return s


def pending_teacher(client, users, make_token, admin, database):
    teacher, token = submitted_teacher(client, users, make_token, admin)
    run_only(database, admin, teacher, trusted=False)
    assert state(admin, teacher)["dossier"] == "pending_external"
    return teacher, token


def reviewer(users, admin, make_token, role="operations_admin"):
    uid = users.create(f"Revisor {role}", email_confirmed=True)
    grant_admin(admin, uid, role)
    return uid, auth(make_token(uid))


def dossier(client, headers, teacher) -> dict[str, Any]:
    r = client.get(f"/v1/admin/trust/teachers/{teacher}/review", headers=headers)
    assert r.status_code == 200, r.text
    return r.json()


def current_doc(data: dict, kind: str) -> dict:
    return next(d for d in data["documents_current"] if d["kind"] == kind)


def open_doc(client, headers, document_id):
    return client.post(f"/v1/admin/trust/documents/{document_id}/signed-url", headers=headers)


def evidence(client, headers, teacher, **body):
    payload = {"justification": JUSTIFICATION, "result": "passed", **body}
    return client.post(
        f"/v1/admin/trust/teachers/{teacher}/evidence", headers=headers, json=payload
    )


def full_review(client, headers, teacher) -> None:
    data = dossier(client, headers, teacher)
    ident, acad = current_doc(data, "identity"), current_doc(data, "academic_proof")
    for doc in (ident, acad):
        assert open_doc(client, headers, doc["id"]).status_code == 200
    r = evidence(
        client,
        headers,
        teacher,
        requirement="identity.verified",
        method="document_examination",
        document_id=ident["id"],
        checks=IDENTITY_CHECKS,
    )
    assert r.status_code == 200, r.text
    r = evidence(
        client,
        headers,
        teacher,
        requirement="academic.issuer_verified",
        method="official_public_registry",
        document_id=acad["id"],
        checks=ACADEMIC_CHECKS,
        reference="Cadastro e-MEC: consulta de diplomado, protocolo ABC-XYZ",
    )
    assert r.status_code == 200, r.text


def approve(client, headers, teacher):
    return client.post(
        f"/v1/admin/trust/teachers/{teacher}/approve",
        headers=headers,
        json={"justification": "Todos os requisitos comprovados por fontes legítimas."},
    )


def add_availability(admin, teacher) -> None:
    """Agenda semanal do professor (o estágio de agenda da API fica desligado nestes testes)."""
    admin.execute(
        "insert into public.teacher_availability (teacher_id, weekday, start_minute, end_minute) "
        "select %s, d::public.weekday, 0, 1440 from unnest(array['seg','ter','qua','qui','sex']) d",
        (teacher,),
    )


def candidates(admin) -> set[str]:
    rows = admin.execute(
        "select private.match_candidates('matematica', 'sandbox'::public.payment_environment) as d"
    ).fetchone()["d"]
    return {c["id"] for c in rows}


def outbox(admin, teacher) -> list[dict]:
    return admin.execute(
        "select event_type, template_alias as template_id, template_variables as variables "
        "from private.notification_outbox "
        "where recipient_user_id = %s order by created_at",
        (teacher,),
    ).fetchall()


# ----------------------------------------------------------------------------- fluxo feliz


def test_eligible_teacher_is_credentialed_only_after_full_human_review(
    client, users, make_token, admin, database, signer, as_user
) -> None:
    teacher, token = pending_teacher(client, users, make_token, admin, database)
    op, headers = reviewer(users, admin, make_token)

    # Sem evidência humana: aprovação recusada pelo banco (não é update de status).
    refused = approve(client, headers, teacher)
    assert (
        refused.status_code == 422 and refused.json()["code"] == "trust_approval_requirements_unmet"
    )

    full_review(client, headers, teacher)
    assert len(signer.signed) == 2
    data = dossier(client, headers, teacher)
    assert data["credential_status"] == "under_review"
    assert data["requirements"]["complete"] is True
    assert {h["requirement"] for h in data["human_reviews"]} == {
        "identity.verified",
        "academic.issuer_verified",
    }
    assert "storage_path" not in json.dumps(data)

    ok = approve(client, headers, teacher)
    assert ok.status_code == 200, ok.text
    assert state(admin, teacher) == {
        "dossier": "approved",
        "profile": "approved",
        "is_published": True,
    }
    decision = admin.execute(
        "select id, decision::text, actor_kind::text, actor_id, justification, rules_version "
        "from private.teacher_verification_decisions where teacher_id = %s "
        "order by decided_at desc limit 1",
        (teacher,),
    ).fetchone()
    assert decision["decision"] == "approved" and decision["actor_kind"] == "human"
    assert decision["actor_id"] == op and decision["rules_version"] == "trust-rules-2026.11-v1"
    basis = admin.execute(
        "select requirement, human_review_id is not null as human, evidence_id is not null as auto "
        "from private.teacher_verification_decision_basis where decision_id = %s",
        (decision["id"],),
    ).fetchall()
    by_req = {b["requirement"]: b for b in basis}
    assert len(basis) == 8
    assert by_req["identity.verified"]["human"] and by_req["academic.issuer_verified"]["human"]
    assert by_req["document.identity_valid"]["auto"]
    docs = admin.execute(
        "select status::text, reviewer_id from private.teacher_verification_documents "
        "where teacher_id = %s",
        (teacher,),
    ).fetchall()
    assert all(d["status"] == "accepted" and d["reviewer_id"] == op for d in docs)

    # Aprovado aparece para alunos (RLS) e no Smart Match do ambiente sandbox.
    student = users.create("Aluno V2", email_confirmed=True)
    visible = as_user(student).rows(
        "select user_id from public.teacher_profiles where user_id = %s", (teacher,)
    )
    assert visible == [{"user_id": teacher}]
    # Credencial aprovada é necessária, mas não suficiente: sem agenda não entra no Smart Match.
    assert str(teacher) not in candidates(admin)
    add_availability(admin, teacher)
    assert str(teacher) in candidates(admin)

    events = [o["template_id"] for o in outbox(admin, teacher)]
    assert "edusearch-credenciamento-aprovado-v1" in events
    for row in outbox(admin, teacher):
        assert set(row["variables"]) <= {"NOME", "MOTIVO"}

    audit = {
        r["action"]
        for r in admin.execute(
            "select action from private.admin_audit_log where actor_id = %s", (op,)
        ).fetchall()
    }
    assert {
        "trust.document_viewed",
        "trust.evidence_recorded",
        "trust.credential_approved",
    } <= audit


# --------------------------------------------------------------------- evidência suficiente


def test_document_examination_alone_never_proves_academic_record(
    client, users, make_token, admin, database, signer
) -> None:
    teacher, _ = pending_teacher(client, users, make_token, admin, database)
    _, headers = reviewer(users, admin, make_token)
    acad = current_doc(dossier(client, headers, teacher), "academic_proof")
    assert open_doc(client, headers, acad["id"]).status_code == 200
    r = evidence(
        client,
        headers,
        teacher,
        requirement="academic.issuer_verified",
        method="document_examination",
        document_id=acad["id"],
        checks=ACADEMIC_CHECKS,
    )
    assert r.status_code == 422 and r.json()["code"] == "trust_review_method_invalid"


@pytest.mark.parametrize(
    ("body", "code"),
    [
        ({"checks": IDENTITY_CHECKS[:2]}, "trust_review_checks_incomplete"),
        ({"checks": [*IDENTITY_CHECKS, "looks_fine"]}, "trust_review_checks_invalid"),
        (
            {"method": "official_public_registry", "checks": IDENTITY_CHECKS},
            "trust_review_reference_required",
        ),
        (
            {
                "method": "official_public_registry",
                "checks": IDENTITY_CHECKS,
                "reference": "CPF 123.456.789-09 consultado",
            },
            "trust_review_reference_invalid",
        ),
    ],
)
def test_human_evidence_requires_checks_reference_and_no_personal_numbers(
    client, users, make_token, admin, database, signer, body, code
) -> None:
    teacher, _ = pending_teacher(client, users, make_token, admin, database)
    _, headers = reviewer(users, admin, make_token)
    ident = current_doc(dossier(client, headers, teacher), "identity")
    assert open_doc(client, headers, ident["id"]).status_code == 200
    payload = {
        "requirement": "identity.verified",
        "method": "document_examination",
        "document_id": ident["id"],
        **body,
    }
    r = evidence(client, headers, teacher, **payload)
    assert r.status_code == 422 and r.json()["code"] == code, r.text


def test_failed_or_unexamined_evidence_does_not_count(
    client, users, make_token, admin, database, signer
) -> None:
    teacher, _ = pending_teacher(client, users, make_token, admin, database)
    _, headers = reviewer(users, admin, make_token)
    ident = current_doc(dossier(client, headers, teacher), "identity")
    # Sem abrir o documento, não há o que atestar.
    unexamined = evidence(
        client,
        headers,
        teacher,
        requirement="identity.verified",
        method="document_examination",
        document_id=ident["id"],
        checks=IDENTITY_CHECKS,
    )
    assert unexamined.json()["code"] == "trust_document_not_examined"
    full_review(client, headers, teacher)
    # A revisão MAIS RECENTE prevalece: um "failed" posterior derruba o requisito.
    failed = evidence(
        client,
        headers,
        teacher,
        requirement="identity.verified",
        method="document_examination",
        document_id=ident["id"],
        result="failed",
        checks=["name_matches_profile"],
        justification="Foto do documento não corresponde ao perfil cadastrado pela pessoa.",
    )
    assert failed.status_code == 200, failed.text
    assert failed.json()["requirements"]["complete"] is False
    assert approve(client, headers, teacher).json()["code"] == "trust_approval_requirements_unmet"


# ------------------------------------------------------------------ autorização e isolamento


def test_teacher_cannot_review_or_approve_themself(
    client, users, make_token, admin, database, signer
) -> None:
    teacher, token = pending_teacher(client, users, make_token, admin, database)
    grant_admin(admin, teacher)  # mesmo com papel administrativo
    headers = auth(token)
    ident = current_doc(dossier(client, headers, teacher), "identity")
    assert open_doc(client, headers, ident["id"]).json()["code"] == "trust_self_review_forbidden"
    r = approve(client, headers, teacher)
    assert r.status_code == 403 and r.json()["code"] == "trust_self_review_forbidden"
    with pytest.raises(psycopg.errors.CheckViolation):
        admin.execute(
            "insert into private.teacher_verification_human_reviews (teacher_id, submitted_at, "
            "policy_version, requirement, method, document_id, document_version, document_sha256, "
            "result, justification, reviewer_id) select teacher_id, now(), "
            "'trust-human-review-2026.12-v1', 'identity.verified', 'document_examination', id, "
            "version, sha256, 'passed', repeat('x', 30), teacher_id "
            "from private.teacher_verification_documents where id = %s",
            (ident["id"],),
        )


@pytest.mark.parametrize("role", ["support_admin", "finance_admin", "auditor"])
def test_roles_without_verify_permission_cannot_open_or_decide(
    client, users, make_token, admin, database, signer, role
) -> None:
    teacher, _ = pending_teacher(client, users, make_token, admin, database)
    _, op_headers = reviewer(users, admin, make_token)
    ident = current_doc(dossier(client, op_headers, teacher), "identity")
    _, headers = reviewer(users, admin, make_token, role)
    assert open_doc(client, headers, ident["id"]).status_code == 403
    assert approve(client, headers, teacher).status_code == 403
    for path, body in (
        ("request-changes", {"reasons": ["profile.incomplete"], "justification": JUSTIFICATION}),
        ("reject", {"reason": "verification.ineligible", "justification": JUSTIFICATION}),
    ):
        r = client.post(f"/v1/admin/trust/teachers/{teacher}/{path}", headers=headers, json=body)
        assert r.status_code == 403, (role, path, r.text)
    assert signer.signed == []


def test_students_and_other_teachers_cannot_read_documents(
    client, users, make_token, admin, database, signer, as_user
) -> None:
    teacher, _ = pending_teacher(client, users, make_token, admin, database)
    other, other_token = pending_teacher(client, users, make_token, admin, database)
    student = users.create("Aluno curioso", email_confirmed=True)
    _, headers = reviewer(users, admin, make_token)
    ident = current_doc(dossier(client, headers, teacher), "identity")
    path = admin.execute(
        "select storage_path from private.teacher_verification_documents where id = %s",
        (ident["id"],),
    ).fetchone()["storage_path"]
    for uid, token in ((other, other_token), (student, make_token(student))):
        assert open_doc(client, auth(token), ident["id"]).status_code == 403
        assert as_user(uid).rows("select name from storage.objects where name = %s", (path,)) == []
        with pytest.raises(psycopg.errors.InsufficientPrivilege):
            as_user(uid).rows("select * from private.teacher_document_access_grants")
    # O revisor só enxerga o objeto enquanto a concessão auditada vale.
    op = admin.execute(
        "select actor_id from private.admin_audit_log where action = 'trust.dossier_viewed' "
        "and resource_id = %s order by created_at desc limit 1",
        (teacher,),
    ).fetchone()["actor_id"]
    assert as_user(op).rows("select name from storage.objects where name = %s", (path,)) == []
    assert open_doc(client, headers, ident["id"]).status_code == 200
    assert len(as_user(op).rows("select name from storage.objects where name = %s", (path,))) == 1


def test_revoking_reviewer_permission_cuts_document_access(
    client, users, make_token, admin, database, signer, as_user
) -> None:
    teacher, _ = pending_teacher(client, users, make_token, admin, database)
    op, headers = reviewer(users, admin, make_token)
    ident = current_doc(dossier(client, headers, teacher), "identity")
    assert open_doc(client, headers, ident["id"]).status_code == 200
    path = signer.signed[-1]
    assert as_user(op).rows("select name from storage.objects where name = %s", (path,))
    admin.execute(
        "update private.admin_memberships set active = false, revoked_at = now() "
        "where user_id = %s",
        (op,),
    )
    assert as_user(op).rows("select name from storage.objects where name = %s", (path,)) == []
    assert open_doc(client, headers, ident["id"]).status_code == 403


def test_direct_requests_cannot_bypass_the_engine(
    client, users, make_token, admin, database, signer, as_user
) -> None:
    teacher, token = pending_teacher(client, users, make_token, admin, database)
    _, headers = reviewer(users, admin, make_token)
    # Campos extras (estado, revisor) são recusados pelo contrato da API.
    forged = client.post(
        f"/v1/admin/trust/teachers/{teacher}/approve",
        headers=headers,
        json={"justification": "x" * 30, "status": "approved", "requirements_met": True},
    )
    assert forged.status_code == 422
    # O próprio professor não alcança tabelas nem funções privadas.
    for sql in (
        "update private.teacher_verifications set status = 'approved'",
        "insert into private.teacher_verification_human_reviews (teacher_id) values (auth.uid())",
        "select private.admin_trust_approve(auth.uid(), auth.uid(), repeat('x', 30), null)",
        "update public.teacher_profiles set verification_status = 'approved' where user_id = auth.uid()",
    ):
        with pytest.raises((psycopg.errors.InsufficientPrivilege, psycopg.errors.RaiseException)):
            as_user(teacher).execute(sql)
    # Nem mesmo o dono do schema publica sem credencial aprovada (gatilho de banco).
    with pytest.raises(psycopg.errors.RaiseException):
        admin.execute(
            "update public.teacher_profiles set verification_status = 'approved', "
            "verified_at = now(), is_published = true, published_at = now() where user_id = %s",
            (teacher,),
        )
    assert client.get("/v1/admin/trust/queue", headers=auth(token)).status_code == 403
    assert state(admin, teacher)["dossier"] == "pending_external"


def test_history_is_append_only(client, users, make_token, admin, database, signer) -> None:
    teacher, _ = pending_teacher(client, users, make_token, admin, database)
    _, headers = reviewer(users, admin, make_token)
    full_review(client, headers, teacher)
    for sql in (
        "update private.teacher_verification_human_reviews set result = 'failed' where teacher_id = %s",
        "delete from private.teacher_verification_human_reviews where teacher_id = %s",
        "update private.teacher_document_access_grants set expires_at = now() + interval '1 minute' "
        "where document_id in (select id from private.teacher_verification_documents where teacher_id = %s)",
    ):
        with pytest.raises(psycopg.errors.RaiseException) as exc:
            admin.execute(sql, (teacher,))
        assert exc.value.diag.message_primary == "trust_history_immutable"
    # TRUNCATE também é bloqueado (gatilho de instrução ou FK que referencia o histórico).
    for table in (
        "teacher_verification_human_reviews",
        "teacher_verification_decision_basis",
        "teacher_document_access_grants",
    ):
        with pytest.raises(psycopg.Error):
            admin.execute(f"truncate private.{table}")
    assert (
        admin.execute(
            "select count(*) as n from private.teacher_verification_human_reviews where teacher_id = %s",
            (teacher,),
        ).fetchone()["n"]
        == 2
    )


# ---------------------------------------------------------------- correções e documentos novos


def test_changes_requested_then_resubmission_requires_new_review(
    client, users, make_token, admin, database, signer
) -> None:
    teacher, token = pending_teacher(client, users, make_token, admin, database)
    _, headers = reviewer(users, admin, make_token)
    full_review(client, headers, teacher)
    old_ident = current_doc(dossier(client, headers, teacher), "identity")
    changes = client.post(
        f"/v1/admin/trust/teachers/{teacher}/request-changes",
        headers=headers,
        json={"reasons": ["document.identity_unreadable"], "justification": JUSTIFICATION},
    )
    assert changes.status_code == 200, changes.text
    assert state(admin, teacher)["dossier"] == "changes_requested"

    # O professor vê exatamente o que corrigir, sem justificativa interna nem revisor.
    progress = client.get("/v1/me/teacher-verification/progress", headers=auth(token)).json()
    assert progress["review_reason"] == "document.identity_unreadable"
    rejected = [d for d in progress["documents"] if d["status"] == "rejected"]
    assert [d["review_reason"] for d in rejected] == ["document.identity_unreadable"]
    assert JUSTIFICATION not in json.dumps(progress)
    assert "edusearch-credenciamento-correcao-v1" in [
        o["template_id"] for o in outbox(admin, teacher)
    ]

    # Substitui o documento e reenvia: nova versão, novo ciclo, revisões antigas não valem.
    r = upload(client, admin, teacher, token, "identity", _pdf(f"{teacher.hex}-identity-v2"))
    assert r.status_code == 201, r.text
    assert r.json()["version"] == 2
    # Nova versão também do comprovante: a versão 1 fica em quarentena, superada.
    r = upload(client, admin, teacher, token, "academic_proof", _pdf(f"{teacher.hex}-academic-v2"))
    assert r.status_code == 201, r.text
    assert client.post("/v1/me/teacher-verification/submit", headers=auth(token)).status_code == 200
    run_only(database, admin, teacher, trusted=False)
    data = dossier(client, headers, teacher)
    assert data["requirements"]["complete"] is False
    new_ident = current_doc(data, "identity")
    assert new_ident["version"] == 2 and new_ident["id"] != old_ident["id"]
    assert open_doc(client, headers, old_ident["id"]).status_code == 200  # histórico consultável
    stale = evidence(
        client,
        headers,
        teacher,
        requirement="identity.verified",
        method="document_examination",
        document_id=old_ident["id"],
        checks=IDENTITY_CHECKS,
    )
    assert stale.json()["code"] == "trust_document_not_reviewable"
    full_review(client, headers, teacher)
    ok = approve(client, headers, teacher)
    assert ok.status_code == 200, ok.text
    linked = admin.execute(
        "select h.document_id, h.document_version from private.teacher_verification_decision_basis b "
        "join private.teacher_verification_human_reviews h on h.id = b.human_review_id "
        "where b.decision_id = %s and b.requirement = 'identity.verified'",
        (ok.json()["decision_id"],),
    ).fetchone()
    assert str(linked["document_id"]) == new_ident["id"] and linked["document_version"] == 2
    # Só as versões revisadas que sustentaram a decisão viram "aceitas".
    docs = admin.execute(
        "select document_kind::text as kind, version, status::text as status "
        "from private.teacher_verification_documents where teacher_id = %s order by 1, 2",
        (teacher,),
    ).fetchall()
    assert [(d["kind"], d["version"], d["status"]) for d in docs] == [
        ("academic_proof", 1, "quarantined"),
        ("academic_proof", 2, "accepted"),
        ("identity", 1, "rejected"),
        ("identity", 2, "accepted"),
    ]


def test_suspended_account_is_never_credentialed(
    client, users, make_token, admin, database, signer
) -> None:
    teacher, _ = pending_teacher(client, users, make_token, admin, database)
    _, headers = reviewer(users, admin, make_token)
    full_review(client, headers, teacher)
    admin.execute("update public.profiles set status = 'suspended' where id = %s", (teacher,))
    denied = approve(client, headers, teacher)
    assert denied.status_code == 422
    assert denied.json()["code"] == "trust_approval_not_allowed"
    assert state(admin, teacher)["dossier"] != "approved"


def test_reasoned_rejection_notifies_without_internal_evidence(
    client, users, make_token, admin, database, signer
) -> None:
    teacher, token = pending_teacher(client, users, make_token, admin, database)
    _, headers = reviewer(users, admin, make_token)
    short = client.post(
        f"/v1/admin/trust/teachers/{teacher}/reject",
        headers=headers,
        json={"reason": "verification.identity_not_confirmed", "justification": "curta"},
    )
    assert short.status_code == 422
    r = client.post(
        f"/v1/admin/trust/teachers/{teacher}/reject",
        headers=headers,
        json={"reason": "verification.identity_not_confirmed", "justification": JUSTIFICATION},
    )
    assert r.status_code == 200, r.text
    assert state(admin, teacher) == {
        "dossier": "rejected",
        "profile": "rejected",
        "is_published": False,
    }
    rows = [
        o
        for o in outbox(admin, teacher)
        if o["template_id"] == "edusearch-credenciamento-nao-aprovado-v1"
    ]
    assert rows and rows[0]["variables"]["MOTIVO"] == "verification.identity_not_confirmed"
    assert approve(client, headers, teacher).json()["code"] == "trust_approval_not_allowed"


# --------------------------------------------------------- revogação, agenda e concorrência


def test_revoked_teacher_leaves_marketplace_and_gets_no_new_bookings(
    client, users, make_token, admin, database, signer, as_user
) -> None:
    teacher, token = pending_teacher(client, users, make_token, admin, database)
    _, headers = reviewer(users, admin, make_token)
    full_review(client, headers, teacher)
    assert approve(client, headers, teacher).status_code == 200
    add_availability(admin, teacher)
    assert str(teacher) in candidates(admin)
    student = users.create("Aluno agenda", email_confirmed=True)
    users.grant_role(student, "student")
    revoke = client.post(
        f"/v1/admin/trust/teachers/{teacher}/revoke",
        headers=headers,
        json={"reason": "verification.credential_revoked_document", "justification": JUSTIFICATION},
    )
    assert revoke.status_code == 200, revoke.text
    assert state(admin, teacher) == {
        "dossier": "suspended",
        "profile": "pending",
        "is_published": False,
    }
    assert (
        as_user(student).rows(
            "select user_id from public.teacher_profiles where user_id = %s", (teacher,)
        )
        == []
    )
    assert str(teacher) not in candidates(admin)
    with pytest.raises(psycopg.errors.RaiseException) as exc:
        admin.execute(
            "insert into public.lessons (teacher_id, student_id, subject_id, starts_at, ends_at,"
            " idempotency_key) select %s, %s, id, now() + interval '4 days', "
            "now() + interval '4 days 1 hour', gen_random_uuid() from public.subjects "
            "where slug = 'matematica'",
            (teacher, student),
        )
    assert exc.value.diag.message_primary == "teacher_not_eligible"
    # A decisão anterior continua no histórico; revogar não apaga nada.
    decisions = admin.execute(
        "select decision::text, reasons from private.teacher_verification_decisions "
        "where teacher_id = %s order by decided_at",
        (teacher,),
    ).fetchall()
    assert [d["decision"] for d in decisions][-2:] == ["approved", "rejected"]
    assert decisions[-1]["reasons"] == ["verification.credential_revoked_document"]


def test_concurrent_approvals_record_a_single_decision(
    client, users, make_token, admin, database, signer, api_database_url
) -> None:
    teacher, _ = pending_teacher(client, users, make_token, admin, database)
    first, headers = reviewer(users, admin, make_token)
    second, _ = reviewer(users, admin, make_token)
    full_review(client, headers, teacher)
    barrier = threading.Barrier(2)
    results: list[str] = []

    def attempt(actor: uuid.UUID) -> None:
        with psycopg.connect(api_database_url) as conn:
            barrier.wait()
            try:
                conn.execute(
                    "select private.admin_trust_approve(%s, %s, %s, gen_random_uuid())",
                    (actor, teacher, "Requisitos comprovados, aprovação concorrente."),
                )
                conn.commit()
                results.append("ok")
            except psycopg.errors.InvalidParameterValue as exc:
                conn.rollback()
                results.append(exc.diag.message_primary or "")

    threads = [threading.Thread(target=attempt, args=(a,)) for a in (first, second)]
    for t in threads:
        t.start()
    for t in threads:
        t.join(timeout=30)
    assert sorted(results) == ["ok", "trust_approval_not_allowed"]
    count = admin.execute(
        "select count(*) as n from private.teacher_verification_decisions "
        "where teacher_id = %s and decision = 'approved'",
        (teacher,),
    ).fetchone()["n"]
    assert count == 1
    notices = [
        o
        for o in outbox(admin, teacher)
        if o["template_id"] == "edusearch-credenciamento-aprovado-v1"
    ]
    assert len(notices) == 1


def test_distinct_approver_policy_enforces_four_eyes(
    client, users, make_token, admin, database, signer
) -> None:
    teacher, _ = pending_teacher(client, users, make_token, admin, database)
    _, headers = reviewer(users, admin, make_token)
    _, other_headers = reviewer(users, admin, make_token)
    full_review(client, headers, teacher)
    admin.execute("update private.trust_review_policy set require_distinct_approver = true")
    try:
        same = approve(client, headers, teacher)
        assert same.json()["code"] == "trust_distinct_approver_required"
        assert approve(client, other_headers, teacher).status_code == 200
    finally:
        admin.execute("update private.trust_review_policy set require_distinct_approver = false")


def test_queue_filters_and_never_lists_drafts(
    client, users, make_token, admin, database, signer
) -> None:
    teacher, _ = pending_teacher(client, users, make_token, admin, database)
    _, headers = reviewer(users, admin, make_token)
    awaiting = client.get("/v1/admin/trust/queue?status=awaiting&limit=100", headers=headers).json()
    assert str(teacher) in {i["teacher_id"] for i in awaiting["items"]}
    assert all(i["status"] in ("pending_external", "under_review") for i in awaiting["items"])
    approved = client.get("/v1/admin/trust/queue?status=approved&limit=100", headers=headers).json()
    assert str(teacher) not in {i["teacher_id"] for i in approved["items"]}
    assert client.get("/v1/admin/trust/queue?status=bogus", headers=headers).status_code == 422
    everything = client.get("/v1/admin/trust/queue?status=all&limit=100", headers=headers).json()
    assert all(i["status"] != "draft" for i in everything["items"])


def test_trust_review_schema_exposes_only_the_storage_predicate(admin) -> None:
    functions = admin.execute(
        "select p.oid::regprocedure::text as fn, p.prosecdef, "
        "has_function_privilege('anon', p.oid, 'execute') as anon, "
        "coalesce(array_to_string(p.proconfig, ','), '') as config "
        "from pg_proc p where p.pronamespace = 'trust_review'::regnamespace"
    ).fetchall()
    assert [f["fn"] for f in functions] == ["trust_review.can_read_document(text)"]
    assert functions[0]["prosecdef"] and not functions[0]["anon"]
    assert functions[0]["config"] == 'search_path=""'
    tables = admin.execute(
        "select c.relname, c.relrowsecurity, "
        "has_table_privilege('authenticated', c.oid, 'select') as authn "
        "from pg_class c where c.relnamespace = 'private'::regnamespace and c.relkind = 'r' "
        "and c.relname in ('teacher_verification_human_reviews', 'teacher_document_access_grants', "
        "'teacher_verification_decision_basis', 'trust_human_review_rules', 'trust_review_policy')"
    ).fetchall()
    assert len(tables) == 5
    assert all(t["relrowsecurity"] and not t["authn"] for t in tables)
    assert not admin.execute(
        "select has_schema_privilege('anon', 'trust_review', 'usage') as u"
    ).fetchone()["u"]
