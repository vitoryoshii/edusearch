"""Envio de documentos pela etapa "Verificação de formação" do cadastro (Trust V2), com banco real.

O cadastro do professor usa as MESMAS rotas de /conta/credenciamento. Aqui ficam os limites do
envio que o navegador não pode garantir: tipo e tamanho validados no servidor, objeto do próprio
titular, envio travado durante a análise, falha de inspeção sem registro parcial e a ordem exigida
pelo cadastro (perfil salvo antes do dossiê). Reenvio e invalidação da evidência anterior estão em
test_trust_v2_db.py::test_changes_requested_then_resubmission_requires_new_review.
"""

import uuid

import pytest
from fastapi.testclient import TestClient
from psycopg.types.json import Jsonb

from app.db import Database
from app.main import create_app
from app.trust.inspection import InspectionUnavailableError
from tests.db.test_onboarding_db import VERIFICATION, auth
from tests.db.test_trust_engine_db import (
    FakeInspector,
    _pdf,
    submitted_teacher,
    teacher_with_dossier,
    upload,
)


@pytest.fixture
def database(api_database_url):
    return Database(api_database_url, min_size=0, max_size=4, connect_timeout=5)


@pytest.fixture
def client(settings, verifier, database):
    with TestClient(create_app(settings, token_verifier=verifier, database=database)) as c:
        c.app.state.document_inspector = FakeInspector()
        yield c


def _register(
    client, admin, teacher, token, *, owner=None, mimetype="application/pdf", size=None, data=None
):
    """Cria o objeto no Storage com metadados escolhidos e tenta registrá-lo."""
    path = f"{teacher}/{uuid.uuid4()}.pdf"
    data = data if data is not None else _pdf(f"{teacher}-{uuid.uuid4()}")
    admin.execute(
        "insert into storage.objects (bucket_id, name, owner_id, metadata) values "
        "('teacher-verification', %s, %s, %s)",
        (
            path,
            str(owner or teacher),
            Jsonb({"mimetype": mimetype, "size": len(data) if size is None else size}),
        ),
    )
    client.app.state.document_inspector.content[path] = data
    return client.post(
        "/v1/me/teacher-verification/documents",
        json={"document_kind": "academic_proof", "storage_path": path},
        headers=auth(token),
    )


def _documents(admin, teacher) -> list[dict]:
    return admin.execute(
        "select document_kind::text as kind, version from private.teacher_verification_documents "
        "where teacher_id = %s order by uploaded_at",
        (teacher,),
    ).fetchall()


@pytest.mark.parametrize(
    ("mimetype", "size", "code"),
    [
        ("application/x-msdownload", None, "invalid_document_content_type"),
        ("text/html", None, "invalid_document_content_type"),
        ("application/pdf", 10 * 1024 * 1024 + 1, "invalid_document_size"),
        ("application/pdf", 0, "invalid_document_size"),
    ],
)
def test_type_and_size_are_enforced_by_the_server(
    client, users, make_token, admin, mimetype, size, code
) -> None:
    teacher, token = teacher_with_dossier(client, users, make_token)
    r = _register(client, admin, teacher, token, mimetype=mimetype, size=size)
    assert (r.status_code, r.json()["code"]) == (422, code)
    assert _documents(admin, teacher) == []


def test_object_in_own_folder_but_owned_by_another_account_is_refused(
    client, users, make_token, admin
) -> None:
    teacher, token = teacher_with_dossier(client, users, make_token)
    intruder = users.create("Outra conta", email_confirmed=True)
    r = _register(client, admin, teacher, token, owner=intruder)
    assert (r.status_code, r.json()["code"]) == (403, "document_not_owned")
    assert _documents(admin, teacher) == []


def test_upload_is_locked_while_the_dossier_is_under_analysis(
    client, users, make_token, admin
) -> None:
    teacher, token = submitted_teacher(client, users, make_token, admin)
    before = _documents(admin, teacher)
    r = upload(client, admin, teacher, token, "identity", _pdf(f"{teacher}-late"))
    assert (r.status_code, r.json()["code"]) == (422, "verification_dossier_required")
    assert _documents(admin, teacher) == before


def test_inspection_failure_registers_nothing(client, users, make_token, admin) -> None:
    teacher, token = teacher_with_dossier(client, users, make_token)

    class Down:
        content: dict[str, bytes] = {}

        def inspect(self, storage_path: str, user_token: str):
            raise InspectionUnavailableError("timeout")

    client.app.state.document_inspector = Down()
    r = _register(client, admin, teacher, token)
    assert (r.status_code, r.json()["code"]) == (503, "document_inspection_unavailable")
    assert _documents(admin, teacher) == []


def test_corrupted_file_is_refused_with_a_clear_message(client, users, make_token, admin) -> None:
    teacher, token = teacher_with_dossier(client, users, make_token)
    r = _register(client, admin, teacher, token, data=b"%PDF-1.7\n% sem fim")
    assert (r.status_code, r.json()["code"]) == (422, "document_content_rejected")
    assert "incompleto" in r.json()["detail"]
    assert _documents(admin, teacher) == []


def test_new_version_supersedes_the_previous_one(client, users, make_token, admin) -> None:
    teacher, token = teacher_with_dossier(client, users, make_token)
    for seed in ("v1", "v2"):
        r = upload(client, admin, teacher, token, "identity", _pdf(f"{teacher}-{seed}"))
        assert r.status_code == 201, r.text
    progress = client.get("/v1/me/teacher-verification/progress", headers=auth(token)).json()
    identity = [d for d in progress["documents"] if d["kind"] == "identity"]
    assert [(d["version"], d["status"]) for d in identity] == [
        (1, "quarantined"),
        (2, "quarantined"),
    ]
    # Nada é aceito por ter sido enviado: só uma decisão de credenciamento muda o estado.
    assert all(d["status"] != "accepted" for d in progress["documents"])
    # O progresso do professor nunca expõe caminho interno, hash ou URL.
    flat = str(progress)
    assert "storage_path" not in flat and "sha256" not in flat and "http" not in flat
    assert f"{teacher}/" not in flat


def test_dossier_requires_the_saved_teacher_profile(client, users, make_token) -> None:
    """O cadastro salva o perfil antes de liberar o envio: sem perfil, o servidor recusa."""
    teacher = users.create("Prof sem perfil", email_confirmed=True)
    token = make_token(teacher)
    assert client.post(
        "/v1/me/roles", json={"role": "teacher"}, headers=auth(token)
    ).status_code in (200, 201)
    r = client.put("/v1/me/teacher-verification", json=VERIFICATION, headers=auth(token))
    assert r.status_code in (403, 404), r.text
    assert client.get("/v1/me/teacher-verification", headers=auth(token)).status_code in (403, 404)


def test_teacher_cannot_read_another_teachers_progress(client, users, make_token, admin) -> None:
    a, token_a = teacher_with_dossier(client, users, make_token)
    b, token_b = teacher_with_dossier(client, users, make_token)
    assert upload(client, admin, a, token_a, "identity", _pdf(f"{a}-only")).status_code == 201
    progress_b = client.get("/v1/me/teacher-verification/progress", headers=auth(token_b)).json()
    assert progress_b["documents"] == []
