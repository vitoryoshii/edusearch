"""Vigência dos documentos jurídicos: conferência e migration de promoção (sem aplicar nada).

Uso (na raiz de apps/api):

    python scripts/legal_promotion.py verify
        Confere a correspondência entre os documentos publicados (docs/legal/*.md) e as versões
        registradas no Supabase pelas migrations (documento, versão, público e tipo de aceite) e
        imprime o hash SHA-256 de cada texto. Sai com código 1 se algo divergir.

    python scripts/legal_promotion.py pending
        Regrava supabase/pending/legal_v1_0_current.sql (a migration PREPARADA, com os hashes atuais
        e a data de vigência como marcador). O CI exige que o arquivo esteja em dia com os textos.

    python scripts/legal_promotion.py render --effective AAAA-MM-DD
        Imprime a migration final, com a data de vigência. RECUSA enquanto os documentos não
        estiverem com ``status: vigente`` e ``effective`` igual à data. Salvar a saída em
        supabase/migrations/ e aplicá-la SÓ com a autorização jurídica registrada
        (docs/legal/checklist-publicacao.md). Este script nunca conecta a um banco.

Hash: SHA-256 do CORPO do documento (texto após o front matter), em UTF-8, com quebras de linha
normalizadas para LF e sem BOM. O front matter fica de fora porque muda na própria promoção
(``status`` e ``effective``); o texto jurídico, não.
"""

from __future__ import annotations

import argparse
import hashlib
import re
import sys
from dataclasses import dataclass
from datetime import date
from pathlib import Path

REPO = Path(__file__).resolve().parents[3]
DOCS_DIR = REPO / "docs" / "legal"
SEED_MIGRATION = REPO / "supabase" / "migrations" / "20261129130000_legal_acceptance.sql"
PENDING = REPO / "supabase" / "pending" / "legal_v1_0_current.sql"
VERSION = "1.0"
EFFECTIVE_TOKEN = "__EFFECTIVE_DATE__"  # noqa: S105 — marcador de data, não é segredo

# Público e tipo de aceite esperados (docs/legal/checklist-publicacao.md, tabela "Situação").
EXPECTED: dict[str, tuple[str, str]] = {
    "termos-de-uso": ("all", "accept"),
    "politica-de-privacidade": ("all", "acknowledge"),
    "politica-de-cookies": ("all", "informative"),
    "termos-do-professor": ("teacher", "accept"),
    "cancelamento-reembolso": ("student", "accept"),
    "protecao-de-aula": ("all", "accept"),
    "diretrizes-da-comunidade": ("all", "accept"),
}


@dataclass(frozen=True)
class Doc:
    document: str
    meta: dict[str, str]
    sha256: str


def normalize(text: str) -> str:
    return text.removeprefix("﻿").replace("\r\n", "\n").replace("\r", "\n")


def split_front_matter(text: str) -> tuple[dict[str, str], str]:
    text = normalize(text)
    m = re.match(r"^---\n(.*?)\n---\n", text, re.DOTALL)
    if not m:
        raise ValueError("front matter ausente")
    meta: dict[str, str] = {}
    for line in m.group(1).split("\n"):
        if ":" in line:
            key, _, value = line.partition(":")
            meta[key.strip()] = value.strip()
    return meta, text[m.end() :]


def body_sha256(text: str) -> str:
    return hashlib.sha256(split_front_matter(text)[1].encode("utf-8")).hexdigest()


def load_docs(docs_dir: Path = DOCS_DIR) -> dict[str, Doc]:
    out = {}
    for name in EXPECTED:
        text = (docs_dir / f"{name}.md").read_text(encoding="utf-8")
        meta, _ = split_front_matter(text)
        out[name] = Doc(name, meta, body_sha256(text))
    return out


def seeded_versions(sql: str) -> dict[str, tuple[str, str, str]]:
    """(versão, público, tipo) de cada documento, lidos do INSERT da migration de versionamento."""
    rows = re.findall(
        r"\(\s*'([a-z-]+)'\s*,\s*'([0-9.]+)'\s*,\s*'(all|student|teacher)'\s*,"
        r"\s*'(accept|acknowledge|informative)'",
        sql,
    )
    return {doc: (ver, aud, kind) for doc, ver, aud, kind in rows}


def verify(docs: dict[str, Doc], seed_sql: str) -> list[str]:
    """Divergências entre documentos publicados e versões registradas (lista vazia = ok)."""
    problems = []
    seeded = seeded_versions(seed_sql)
    for name, (audience, kind) in EXPECTED.items():
        doc = docs.get(name)
        if doc is None:
            problems.append(f"{name}: arquivo ausente em docs/legal")
            continue
        if doc.meta.get("slug") != name:
            problems.append(f"{name}: slug do front matter é {doc.meta.get('slug')!r}")
        if doc.meta.get("version") != VERSION:
            problems.append(f"{name}: versão publicada {doc.meta.get('version')!r} ≠ {VERSION}")
        if doc.meta.get("status") not in ("final", "vigente"):
            problems.append(f"{name}: status {doc.meta.get('status')!r} (esperado final/vigente)")
        if seeded.get(name) != (VERSION, audience, kind):
            problems.append(
                f"{name}: versão no Supabase {seeded.get(name)!r} ≠ {(VERSION, audience, kind)!r}"
            )
    extra = set(seeded) - set(EXPECTED)
    if extra:
        problems.append(f"versões sem documento publicado: {sorted(extra)}")
    return problems


def render(docs: dict[str, Doc], effective: str = EFFECTIVE_TOKEN) -> str:
    """Migration de promoção da 1.0 a vigente. ``effective`` = AAAA-MM-DD ou o marcador."""
    if effective != EFFECTIVE_TOKEN and not re.fullmatch(r"\d{4}-\d{2}-\d{2}", effective):
        raise ValueError("data de vigência inválida (AAAA-MM-DD)")
    if any(not re.fullmatch(r"[0-9a-f]{64}", docs[n].sha256) for n in EXPECTED):
        raise ValueError("hash inválido")
    values = ",\n      ".join(f"('{name}', '{docs[name].sha256}')" for name in sorted(EXPECTED))
    names = ", ".join(f"'{n}'" for n in sorted(EXPECTED))
    # Arquivo gerado para revisão humana; só constantes (nomes fixos, hex e data validados).
    return f"""-- EduSearch — PROMOÇÃO da versão {VERSION} dos documentos jurídicos a VIGENTE.
--
-- GERADO por apps/api/scripts/legal_promotion.py. Não edite à mão: regenere.
-- Só aplicar com a autorização jurídica registrada em docs/legal/checklist-publicacao.md, depois
-- de publicar o website com os documentos em `status: vigente` e `effective: {effective}`.
--
-- * content_sha256 = SHA-256 do corpo de docs/legal/<documento>.md (UTF-8, LF, sem front matter).
-- * effective_at = 00:00 de {effective} em America/Sao_Paulo.
-- * Uma versão vigente anterior (se houver) passa a 'superseded'; nada é apagado. Aceites
--   anteriores são preservados; reaceite conforme requires_reacceptance de cada versão.
-- * Tudo ou nada: se alguma das 7 versões não estiver 'candidate', nada muda.

do $promote$
declare
  v_effective constant timestamptz := '{effective} 00:00:00 America/Sao_Paulo';
  v_count integer;
begin
  update public.legal_document_versions
     set status = 'superseded'
   where status = 'current'
     and version <> '{VERSION}'
     and document in ({names});

  update public.legal_document_versions as v
     set status = 'current', content_sha256 = h.sha256, effective_at = v_effective
    from (values
      {values}
    ) as h(document, sha256)
   where v.document = h.document and v.version = '{VERSION}' and v.status = 'candidate';
  get diagnostics v_count = row_count;
  if v_count <> {len(EXPECTED)} then
    raise exception 'legal_promotion_incomplete'
      using detail = format('%s de {len(EXPECTED)} versões {VERSION} promovidas.', v_count);
  end if;
end;
$promote$;
"""


def ready_for(docs: dict[str, Doc], effective: str) -> list[str]:
    """Pré-requisitos dos textos publicados para a data de vigência informada."""
    problems = []
    for name, doc in docs.items():
        if doc.meta.get("status") != "vigente":
            problems.append(f"{name}: status {doc.meta.get('status')!r} (precisa ser vigente)")
        if doc.meta.get("effective") != effective:
            problems.append(f"{name}: effective {doc.meta.get('effective')!r} ≠ {effective}")
    return problems


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__.split("\n", 1)[0])
    sub = parser.add_subparsers(dest="cmd", required=True)
    sub.add_parser("verify")
    sub.add_parser("pending")
    r = sub.add_parser("render")
    r.add_argument("--effective", required=True, type=date.fromisoformat)
    args = parser.parse_args(argv)
    for stream in (sys.stdout, sys.stderr):
        if hasattr(stream, "reconfigure"):  # console do Windows (cp1252) → UTF-8
            stream.reconfigure(encoding="utf-8")

    docs = load_docs()
    problems = verify(docs, SEED_MIGRATION.read_text(encoding="utf-8"))
    if args.cmd == "verify":
        for name in EXPECTED:
            d = docs[name]
            print(f"{name:26} {d.meta.get('version'):5} {d.meta.get('status'):8} {d.sha256}")
    if problems:
        print("\n".join(f"✗ {p}" for p in problems), file=sys.stderr)
        return 1
    if args.cmd == "verify":
        print("✓ documentos publicados correspondem às versões registradas no Supabase")
    elif args.cmd == "pending":
        PENDING.parent.mkdir(parents=True, exist_ok=True)
        PENDING.write_text(render(docs), encoding="utf-8", newline="\n")
        print(f"✓ {PENDING.relative_to(REPO)} atualizado")
    else:
        effective = args.effective.isoformat()
        blockers = ready_for(docs, effective)
        if blockers:
            print("\n".join(f"✗ {p}" for p in blockers), file=sys.stderr)
            return 1
        sys.stdout.write(render(docs, effective))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
