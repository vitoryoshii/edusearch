-- EduSearch — versionamento dos documentos jurídicos e registro imutável de aceites.
--
-- * public.legal_document_versions: histórico de versões de cada documento (docs/legal/*.md).
--   Só uma versão "current" por documento. Versões publicadas não mudam de conteúdo: apenas
--   avançam de estado (candidate → current → superseded, ou candidate → withdrawn).
-- * public.legal_acceptances: quem aceitou (ou declarou ciência de) qual versão, em que contexto
--   e quando. APPEND-ONLY: nenhum papel altera ou apaga um aceite (gatilho + ausência de grants).
--   O horário é sempre o do servidor; o documento e a versão são copiados da versão aceita.
--   Aceites antigos são preservados quando uma nova versão exige reaceite.
--
-- Esta migration registra a versão 1.0 de cada documento como CANDIDATA: nada fica vigente e
-- nenhum aceite é possível até que uma migration posterior, após a validação cadastral, jurídica e
-- comercial, promova a versão (status 'current', content_sha256 e effective_at preenchidos).

create table public.legal_document_versions (
  id                    uuid primary key default gen_random_uuid(),
  document              text not null check (document in (
                          'termos-de-uso', 'politica-de-privacidade', 'politica-de-cookies',
                          'termos-do-professor', 'cancelamento-reembolso', 'protecao-de-aula',
                          'diretrizes-da-comunidade')),
  version               text not null check (version ~ '^[0-9]{1,3}\.[0-9]{1,3}(\.[0-9]{1,3})?$'),
  status                text not null default 'candidate'
                          check (status in ('candidate', 'current', 'superseded', 'withdrawn')),
  -- Público que precisa aceitar: todos, só alunos ou só professores.
  audience              text not null check (audience in ('all', 'student', 'teacher')),
  -- accept: aceite contratual; acknowledge: ciência (ex.: Política de Privacidade);
  -- informative: não exige registro (ex.: Política de Cookies).
  acceptance_kind       text not null check (acceptance_kind in ('accept', 'acknowledge', 'informative')),
  -- Nova versão que juridicamente exige novo aceite de quem aceitou uma versão anterior.
  requires_reacceptance boolean not null default false,
  content_sha256        text check (content_sha256 ~ '^[0-9a-f]{64}$'),
  summary               text not null check (char_length(btrim(summary)) between 3 and 500),
  effective_at          timestamptz,
  created_at            timestamptz not null default now(),
  constraint legal_document_versions_unique unique (document, version),
  constraint legal_document_versions_current_complete check (
    status in ('candidate', 'withdrawn') or (content_sha256 is not null and effective_at is not null)
  )
);
alter table public.legal_document_versions enable row level security;
create unique index legal_document_versions_one_current
  on public.legal_document_versions (document) where status = 'current';

-- Versões são públicas (histórico), mas só migrations alteram a tabela.
revoke all on table public.legal_document_versions from public, anon, authenticated;
grant select on public.legal_document_versions to anon, authenticated;
create policy legal_document_versions_public_read on public.legal_document_versions
  for select to anon, authenticated using (status <> 'withdrawn');

create function private.legal_document_versions_guard() returns trigger
language plpgsql set search_path = '' as $$
begin
  if tg_op = 'DELETE' then
    if old.status <> 'candidate' then
      raise exception 'legal_version_immutable' using errcode = 'P0001',
        detail = 'Versões publicadas fazem parte do histórico e não podem ser apagadas.';
    end if;
    return old;
  end if;
  if old.status <> 'candidate' and (
       new.document, new.version, new.audience, new.acceptance_kind, new.requires_reacceptance,
       new.content_sha256, new.summary, new.effective_at, new.created_at
     ) is distinct from (
       old.document, old.version, old.audience, old.acceptance_kind, old.requires_reacceptance,
       old.content_sha256, old.summary, old.effective_at, old.created_at
     ) then
    raise exception 'legal_version_immutable' using errcode = 'P0001',
      detail = 'O conteúdo de uma versão publicada não pode ser alterado; crie uma nova versão.';
  end if;
  if new.status is distinct from old.status and not (
       (old.status = 'candidate' and new.status in ('current', 'withdrawn'))
    or (old.status = 'current' and new.status = 'superseded')
  ) then
    raise exception 'legal_version_invalid_transition' using errcode = 'P0001',
      detail = format('Transição %s → %s não permitida.', old.status, new.status);
  end if;
  return new;
end;
$$;
create trigger legal_document_versions_guard
  before update or delete on public.legal_document_versions
  for each row execute function private.legal_document_versions_guard();

create table public.legal_acceptances (
  id                  uuid primary key default gen_random_uuid(),
  -- Sem FK para auth.users: o registro de aceite sobrevive ao encerramento da conta, pelo prazo
  -- necessário ao exercício regular de direitos (LGPD, art. 7º, VI, e art. 16).
  user_id             uuid not null default auth.uid(),
  document_version_id uuid not null references public.legal_document_versions (id) on delete restrict,
  document            text not null,
  version             text not null,
  acceptance_kind     text not null,
  context             text not null check (context in (
                        'signup', 'student_onboarding', 'teacher_onboarding', 'credentialing',
                        'booking', 'reacceptance', 'account')),
  accepted_at         timestamptz not null default now(),
  constraint legal_acceptances_once unique (user_id, document_version_id)
);
alter table public.legal_acceptances enable row level security;
create index legal_acceptances_user_idx on public.legal_acceptances (user_id, document, accepted_at desc);
create index legal_acceptances_version_idx on public.legal_acceptances (document_version_id);

-- O usuário só informa QUAL versão aceita e em que contexto; o resto vem do servidor.
revoke all on table public.legal_acceptances from public, anon, authenticated;
grant select on public.legal_acceptances to authenticated;
grant insert (user_id, document_version_id, context) on public.legal_acceptances to authenticated;

create policy legal_acceptances_select_own on public.legal_acceptances
  for select to authenticated using (user_id = (select auth.uid()));
create policy legal_acceptances_insert_own_current on public.legal_acceptances
  for insert to authenticated
  with check (
    user_id = (select auth.uid())
    and exists (
      select 1 from public.legal_document_versions as v
       where v.id = legal_acceptances.document_version_id
         and v.status = 'current'
         and v.acceptance_kind in ('accept', 'acknowledge'))
  );

create function private.legal_acceptances_fill() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v public.legal_document_versions;
begin
  select * into v from public.legal_document_versions where id = new.document_version_id;
  if v.id is null or v.status <> 'current' then
    raise exception 'legal_document_not_current' using errcode = 'P0001';
  end if;
  new.document := v.document;
  new.version := v.version;
  new.acceptance_kind := v.acceptance_kind;
  new.accepted_at := now();
  return new;
end;
$$;
revoke all on function private.legal_acceptances_fill() from public;
create trigger legal_acceptances_fill
  before insert on public.legal_acceptances
  for each row execute function private.legal_acceptances_fill();

create function private.legal_acceptances_immutable() returns trigger
language plpgsql set search_path = '' as $$
begin
  raise exception 'legal_acceptance_immutable' using errcode = 'P0001',
    detail = 'Registros de aceite não podem ser alterados nem apagados.';
end;
$$;
create trigger legal_acceptances_no_update_delete
  before update or delete on public.legal_acceptances
  for each row execute function private.legal_acceptances_immutable();
create trigger legal_acceptances_no_truncate
  before truncate on public.legal_acceptances
  for each statement execute function private.legal_acceptances_immutable();

comment on table public.legal_document_versions is
  'Histórico de versões dos documentos jurídicos. Uma versão vigente por documento; conteúdo imutável após publicação.';
comment on table public.legal_acceptances is
  'Aceites e declarações de ciência dos documentos jurídicos. Append-only: não há alteração nem exclusão.';

-- Versão 1.0 (redação final) de cada documento, registrada como CANDIDATA: finalizar a redação
-- não inicia a vigência. A promoção a 'current' (com content_sha256 e effective_at) é feita por uma
-- migration posterior, quando os requisitos legais de publicação forem atendidos.
insert into public.legal_document_versions (document, version, audience, acceptance_kind, requires_reacceptance, summary) values
  ('termos-de-uso',            '1.0', 'all',     'accept',      true,  'Versão 1.0: intermediação educacional, cadastro gratuito, credenciamento, comissão de 15%, Pix via AbacatePay, split, repasses, cancelamento e contas.'),
  ('politica-de-privacidade',  '1.0', 'all',     'acknowledge', true,  'Versão 1.0: controlador, canal de privacidade, dados tratados, bases legais, fornecedores, direitos do titular e registro de aceites.'),
  ('politica-de-cookies',      '1.0', 'all',     'informative', false, 'Versão 1.0: armazenamento local do aplicativo e cookies de terceiros.'),
  ('termos-do-professor',      '1.0', 'teacher', 'accept',      true,  'Versão 1.0: professor independente, credenciamento, comissão de 15%, subconta e split AbacatePay, repasses e saques.'),
  ('cancelamento-reembolso',   '1.0', 'student', 'accept',      true,  'Versão 1.0: cancelamento pelo aplicativo, reembolso integral por solicitação e direito de arrependimento.'),
  ('protecao-de-aula',         '1.0', 'all',     'accept',      true,  'Versão 1.0: check-in, confirmação, contestação em 48 horas com revisão humana e remarcação.'),
  ('diretrizes-da-comunidade', '1.0', 'all',     'accept',      false, 'Versão 1.0: conduta, denúncia pelos canais oficiais e medidas proporcionais.');
