# Controle interno de publicação — documentos jurídicos V1.0

> **Documento interno.** Não é publicado no website. Reúne as verificações jurídicas, cadastrais e comerciais que antecedem a vigência dos documentos e a abertura comercial. Os documentos públicos não exibem marcadores nem anotações editoriais.

## Autorização de publicação recebida em 30/11/2026

O responsável pelo produto autorizou a publicação dos sete documentos V1.0 em 30/11/2026, conforme instrução expressa recebida nesta tarefa. Data pretendida de publicação: **30/11/2026**. Este registro comprova a autorização informada pelo produto; não comprova revisão por advogado nem o cumprimento dos itens cadastrais, jurídicos e financeiros abaixo.

**Promoção pendente:** razão social e endereço seguem ausentes na fonte institucional; não foram apresentados os registros das verificações obrigatórias ainda abertas. Manter os documentos em `final`, sem data efetiva, até resolver esses requisitos. Não gerar nem aplicar migration definitiva antes disso.

Ordem de execução: resolver os requisitos → atualizar os sete documentos com a mesma data efetiva confirmada → verificar e gerar a migration → CI → publicar e conferir as sete URLs no website → aplicar a promoção → validar aceites reais de aluno e professor. Não declarar publicação retroativa caso a publicação efetiva ocorra em outra data.

## Confirmação institucional e política de revisão

O responsável reafirmou a autorização e os dados declarados: marca VyteTech Solutions, CNPJ 68.154.130/0001-12, enquadramento informado MEI e localização São Paulo – SP, Brasil. Não utilizar LTDA. A confirmação do produto não substitui a conferência do nome empresarial, endereço e CNAEs no comprovante oficial, ainda não disponibilizado nesta tarefa.

Os sete documentos seguem revisão periódica a cada 12 meses, com próxima revisão um ano após a publicação efetiva, e revisão extraordinária quando necessária. Não há expiração automática. A data de próxima revisão só pode ser fechada quando a publicação efetiva for confirmada. O texto foi padronizado; os hashes da migration preparada foram regenerados. A promoção definitiva continua condicionada aos requisitos obrigatórios.

Verificação técnica do ambiente hospedado: sete versões 1.0 em `candidate`, sem effective_at/content_sha256. Supabase em us-east-1. Estes fatos não comprovam mecanismo de transferência internacional, revisão jurídica ou homologação financeira.

## Situação

| Documento | Arquivo | URL pública | Aceite |
| --- | --- | --- | --- |
| Termos de Uso | [termos-de-uso.md](termos-de-uso.md) | `/termos-de-uso` | aceite (todos) |
| Política de Privacidade | [politica-de-privacidade.md](politica-de-privacidade.md) | `/politica-de-privacidade` | ciência (todos) |
| Política de Cookies | [politica-de-cookies.md](politica-de-cookies.md) | `/politica-de-cookies` | informativo |
| Termos do Professor | [termos-do-professor.md](termos-do-professor.md) | `/termos-do-professor` | aceite (professores) |
| Cancelamento e Reembolso | [cancelamento-reembolso.md](cancelamento-reembolso.md) | `/cancelamento-reembolso` | aceite (alunos) |
| Proteção de Aula | [protecao-de-aula.md](protecao-de-aula.md) | `/protecao-de-aula` | aceite (todos) |
| Diretrizes da Comunidade | [diretrizes-da-comunidade.md](diretrizes-da-comunidade.md) | `/diretrizes-da-comunidade` | aceite (todos) |

Todos estão na **versão 1.0, redação final** (`status: final`), **sem data de vigência** (`effective:` vazio). Finalizar a redação não inicia a vigência.

## Estados do documento (front matter)

| `status` | Significado | Página pública |
| --- | --- | --- |
| `rascunho` | Em elaboração; pode conter marcadores `[[REVISAR: …]]` | `noindex`; marcadores destacados |
| `final` | Redação concluída; **não vigente** | `noindex`; versão, data de atualização e "Início de vigência informado nesta página na publicação" |
| `vigente` | Em vigor; exige `effective: AAAA-MM-DD` | indexável; "Em vigor desde DD/MM/AAAA" |

O build do website **falha** se um documento `final` ou `vigente` contiver marcadores, se um `vigente` não tiver data efetiva ou se o status for desconhecido.

## Fonte única de dados institucionais

`packages/ui/src/institutional.json` (website, PWA e Admin), espelhado em `apps/api/app/institutional.py` (teste de paridade).

- Marca/empresa operadora: **VyteTech Solutions**; CNPJ **68.154.130/0001-12**; localização **São Paulo – SP, Brasil**.
- Marca e nome empresarial cadastral são campos separados (`brand` × `registeredName`). Dados não fornecidos ficam `null` e **não aparecem** nas páginas públicas.
- Rodapé padronizado: assinatura, CNPJ, localização e "© 2026 EduSearch. Todos os direitos reservados.".

## Aceite versionado

Migration `20261129130000_legal_acceptance.sql` (não aplicada no ambiente hospedado):

- `public.legal_document_versions`: histórico por documento, uma versão `current`, conteúdo imutável depois de publicado.
- `public.legal_acceptances`: usuário, documento, versão, contexto e data e hora do servidor. Append-only (gatilho + RLS + ausência de grants); aceites anteriores preservados no reaceite.
- A versão 1.0 está registrada como `candidate`: o app não pede aceite até a promoção.

### Proteção da contratação (backend)

Migration `20261201090000_legal_acceptance_booking_guard.sql`:

- `private.legal_missing_documents(usuário)`: documentos vigentes sem aceite/ciência, com a mesma regra da API (`app.legal.pending_versions`; teste de paridade no CI).
- Gatilho `lessons_require_legal_acceptance` (BEFORE INSERT em `public.lessons`): nenhuma reserva — Pix ou agenda — nasce sem os aceites vigentes do **aluno** e do **professor**. A API responde antes com 409 `legal_acceptance_required` (lista os documentos) ou `teacher_legal_acceptance_required` (sem expor os documentos do professor); o app recarrega as pendências e reabre o diálogo de aceite.
- Sem versão vigente (situação atual) não há efeito. **Na promoção**, professores que ainda não aceitaram os Termos do Professor deixam de receber novas reservas até aceitarem: comunicar antes.
- Rollback: `supabase/rollback/20261201_legal_booking_guard_down.sql`.

### Procedimento para iniciar a vigência

Ferramenta: `apps/api/scripts/legal_promotion.py` (nunca conecta a um banco).

1. Concluir todos os itens obrigatórios abaixo.
2. `python scripts/legal_promotion.py verify` (em `apps/api`): confere documentos publicados × versões registradas no Supabase (documento, versão, público, tipo de aceite) e imprime o SHA-256 de cada texto.
3. Em cada documento: `status: vigente` e `effective: AAAA-MM-DD`; conferir `version` e `updated`.
4. `python scripts/legal_promotion.py render --effective AAAA-MM-DD > ../../supabase/migrations/<timestamp>_legal_v1_0_current.sql` — recusa enquanto algum documento não estiver `vigente` com a mesma data. A migration preparada para revisão fica em `supabase/pending/legal_v1_0_current.sql` (fora de `migrations/`: nunca aplicada pelo CI nem por `db push`).
5. Hash = SHA-256 do **corpo** do documento (texto após o front matter, UTF-8, LF, sem BOM): não muda quando `status`/`effective` mudam e é o mesmo em Windows e Linux. Alterar o texto exige regenerar a migration preparada (`python scripts/legal_promotion.py pending`); o CI falha se estiver defasada.
6. Publicar e conferir primeiro as sete páginas no website. Aplicar a migration **somente com autorização jurídica registrada e requisitos obrigatórios concluídos**. Ela é tudo-ou-nada (7 versões `candidate` → `current`, anterior → `superseded`), não apaga histórico e preserva aceites.
7. Validar os aceites obrigatórios no app; no app (Cloudflare Pages → `edusearch-app`), definir `VITE_LEGAL_TERMS_URL` e `VITE_LEGAL_PRIVACY_URL`.

## Verificações obrigatórias antes da vigência e da abertura comercial

### Cadastrais
- [x] Empresa operadora (marca empresarial), CNPJ e localização aprovados
- [ ] Nome empresarial exatamente como no cartão CNPJ (manter separado da marca)
- [ ] Endereço cadastral completo (logradouro, número, CEP), se exigido para a publicação (Decreto nº 7.962/2013, art. 2º)
- [ ] Compatibilidade do enquadramento informado (MEI) — atividades/CNAE e faturamento — com a intermediação e o recebimento da comissão

### Jurídicas
- [ ] Revisão jurídica final dos sete documentos, registrada
- [ ] Encarregado (DPO) ou confirmação da dispensa da Resolução CD/ANPD nº 2/2022 (canal `privacidade@` definido)
- [ ] Região do Supabase e mecanismo de transferência internacional (art. 33 LGPD); DPAs e suboperadores dos fornecedores
- [ ] Prazos de retenção (conta encerrada, registros financeiros e de aceite, backups e logs de fornecedores)
- [ ] Avaliação de legítimo interesse (segurança, fraude, credenciamento)
- [ ] Procedimentos internos de incidente (art. 48) e de atendimento ao titular (arts. 18 e 19)
- [ ] Aplicação do direito de arrependimento a aulas já realizadas no prazo
- [ ] Bloqueio de ações no servidor sem aceite vigente, se exigido pela orientação jurídica

### Comerciais e financeiras
- [x] Comissão padrão de 15%, fixada na reserva; Pix via AbacatePay
- [x] Cancelamento sem multa até o fim da aula; reembolso integral por solicitação manual
- [ ] **Homologação comercial da AbacatePay** e do split em produção (pagamentos de produção continuam desligados)
- [ ] Tarifas do processador, quem as suporta e como são informadas ao professor
- [ ] Prazo de processamento de reembolsos
- [ ] Prazo e condições dos repasses; documentos fiscais
- [ ] Saques: **continuam desativados** (`API_SUBACCOUNT_WITHDRAWALS_ENABLED=false`); confirmar com a AbacatePay saques diretos na subconta
- [ ] Prazo de aviso prévio para mudanças na comissão e nos documentos

### Crianças e adolescentes
Sem contas de menores de 18 anos. Qualquer abertura exige aferição de idade confiável, participação verificável dos responsáveis e revisão da Lei nº 15.211/2025 e do Decreto nº 12.880/2026.

### E-mails transacionais (Resend)
- [x] 17 templates publicados; IDs, aliases, variáveis e remetentes preservados (`apps/api/app/notifications.py`)
- [x] A API envia apenas `from`, `to` e `template`: **o Reply-To definido em cada template é respeitado** (teste `tests/test_institutional.py`)
- [ ] Conferir no painel do Resend o Reply-To por template: suporte, financeiro (reserva, pagamento, cancelamento) e segurança (acesso)

### Google OAuth
- [ ] Informar as URLs dos documentos na tela de consentimento (Branding) e verificar o app, se exigido para o escopo de agenda
