# Catálogo Acadêmico V1

> **Status: V1.1 concluída e operacional em produção** (commit `401ea4e`, merge `7efd6ab`).
> Migrations `20261202090000`–`20261202090500` aplicadas em produção — não reaplicar. A atualização do
> banco com dados existentes foi confirmada em produção pelo responsável pelo projeto, sem teste
> automatizado específico de upgrade. Registro completo, evidências e decisões:
> [releases/academic-catalog-v1.1.md](releases/academic-catalog-v1.1.md).

Catálogo centralizado de **categorias, disciplinas, sinônimos, especialidades, níveis de ensino e
objetivos**, administrável no Admin sem novo deploy. Substitui as listas estáticas do onboarding e
do filtro do Marketplace. Nenhum serviço pago novo: Postgres (Supabase), API FastAPI e cache HTTP.

## Números do catálogo inicial (seed real, sem preenchimento artificial)

| Item | Quantidade |
| --- | --- |
| Categorias | 21 |
| Disciplinas | 296 (as 13 originais preservadas com o mesmo id, slug e nome) |
| Especialidades | 419 (gerais e vinculadas a disciplinas) |
| Sinônimos | 70 |
| Níveis de ensino | 8 (inclui **Ensino técnico** e **Pós-graduação**) |
| Objetivos de aprendizagem | 12 |

Cobertura: educação básica; matemática e estatística; física, química e ciências da Terra;
engenharias; arquitetura e urbanismo; tecnologia; idiomas; música; artes e design; comunicação;
negócios e finanças; direito; saúde; ciências humanas; educação e docência; ciências agrárias e
ambientais; cursos técnicos; concursos; preparação profissional; esportes; habilidades e lazer.

Fonte: `apps/api/scripts/catalog_seed.py` → gera `supabase/migrations/20261202090500_academic_catalog_seed_v1_1.sql`
(idempotente, `on conflict do nothing`). A carga inicial `20261202090200` (já em main) não é editada:
a V1.1 adiciona o que falta, move só as disciplinas das categorias reorganizadas e desativa
`ciencias-exatas` (dividida em duas) quando vazia. O CI exige que a migration esteja em dia com os dados, as
metas (20+/150+/300+) e a ausência de duplicidades (nomes, slugs, chaves sem acento, sinônimos que
colidem com nomes).

## Schema

Migrations (nenhuma migration já aplicada é editada):
`20261202090000` (enum: `tecnico`, `pos-graduacao`), `20261202090100` (catálogo), `20261202090200`
(carga inicial) — em main pela PR #51; `20261202090300` (Smart Match lê especialidades),
`20261202090400` (busca por categoria + indicadores do Admin), `20261202090500` (catálogo V1.1).

| Tabela | Chave | Observações |
| --- | --- | --- |
| `subject_categories` | uuid | slug único e imutável, nome único, `status` (draft/published), `is_active`, ordem |
| `subjects` (adaptada) | smallint (`public_id` uuid) | id original mantido: aulas, Pix e perfis continuam apontando para ele. Ganha categoria, status, ordem, descrição e `search_key` |
| `subject_aliases` | uuid | sinônimos; `alias_key` (sem acento) único |
| `specialties` | uuid | geral (`subject_id` nulo) ou de uma disciplina; único por (disciplina, nome) |
| `education_levels` | uuid | metadados (nome, ordem, ativo) do enum `education_level` |
| `learning_goals` | uuid | objetivos sugeridos ao aluno |
| `teacher_subjects.levels` | — | já existia: **é** a relação "níveis por disciplina do professor" (sem tabela redundante) |
| `teacher_specialties` | (professor, especialidade) | especialidades declaradas; não credenciam |
| `subject_requests` | uuid | sugestões; limite de 10 pendentes por pessoa; não aceita nome já existente |
| `catalog_meta` | — | versão do catálogo (ETag) incrementada por gatilho a cada alteração |

Regras no banco: slug e `public_id` imutáveis; publicado não volta a rascunho (desative); só
sinônimos podem ser excluídos; disciplinas/categorias/especialidades em uso são protegidas por FK
`RESTRICT`. Busca sem acentos com `unaccent` (schema `extensions`).

### RLS
- **anon**: só registros **ativos e publicados**.
- **authenticated**: disciplinas/especialidades **publicadas**, inclusive desativadas — o histórico
  de aulas e os perfis continuam com nome (antes, desativar uma disciplina escondia a aula).
- Escrita só pelas funções `private.admin_catalog_*` (`security definer`, papel da API), com
  permissão `catalog.read` (operações e suporte) ou `catalog.manage` (operações; `super_admin`
  tem todas) e auditoria em `private.admin_audit_log` (`catalog.subject_create`, `…_update`,
  `catalog.alias_delete`, `catalog.request_approve|duplicate|reject`).

## API

Leitura pública (sem login; `Cache-Control: public, no-cache` + `ETag` = versão do catálogo: navegador e CDN guardam, mas revalidam sempre — 304 quando nada mudou):

| Método | Rota | Uso |
| --- | --- | --- |
| GET | `/v1/catalog?include_subjects=false` | categorias com contagem, níveis e objetivos (leve, mesmo com milhares de disciplinas) |
| GET | `/v1/catalog/subjects?q=&category=&limit=&offset=` | busca paginada sem acentos por **nome, sinônimo, especialidade ou categoria**; devolve `matched_alias`/`matched_specialty` |
| GET | `/v1/catalog/specialties?subjects=a,b&general=true` | especialidades das disciplinas + gerais |
| POST | `/v1/catalog/subject-requests` | sugerir disciplina (login) — 409 se já existe, 429 acima do limite |
| GET | `/v1/me/subject-requests` | minhas sugestões |
| GET | `/v1/subjects` | compatibilidade (lista simples de disciplinas ativas) |

Perfil do professor (`PUT /v1/me/teacher-profile`) aceita, além do contrato anterior:
`subject_levels` (`{slug: [nível]}`, só de disciplinas escolhidas) e `specialty_slugs`.
**Clientes antigos** que não enviam esses campos não apagam níveis nem especialidades salvos.
Disciplinas desativadas que a pessoa já tinha continuam aceitas ao salvar; ninguém novo as escolhe.

Admin (`/v1/admin`): `GET catalog-stats`; `GET catalog/{kind}`; `POST catalog/{kind}`;
`PUT catalog/{kind}/{id}` (parcial; slug ignorado); `DELETE catalog/aliases/{id}`;
`POST catalog/requests/{id}/resolve` (`approve` com categoria, `duplicate` vira sinônimo, `reject`).
`kind` ∈ categories, subjects, specialties, aliases, levels, goals (+ requests na leitura).

## Integrações

- **Onboarding**: seletor único (`SubjectPicker` + `SubjectCombobox`) para aluno e professor —
  escolhidas no topo com contador, autocomplete acessível (combobox ARIA, teclado), categorias
  recolhidas e carregadas sob demanda (24 por página), níveis e especialidades por disciplina,
  sugestão de disciplina, persistência automática das escolhas (sessionStorage, só slugs, por
  conta; apagada ao salvar, ao sair e ao trocar de conta), CTA "Continuar" fixo.
- **Marketplace** e **Recomendações (Smart Match)**: o campo de disciplina usa o mesmo autocomplete.
- **Fonte do catálogo**: toda tela de produção consome a API oficial (inclusive o cadastro em modo
  prévia). A lista local `src/lib/catalog.ts` só é usada em desenvolvimento/demonstração sem API.
- **Smart Match**: lê os níveis por disciplina (`teacher_subjects.levels`) para a nota de
  disciplina e as especialidades do catálogo para explicar/desempatar pelo objetivo do aluno
  (ex.: objetivo "Preparação para o ENEM" ↔ especialidade "ENEM"). Elegibilidade inalterada.
- **Trust Engine**: escolher disciplinas ou especialidades **não** credencia nem publica; a
  verificação e a publicação continuam exigindo as evidências do Trust Engine.
- **Reservas e histórico**: ids de disciplina inalterados; desativar não afeta aulas existentes.

## Processo administrativo

1. **Catálogo Acadêmico** no Admin: indicadores reais, abas (disciplinas, categorias,
   especialidades, sinônimos, solicitações, níveis, objetivos), busca sem acentos, filtro de
   status e paginação.
2. **Novo**: cria publicado ou como rascunho (invisível para usuários). Slug opcional e permanente.
3. **Editar**: nome, descrição, categoria, ordem. Para ocultar, **Desativar** (nunca excluir).
4. **Solicitações**: aprovar (cria a disciplina na categoria escolhida), marcar como duplicada
   (vira sinônimo da existente) ou recusar — com nota no histórico.
5. Publicar, editar ou desativar muda a versão do catálogo: a próxima leitura de qualquer tela já
   recebe o catálogo novo (revalidação por ETag). Telas abertas atualizam em até 1 min (cache do app).
