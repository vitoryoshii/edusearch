-- EduSearch — Admin V1.1: acesso de administradores provisionados.
--
-- Bug: admin_has_permission e admin_role_for exigiam profiles.status = 'active'. Nenhum fluxo do
-- produto leva um perfil a 'active' (o cadastro cria 'onboarding'; 'active' só aparece ao
-- reativar uma conta suspensa). Resultado: administradores corretamente provisionados em
-- private.admin_memberships recebiam "sem permissão".
--
-- Correção: o acesso continua exigindo membership ATIVA e NÃO revogada, e passa a negar apenas
-- contas SUSPENSAS. Nenhuma permissão nova, nenhum papel novo; a matriz de permissões por papel
-- é exatamente a da 20261128120000 (inclui lessons.resolve).

create or replace function private.admin_has_permission(p_user uuid, p_permission text)
returns boolean
language sql
security definer
set search_path = ''
stable
as $$
  select exists (
    select 1
    from private.admin_memberships m
    join public.profiles p on p.id = m.user_id
    where m.user_id = p_user
      and m.active
      and m.revoked_at is null
      -- Conta não suspensa: perfis criados pelo cadastro ficam em 'onboarding' e nunca passam
      -- a 'active' sozinhos; exigir 'active' negava acesso a administradores provisionados.
      and p.status <> 'suspended'
      and (
        m.role = 'super_admin'
        or (m.role = 'operations_admin' and p_permission = any(array[
          'dashboard.read','users.read','users.suspend','teachers.read','teachers.approve',
          'teachers.reject','teachers.suspend','lessons.read','lessons.resolve','integrations.read','audit.read'
        ]))
        or (m.role = 'finance_admin' and p_permission = any(array[
          'dashboard.read','payments.read','lessons.read','audit.read'
        ]))
        or (m.role = 'support_admin' and p_permission = any(array[
          'dashboard.read','users.read','teachers.read','lessons.read','notifications.read','integrations.read'
        ]))
        or (m.role = 'auditor' and p_permission = 'audit.read')
      )
  )
$$;

create or replace function private.admin_role_for(p_user uuid)
returns text
language sql
security definer
set search_path = ''
stable
as $$
  select m.role::text
  from private.admin_memberships m join public.profiles p on p.id = m.user_id
  where m.user_id = p_user and m.active and m.revoked_at is null and p.status <> 'suspended'
$$;

revoke all on function private.admin_has_permission(uuid, text), private.admin_role_for(uuid)
  from public, anon, authenticated;
grant execute on function private.admin_has_permission(uuid, text), private.admin_role_for(uuid)
  to edusearch_api;
