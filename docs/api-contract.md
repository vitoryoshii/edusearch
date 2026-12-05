# Contrato da API EduSearch

Contrato oficial entre o frontend (`apps/web`) e a API FastAPI (`apps/api`). Quando houver divergência com [frontend/api-integration.md](frontend/api-integration.md), **este documento prevalece**. O esquema OpenAPI gerado fica em `/openapi.json` e a documentação interativa em `/docs`.

| Status | Significado |
| ------ | ----------- |
| **Implementado** | Existe na API, com testes |
| **Planejado** | Contrato proposto para revisão. Não implementado e não integrado no frontend |

## Convenções

- **Versão no caminho:** `/v1/...`. Mudança incompatível = nova versão. `/health` fica fora do versionamento.
- **JSON** em UTF-8, campos em `snake_case`.
- **Datas:** ISO 8601 com fuso (UTC), ex.: `2026-11-19T12:00:00Z`.
- **Dinheiro:** centavos inteiros (BRL), campos `*_cents`.
- **Identificadores:** UUID (usuários) e `slug` (disciplinas).
- **Campos desconhecidos no corpo são recusados (422).** Isso impede enviar `id`, `status`, `roles` etc. por engano ou de propósito.
- **Cache:** respostas de `/v1/*` vêm com `Cache-Control: no-store`.

## Autenticação

```
Authorization: Bearer <access_token do Supabase Auth>
```

- O token é o **access token da sessão do Supabase** (`session.access_token`). **Nunca** o ID token do Google.
- A API valida a assinatura com o JWKS do projeto (`/auth/v1/.well-known/jwks.json`, ES256), além de `iss = https://<ref>.supabase.co/auth/v1`, `aud = authenticated`, `exp`/`iat`, `sub` (UUID) e `role = authenticated`. `HS256` e `none` são recusados. O JWKS fica em cache por até 10 min.
- A identidade é **sempre** o `sub` do token. A API ignora ids enviados em query, corpo ou cabeçalhos.
- Papéis e privilégios vêm do banco (`account_roles`), **nunca** de `user_metadata`/`app_metadata` do token.
- Usuários anônimos (`is_anonymous = true`) recebem 403.
- No banco, cada requisição roda como `authenticated` com as claims do token, então o RLS também protege a API.

## Erros

Todo erro segue o mesmo formato. `detail` é texto em português para exibir ao usuário (o `apiRequest` do frontend já usa esse campo), e `code` é estável para decisões no código.

```json
{ "detail": "Sua sessão expirou. Entre novamente.", "code": "token_expired" }
```

Erros de validação (422) acrescentam `errors` e **não** ecoam o valor enviado:

```json
{
  "detail": "Dados inválidos.",
  "code": "validation_error",
  "errors": [{ "loc": ["body", "status"], "msg": "Extra inputs are not permitted", "type": "extra_forbidden" }]
}
```

| HTTP | `code` | Quando |
| ---- | ------ | ------ |
| 401 | `not_authenticated` | Sem cabeçalho `Authorization` (`WWW-Authenticate: Bearer`) |
| 401 | `invalid_token` | Cabeçalho malformado, assinatura inválida, emissor/público errado, `kid` desconhecido, claims ausentes |
| 401 | `token_expired` | `exp` vencido (o front renova a sessão ou leva ao login) |
| 403 | `forbidden` | Recurso de outro usuário |
| 403 | `role_required` | O papel persistido não permite a ação |
| 403 | `anonymous_not_allowed` | Sessão anônima |
| 403 | `account_suspended` | Conta suspensa pelo servidor |
| 404 | `profile_not_found` | Token válido, mas a conta não tem perfil (ex.: conta removida) |
| 404 | `not_found` | Rota inexistente |
| 422 | `validation_error` | Corpo inválido ou com campos não permitidos |
| 422 | `avatar_host_not_allowed` | Foto fora dos hosts permitidos |
| 500 | `internal_error` | Erro inesperado (sem detalhes internos na resposta) |
| 503 | `auth_unavailable` | JWKS indisponível (`Retry-After`) |
| 503 | `auth_not_configured` | `API_SUPABASE_URL` ausente no servidor |
| 503 | `database_unavailable` | Banco fora do ar, pool esgotado ou tempo limite (`Retry-After`) |

## CORS

As origens são exatas e configuradas em `API_CORS_ORIGINS`: local `http://localhost:5173`, `:5174` e `:5190`; produção `https://app.edusearch.com.br` (somente após aprovação). Curingas não são aceitos. A API libera os métodos `GET`, `PUT` e `OPTIONS` e os cabeçalhos `Authorization` e `Content-Type`, sem cookies (`allow_credentials = false`).

---

## Implementado

### `GET /health`

Público. Não consulta o banco nem expõe configuração.

```json
200 { "status": "ok", "service": "edusearch-api", "version": "0.3.0" }
```

### `GET /v1/me`

Perfil do usuário autenticado, com **somente** os dados dele.

```json
200 {
  "id": "6f1c…-uuid",
  "email": "pessoa@example.com",
  "display_name": "Pessoa Fictícia",
  "avatar_url": "https://lh3.googleusercontent.com/a/…",
  "status": "onboarding",
  "roles": ["student"],
  "created_at": "2026-11-19T12:00:00Z",
  "updated_at": "2026-11-19T12:00:00Z"
}
```

| Campo | Tipo | Origem |
| ----- | ---- | ------ |
| `id` | UUID | `profiles.id` (= `auth.users.id` = `sub`) |
| `email` | string \| null | Claim `email` do token verificado (não fica em `profiles`) |
| `display_name` | string (1–80) | `profiles` |
| `avatar_url` | string \| null | `profiles` (https) |
| `status` | `onboarding` \| `active` \| `suspended` | `profiles.status`, definido pelo servidor |
| `roles` | `("student" \| "teacher")[]` | `account_roles`, definidos pelo servidor (vazio no primeiro acesso) |
| `created_at`, `updated_at` | ISO 8601 | `profiles` |

Erros: 401, 403 (`anonymous_not_allowed`), 404 `profile_not_found`, 503.

**Uso no frontend (futuro):** substituir a preferência local de papel (`localStorage['edusearch-account-role:<id>']`): `roles = []` leva às boas-vindas.

### `PUT /v1/me/profile`

Atualiza os campos de apresentação do próprio perfil. É substituição completa desses dois campos: `avatar_url` omitido ou `null` remove a foto.

```json
{ "display_name": "Novo Nome", "avatar_url": "https://lh3.googleusercontent.com/a/…" }
```

| Campo | Regra |
| ----- | ----- |
| `display_name` | Obrigatório. Espaços nas pontas são removidos e espaços repetidos viram um só. Após a limpeza, 1–80 caracteres, sem caracteres de controle ou de direção (ex.: U+202E) |
| `avatar_url` | Opcional/null. `https`, até 2048 caracteres, sem espaços, credenciais ou porta diferente de 443. Host de `*.googleusercontent.com` ou do Storage do projeto (`API_AVATAR_ALLOWED_HOST_SUFFIXES`); fora disso, 422 `avatar_host_not_allowed` |
| Qualquer outro campo | **422** (`id`, `user_id`, `email`, `status`, `role`, `roles`, `verification_status`, `is_published`, `created_at`, `app_metadata` etc.) |

Resposta: `200` com o mesmo corpo de `GET /v1/me`, já atualizado. Erros: 401, 403 (`account_suspended`, `anonymous_not_allowed`), 404, 422, 503.

O banco reforça a regra: `authenticated` só tem `UPDATE (display_name, avatar_url)` em `profiles`, e somente na própria linha.

---

## Implementado na Fase 2.6B: onboarding

### `POST /v1/me/roles`: escolher papel

```json
{ "role": "student" }
```

- Aceita **somente** `student` ou `teacher`. Qualquer outro valor ou campo extra devolve 422. Papéis administrativos nunca passam por aqui.
- **Idempotente:** devolve `201` quando o papel foi criado agora e `200` quando já existia. Em ambos os casos o corpo é o `MeResponse` atualizado.
- Uma conta pode ter os dois papéis. Escolher `teacher` **não** aprova nem publica nada.
- O papel é gravado pelo servidor, que conecta como `edusearch_api`. O RLS limita o INSERT ao `sub` do JWT verificado.
- Erros: 401, 403 `account_suspended`, 404 `profile_not_found`, 422, 503.

### Estado do cadastro em `GET /v1/me`

`MeResponse` ganhou o campo `onboarding`. A mudança é aditiva e compatível.

```json
"onboarding": {
  "student": { "status": "completed" },
  "teacher": { "status": "pending", "verification_status": null, "is_published": false }
}
```

| Valor | Significado |
| ----- | ----------- |
| `student`/`teacher` = `null` | A conta não tem esse papel |
| `status: "pending"` | Papel escolhido, cadastro ainda não salvo |
| `status: "completed"` | Cadastro salvo com sucesso no servidor |
| `verification_status` | `pending` \| `approved` \| `rejected`, definido pelo servidor (`null` até salvar) |
| `is_published` | Definido pelo servidor. Exige aprovação |

### `GET` e `PUT /v1/me/student-profile`: cadastro do aluno

Exige o papel `student` persistido; sem ele, a resposta é 403 `role_required`. Os dados são **privados**: nenhum endpoint os expõe a terceiros. O `PUT` cria ou substitui o cadastro inteiro numa única transação, e salvar significa cadastro concluído.

```json
{
  "learning_goal": "Passar no ENEM",          // 3–200, obrigatório
  "education_level": "medio",                 // fundamental | medio | pre-vestibular | graduacao | concursos | livre
  "subjects": ["matematica", "fisica"],       // 1–20 slugs de /v1/subjects, sem repetição
  "difficulty_areas": ["exercicios"],         // 0–5: base | exercicios | pratica | fala | organizacao
  "preferred_weekdays": ["seg", "qua"],       // 1–7: seg … dom
  "preferred_periods": ["noite"],             // 1–3: manha | tarde | noite
  "preferred_modality": "online",             // online | presencial | hibrido
  "budget_min_cents": 5000,                   // ao menos um dos dois; min <= max
  "budget_max_cents": 8000
}
```

A resposta tem o mesmo formato, mais `created_at` e `updated_at`. O `GET` devolve 404 `student_profile_not_found` enquanto nada foi salvo. Uma disciplina inexistente ou inativa resulta em 422 `unknown_subject`, e nada é gravado.

Faixas de valor do formulário (o frontend converte, sem perda):

| Faixa na tela | `budget_min_cents` | `budget_max_cents` |
| ------------- | ------------------ | ------------------ |
| Até R$ 50 | `null` | `5000` |
| R$ 50 a R$ 80 | `5000` | `8000` |
| R$ 80 a R$ 120 | `8000` | `12000` |
| Acima de R$ 120 | `12000` | `null` |

### `GET` e `PUT /v1/me/teacher-profile`: cadastro do professor

Exige o papel `teacher` persistido. O `PUT` cria ou substitui o cadastro e as disciplinas. As disciplinas mantidas conservam seus níveis; as removidas saem.

```json
{
  "headline": null,                           // opcional, 3–120
  "bio": "…",                                 // 30–600, obrigatório
  "subjects": ["matematica"],                 // 1–20 slugs
  "specialties": "ENEM, cálculo I",           // opcional, <= 200 ("" vira null)
  "academic_background": "Licenciatura …",    // 3–200
  "experience": "3-5",                        // menos-1 | 1-3 | 3-5 | 5-mais
  "teaching_methods": ["exercicios"],         // 1–5: pratica | teorica | exercicios | conversacao | projetos
  "methodology": "Como são minhas aulas…",    // opcional, <= 400
  "price_cents": 8000,                        // 2000–100000
  "lesson_durations_minutes": [45, 60],       // 1–4 de: 30 | 45 | 60 | 90
  "modality": "online",
  "available_weekdays": ["ter", "qui"],       // 1–7 (visão geral; horários detalhados virão da agenda)
  "available_periods": ["tarde", "noite"]     // 1–3
}
```

A resposta traz o corpo enviado mais os campos **somente leitura**:

- `lesson_duration_minutes`: a duração principal, que é a menor das oferecidas;
- `verification_status`: `pending` no primeiro envio;
- `is_published` (`false`) e `published_at`;
- `created_at` e `updated_at`.

Enviar `verification_status`, `is_published`, `published_at`, `verified_at` ou `lesson_duration_minutes` devolve **422**. Salvar de novo **não** altera a verificação: um perfil rejeitado continua rejeitado, e um aprovado continua aprovado. Revisar a reanálise após edição de um perfil aprovado fica para uma fase futura. O `GET` devolve 404 `teacher_profile_not_found` enquanto nada foi salvo.

### `GET /v1/subjects`: catálogo

Público, sem token. Devolve `[{ "slug": "matematica", "name": "Matemática" }, …]` com as disciplinas ativas, em ordem alfabética. Roda no banco como `anon`.

### Novos códigos de erro

| HTTP | `code` | Quando |
| ---- | ------ | ------ |
| 403 | `role_required` | Cadastro de aluno/professor sem o papel correspondente |
| 404 | `student_profile_not_found` / `teacher_profile_not_found` | Papel escolhido, cadastro ainda não salvo |
| 422 | `unknown_subject` | Slug inexistente ou inativo |

CORS: `GET`, `POST`, `PUT` e `OPTIONS` (somente os métodos implementados). A Fase 3A acrescenta `DELETE`.

## Implementado na Fase 3A: agenda, Google Agenda/Meet e aulas de teste

Arquitetura, segurança e operação: [google-calendar-integration.md](google-calendar-integration.md).

Todas as rotas abaixo exigem o token e respondem `403 scheduling_disabled` enquanto `API_SCHEDULING_STAGE=off` (padrão). Horários em ISO 8601 com fuso; janelas de disponibilidade em `HH:MM` de `America/Sao_Paulo`.

Estágios (Agenda V1, [mvp-scheduling-production-v1.md](releases/mvp-scheduling-production-v1.md)):

- `testing`: `POST /v1/lessons` cria aula de **teste** (sem cobrança, `is_test: true`); reserva paga só pelo checkout.
- `production` (beta fechado): só contas da allowlist de admissão (`403 scheduling_not_admitted`); professor fora do beta responde `404 teacher_not_found`; `POST /v1/lessons` é recusado (`403 test_lessons_disabled`) e a reserva é **somente** `POST /v1/payments/checkout`; sem versões vigentes dos documentos da contratação, `503 legal_documents_not_current`.
- `API_SCHEDULING_BOOKINGS_PAUSED=true` (qualquer estágio): novas reservas e checkouts respondem `503 scheduling_bookings_paused`; consultas, cancelamentos e reagendamentos continuam.

| Método e rota | Papel | Descrição |
| --- | --- | --- |
| `GET /v1/scheduling/status` | qualquer | `{ stage: off\|testing\|production, calendar_configured, bookings_paused, bookings_open, test_lessons_enabled, admitted, blocked_reason: null\|scheduling_disabled\|bookings_paused\|not_admitted\|legal_documents_not_current }`, calculado para a conta do token |
| `GET /v1/me/google-calendar` | professor | `{ status: not_configured | not_connected | connected | revoked, connected_at, revoked_at }`. Nunca devolve tokens |
| `POST /v1/me/google-calendar/authorization` | professor | `{ authorization_url }`: consentimento do Google (escopo `calendar.events.owned`, PKCE, `state` cifrado de 10 min) |
| `POST /v1/me/google-calendar/connection` | professor | Corpo `{ code, state }` vindo do retorno do Google. Troca o código e guarda o refresh token cifrado |
| `DELETE /v1/me/google-calendar` | professor | Revoga no Google e apaga a credencial |
| `GET` / `PUT /v1/me/availability` | professor | `{ timezone, windows: [{ weekday, start, end }] }`. O PUT substitui tudo; até 28 janelas de 15 em 15 min, sem sobreposição |
| `GET /v1/me/availability/exceptions` | professor | `{ timezone, exceptions: [{ id, kind: blocked\|extra, starts_at, ends_at, note }] }`: bloqueios e horários extras ainda não encerrados (até 100). Só o próprio professor lê (RLS) |
| `POST /v1/me/availability/exceptions` | professor | Corpo `{ kind, starts_at, ends_at, note? }` com fuso, de 15 em 15 min, entre agora e 120 dias. Bloqueio até 31 dias; horário extra até 12 h no mesmo dia. `409 availability_block_has_lessons` (há aula ativa no período), `409 availability_exception_overlap` (mesmo tipo sobreposto), `422 availability_exception_out_of_range` / `invalid_availability_exception` |
| `DELETE /v1/me/availability/exceptions/{id}` | professor | `204`. `409 availability_extra_has_lessons` se houver aula dentro do horário extra; `404 availability_exception_not_found` para outra conta |
| `GET /v1/teachers` | aluno | Catálogo (Fase 4A): só professores **publicados**. Query opcional: `q` (nome ou disciplina, 1–60), `subject` (slug), `modality` (`online`/`presencial`/`hibrido`; híbrido atende os dois), `period` (`manha`/`tarde`/`noite`, pela disponibilidade semanal), `available_only` (livre nos próximos 14 dias), `limit` (1–50, padrão 20), `offset` (0–1000). Item: `id`, `display_name`, `avatar_url`, `headline`, `subjects`, `lesson_durations_minutes`, `modality`, `experience`, `price_cents` (preço por aula do cadastro; o checkout recalcula no servidor), `credential` (categoria do credenciamento aprovado: `graduated`, `specialist`, `university_student` = graduação **em andamento**, `tutor`), `next_slot`. Sem avaliação, instituição, curso ou documentos. Em `production`, só professores admitidos no beta |
| `GET /v1/teachers/{id}` | aluno (ou o próprio professor) | Perfil público: `bio`, `specialties`, `academic_background`, `experience`, `teaching_methods`, `methodology`, `subjects`, `lesson_durations_minutes`, `modality`, `price_cents`, `credential`, `is_published`, `is_own_profile`. `404 teacher_not_found` se não publicado (o professor pré-visualiza o próprio) |
| `GET /v1/teachers/{id}/slots?duration=60&days=14` | aluno | `{ timezone, duration_minutes, slots: [ISO…] }`: inícios livres de 30 em 30 min (janelas semanais + horários extras, sem bloqueios e aulas ativas), com antecedência mínima de 2 h e até 60 dias |
| `POST /v1/lessons` | aluno | Corpo `{ teacher_id, subject, starts_at, duration_minutes, idempotency_key }`. `201` quando cria; `200` quando a mesma chave já existe (mesma aula) |
| `GET /v1/me/lessons` | qualquer | Aulas em que a conta é professor ou aluno (até 100) |
| `POST /v1/lessons/{id}/cancel` | participante | Cancelamento definitivo; remove o evento do Google |
| `POST /v1/lessons/{id}/calendar-sync` | professor da aula | Tenta de novo criar o evento/Meet (`pending`, `failed` ou `not_connected`) |

Aula (`LessonOut`):

- `id`, `role` (`teacher`/`student`), `teacher` e `student` (`{ id, display_name }`), `subject`;
- `starts_at`, `ends_at`, `status` (`scheduled`/`cancelled`), `is_test: true`;
- `calendar_sync_status` (`not_connected`, `pending`, `synced`, `failed`, `removed`);
- `meet_url` (só `https://meet.google.com/…`; `null` se cancelada);
- `cancelled_at`, `cancelled_by_role`, `created_at`.

| HTTP | `code` | Quando |
| ---- | ------ | ------ |
| 400 | `invalid_state` / `authorization_failed` | `state` adulterado ou expirado; Google recusou o código |
| 403 | `scheduling_disabled` | Agenda desligada (`API_SCHEDULING_STAGE=off`) |
| 403 | `scheduling_not_admitted` | Estágio `production`: conta fora da allowlist do beta fechado |
| 403 | `test_lessons_disabled` | Estágio `production`: aula de teste gratuita recusada (reserva só pelo checkout) |
| 503 | `scheduling_bookings_paused` | Interruptor `API_SCHEDULING_BOOKINGS_PAUSED` ligado |
| 503 | `legal_documents_not_current` | Estágio `production` sem versões vigentes dos documentos da contratação |
| 403 | `state_mismatch` | Autorização iniciada por outra conta |
| 403 | `teacher_only` | Sincronização pedida por quem não é o professor da aula |
| 404 | `teacher_not_found` / `lesson_not_found` | Professor não publicado/inexistente; aula de outra pessoa |
| 409 | `slot_unavailable` | Horário ocupado (professor ou aluno), inclusive em corrida |
| 409 | `idempotency_conflict` | Mesma `idempotency_key` com outro professor ou horário |
| 409 | `lesson_not_cancellable` / `teacher_profile_required` | Aula já cancelada ou encerrada; disponibilidade sem cadastro de professor |
| 422 | `calendar_scope_denied` / `refresh_token_missing` | Permissão da agenda desmarcada no consentimento |
| 422 | `slot_invalid` / `duration_not_offered` / `subject_not_offered` / `invalid_availability` | Regras de horário, oferta ou janela |
| 503 | `calendar_not_configured` / `google_unavailable` | Integração sem configuração; Google fora do ar |

### Ainda sem contrato

Busca de professores com filtros, matching (Gemini) e Pix continuam como necessidades em [frontend/api-integration.md](frontend/api-integration.md).

## Implementado na Fase 5: pagamentos Pix (AbacatePay v2, sandbox)

Detalhes, estados, casos difíceis e variáveis em [payments.md](payments.md). Interruptor próprio:
`API_PAYMENTS_STAGE` (`off` padrão → 403 `payments_disabled`).

| Método | Rota | Resumo |
|---|---|---|
| GET | `/v1/payments/status` | estágio, comissão (bps), split, minutos de reserva |
| POST | `/v1/payments/checkout` | aluno: reserva + Pix; corpo sem valor/comissão/recebedor (extras → 422); 201/200 idempotente |
| GET | `/v1/payments/{id}` | participantes; pendente → servidor recria/concilia |
| POST | `/v1/payments/{id}/simulate` | só sandbox (Modo Teste) |
| GET | `/v1/me/payments` | histórico |
| GET/PUT | `/v1/me/payout-account` | professor: subconta para split, isolada por ambiente (só os 4 últimos dígitos ficam salvos; `externalId` é o JWT do próprio professor) |
| POST | `/v1/payments/webhooks/abacatepay` | público; segredo + HMAC-SHA256 do corpo bruto |
| GET | `/v1/me/teacher-finance?period=30d` | professor; agregados e histórico próprios, em centavos; nunca saldo disponível |
| GET | `/v1/me/commission-progress` | professor; política/versionamento e progresso próprio, derivados do JWT; sem saldo, repasse ou alteração de comissão |

`GET /v1/me/lessons`: `status` agora inclui `awaiting_payment` e `expired`; `is_test` é `false`
para aulas pagas, que trazem `payment {id, status, amount_cents}`.

Em Production, `POST /v1/payments/checkout` exige split habilitado, subconta ativa do mesmo ambiente
e validação autenticada do recebedor no gateway. Os erros operacionais `split_required`,
`payout_account_required` e `payout_account_not_ready` retornam 503 sem criar um Pix alternativo sem
split. `teacher_share_cents` continua sendo parcela atribuída, não saldo ou saque disponível.

## Recebimentos e saques V1

| Método | Rota | Resumo |
|---|---|---|
| GET | `/v1/me/payout-balance` | professor: saldo `available`/`blocked` da subconta validada no gateway |
| GET | `/v1/me/withdrawals` | professor: histórico próprio por ambiente |
| POST | `/v1/me/withdrawals` | `{amount_cents,idempotency_key}`; o servidor define subconta/destino/externalId |

Saques são desligados por padrão e só podem ocorrer em Production autorizada. O status final vem de
webhook autenticado `transfer.completed` ou `transfer.failed`, nunca apenas da resposta inicial.

## Implementado na Fase 6.3: base de comissão progressiva

Política comercial versionada, snapshot por cobrança e endpoint de transparência estão documentados
em [progressive-commission.md](progressive-commission.md). A política efetiva continua em **15%**
(`v1`) nos dois ambientes; as faixas demonstrativas até 10% estão inativas e não podem afetar
cobranças existentes ou Production sem ativação administrativa auditada.

## Histórico

| Versão | Fase | Mudanças |
| ------ | ---- | -------- |
| 0.5.0 | 4A | Catálogo do marketplace: filtros e paginação em `GET /v1/teachers`, `GET /v1/teachers/{id}` (perfil público) |
| 0.4.0 | 3A | Agenda: Google Agenda/Meet do professor, disponibilidade, aulas de teste (reserva idempotente, conflitos, cancelamento), `DELETE` no CORS |
| 0.3.0 | 2.6B | `POST /v1/me/roles`, cadastros de aluno e professor, `GET /v1/subjects`, `onboarding` em `/v1/me` |
| 0.2.0 | 2.6A | `GET /v1/me`, `PUT /v1/me/profile`, formato de erro, autenticação JWT (JWKS/ES256) |
| 0.1.0 | 1 | `GET /health` |
