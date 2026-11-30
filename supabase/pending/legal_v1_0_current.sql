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
      ('cancelamento-reembolso', '08f232c26e16ab415f64bd6603bfb57912f3b97825c0310144e1f728c69c9728'),
      ('diretrizes-da-comunidade', 'dccc083c1a05a1c9f6002b4b81a356856e9a60d5e85ec587ac98d167a6901647'),
      ('politica-de-cookies', '9beceb78d2537e4a520a02c6b5760fb1210754a7931eec772a2d6695c55768af'),
      ('politica-de-privacidade', '088aa09492db32edfd5c96a3e6bb5a4258618e456ad4fde0a44219dfe9a00e4f'),
      ('protecao-de-aula', '37e614c9aae332ebc15c1f8c21d07abeec3e62e5c89a3de6f77fb0ba138434eb'),
      ('termos-de-uso', 'deeaf60e32aac640a4bb16283dcb3f972b40f14b35a8ef2324ca491183be0fa2'),
      ('termos-do-professor', 'b9dcbdcb4a9faae48b47403dbb7e660382e8e1df31ea10fa3f34058823c42bdb')
    ) as h(document, sha256)
   where v.document = h.document and v.version = '1.0' and v.status = 'candidate';
  get diagnostics v_count = row_count;
  if v_count <> 7 then
    raise exception 'legal_promotion_incomplete'
      using detail = format('%s de 7 versões 1.0 promovidas.', v_count);
  end if;
end;
$promote$;
