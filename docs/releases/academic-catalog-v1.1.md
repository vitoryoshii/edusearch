# Release — Catálogo Acadêmico V1.1

| Campo | Valor |
| --- | --- |
| **Status** | ✅ **Concluído e operacional em produção** — escopo encerrado |
| Commit aprovado | `401ea4e` (merge em `main`: `7efd6ab`, PR #53) |
| PRs | #51 (base, merge `d7a9bb9`), #52 (V1.1, merge `851acb4`), #53 (ajustes finais, merge `7efd6ab`) |
| Migrations em produção | `20261202090000` → `20261202090500` (aplicadas; não reaplicar) |
| Confirmação em produção | Responsável pelo projeto: migrations aplicadas, dados existentes preservados e funcionamento confirmado |
| Documentação técnica | [docs/academic-catalog.md](../academic-catalog.md) |

## Entregue
- Catálogo real: **21 categorias, 296 disciplinas, 419 especialidades, 70 sinônimos, 8 níveis, 12 objetivos**
  (13 disciplinas originais com id, slug e nome preservados).
- Busca sem acentos por nome, sinônimo, especialidade ou categoria; árvore leve (`include_subjects=false`)
  e carregamento por categoria, paginado.
- Seletor único (`SubjectCombobox` + `SubjectPicker`) no onboarding de professor e aluno, no filtro do
  Marketplace e nas Recomendações (Smart Match); persistência das escolhas em sessionStorage (aprovada),
  limpa ao salvar, sair e trocar de conta.
- Admin "Catálogo Acadêmico": indicadores, cadastro/edição, ativar/desativar/publicar, sinônimos,
  solicitações, auditoria; sem exclusão destrutiva.
- Smart Match lê níveis por disciplina e especialidades do catálogo (explicam e desempatam; elegibilidade inalterada).
- Telas de produção consomem só a API oficial; lista local restrita a desenvolvimento/demonstração (verificado no CI).
- Cache público `public, no-cache` + ETag: alterações do Admin valem na leitura seguinte.

## Migrations
| Migration | Origem | Efeito |
| --- | --- | --- |
| `20261202090000_education_levels_extend` | #51 | enum `education_level`: `tecnico`, `pos-graduacao` |
| `20261202090100_dynamic_academic_catalog` | #51 | tabelas, RLS, funções do Admin, auditoria |
| `20261202090200_academic_catalog_seed` | #51 | carga inicial |
| `20261202090300_smart_match_catalog_specialties` | #52 | `match_candidates` + especialidades (mesmo filtro de elegibilidade) |
| `20261202090400_academic_catalog_search_and_stats` | #52 | `subject_categories.search_key`, `admin_catalog_stats` |
| `20261202090500_academic_catalog_seed_v1_1` | #52 | catálogo V1.1; move só disciplinas reorganizadas; desativa `ciencias-exatas` vazia |

Todas aditivas: nenhuma apaga, trunca ou remove dados; nenhuma escreve em `teacher_subjects`,
`teacher_specialties`, `lessons`, pagamentos ou credenciamentos.

## Evidências de teste (CI)
| Execução | Resultado |
| --- | --- |
| PR #52 (`61a0a4e`) | 10/10 checks; banco 274 aprovados; Security Advisor 0 ERROR/WARN |
| PR #53 (`401ea4e`) | 10/10 checks; banco 274 aprovados (+ 274 após recriar do zero); Security Advisor 0 ERROR/WARN (34 INFO pré-existentes); Frontend CI com todos os E2E |
| `main` pós-merge (`7efd6ab`, run 46544988000) | Backend CI verde nos 5 jobs; banco 274 + 274; Security Advisor 0 ERROR/WARN |
| Previews | Cloudflare Pages (PWA e website) publicados com `401ea4e` e respondendo 200; bundle sem a lista local; Vercel (API) com build bem-sucedido (preview protegido por autenticação) |

O job "Jornada completa e capturas de tela" é disparado manualmente e aparece como `skipping` nas PRs.

## Atualização do banco com dados existentes
**Confirmada em produção pelo responsável pelo projeto, sem teste automatizado específico de upgrade.**
O CI valida a instalação do zero (todas as migrations em sequência, banco descartável). O caminho de
atualização de um banco com dados foi analisado estaticamente (escopo das escritas listado acima) e
confirmado operacionalmente em produção. Se novas migrations de dados forem criadas para o catálogo,
considerar um teste de banco que monte o estado anterior com dados e reaplique a migration.

## Decisões arquiteturais
1. **`subjects` adaptada, não recriada**: id `smallint` mantido (referenciado por aulas, Pix e perfis);
   `public_id` UUID para API, Admin e auditoria. Tabelas novas usam UUID.
2. **`teacher_subjects.levels` é a relação de níveis por disciplina** — sem tabela redundante.
3. **Slug e `public_id` imutáveis; publicado não volta a rascunho; sem exclusão destrutiva** (só sinônimos).
4. **RLS**: anon lê só ativo+publicado; autenticado também publicado desativado (histórico de aulas não some).
5. **Escrita só por funções `private.admin_catalog_*`** (`catalog.read` / `catalog.manage`), auditadas.
6. **Migrations aplicadas nunca são editadas**: as mudanças da V1.1 sobre a #51 vieram em migrations novas.
7. **Seed gerado por script** (`apps/api/scripts/catalog_seed.py`) com verificação de duplicidades e metas no CI.
8. **Busca normalizada** em Python e no banco (`unaccent`), sem expor funções privadas à leitura pública.
9. **Cache por ETag de versão** em vez de purga de CDN; sessionStorage só com slugs do catálogo.
10. **Selecionar disciplina não credencia** — publicação e elegibilidade continuam no Trust Engine.

## Correções registradas durante o desenvolvimento
- Professor salvo sem `subject_levels`/`specialty_slugs` perdia níveis e especialidades (clientes antigos) — corrigido.
- FKs de `subject_requests` sem índice — índices adicionados.
- Desativar disciplina escondia aulas antigas (RLS) — política de leitura ajustada.
- Edição de migrations já mergeadas — revertida e movida para migrations novas.
- Limpeza de rascunho antes de a sessão carregar apagava o rascunho da própria conta — corrigido.
- Admin sem viewport/estilos do design system/tema escuro — corrigido.

## Pendências fora deste escopo
Nenhuma para a V1.1. Melhorias futuras exigem novo escopo.
