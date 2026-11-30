"""Vigência dos documentos jurídicos: correspondência e migration preparada (sem banco)."""

import importlib.util
import sys
from pathlib import Path

import pytest

SCRIPT = Path(__file__).resolve().parents[1] / "scripts" / "legal_promotion.py"
_spec = importlib.util.spec_from_file_location("legal_promotion", SCRIPT)
assert _spec and _spec.loader
lp = importlib.util.module_from_spec(_spec)
sys.modules["legal_promotion"] = lp  # @dataclass resolve o módulo por nome
_spec.loader.exec_module(lp)


@pytest.fixture(scope="module")
def docs():
    return lp.load_docs()


def test_published_documents_match_supabase_versions(docs) -> None:
    seed = lp.SEED_MIGRATION.read_text(encoding="utf-8")
    assert lp.verify(docs, seed) == []
    assert set(lp.seeded_versions(seed)) == set(lp.EXPECTED)


def test_prepared_migration_is_in_sync_with_the_published_texts(docs) -> None:
    # Qualquer mudança no texto exige regenerar a migration preparada (python ... pending).
    assert lp.PENDING.read_text(encoding="utf-8") == lp.render(docs)
    assert lp.PENDING.parent.name == "pending"  # fora de supabase/migrations: nunca aplicada


def test_prepared_migration_never_promotes_by_itself() -> None:
    migrations = lp.REPO / "supabase" / "migrations"
    for path in migrations.glob("*.sql"):
        sql = path.read_text(encoding="utf-8")
        assert "set status = 'current'" not in sql.replace("\n", " ").lower(), path.name


def test_hash_ignores_front_matter_and_line_endings() -> None:
    lf = "---\ntitle: X\nstatus: final\neffective:\n---\n\n## 1. Texto\n\nCláusula.\n"
    promoted = lf.replace("status: final\neffective:", "status: vigente\neffective: 2026-12-15")
    crlf = "﻿" + lf.replace("\n", "\r\n")
    assert lp.body_sha256(lf) == lp.body_sha256(promoted) == lp.body_sha256(crlf)
    assert lp.body_sha256(lf) != lp.body_sha256(lf.replace("Cláusula", "Clausula"))


def test_render_refuses_until_texts_are_vigente_with_the_same_date(docs) -> None:
    # Hoje: redação final, sem vigência → a migration final não é gerada.
    assert lp.ready_for(docs, "2026-12-15")
    assert lp.main(["render", "--effective", "2026-12-15"]) == 1
    ready = {
        k: lp.Doc(k, {**d.meta, "status": "vigente", "effective": "2026-12-15"}, d.sha256)
        for k, d in docs.items()
    }
    assert lp.ready_for(ready, "2026-12-15") == []
    assert lp.ready_for(ready, "2026-12-16")


def test_rendered_migration_is_complete(docs) -> None:
    sql = lp.render(docs, "2026-12-15")
    assert lp.EFFECTIVE_TOKEN not in sql
    assert "'2026-12-15 00:00:00 America/Sao_Paulo'" in sql
    for name, d in docs.items():
        assert f"('{name}', '{d.sha256}')" in sql
    assert "legal_promotion_incomplete" in sql and "delete" not in sql.lower()


def test_verify_flags_divergences(docs) -> None:
    seed = lp.SEED_MIGRATION.read_text(encoding="utf-8")
    bumped = dict(docs)
    d = docs["termos-de-uso"]
    bumped["termos-de-uso"] = lp.Doc(d.document, {**d.meta, "version": "1.1"}, d.sha256)
    assert any("termos-de-uso" in p for p in lp.verify(bumped, seed))
    wrong_seed = seed.replace(
        "('termos-do-professor',      '1.0', 'teacher'", "('termos-do-professor',      '1.0', 'all'"
    )
    assert any("termos-do-professor" in p for p in lp.verify(docs, wrong_seed))
