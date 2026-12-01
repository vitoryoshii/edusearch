-- EduSearch — PROMOÇÃO da versão 1.0 dos documentos jurídicos a VIGENTE.
--
-- GERADO por apps/api/scripts/legal_promotion.py. Não edite à mão: regenere.
-- Só aplicar com a autorização jurídica registrada em docs/legal/checklist-publicacao.md, depois
-- de publicar o website com os documentos em `status: vigente` e `effective: __EFFECTIVE_DATE__`.
--
-- * content_sha256 = SHA-256 do corpo de docs/legal/<documento>.md (UTF-8, LF, sem front matter).
-- * effective_at = 00:00 de __EFFECTIVE_DATE__ em America/Sao_Paulo.
-- * Uma versão vigente anterior (se houver) passa a 'superseded'; nada é apagado. Aceites
--   anteriores são preservados; reaceite conforme requires_reacceptance de cada versão.
-- * Tudo ou nada: se alguma das 7 versões não estiver 'candidate', nada muda.

do $promote$
declare
  v_effective constant timestamptz := '__EFFECTIVE_DATE__ 00:00:00 America/Sao_Paulo';
  v_count integer;
begin
  update public.legal_document_versions
     set status = 'superseded'
   where status = 'current'
     and version <> '1.0'
     and document in ('cancelamento-reembolso', 'diretrizes-da-comunidade', 'politica-de-cookies', 'politica-de-privacidade', 'protecao-de-aula', 'termos-de-uso', 'termos-do-professor');

  update public.legal_document_versions as v
     set status = 'current', content_sha256 = h.sha256, effective_at = v_effective
    from (values
      ('cancelamento-reembolso', 'ab1fa5fa32e868b3ced4a25a65643931e3b6edd73fca092e7ec2cba5893bf3f5'),
      ('diretrizes-da-comunidade', 'bddd44a2a5c86c1d9517bc7fba3808825ac52eea4c1179112c69ce9c0f0155ca'),
      ('politica-de-cookies', '582c332e4690fb1af4cd4a2dd57542e232396f16a6df81126426a05d444f552f'),
      ('politica-de-privacidade', '0c15b22cf24a6172d48b3c24b99309756e7c143e9dcf5fa6c6296b5bbe374880'),
      ('protecao-de-aula', 'fe4d52be933f93d550effcefd510f30014d2203e0eb9be8689ce254f3abab4b3'),
      ('termos-de-uso', '6c1bb350ba888815030d24311d13970a47bfaafb575194349434e2783462a1c4'),
      ('termos-do-professor', '13be0c246da051e0cc1d4ca6a910776bfa753e1e03133d0b0a31e461240450d7')
    ) as h(document, sha256)
   where v.document = h.document and v.version = '1.0' and v.status = 'candidate';
  get diagnostics v_count = row_count;
  if v_count <> 7 then
    raise exception 'legal_promotion_incomplete'
      using detail = format('%s de 7 versões 1.0 promovidas.', v_count);
  end if;
end;
$promote$;
