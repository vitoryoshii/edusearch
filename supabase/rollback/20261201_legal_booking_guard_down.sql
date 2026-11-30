-- ROLLBACK da guarda de aceites na contratação (20261201090000_legal_acceptance_booking_guard.sql).
-- NÃO é uma migration (fica fora de supabase/migrations). Use só com aprovação explícita.
--
-- Remove apenas o gatilho e as duas funções. Não toca versões, aceites, histórico, RLS ou hashes.
-- Depois dele, reservas voltam a ser aceitas sem conferir os aceites vigentes no banco.

drop trigger if exists lessons_require_legal_acceptance on public.lessons;
drop function if exists private.lessons_require_legal_acceptance();
drop function if exists private.legal_missing_documents(uuid);
