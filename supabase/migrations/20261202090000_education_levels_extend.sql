-- EduSearch — Catálogo Acadêmico V1 (1/3): níveis de ensino técnico e pós-graduação.
--
-- Migration separada: um valor novo de enum só pode ser usado depois do COMMIT que o criou.
-- Aditiva: nenhum valor existente muda ou é removido; perfis, preferências e aulas ficam iguais.

alter type public.education_level add value if not exists 'tecnico' after 'medio';
alter type public.education_level add value if not exists 'pos-graduacao' after 'graduacao';
