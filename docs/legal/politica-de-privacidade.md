---
title: Política de Privacidade
slug: politica-de-privacidade
status: candidata
version: 1.0
updated: 2026-11-29
description: Como o EduSearch trata dados pessoais de alunos, professores e visitantes, conforme a LGPD.
---

> **Versão 1.0 candidata à publicação.** Este documento ainda não está em vigor. Ele depende da validação cadastral, jurídica e comercial. Os trechos marcados como pendentes continuam sem definição.

## 1. Sobre esta Política

Esta Política explica como o EduSearch trata dados pessoais no site https://edusearch.com.br e no aplicativo https://app.edusearch.com.br, em conformidade com a Lei Geral de Proteção de Dados Pessoais (LGPD — Lei nº 13.709/2018) e o Marco Civil da Internet (Lei nº 12.965/2014).

Ela descreve os tratamentos da conta, do perfil, da busca e recomendação, do credenciamento, da agenda, da Proteção de Aula, da área de estudos, das notificações e, quando liberados, dos pagamentos.

## 2. Controlador e contatos

O controlador dos dados pessoais é a **VyteTech Solutions**, marca empresarial inscrita no CNPJ sob o nº **68.154.130/0001-12**, com enquadramento informado como MEI, responsável pelo EduSearch.

- **Nome empresarial registrado:** [[REVISAR: nome empresarial exatamente como consta no cartão CNPJ]]
- **Endereço cadastral:** [[REVISAR: endereço cadastral completo]]
- **Canal de privacidade (comunicação com titulares e com a ANPD):** privacidade@edusearch.com.br
- **Incidentes de segurança e acessos suspeitos:** seguranca@edusearch.com.br

[[REVISAR: indicação formal de encarregado (DPO) ou confirmação da dispensa prevista na Resolução CD/ANPD nº 2/2022 para agentes de pequeno porte, mantido o canal acima]]

## 3. Situação atual da Plataforma

- **Site institucional:** apresenta a plataforma e não exige cadastro. Não usa cookies de publicidade nem de análise de audiência.
- **Conta e perfil:** autenticação e cadastro reais; os dados do onboarding e do perfil ficam na sua conta.
- **Busca e recomendação:** a busca e a recomendação consultam apenas perfis credenciados e publicados.
- **Credenciamento:** professores enviam dados e documentos para análise em armazenamento privado.
- **Agenda e aulas:** disponibilidade, reservas, Proteção de Aula e área de estudos funcionam conforme a habilitação da conta.
- **Pagamentos:** a integração de produção com a AbacatePay está preparada, mas a homologação comercial está pendente. Os dados financeiros descritos na seção 7 só são tratados quando a contratação paga estiver liberada.
- **Demonstração interna:** builds de desenvolvimento e testes automatizados podem usar dados fictícios isolados. Não há demonstração pública na aplicação de produção.

## 4. Dados que tratamos hoje

| Situação | Dados | Origem |
| --- | --- | --- |
| Visita ao site ou ao aplicativo | Endereço IP, data e hora, navegador, sistema e páginas solicitadas | Coletados automaticamente pela infraestrutura de hospedagem (Cloudflare e Vercel) |
| Login com Google | Identificador da conta Google, nome, e-mail, confirmação de que o e-mail é verificado e endereço da foto de perfil | Fornecidos pelo Google, com sua autorização na tela do Google |
| Conta e sessão | Identificador interno da conta, e-mail, nome, endereço da foto, método de login, datas de criação e de último acesso e tokens de sessão | Gerados pelo serviço de autenticação (Supabase) |
| Segurança da autenticação | Registros técnicos de acesso, que podem incluir endereço IP e navegador | Serviço de autenticação [[REVISAR: confirmar os registros mantidos pelo Supabase no plano e na configuração do projeto]] |
| Login por e-mail e senha (quando liberado) | E-mail, senha protegida por hash, status de confirmação do e-mail | Informados por você |
| Perfil de uso (aluno ou professor) | Escolha entre "Quero aprender" e "Quero ensinar" | Informada por você |
| Aceite de documentos | Identificador da conta, documento, versão, contexto (por exemplo, cadastro ou reserva) e data e hora do servidor | Registrados quando você aceita ou declara ciência de um documento vigente |
| Notificações por e-mail | Nome, e-mail e dados da aula ou do pagamento usados no texto da mensagem | Gerados pela Plataforma a partir dos seus eventos |

Os dados que você envia nos formulários de onboarding e perfil — como objetivos, disciplinas, disponibilidade, biografia, valores e formação — são tratados para manter seu perfil e oferecer os recursos da conta. O registro de aceite não guarda endereço IP nem dados do navegador.

## 5. Finalidades e bases legais

| Finalidade | Dados | Base legal (LGPD, art. 7º) |
| --- | --- | --- |
| Criar e manter sua conta e permitir o login | Dados de conta e sessão | Execução de contrato ou de procedimentos preliminares (inciso V) |
| Operar perfis, busca, recomendação, agenda, aulas e área de estudos | Dados de perfil, disponibilidade e aulas | Execução de contrato (inciso V) |
| Credenciar professores e prevenir fraude documental | Dados e documentos do credenciamento | Execução de contrato (inciso V) e legítimo interesse (inciso IX) [[REVISAR: avaliação de legítimo interesse]] |
| Processar pagamentos, reembolsos e repasses, quando liberados | Dados da transação e da subconta | Execução de contrato (inciso V) e cumprimento de obrigação legal ou regulatória (inciso II) |
| Registrar aceites e comprovar a versão aceita | Registro de aceite | Exercício regular de direitos (inciso VI) e cumprimento de obrigação legal (inciso II) |
| Enviar e-mails transacionais (confirmações, lembretes, avisos de segurança) | Nome, e-mail e dados do evento | Execução de contrato (inciso V) |
| Proteger contas, prevenir fraudes e abusos | Registros técnicos e de acesso | Legítimo interesse (inciso IX) [[REVISAR: avaliação de legítimo interesse]] |
| Guardar registros de acesso exigidos por lei, quando aplicável | Registros de acesso a aplicações | Cumprimento de obrigação legal (inciso II), conforme o art. 15 do Marco Civil da Internet |
| Atender solicitações e reclamações | Dados de contato e da solicitação | Execução de contrato (inciso V) e exercício regular de direitos (inciso VI) |

Entrar com o Google **não significa consentimento** para todo e qualquer uso dos seus dados. Cada tratamento tem finalidade e base legal próprias, descritas nesta Política. Quando o consentimento for a base legal — como no compartilhamento de tópicos e anotações da aula com a área de estudos —, ele será pedido de forma específica e poderá ser revogado.

## 6. Dados de alunos e professores

- **Alunos:** objetivo de aprendizagem, disciplinas de interesse, nível, dificuldades, disponibilidade, modalidade preferida e faixa de valor por aula, para recomendar professores e organizar as aulas; itens do checklist de estudos, visíveis só para o próprio aluno.
- **Professores:** biografia, disciplinas, especialidades, formação, experiência, metodologia, valores, duração das aulas, modalidade e disponibilidade, para montar o perfil público e permitir agendamentos.
- **Credenciamento de professores:** data de nascimento (para confirmar a maioridade), instituição, formação, aceite dos termos e documentos de identidade e de formação, com armazenamento privado e acesso restrito. Verificações automáticas registram o resultado de cada requisito; a aprovação exige evidência de fonte externa, e uma reprovação só ocorre após revisão humana. Você pode pedir revisão de decisões automatizadas (art. 20 da LGPD). Nenhum documento é enviado a serviços de IA.
- **Aulas e Proteção de Aula:** horários, check-ins (registrados pelo relógio do servidor), relato de conclusão, confirmação, ausências, contestações e suas justificativas, e propostas de remarcação. Só os participantes da aula e a equipe autorizada acessam esses registros.
- **Área de estudos:** tópicos e anotações registrados pelo professor ficam visíveis aos dois participantes; o uso desse conteúdo para recursos de aprendizagem depende do consentimento explícito do aluno.

## 7. Dados financeiros e pagamentos

Os pagamentos de produção ainda não estão liberados: a homologação comercial está pendente. Quando liberados:

- o Pix é processado pela **AbacatePay**, que recebe o valor, a descrição da aula e um identificador interno da cobrança; o EduSearch guarda o estado da cobrança, os valores, a comissão e o histórico de transições;
- para receber, o professor cadastra uma subconta na AbacatePay: o CPF ou CNPJ é enviado somente ao processador e o EduSearch guarda apenas os quatro últimos dígitos;
- o EduSearch não recebe dados de cartão nem senhas bancárias; o código Pix copia e cola só é exibido ao aluno enquanto a cobrança está pendente;
- avisos do processador (webhooks) são verificados por assinatura e guardados apenas como identificador e resumo criptográfico, sem o conteúdo completo.

[[REVISAR: prazos de guarda de dados fiscais e financeiros e termos do operador AbacatePay]]

## 8. Agenda e reuniões

Conectar a agenda Google é opcional e depende de uma **autorização separada e específica**, que não faz parte do login. Ela permite ao EduSearch criar, mover e remover os eventos das suas aulas e gerar o link do Google Meet. O token dessa autorização é guardado de forma criptografada e pode ser revogado no aplicativo ou na sua conta Google. O login com Google não dá acesso à sua agenda, ao Gmail, ao Drive ou a contatos.

## 9. Recomendações

A recomendação de professores é um cálculo determinístico, sem IA generativa: a nota de 0 a 100 combina disciplina, disponibilidade, orçamento, experiência e modalidade, e cada resultado mostra os motivos da nota. São usados apenas os critérios da consulta e, se você permitir, as preferências do seu perfil de aluno. Os resultados não são vendidos nem usados para publicidade.

## 10. Serviços de terceiros que usamos hoje

| Fornecedor | Função | Dados envolvidos |
| --- | --- | --- |
| Google (Google Identity Services, Google Calendar e Meet) | Login com conta Google; eventos e links de aula, quando você conecta a agenda | Dados básicos do perfil Google; dados dos eventos das aulas |
| Supabase | Banco de dados, autenticação, sessões e armazenamento privado de documentos | Dados de conta, perfil, aulas, credenciamento e registros de segurança |
| Cloudflare | Hospedagem do site e do aplicativo, proteção contra ataques e tarefas agendadas | Dados técnicos de navegação |
| Vercel | Hospedagem da API do EduSearch | Dados técnicos das requisições |
| Resend | Envio de e-mails transacionais | Nome, e-mail e conteúdo da mensagem |
| AbacatePay (quando os pagamentos forem liberados) | Pix, divisão de valores (split), subcontas e reembolsos | Dados da transação e da subconta do professor |

Esses fornecedores atuam como operadores ou como agentes independentes, conforme seus próprios termos. Não vendemos dados pessoais.

[[REVISAR: contratos de operador (DPA) e listas de suboperadores de cada fornecedor]]

### 10.1 Dados do Google

O uso e a transferência de informações recebidas das APIs do Google seguem a Política de Dados do Usuário dos Serviços de API do Google, incluindo os requisitos de Uso Limitado. Os dados do Google são usados apenas para identificar você, manter sua conta e, se você autorizar, gerenciar os eventos das suas aulas. Não são usados para publicidade.

## 11. Cookies e armazenamento no navegador

Os detalhes estão na [Política de Cookies](politica-de-cookies.md). Em resumo, o site institucional e o aplicativo não usam cookies próprios. O aplicativo guarda a sessão (`edusearch-auth`), o perfil de uso escolhido (`edusearch-account-role:<identificador>`) e, se você escolher, o tema (`edusearch-theme`) no armazenamento local do navegador, e os arquivos do aplicativo no cache, sem dados pessoais. Senhas e o token de identificação do Google nunca são guardados no navegador pelo EduSearch.

## 12. Segurança da informação

Adotamos medidas técnicas e administrativas compatíveis com a fase do projeto, entre elas:

- conexões criptografadas (HTTPS);
- senhas armazenadas apenas como hash pelo serviço de autenticação, sem acesso da equipe;
- verificação criptográfica do login com Google (com proteção contra reutilização);
- chaves secretas mantidas fora do aplicativo e do site;
- controle de acesso em nível de linha (RLS) no banco de dados, testado automaticamente: cada pessoa só lê os próprios dados e os das aulas de que participa;
- operações financeiras e decisões de credenciamento executadas apenas pelo servidor, com trilha de auditoria;
- registros de aceite que não podem ser alterados nem apagados;
- acesso administrativo por papéis, com registro de cada consulta e decisão.

Nenhum sistema é totalmente imune a incidentes. Em caso de incidente de segurança que possa causar risco ou dano relevante, comunicaremos a ANPD e os titulares afetados, conforme o art. 48 da LGPD. Relatos podem ser enviados para seguranca@edusearch.com.br.

## 13. Compartilhamento de dados

Compartilhamos dados apenas:

- com os fornecedores da seção 10, na medida necessária para operar a Plataforma;
- entre aluno e professor, na medida necessária para combinar e realizar as aulas (por exemplo, nome, horário, disciplina e link da aula);
- com autoridades, quando houver obrigação legal, ordem judicial ou para proteger direitos.

## 14. Transferência internacional de dados

Alguns fornecedores (Google, Supabase, Cloudflare, Vercel e Resend) podem tratar dados em servidores fora do Brasil. Essas transferências ocorrem conforme o art. 33 da LGPD e a regulamentação da ANPD.

[[REVISAR: região de hospedagem do projeto Supabase, países envolvidos e mecanismo de transferência adotado, como as cláusulas-padrão contratuais aprovadas pela ANPD]]

## 15. Por quanto tempo guardamos os dados

Usamos os seguintes critérios:

- **dados da conta:** enquanto a conta estiver ativa ou enquanto forem necessários para as finalidades desta Política;
- **após o pedido de exclusão:** os dados são eliminados ou anonimizados, salvo quando a lei exigir ou permitir sua conservação (art. 16 da LGPD);
- **registros de aceite, financeiros e de auditoria:** pelo tempo necessário ao cumprimento de obrigações legais e ao exercício regular de direitos;
- **registros de acesso a aplicações:** pelo prazo exigido pelo art. 15 do Marco Civil da Internet, quando aplicável;
- **registros técnicos dos fornecedores:** conforme a configuração e os prazos de cada fornecedor;
- **dados no seu navegador:** até você sair da conta ou limpar os dados do navegador.

[[REVISAR: prazos efetivos de exclusão após o encerramento da conta, de guarda de registros financeiros e de aceite, de backups e de registros do Supabase, da Cloudflare e da Vercel]]

## 16. Seus direitos

Nos termos do art. 18 da LGPD, você pode solicitar:

- confirmação de que tratamos seus dados e acesso a eles;
- correção de dados incompletos, inexatos ou desatualizados;
- anonimização, bloqueio ou eliminação de dados desnecessários, excessivos ou tratados em desconformidade com a lei;
- portabilidade dos dados, conforme a regulamentação;
- eliminação dos dados tratados com base no consentimento;
- informação sobre com quem compartilhamos seus dados;
- informação sobre a possibilidade de não consentir e suas consequências;
- revogação do consentimento;
- oposição a tratamentos realizados com base em outras hipóteses legais, em caso de descumprimento da LGPD;
- revisão de decisões tomadas unicamente com base em tratamento automatizado (art. 20).

### 16.1 Como exercer seus direitos

Envie sua solicitação para privacidade@edusearch.com.br, a partir do e-mail da sua conta. Podemos pedir informações para confirmar sua identidade e proteger seus dados. A confirmação de existência ou o acesso aos dados serão fornecidos de forma simplificada imediatamente ou por declaração completa em até 15 dias, conforme o art. 19 da LGPD.

Você também pode apresentar reclamação à Autoridade Nacional de Proteção de Dados (ANPD).

### 16.2 Revogação do consentimento

Quando o tratamento depender do seu consentimento, você poderá revogá-lo a qualquer momento, de forma gratuita e facilitada, sem afetar os tratamentos já realizados. Revogar a autorização de acesso do EduSearch na sua conta Google interrompe novos logins com o Google e a sincronização da agenda, mas não exclui a conta no EduSearch. Para isso, faça um pedido de exclusão.

## 17. Crianças e adolescentes

O EduSearch é um produto educacional e poderá atender menores de 18 anos no futuro. Por isso:

- **no momento, não são aceitas contas reais de menores de 18 anos;**
- quando esse atendimento for liberado, os dados de crianças e adolescentes serão tratados no seu melhor interesse, conforme o art. 14 da LGPD, o Estatuto da Criança e do Adolescente e a Lei nº 15.211/2025 (ECA Digital) e sua regulamentação;
- o tratamento de dados de crianças dependerá do consentimento específico de pelo menos um dos pais ou responsável legal, nos termos da lei;
- serão adotados mecanismos confiáveis de aferição de idade (a simples autodeclaração não será considerada suficiente), ferramentas para os responsáveis, configurações de privacidade mais protetivas por padrão, coleta mínima de dados e regras de comunicação e de segurança nas aulas;
- os dados de crianças e adolescentes não serão usados para publicidade direcionada ou para criação de perfis comerciais.

Se identificarmos uma conta real de menor de 18 anos, ela será suspensa e os dados serão tratados conforme a lei.

[[REVISAR: regras definitivas para crianças e adolescentes, conforme o checklist de publicação]]

## 18. Alterações desta Política

Esta Política pode ser atualizada para refletir novas funcionalidades, fornecedores ou exigências legais. Cada versão tem número e data próprios e fica registrada no histórico. Mudanças relevantes serão comunicadas antes de entrarem em vigor e, quando necessário, será pedida nova declaração de ciência. A versão vigente e sua data ficam sempre disponíveis nesta página.

## 19. Contato

Para dúvidas sobre esta Política ou sobre seus dados: privacidade@edusearch.com.br.
