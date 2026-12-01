"""Catálogo Acadêmico V1 com banco real: seed, RLS, busca, cache, onboarding, Admin e histórico.

Registros criados aqui usam slug ``teste-…`` e são removidos ao final (fixture ``scratch``, pedida
antes das demais para ser desfeita por último). Registros do seed nunca são desativados: outros
módulos de teste usam o mesmo banco.
"""

import uuid
from collections.abc import Iterator

import psycopg
import pytest

from tests.db.test_admin_db import grant_admin
from tests.db.test_scheduling_db import (  # noqa: F401 — fixtures reutilizadas
    auth,
    book,
    cipher,
    client,
    first_slot,
    google,
    make_client,
    people,
)
from tests.test_onboarding_api import TEACHER

LEGACY = {
    "matematica",
    "portugues",
    "redacao",
    "fisica",
    "quimica",
    "biologia",
    "historia",
    "geografia",
    "ingles",
    "espanhol",
    "programacao",
    "filosofia",
    "sociologia",
}


@pytest.fixture
def scratch(admin) -> Iterator[str]:
    tag = uuid.uuid4().hex[:8]
    yield tag
    admin.execute("delete from public.subject_requests where name ilike %s", (f"%{tag}%",))
    admin.execute(
        "delete from public.subject_requests where resolved_subject_id in"
        " (select id from public.subjects where slug like 'teste-%%')"
    )
    admin.execute(
        "delete from public.teacher_specialties where specialty_id in"
        " (select id from public.specialties where slug like 'teste-%%')"
    )
    admin.execute("delete from public.specialties where slug like 'teste-%%'")
    admin.execute(
        "delete from public.subject_aliases where alias ilike 'teste%%' or subject_id in"
        " (select id from public.subjects where slug like 'teste-%%')"
    )
    admin.execute("delete from public.subjects where slug like 'teste-%%'")
    admin.execute("delete from public.subject_categories where slug like 'teste-%%'")


def operator(users, make_token, admin, role: str = "operations_admin") -> dict[str, str]:
    uid = users.create(f"Operador {role}", email_confirmed=True)
    grant_admin(admin, uid, role)
    return auth(make_token(uid))


def category_id(client, headers, slug="educacao-basica") -> str:
    r = client.get(f"/v1/admin/catalog/categories?q={slug}", headers=headers)
    assert r.status_code == 200, r.text
    return next(i["id"] for i in r.json()["items"] if i["slug"] == slug)


# ------------------------------------------------------------------ seed e migração


def test_seed_is_large_real_and_preserves_legacy_subjects(admin) -> None:
    counts = admin.execute(
        "select (select count(*) from public.subjects) as subjects,"
        " (select count(*) from public.specialties) as specialties,"
        " (select count(*) from public.subject_categories) as categories,"
        " (select count(*) from public.education_levels) as levels"
    ).fetchone()
    assert counts["categories"] >= 20 and counts["subjects"] >= 150
    assert counts["specialties"] >= 300 and counts["levels"] == 8
    legacy = admin.execute(
        "select slug, id, category_id, status::text as status, is_active from public.subjects"
        " where slug = any(%s)",
        (list(LEGACY),),
    ).fetchall()
    assert {r["slug"] for r in legacy} == LEGACY
    # Ids originais (1..13) preservados: aulas, perfis e Pix continuam apontando para eles.
    assert max(r["id"] for r in legacy) <= 13
    assert all(r["category_id"] and r["status"] == "published" and r["is_active"] for r in legacy)
    # Reorganização V1.1: "ciencias-exatas" foi dividida; vazia, fica desativada (não apagada).
    old = admin.execute(
        "select c.is_active, (select count(*) from public.subjects s where s.category_id = c.id) as n"
        " from public.subject_categories c where c.slug = 'ciencias-exatas'"
    ).fetchone()
    assert old == {"is_active": False, "n": 0}
    moved = admin.execute(
        "select c.slug from public.subjects s join public.subject_categories c on c.id = s.category_id"
        " where s.slug = 'calculo-diferencial-e-integral'"
    ).fetchone()
    assert moved["slug"] == "matematica-e-estatistica"
    # Sem duplicidades sem acento.
    dup = admin.execute(
        "select search_key from public.subjects group by search_key having count(*) > 1"
    ).fetchall()
    assert dup == []


def test_seed_is_idempotent(admin) -> None:
    from tests.db.conftest import REPO_ROOT

    sql = (
        REPO_ROOT / "supabase" / "migrations" / "20261202090500_academic_catalog_seed_v1_1.sql"
    ).read_text(encoding="utf-8")
    before = admin.execute(
        "select count(*) as n, max(updated_at) as u from public.subjects"
    ).fetchone()
    with admin.transaction(force_rollback=True):
        admin.execute(sql)
        after = admin.execute(
            "select count(*) as n, max(updated_at) as u from public.subjects"
        ).fetchone()
        assert after["n"] == before["n"]


# ------------------------------------------------------------------ leitura pública e RLS


def test_anon_reads_only_active_published_records(client, admin, scratch, anon) -> None:
    cat = admin.execute("select id from public.subject_categories limit 1").fetchone()["id"]
    admin.execute(
        "insert into public.subjects (slug, name, category_id, status) values"
        " ('teste-rascunho-' || %s, 'Teste Rascunho ' || %s, %s, 'draft'),"
        " ('teste-inativa-' || %s, 'Teste Inativa ' || %s, %s, 'published')",
        (scratch, scratch, cat, scratch, scratch, cat),
    )
    admin.execute("update public.subjects set is_active = false where slug like 'teste-inativa-%%'")
    slugs = {r["slug"] for r in anon.rows("select slug from public.subjects")}
    assert "matematica" in slugs
    assert not any(s.startswith("teste-") for s in slugs)
    tree = client.get("/v1/catalog").json()
    listed = {s["slug"] for c in tree["categories"] for s in c["subjects"]}
    assert not any(s.startswith("teste-") for s in listed)
    # Ninguém escreve no catálogo pelo PostgREST.
    with pytest.raises(psycopg.errors.InsufficientPrivilege):
        anon.execute("insert into public.subject_categories (slug, name) values ('x', 'Xx')")


def test_authenticated_cannot_write_catalog(users, as_user) -> None:
    uid = users.create("Pessoa comum")
    for sql in (
        "insert into public.subjects (slug, name) values ('teste-x', 'Teste X')",
        "update public.subjects set name = 'Hack' where slug = 'matematica'",
        "insert into public.specialties (slug, name) values ('teste-y', 'Teste Y')",
        "delete from public.subject_aliases",
    ):
        with pytest.raises(psycopg.errors.InsufficientPrivilege):
            as_user(uid).execute(sql)


# ------------------------------------------------------------------ busca e cache


def test_search_is_accent_insensitive_with_synonyms_and_pagination(client) -> None:
    r = client.get("/v1/catalog/subjects?q=calculo%20i")
    assert r.status_code == 200, r.text
    hit = next(i for i in r.json()["items"] if i["slug"] == "calculo-diferencial-e-integral")
    assert hit["matched_alias"] == "Cálculo I"
    assert (
        client.get("/v1/catalog/subjects?q=MATEMÁTICA").json()["items"][0]["slug"] == "matematica"
    )
    assert any(
        i["slug"] == "go" for i in client.get("/v1/catalog/subjects?q=golang").json()["items"]
    )
    page1 = client.get("/v1/catalog/subjects?limit=10&offset=0").json()
    page2 = client.get("/v1/catalog/subjects?limit=10&offset=10").json()
    assert page1["total"] >= 250 and len(page1["items"]) == 10
    assert not {i["slug"] for i in page1["items"]} & {i["slug"] for i in page2["items"]}
    idiomas = client.get("/v1/catalog/subjects?category=idiomas&limit=100").json()
    assert {i["category"] for i in idiomas["items"]} == {"idiomas"}
    assert client.get("/v1/catalog/subjects?q=%25").json()["total"] == 0  # % é literal
    # Busca também por especialidade ("toefl" → Inglês) e por categoria ("idiomas").
    toefl = client.get("/v1/catalog/subjects?q=toefl").json()["items"]
    assert toefl[0]["slug"] == "ingles" and toefl[0]["matched_specialty"] == "TOEFL"
    by_cat = client.get("/v1/catalog/subjects?q=idiomas&limit=100").json()
    assert by_cat["total"] >= 20 and {i["category"] for i in by_cat["items"]} == {"idiomas"}
    # Árvore leve para milhares de disciplinas: só categorias com contagem.
    light = client.get("/v1/catalog?include_subjects=false").json()
    assert len(light["categories"]) >= 20
    assert all(c["subjects"] == [] and c["subject_count"] > 0 for c in light["categories"])
    assert sum(c["subject_count"] for c in light["categories"]) == page1["total"]
    spec = client.get("/v1/catalog/specialties?subjects=ingles,python").json()
    names = {i["name"] for i in spec["items"]}
    assert {"TOEFL", "Django", "ENEM"} <= names


def test_public_catalog_is_cacheable_and_invalidated_by_admin_changes(
    scratch, client, users, make_token, admin
) -> None:
    first = client.get("/v1/catalog")
    assert first.status_code == 200
    etag = first.headers["etag"]
    # Pode ser guardado, mas é sempre revalidado pela versão (invalidação imediata).
    assert first.headers["cache-control"] == "public, no-cache"
    assert client.get("/v1/catalog", headers={"If-None-Match": etag}).status_code == 304
    # Dados pessoais continuam sem cache.
    ops = operator(users, make_token, admin)
    assert client.get("/v1/me/subject-requests", headers=ops).headers["cache-control"] == "no-store"
    created = client.post(
        "/v1/admin/catalog/subjects",
        json={
            "slug": f"teste-cache-{scratch}",
            "name": f"Teste Cache {scratch}",
            "category_id": category_id(client, ops),
        },
        headers=ops,
    )
    assert created.status_code == 201, created.text
    again = client.get("/v1/catalog", headers={"If-None-Match": etag})
    assert again.status_code == 200 and again.headers["etag"] != etag
    listed = {s["slug"] for c in again.json()["categories"] for s in c["subjects"]}
    assert f"teste-cache-{scratch}" in listed
    # Desativar no Admin também invalida na hora (nova versão → a disciplina some da leitura).
    sid = created.json()["id"]
    etag2 = again.headers["etag"]
    off = client.put(f"/v1/admin/catalog/subjects/{sid}", json={"is_active": False}, headers=ops)
    assert off.status_code == 200
    third = client.get("/v1/catalog", headers={"If-None-Match": etag2})
    assert third.status_code == 200 and third.headers["etag"] != etag2
    assert f"teste-cache-{scratch}" not in {
        s["slug"] for c in third.json()["categories"] for s in c["subjects"]
    }


# ------------------------------------------------------------------ onboarding do professor


def test_teacher_levels_and_specialties_persist_without_credentialing(
    scratch, client, users, make_token, admin
) -> None:
    uid = users.create("Prof Catálogo")
    h = auth(make_token(uid))
    assert client.post("/v1/me/roles", json={"role": "teacher"}, headers=h).status_code == 201
    body = {
        **TEACHER,
        "subjects": ["matematica", "ingles"],
        "subject_levels": {"matematica": ["medio", "pre-vestibular"], "ingles": ["livre"]},
        "specialty_slugs": ["enem", "toefl", "trigonometria"],
    }
    r = client.put("/v1/me/teacher-profile", json=body, headers=h)
    assert r.status_code == 200, r.text
    out = r.json()
    assert out["subject_levels"] == {"ingles": ["livre"], "matematica": ["medio", "pre-vestibular"]}
    assert out["specialty_slugs"] == ["enem", "toefl", "trigonometria"]
    # Selecionar disciplinas/especialidades NÃO credencia nem publica.
    assert out["verification_status"] == "pending" and out["is_published"] is False
    assert (
        admin.execute(
            "select count(*) as n from private.teacher_verifications where teacher_id = %s", (uid,)
        ).fetchone()["n"]
        == 0
    )
    # Especialidade de disciplina não escolhida e níveis de disciplina ausente: 422.
    # Cliente antigo (sem os campos novos) não apaga níveis nem especialidades; remover uma
    # disciplina leva junto só as especialidades dela.
    legacy = {k: v for k, v in body.items() if k not in ("subject_levels", "specialty_slugs")}
    kept = client.put(
        "/v1/me/teacher-profile", json={**legacy, "subjects": ["matematica"]}, headers=h
    ).json()
    assert kept["subject_levels"] == {"matematica": ["medio", "pre-vestibular"]}
    assert kept["specialty_slugs"] == ["enem", "trigonometria"]
    assert client.put("/v1/me/teacher-profile", json=body, headers=h).status_code == 200
    bad = client.put(
        "/v1/me/teacher-profile", json={**body, "specialty_slugs": ["django"]}, headers=h
    )
    assert bad.status_code == 422 and bad.json()["code"] == "specialty_subject_mismatch"
    bad = client.put(
        "/v1/me/teacher-profile",
        json={**body, "subject_levels": {"fisica": ["medio"]}},
        headers=h,
    )
    assert bad.status_code == 422
    # Smart Match lê os níveis gravados.
    levels = admin.execute(
        "select ts.levels::text[] as levels from public.teacher_subjects ts"
        " join public.subjects s on s.id = ts.subject_id"
        " where ts.teacher_id = %s and s.slug = 'matematica'",
        (uid,),
    ).fetchone()["levels"]
    assert levels == ["medio", "pre-vestibular"]


def test_deactivated_subject_is_kept_for_existing_profiles_and_history(
    scratch, client, people, users, make_token, admin
) -> None:
    """Desativar não apaga cadastros nem aulas: quem já tem continua com ela; ninguém novo escolhe."""
    ops = operator(users, make_token, admin)
    slug = f"teste-hist-{scratch}"
    created = client.post(
        "/v1/admin/catalog/subjects",
        json={
            "slug": slug,
            "name": f"Teste Histórico {scratch}",
            "category_id": category_id(client, ops),
        },
        headers=ops,
    ).json()
    teacher, s1, tokens = people["teacher"], people["s1"], people["tokens"]
    th = auth(tokens[teacher])
    body = {**TEACHER, "subjects": ["matematica", slug]}
    assert client.put("/v1/me/teacher-profile", json=body, headers=th).status_code == 200
    starts = first_slot(client, teacher, tokens[s1])
    r = client.post(
        "/v1/lessons",
        json={
            "teacher_id": str(teacher),
            "subject": slug,
            "starts_at": starts,
            "duration_minutes": 60,
            "idempotency_key": str(uuid.uuid4()),
        },
        headers=auth(tokens[s1]),
    )
    assert r.status_code == 201, r.text

    off = client.put(
        f"/v1/admin/catalog/subjects/{created['id']}", json={"is_active": False}, headers=ops
    )
    assert off.status_code == 200 and off.json()["is_active"] is False
    # Histórico de aulas continua com nome (antes, o RLS escondia a aula inteira).
    listed = client.get("/v1/me/lessons", headers=auth(tokens[s1]))
    assert listed.status_code == 200, listed.text
    lessons = listed.json()
    assert any(lesson["subject"] == slug for lesson in lessons)
    # O professor mantém a disciplina ao salvar de novo; outra pessoa não consegue escolhê-la.
    assert client.put("/v1/me/teacher-profile", json=body, headers=th).status_code == 200
    other = users.create("Outro Prof")
    oh = auth(make_token(other))
    client.post("/v1/me/roles", json={"role": "teacher"}, headers=oh)
    denied = client.put("/v1/me/teacher-profile", json=body, headers=oh)
    assert denied.status_code == 422 and denied.json()["code"] == "unknown_subject"
    # Nada é excluído: a disciplina e a aula continuam no banco.
    assert (
        admin.execute(
            "select count(*) as n from public.lessons l join public.subjects s on s.id = l.subject_id"
            " where s.slug = %s",
            (slug,),
        ).fetchone()["n"]
        == 1
    )


# ------------------------------------------------------------------ sugestões


def test_subject_requests_flow(scratch, client, users, make_token, admin) -> None:
    uid = users.create("Prof Sugestão")
    h = auth(make_token(uid))
    name = f"Teste Libras Avançada {scratch}"
    assert client.post("/v1/catalog/subject-requests", json={"name": "x"}).status_code == 401
    r = client.post(
        "/v1/catalog/subject-requests", json={"name": name, "category": "idiomas"}, headers=h
    )
    assert r.status_code == 201, r.text
    assert r.json()["status"] == "pending"
    dup = client.post("/v1/catalog/subject-requests", json={"name": name}, headers=h)
    assert dup.status_code == 409 and dup.json()["code"] == "subject_request_duplicate"
    exists = client.post("/v1/catalog/subject-requests", json={"name": "matemática"}, headers=h)
    assert exists.status_code == 409 and exists.json()["code"] == "subject_already_exists"
    forged = client.post(
        "/v1/catalog/subject-requests", json={"name": name + "2", "status": "approved"}, headers=h
    )
    assert forged.status_code == 422  # status é do servidor
    mine = client.get("/v1/me/subject-requests", headers=h).json()
    assert [m["name"] for m in mine] == [name]
    # Outra pessoa não vê.
    other = auth(make_token(users.create("Outra pessoa")))
    assert client.get("/v1/me/subject-requests", headers=other).json() == []

    ops = operator(users, make_token, admin)
    pending = client.get(f"/v1/admin/catalog/requests?active=true&q={scratch}", headers=ops).json()
    req = pending["items"][0]
    approved = client.post(
        f"/v1/admin/catalog/requests/{req['id']}/resolve",
        json={"resolution": "approve", "category_id": category_id(client, ops, "idiomas")},
        headers=ops,
    )
    assert approved.status_code == 200, approved.text
    assert approved.json()["status"] == "approved"
    again = client.post(
        f"/v1/admin/catalog/requests/{req['id']}/resolve",
        json={"resolution": "reject"},
        headers=ops,
    )
    assert again.status_code == 409
    found = client.get(f"/v1/catalog/subjects?q={scratch}").json()["items"]
    assert [i["name"] for i in found] == [name]
    # Limpeza: a disciplina aprovada não tem slug teste-…
    admin.execute(
        "update public.subject_requests set resolved_subject_id = null where name = %s", (name,)
    )
    admin.execute("delete from public.subjects where name = %s", (name,))


# ------------------------------------------------------------------ Admin


def test_admin_catalog_permissions_audit_and_guards(
    scratch, client, users, make_token, admin
) -> None:
    support = operator(users, make_token, admin, "support_admin")
    finance = operator(users, make_token, admin, "finance_admin")
    ops = operator(users, make_token, admin)
    assert client.get("/v1/admin/catalog/subjects?q=calculo", headers=support).status_code == 200
    assert client.get("/v1/admin/catalog/subjects", headers=finance).status_code == 403
    stats = client.get("/v1/admin/catalog-stats", headers=support)
    assert stats.status_code == 200, stats.text
    st = stats.json()
    assert st["categories"] >= 20 and st["subjects"] >= 150 and st["specialties"] >= 300
    assert client.get("/v1/admin/catalog-stats", headers=finance).status_code == 403
    denied = client.post(
        "/v1/admin/catalog/categories", json={"name": "Teste Negado"}, headers=support
    )
    assert denied.status_code == 403

    cat = client.post(
        "/v1/admin/catalog/categories",
        json={
            "slug": f"teste-cat-{scratch}",
            "name": f"Teste Categoria {scratch}",
            "sort_order": 999,
        },
        headers=ops,
    )
    assert cat.status_code == 201, cat.text
    sub = client.post(
        "/v1/admin/catalog/subjects",
        json={
            "slug": f"teste-sub-{scratch}",
            "name": f"Teste Disciplina {scratch}",
            "category_id": cat.json()["id"],
            "status": "draft",
        },
        headers=ops,
    )
    assert sub.status_code == 201, sub.text
    sid = sub.json()["id"]
    audit = admin.execute(
        "select action from private.admin_audit_log where resource_id = %s order by created_at",
        (uuid.UUID(sid),),
    ).fetchall()
    assert [a["action"] for a in audit] == ["catalog.subject_create"]

    dup = client.post(
        "/v1/admin/catalog/subjects",
        json={"name": "Matemática", "category_id": cat.json()["id"]},
        headers=ops,
    )
    assert dup.status_code == 409 and dup.json()["code"] == "catalog_duplicate"
    pub = client.put(f"/v1/admin/catalog/subjects/{sid}", json={"status": "published"}, headers=ops)
    assert pub.status_code == 200 and pub.json()["status"] == "published"
    back = client.put(f"/v1/admin/catalog/subjects/{sid}", json={"status": "draft"}, headers=ops)
    assert back.status_code == 409 and back.json()["code"] == "catalog_unpublish_forbidden"
    # Slug é permanente: a edição o ignora.
    renamed = client.put(
        f"/v1/admin/catalog/subjects/{sid}",
        json={"name": f"Teste Renomeada {scratch}", "slug": "outro"},
        headers=ops,
    )
    assert renamed.status_code == 200 and renamed.json()["slug"] == f"teste-sub-{scratch}"

    alias = client.post(
        "/v1/admin/catalog/aliases",
        json={"subject": f"teste-sub-{scratch}", "alias": f"Teste Apelido {scratch}"},
        headers=ops,
    )
    assert alias.status_code == 201, alias.text
    hit = client.get(f"/v1/catalog/subjects?q=teste apelido {scratch}").json()["items"]
    assert [i["slug"] for i in hit] == [f"teste-sub-{scratch}"]
    removed = client.delete(f"/v1/admin/catalog/aliases/{alias.json()['id']}", headers=ops)
    assert removed.status_code == 200
    # Não há exclusão de disciplina/categoria pela API (só desativação).
    assert client.delete(f"/v1/admin/catalog/subjects/{sid}", headers=ops).status_code in (404, 405)
    # E o banco impede apagar disciplina usada em aulas/cadastros (FK RESTRICT).
    with pytest.raises(psycopg.errors.ForeignKeyViolation):
        with admin.transaction():
            admin.execute("delete from public.subjects where slug = 'matematica'")

    levels = client.get("/v1/admin/catalog/levels", headers=ops).json()
    assert {i["code"] for i in levels["items"]} >= {"tecnico", "pos-graduacao"}
    no_new_level = client.post("/v1/admin/catalog/levels", json={"name": "Novo"}, headers=ops)
    assert no_new_level.status_code == 422
