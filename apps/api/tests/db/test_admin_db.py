"""Integração administrativa: JWT verificado, RBAC persistido e fronteira privada.

Estes testes usam o mesmo papel ``edusearch_api`` da API.  Assim, uma resposta
200 prova tanto a autorização do endpoint quanto o EXECUTE mínimo das funções
``private``; usuários comuns nunca recebem acesso direto a essas tabelas.
"""

import json
import uuid

import psycopg
import pytest
from fastapi.testclient import TestClient

from app.db import Database
from app.main import create_app
from tests.db.conftest import credential_approved


@pytest.fixture
def client(settings, verifier, api_database_url):
    database = Database(api_database_url, min_size=0, max_size=2, connect_timeout=5)
    with TestClient(
        create_app(settings, token_verifier=verifier, database=database)
    ) as test_client:
        yield test_client


def auth(token: str) -> dict[str, str]:
    return {"Authorization": f"Bearer {token}"}


def grant_admin(admin, user_id, role: str) -> None:
    # Sem forçar profiles.status: o perfil fica como o cadastro deixou ('onboarding'), igual a
    # um administrador provisionado de verdade.
    admin.execute(
        "insert into private.admin_memberships (user_id, role) values (%s, %s::private.admin_role)",
        (user_id, role),
    )


def make_teacher(admin, users, name: str = "Professor pendente"):
    teacher_id = users.create(name, email_confirmed=True)
    users.grant_role(teacher_id, "teacher")
    admin.execute("update public.profiles set status = 'active' where id = %s", (teacher_id,))
    admin.execute("insert into public.teacher_profiles (user_id) values (%s)", (teacher_id,))
    return teacher_id


def test_admin_requires_verified_jwt(client, make_token, other_key) -> None:
    assert client.get("/v1/admin/me").status_code == 401
    forged = make_token(key=other_key, kid="unknown")
    assert client.get("/v1/admin/me", headers=auth(forged)).status_code == 401


def test_public_student_and_teacher_cannot_access_admin(client, users, make_token, admin) -> None:
    student = users.create("Aluna pública")
    users.grant_role(student, "student")
    teacher = make_teacher(admin, users, "Professor público")
    for user_id in (student, teacher):
        response = client.get("/v1/admin/dashboard", headers=auth(make_token(user_id)))
        assert response.status_code == 403
        assert response.json()["code"] == "admin_permission_required"


@pytest.mark.parametrize(
    ("role", "allowed", "denied"),
    [
        ("super_admin", "/v1/admin/administrators", None),
        ("operations_admin", "/v1/admin/teachers", "/v1/admin/payments"),
        ("finance_admin", "/v1/admin/payments", "/v1/admin/students"),
        ("support_admin", "/v1/admin/notifications", "/v1/admin/payments"),
        ("auditor", "/v1/admin/audit", "/v1/admin/dashboard"),
    ],
)
def test_each_role_has_only_its_persisted_permissions(
    client, users, make_token, admin, role, allowed, denied
) -> None:
    operator = users.create(f"Admin {role}", email_confirmed=True)
    grant_admin(admin, operator, role)
    headers = auth(make_token(operator))
    assert client.get("/v1/admin/me", headers=headers).status_code == 200
    assert client.get(allowed, headers=headers).status_code == 200
    if denied:
        assert client.get(denied, headers=headers).status_code == 403


def test_revoked_admin_loses_access(client, users, make_token, admin) -> None:
    operator = users.create("Admin revogado", email_confirmed=True)
    grant_admin(admin, operator, "super_admin")
    headers = auth(make_token(operator))
    assert client.get("/v1/admin/me", headers=headers).status_code == 200
    admin.execute(
        "update private.admin_memberships set active=false, revoked_at=now() where user_id=%s",
        (operator,),
    )
    assert client.get("/v1/admin/me", headers=headers).status_code == 403


def test_super_admin_can_read_every_endpoint_family(client, users, make_token, admin) -> None:
    operator = users.create("Admin completo", email_confirmed=True)
    grant_admin(admin, operator, "super_admin")
    headers = auth(make_token(operator))
    for path in (
        "/v1/admin/me",
        "/v1/admin/dashboard",
        "/v1/admin/teachers",
        "/v1/admin/students",
        "/v1/admin/lessons",
        "/v1/admin/payments",
        "/v1/admin/payout-accounts",
        "/v1/admin/notifications",
        "/v1/admin/audit",
        "/v1/admin/administrators",
    ):
        response = client.get(path, headers=headers)
        assert response.status_code == 200, (path, response.text)


def test_teacher_transitions_are_audited_and_reject_invalid_actor(
    client, users, make_token, admin
) -> None:
    operator = users.create("Operações", email_confirmed=True)
    grant_admin(admin, operator, "operations_admin")
    teacher = make_teacher(admin, users)
    headers = auth(make_token(operator))

    # A aprovação administrativa não contorna o Trust Engine.
    bypass = client.post(
        f"/v1/admin/teachers/{teacher}/approve",
        headers=headers,
        json={"justification": "Tentativa sem credenciamento"},
    )
    assert (bypass.status_code, bypass.json()["code"]) == (422, "trust_credential_required")
    unchanged = admin.execute(
        "select verification_status, is_published from public.teacher_profiles where user_id=%s",
        (teacher,),
    ).fetchone()
    assert unchanged == {"verification_status": "pending", "is_published": False}

    credential_approved(admin, teacher)
    for action in ("approve", "suspend", "reactivate"):
        response = client.post(
            f"/v1/admin/teachers/{teacher}/{action}",
            headers=headers,
            json={"justification": f"Operação válida: {action}"},
        )
        assert response.status_code == 200, response.text

    rows = admin.execute(
        "select action, result from private.admin_audit_log where actor_id=%s and resource_id=%s "
        "order by created_at",
        (operator, teacher),
    ).fetchall()
    assert [row["action"] for row in rows] == [
        "teachers.approve",
        "teachers.suspend",
        "teachers.reactivate",
    ]
    assert {row["result"] for row in rows} == {"success"}
    assert rows[1]["action"] == "teachers.suspend"
    states = admin.execute(
        "select before_state, after_state from private.admin_audit_log where actor_id=%s and resource_id=%s "
        "and action in ('teachers.suspend', 'teachers.reactivate') order by created_at",
        (operator, teacher),
    ).fetchall()
    assert states[0]["before_state"]["account_status"] == "active"
    assert states[0]["after_state"]["account_status"] == "suspended"
    assert states[1]["before_state"]["account_status"] == "suspended"
    assert states[1]["after_state"]["account_status"] == "active"

    rejected = make_teacher(admin, users, "Professor rejeitado")
    rejected_response = client.post(
        f"/v1/admin/teachers/{rejected}/reject",
        headers=headers,
        json={"justification": "Documentação insuficiente"},
    )
    assert rejected_response.status_code == 200, rejected_response.text
    rejected_row = admin.execute(
        "select verification_status, verified_at, is_published, published_at from public.teacher_profiles where user_id=%s",
        (rejected,),
    ).fetchone()
    assert rejected_row == {
        "verification_status": "rejected",
        "verified_at": None,
        "is_published": False,
        "published_at": None,
    }
    invalid = client.post(
        f"/v1/admin/teachers/{teacher}/reject",
        headers=headers,
        json={"justification": "Transição inválida"},
    )
    assert invalid.status_code == 422

    public_user = users.create("Sem permissão", email_confirmed=True)
    before = admin.execute("select status from public.profiles where id=%s", (teacher,)).fetchone()[
        "status"
    ]
    denied = client.post(
        f"/v1/admin/teachers/{teacher}/suspend",
        headers=auth(make_token(public_user)),
        json={"justification": "Tentativa indevida"},
    )
    assert denied.status_code == 403
    after = admin.execute("select status from public.profiles where id=%s", (teacher,)).fetchone()[
        "status"
    ]
    assert after == before


def test_public_identity_cannot_self_grant_admin_or_read_private_data(
    client, users, make_token, admin, as_user, anon
) -> None:
    user_id = users.create("Tentativa de elevação")
    users.grant_role(user_id, "teacher")
    with pytest.raises(psycopg.errors.InsufficientPrivilege):
        as_user(user_id).execute(
            "insert into private.admin_memberships (user_id, role) values (%s, 'super_admin')",
            (user_id,),
        )
    for session in (as_user(user_id), anon):
        with pytest.raises(psycopg.errors.InsufficientPrivilege):
            session.rows("select * from private.admin_audit_log")
        with pytest.raises(psycopg.errors.InsufficientPrivilege):
            session.rows("select * from private.notification_outbox")
    assert (
        client.get("/v1/admin/administrators", headers=auth(make_token(user_id))).status_code == 403
    )


def test_payments_keep_environment_and_outbox_hides_recipient_data(
    client, users, make_token, admin
) -> None:
    operator = users.create("Financeiro", email_confirmed=True)
    grant_admin(admin, operator, "finance_admin")
    student = users.create("Aluna pagante", email_confirmed=True)
    teacher = make_teacher(admin, users, "Professor financeiro")
    users.grant_role(student, "student")
    for environment in ("sandbox", "production"):
        admin.execute(
            """
            insert into public.payment_intents
              (student_id, teacher_id, amount_cents, commission_bps, commission_cents,
               teacher_share_cents, environment, idempotency_key, expires_at)
            values (%s, %s, 9000, 1500, 1350, 7650, %s::public.payment_environment, %s, now() + interval '1 hour')
            """,
            (student, teacher, environment, uuid.uuid4()),
        )
    headers = auth(make_token(operator))
    payments = client.get("/v1/admin/payments", headers=headers)
    assert payments.status_code == 200, payments.text
    assert {row["environment"] for row in payments.json()["items"]} == {"production"}
    sandbox = client.get("/v1/admin/payments?environment=sandbox", headers=headers)
    assert sandbox.status_code == 200
    assert {row["environment"] for row in sandbox.json()["items"]} == {"sandbox"}
    assert client.get("/v1/admin/payments?environment=invalid", headers=headers).status_code == 422

    # finance_admin intentionally has no notification capability; a support admin may read only
    # the sanitized projection, never recipient/body/template variables.
    support = users.create("Suporte", email_confirmed=True)
    grant_admin(admin, support, "support_admin")
    admin.execute(
        """
        insert into private.notification_outbox
          (event_type, source_id, recipient_user_id, recipient_email, template_alias,
           template_variables, idempotency_key)
        values ('lesson.created', %s, %s, 'confirmed@example.com', 'edusearch-aula-confirmada-v1',
                %s::jsonb, %s)
        """,
        (uuid.uuid4(), student, json.dumps({"NOME": "Privado"}), f"admin-outbox-{uuid.uuid4()}"),
    )
    notifications = client.get("/v1/admin/notifications", headers=auth(make_token(support)))
    assert notifications.status_code == 200, notifications.text
    item = notifications.json()["items"][0]
    assert {"recipient_email", "template_variables", "body", "content"}.isdisjoint(item)


def test_pagination_is_bounded_and_keeps_contract(client, users, make_token, admin) -> None:
    operator = users.create("Admin paginação", email_confirmed=True)
    grant_admin(admin, operator, "super_admin")
    headers = auth(make_token(operator))
    for i in range(3):
        student = users.create(f"Aluna página {i}")
        users.grant_role(student, "student")
    page = client.get("/v1/admin/students?limit=2&offset=1", headers=headers)
    assert page.status_code == 200
    assert page.json()["limit"] == 2
    assert page.json()["offset"] == 1
    assert len(page.json()["items"]) <= 2
    assert client.get("/v1/admin/students?limit=101", headers=headers).status_code == 422
    assert client.get("/v1/admin/students?offset=-1", headers=headers).status_code == 422


def test_admin_private_grants_and_rls_are_closed_to_public_roles(admin) -> None:
    for table in (
        "private.admin_memberships",
        "private.admin_audit_log",
        "private.notification_outbox",
    ):
        row = admin.execute(
            "select has_table_privilege('anon', %s, 'select') as anon, "
            "has_table_privilege('authenticated', %s, 'select') as authenticated",
            (table, table),
        ).fetchone()
        assert row == {"anon": False, "authenticated": False}
    policies = admin.execute(
        "select c.relname as tablename, c.relrowsecurity from pg_class c join pg_namespace n "
        "on n.oid=c.relnamespace where n.nspname='private' and c.relname in "
        "('admin_memberships','admin_audit_log','notification_outbox')"
    ).fetchall()
    assert {row["tablename"] for row in policies} == {
        "admin_memberships",
        "admin_audit_log",
        "notification_outbox",
    }
    assert all(row["relrowsecurity"] for row in policies)


def test_provisioned_admin_with_onboarding_profile_can_sign_in(
    client, users, make_token, admin
) -> None:
    uid = users.create("Admin Provisionado")
    status = admin.execute(
        "select status::text as s from public.profiles where id = %s", (uid,)
    ).fetchone()
    assert status is None or status["s"] != "active"  # perfil real nunca vira 'active' sozinho
    grant_admin(admin, uid, "support_admin")
    h = {"Authorization": f"Bearer {make_token(uid)}"}
    me = client.get("/v1/admin/me", headers=h)
    assert me.status_code == 200 and me.json()["role"] == "support_admin"
    assert client.get("/v1/admin/dashboard", headers=h).status_code == 200
    # Permissões continuam por papel: suporte não administra outros administradores.
    assert client.get("/v1/admin/administrators", headers=h).status_code == 403


def test_suspended_or_revoked_admin_is_denied(client, users, make_token, admin) -> None:
    suspended, revoked = users.create("Admin Suspenso"), users.create("Admin Revogado")
    grant_admin(admin, suspended, "super_admin")
    grant_admin(admin, revoked, "super_admin")
    admin.execute("update public.profiles set status = 'suspended' where id = %s", (suspended,))
    admin.execute(
        "update private.admin_memberships set active = false, revoked_at = now() where user_id = %s",
        (revoked,),
    )
    for uid in (suspended, revoked):
        h = {"Authorization": f"Bearer {make_token(uid)}"}
        assert client.get("/v1/admin/me", headers=h).status_code == 403
        assert client.get("/v1/admin/dashboard", headers=h).status_code == 403


def test_common_users_are_never_admins(client, users, make_token) -> None:
    uid = users.create("Usuário Comum")
    h = {"Authorization": f"Bearer {make_token(uid)}"}
    assert client.get("/v1/admin/me", headers=h).status_code == 403


def test_teacher_eligibility_and_justification_contract(client, users, make_token, admin):
    operator = users.create("Operações elegibilidade", email_confirmed=True)
    grant_admin(admin, operator, "operations_admin")
    teacher = make_teacher(admin, users)
    headers = auth(make_token(operator))
    page = client.get("/v1/admin/teachers", headers=headers).json()
    row = next(item for item in page["items"] if item["id"] == str(teacher))
    assert row["can_approve"] is False
    assert row["credential_status"] in ("not_started", "draft")
    for payload in (
        {},
        {"justification": "  x  "},
        {"justification": "x" * 501},
        {"justification": "Motivo", "extra": True},
    ):
        result = client.post(f"/v1/admin/teachers/{teacher}/approve", headers=headers, json=payload)
        assert (result.status_code, result.json()["code"]) == (422, "validation_error")
    credential_approved(admin, teacher)  # Fixture ONLY in the disposable test database.
    page = client.get("/v1/admin/teachers", headers=headers).json()
    row = next(item for item in page["items"] if item["id"] == str(teacher))
    assert row["credential_status"] == "approved" and row["can_approve"] is True
    dashboard = client.get("/v1/admin/dashboard", headers=headers).json()
    assert dashboard["finance_available"] is False and dashboard["finance"] is None


def test_financial_dashboard_separates_environment_and_unknown_fees(
    client, users, make_token, admin
):
    operator = users.create("Financeiro totais", email_confirmed=True)
    grant_admin(admin, operator, "super_admin")
    student = users.create("Aluno financeiro", email_confirmed=True)
    teacher = make_teacher(admin, users)
    headers = auth(make_token(operator))

    def dashboard(environment="production"):
        r = client.get(f"/v1/admin/dashboard?environment={environment}", headers=headers)
        assert r.status_code == 200, r.text
        return r.json()["finance"]

    before = dashboard()

    def insert(environment, status, amount, fee):
        admin.execute(
            """insert into public.payment_intents
            (student_id,teacher_id,amount_cents,commission_cents,teacher_share_cents,environment,status,
             idempotency_key,expires_at,paid_at,paid_amount_cents,gateway_fee_cents)
            values (%s,%s,%s,%s,%s,%s,%s,%s,now()+interval '1 hour',now(),%s,%s)""",
            (
                student,
                teacher,
                amount,
                amount * 15 // 100,
                amount * 85 // 100,
                environment,
                status,
                uuid.uuid4(),
                amount,
                fee,
            ),
        )

    try:
        insert("production", "paid", 10000, 200)
        insert("production", "refunded", 10000, 100)
        insert("sandbox", "paid", 1000000, 20)
        after = dashboard()
        for key, delta in {
            "transacted_volume_cents": 20000,
            "platform_commission_cents": 3000,
            "gateway_fees_cents": 300,
            "refunds_cents": 10000,
            "refunded_commission_cents": 1500,
        }.items():
            assert after[key] - before[key] == delta, key
        if before["net_revenue_cents"] is not None:
            assert after["net_revenue_cents"] - before["net_revenue_cents"] == 1200
        rows = client.get("/v1/admin/payments", headers=headers).json()["items"]
        assert all(item["environment"] == "production" for item in rows)
        insert("production", "paid", 10000, None)
        assert dashboard()["net_revenue_cents"] is None
        assert dashboard()["fees_unknown_count"] >= 1
        assert (
            client.get("/v1/admin/dashboard?environment=invalid", headers=headers).status_code
            == 422
        )
    finally:
        admin.execute("delete from public.payment_intents where student_id=%s", (student,))
