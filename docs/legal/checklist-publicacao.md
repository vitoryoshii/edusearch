# Checklist de publicação — documentos jurídicos V1.0

Documentos-fonte (versão **1.0 candidata**, `status: candidata`, **não vigentes**):

| Documento | Arquivo | URL pública | Aceite |
| --- | --- | --- | --- |
| Termos de Uso | [termos-de-uso.md](termos-de-uso.md) | `/termos-de-uso` | aceite (todos) |
| Política de Privacidade | [politica-de-privacidade.md](politica-de-privacidade.md) | `/politica-de-privacidade` | ciência (todos) |
| Política de Cookies | [politica-de-cookies.md](politica-de-cookies.md) | `/politica-de-cookies` | informativo |
| Termos do Professor | [termos-do-professor.md](termos-do-professor.md) | `/termos-do-professor` | aceite (professores) |
| Cancelamento e Reembolso | [cancelamento-reembolso.md](cancelamento-reembolso.md) | `/cancelamento-reembolso` | aceite (alunos) |
| Proteção de Aula | [protecao-de-aula.md](protecao-de-aula.md) | `/protecao-de-aula` | aceite (todos) |
| Diretrizes da Comunidade | [diretrizes-da-comunidade.md](diretrizes-da-comunidade.md) | `/diretrizes-da-comunidade` | aceite (todos) |

Os documentos foram redigidos para o comportamento real do EduSearch e com base na LGPD, no Marco Civil da Internet, no CDC, no Decreto nº 7.962/2013, no ECA e na Lei nº 15.211/2025 (ECA Digital), mas **não substituem a revisão por advogado(a)**.

## Como a publicação funciona

1. Os arquivos `.md` são a única fonte do texto. O website gera as páginas no build (`apps/website`), com aviso "não vigente" e `noindex` enquanto o status não for `aprovado`.
2. O build **falha** se um documento estiver com `status: aprovado` e ainda contiver marcadores `[[REVISAR: …]]`.
3. Identificação e canais vêm de uma fonte única: `packages/ui/src/institutional.json` (website, PWA e Admin). A API tem um espelho em `apps/api/app/institutional.py`, e um teste falha se divergirem. Campos não informados (`registeredName`, `address`) ficam `null` e aparecem como "pendente".
4. O aceite é **versionado no banco** (migration `20261129130000_legal_acceptance.sql`):
   - `public.legal_document_versions`: histórico de versões; uma `current` por documento; conteúdo imutável depois de publicado.
   - `public.legal_acceptances`: quem aceitou qual versão, contexto e data do servidor. Append-only: ninguém altera ou apaga (gatilho + RLS + ausência de grants). Aceites antigos são preservados no reaceite.
   - A versão 1.0 foi registrada como `candidate`: **nenhum aceite é possível e o app não pede nada** até uma versão ser promovida.

### Procedimento para tornar uma versão vigente (após todas as validações)

1. Resolver os `[[REVISAR]]`, mudar `status: aprovado`, conferir `version` e `updated` em cada arquivo.
2. Calcular o hash do texto aprovado: `sha256sum docs/legal/<documento>.md`.
3. Criar **uma nova migration** (nunca editar a anterior) que, para cada documento:
   - marca a versão anterior `current` como `superseded` (se houver);
   - marca a versão aprovada como `current`, com `content_sha256` e `effective_at`;
   - define `requires_reacceptance` conforme a orientação jurídica.
4. Aplicar a migration no Supabase hospedado **somente com autorização**.
5. Publicar o website e, no app (Cloudflare Pages → `edusearch-app`), definir `VITE_LEGAL_TERMS_URL` e `VITE_LEGAL_PRIVACY_URL`.
6. A partir daí, o app pede o aceite (ou reaceite) das versões vigentes, sem caixas pré-marcadas.

## 1. Identificação — situação

- [x] Marca empresarial: **VyteTech Solutions**
- [x] CNPJ: **68.154.130/0001-12** (dígitos verificadores conferidos em teste)
- [x] Enquadramento informado: **MEI** (sem sufixo LTDA)
- [x] Canais oficiais: contato, suporte, financeiro, privacidade, jurídico, comercial e segurança `@edusearch.com.br`
- [ ] **Nome empresarial registrado** exatamente como no cartão CNPJ
- [ ] **Endereço cadastral** completo
- [ ] Compatibilidade do enquadramento MEI (atividades/CNAE e limite de faturamento) com a operação de intermediação e o recebimento da comissão
- [ ] Encarregado (DPO) ou confirmação da dispensa da Resolução CD/ANPD nº 2/2022 (canal `privacidade@` já definido)
- [ ] Adesão ao consumidor.gov.br (opcional) e prazo de resposta do atendimento
- [ ] Foro para relações que não sejam de consumo (professores)

## 2. Regras comerciais

- [x] Comissão padrão: **15%** sobre o valor da aula, congelada na reserva
- [x] Processador: **AbacatePay**; pagamento por **Pix**
- [x] Cancelamento pelo app até o fim da aula; aula paga cancelada → solicitação de reembolso integral, processada manualmente (comportamento implementado)
- [x] Reserva aguardando pagamento por 15 minutos (`API_PAYMENTS_HOLD_SECONDS=900`)
- [ ] **Homologação comercial da AbacatePay** e do split em produção (pagamentos de produção continuam desligados)
- [ ] Tarifas do processador e quem as suporta (inclusive em reembolsos)
- [ ] Prazo máximo de reembolso; aplicação do direito de arrependimento a aulas já realizadas
- [ ] Regras de antecedência e ausência sem aviso, se forem adotadas (hoje não há multa nem retenção)
- [ ] Prazo, retenções e documentos fiscais dos repasses; **saques continuam desativados** (`API_SUBACCOUNT_WITHDRAWALS_ENABLED=false`)
- [ ] Confirmação por escrito da AbacatePay sobre saques diretos na subconta (ver `docs/lesson-protection.md`)
- [ ] Prazo de aviso prévio para mudanças na comissão e nos documentos
- [ ] Descontos progressivos, indicações e premiações: **sem regras definitivas** — não publicar

## 3. Privacidade e segurança — pendências

- [x] Fornecedores ativos descritos: Google, Supabase, Cloudflare, Vercel, Resend e AbacatePay (quando liberada)
- [x] Armazenamento no navegador auditado no código: `edusearch-auth`, `edusearch-account-role:<id>`, `edusearch-theme` e cache do service worker
- [x] RLS aplicado e testado automaticamente (inclusive nos aceites)
- [ ] Região do projeto Supabase e mecanismo de transferência internacional (art. 33 LGPD)
- [ ] Registros mantidos pelo Supabase, Cloudflare e Vercel e seus prazos
- [ ] Prazos efetivos de exclusão, backups, registros financeiros e de aceite
- [ ] Avaliação de legítimo interesse (segurança, prevenção a fraude, credenciamento)
- [ ] Contratos de operador (DPA) e suboperadores de cada fornecedor
- [ ] Procedimentos internos de incidente (art. 48) e de atendimento ao titular (arts. 18 e 19)
- [ ] Google: verificação do app OAuth para o escopo de agenda, se exigida

## 4. Crianças e adolescentes

Situação: **não há contas reais de menores de 18 anos**. Nada muda nesta versão. Antes de qualquer abertura: aferição de idade confiável, participação verificável de responsáveis, privacidade reforçada e revisão da Lei nº 15.211/2025 e do Decreto nº 12.880/2026.

## 5. E-mails transacionais (Resend)

- [x] 17 templates publicados no Resend (aliases, IDs e variáveis preservados; contrato em `apps/api/app/notifications.py`)
- [x] A API envia apenas `from`, `to` e `template` (sem `reply_to` e sem `subject`): **o Reply-To configurado no template não é sobrescrito** (teste `tests/test_institutional.py`)
- [ ] Conferir no painel do Resend o Reply-To de cada template: suporte (`suporte@`), financeiro (`financeiro@`: reserva, pagamento e cancelamento) e segurança (`seguranca@`: acesso)

## 6. Publicação

- [ ] Revisão jurídica concluída e registrada
- [ ] Validação cadastral e comercial concluídas
- [ ] Todos os `[[REVISAR]]` resolvidos e `status: aprovado`
- [ ] Migration de promoção das versões aplicada com autorização
- [ ] Variáveis `VITE_LEGAL_*` definidas no app e novo deploy
- [ ] Comunicação aos usuários, se houver mudança relevante
