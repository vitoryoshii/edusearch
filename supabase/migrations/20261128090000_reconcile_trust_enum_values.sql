-- EduSearch — HOTFIX P0 (1/2): valor de enum ausente no banco hospedado.
--
-- O banco hospedado registra 20261126000029, mas com a versão anterior do arquivo: o tipo
-- private.teacher_credential_status não tem 'pending_external' (estado usado pelo Trust Engine
-- quando faltam fontes oficiais). Em arquivo próprio porque o PostgreSQL não permite USAR um valor
-- de enum na mesma transação em que ele foi criado; a reconciliação (2/2) depende dele.
--
-- Idempotente: em banco criado a partir da main o valor já existe e nada muda. A posição
-- (logo após 'submitted') reproduz a ordem do schema final.

alter type private.teacher_credential_status add value if not exists 'pending_external' after 'submitted';
