"""Catálogo Acadêmico sem banco: normalização, seed, migration gerada e contratos."""

import importlib.util
import sys
from pathlib import Path

import pytest
from pydantic import ValidationError

from app.catalog import catalog_key, catalog_slug, like_pattern
from app.schemas.catalog import AdminCatalogSaveIn, SubjectRequestIn
from app.schemas.onboarding import TeacherProfileIn
from tests.test_onboarding_api import TEACHER

_SCRIPT = Path(__file__).resolve().parents[1] / "scripts" / "catalog_seed.py"
_spec = importlib.util.spec_from_file_location("catalog_seed", _SCRIPT)
assert _spec and _spec.loader
seed = importlib.util.module_from_spec(_spec)
sys.modules["catalog_seed"] = seed
_spec.loader.exec_module(seed)


def test_key_and_slug_match_the_database_normalization() -> None:
    assert catalog_key("  Matemática   Básica ") == "matematica basica"
    assert catalog_key("AÇÃO ÊXITO ü") == "acao exito u"
    assert catalog_slug("Física Moderna") == "fisica-moderna"
    assert catalog_slug("C++") == "c"  # por isso o seed usa slug explícito ("cpp")
    assert like_pattern("100%_x\\") == "%100\\%\\_x\\\\%"


def test_seed_has_no_duplicates_and_is_large_enough() -> None:
    assert seed.problems() == []
    subjects = seed.subjects()
    # Metas do Catálogo V1: 20+ categorias, 150+ disciplinas e 300+ especialidades reais.
    assert len(seed.CATEGORIES) >= 20
    assert len(subjects) >= 150
    assert len(seed.SPECIALTIES) >= 300
    # Cobertura pedida: fundamental/médio, superior, técnico, idiomas, tecnologia, artes,
    # negócios, saúde, engenharia e preparação profissional.
    cats = {c[0] for c in seed.CATEGORIES}
    assert {
        "educacao-basica",
        "matematica-e-estatistica",
        "fisica-quimica-e-terra",
        "direito",
        "ciencias-agrarias-e-ambientais",
        "cursos-tecnicos",
        "idiomas",
        "tecnologia",
        "artes-e-design",
        "negocios-e-financas",
        "saude",
        "engenharias",
        "preparacao-profissional",
    } <= cats
    assert {code for code, _ in seed.LEVELS} == {
        "fundamental",
        "medio",
        "tecnico",
        "pre-vestibular",
        "graduacao",
        "pos-graduacao",
        "concursos",
        "livre",
    }


def test_seed_migration_is_in_sync_with_the_data() -> None:
    assert seed.OUTPUT.read_text(encoding="utf-8") == seed.render()
    sql = seed.render()
    assert "on conflict (slug) do nothing" in sql and "delete" not in sql.lower()


def test_legacy_subjects_keep_slug_and_name() -> None:
    by_slug = {slug: name for slug, name, *_ in seed.subjects()}
    for slug, name in seed.LEGACY.items():
        assert by_slug[slug] == name


def test_teacher_levels_must_belong_to_selected_subjects() -> None:
    ok = TeacherProfileIn(
        **TEACHER,
        subject_levels={"matematica": ["medio", "tecnico"]},
        specialty_slugs=["enem"],
    )
    assert ok.subject_levels == {"matematica": ["medio", "tecnico"]}
    with pytest.raises(ValidationError):
        TeacherProfileIn(**TEACHER, subject_levels={"fisica": ["medio"]})
    with pytest.raises(ValidationError):
        TeacherProfileIn(**TEACHER, subject_levels={"matematica": ["medio", "medio"]})
    with pytest.raises(ValidationError):
        TeacherProfileIn(**TEACHER, subject_levels={"matematica": ["mestrado"]})
    with pytest.raises(ValidationError):
        TeacherProfileIn(**TEACHER, specialty_slugs=["Não É Slug"])


def test_request_and_admin_inputs_are_strict() -> None:
    assert SubjectRequestIn(name="  Libras avançada ").name == "Libras avançada"
    for bad in ({"name": "---"}, {"name": "x"}, {"name": "Ok", "status": "approved"}):
        with pytest.raises(ValidationError):
            SubjectRequestIn(**bad)
    with pytest.raises(ValidationError):
        AdminCatalogSaveIn(slug="Com Espaço")
    with pytest.raises(ValidationError):
        AdminCatalogSaveIn(name="Ok", id="forjado")
