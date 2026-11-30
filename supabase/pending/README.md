# Migrations preparadas (NÃO aplicadas)

Arquivos aqui ficam **fora** de `supabase/migrations`: o CI, `supabase db start` e `supabase db push`
não os aplicam.

- `legal_v1_0_current.sql` — promoção da versão 1.0 dos documentos jurídicos a vigente, gerada por
  `apps/api/scripts/legal_promotion.py pending`, com os hashes dos textos atuais e a data de vigência
  como marcador (`__EFFECTIVE_DATE__`). O CI exige que esteja em dia com `docs/legal` e a aplica numa
  transação desfeita no banco descartável para validar. A versão final (com a data) é gerada por
  `legal_promotion.py render --effective AAAA-MM-DD` e só entra em `supabase/migrations` com a
  autorização jurídica — ver `docs/legal/checklist-publicacao.md`.
