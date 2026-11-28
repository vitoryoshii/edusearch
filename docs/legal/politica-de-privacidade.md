---
title: Política de Privacidade
slug: politica-de-privacidade
status: rascunho
version: 0.1
updated: 2026-11-18
description: Como o EduSearch trata dados pessoais de alunos, professores e visitantes, conforme a LGPD.
---

> **Versão preliminar para revisão jurídica.** Este documento ainda não está em vigor. Os trechos marcados como pendentes dependem de informações do responsável pela plataforma e de validação jurídica antes da publicação.

## 1. Sobre esta Política

Esta Política explica como o EduSearch trata dados pessoais no site edusearch.com.br e no aplicativo app.edusearch.com.br, em conformidade com a Lei Geral de Proteção de Dados Pessoais (LGPD — Lei nº 13.709/2018) e o Marco Civil da Internet (Lei nº 12.965/2014).

Ela descreve os tratamentos atuais da conta, do perfil, da busca, do credenciamento e dos recursos de agenda, quando habilitados, e distingue esses recursos da contratação comercial de aulas, que aguarda homologação.

## 2. Controlador e contatos

O controlador dos dados pessoais é [[REVISAR: razão social ou nome completo do responsável]], inscrito(a) no [[REVISAR: CNPJ ou CPF]], com endereço em [[REVISAR: endereço completo]].

- **Encarregado pelo tratamento de dados (DPO) ou canal de privacidade:** [[REVISAR: nome do encarregado ou indicação do canal, considerando a Resolução CD/ANPD nº 2/2022 para agentes de pequeno porte]]
- **Contato para assuntos de privacidade:** [[REVISAR: e-mail ou canal dedicado a privacidade]]

## 3. Situação atual da Plataforma

- **Site institucional:** apresenta a plataforma e não exige cadastro. Não adicionamos cookies de publicidade ou de análise de audiência.
- **Conta e perfil:** a aplicação oferece autenticação e cadastro reais. Os dados enviados nos formulários de perfil e onboarding são persistidos na conta quando o recurso está habilitado.
- **Busca e credenciamento:** a busca consulta perfis elegíveis e publicados; professores podem enviar dados e documentos pelo fluxo de credenciamento e acompanhar o status da análise.
- **Agenda:** disponibilidade, agendamentos de teste e integração com Google Calendar/Meet estão sujeitos à habilitação da conta. Os agendamentos atuais não têm cobrança e não constituem contratação comercial.
- **Pagamentos:** a integração de produção está configurada, mas a homologação comercial está pendente. Não há contratação paga ou repasses comerciais disponíveis até a conclusão dessa etapa.
- **Demonstração interna:** builds de desenvolvimento e CI podem conter uma demonstração isolada com dados fictícios. Não há demonstração pública na aplicação de produção.

## 4. Dados que tratamos hoje

| Situação | Dados | Origem |
| --- | --- | --- |
| Visita ao site ou ao aplicativo | Endereço IP, data e hora, navegador, sistema e páginas solicitadas | Coletados automaticamente pela infraestrutura de hospedagem (Cloudflare) |
| Login com Google | Identificador da conta Google, nome, e-mail, confirmação de que o e-mail é verificado e endereço da foto de perfil | Fornecidos pelo Google, com sua autorização na tela do Google |
| Conta e sessão | Identificador interno da conta, e-mail, nome, endereço da foto, método de login, datas de criação e de último acesso e tokens de sessão | Gerados pelo serviço de autenticação (Supabase) |
| Segurança da autenticação | Registros técnicos de acesso, que podem incluir endereço IP e navegador | Serviço de autenticação [[REVISAR: confirmar os registros mantidos pelo Supabase no plano e na configuração do projeto]] |
| Login por e-mail e senha (quando liberado) | E-mail, senha protegida por hash, status de confirmação do e-mail | Informados por você |
| Preferência de perfil (aluno ou professor) | Escolha entre "Quero aprender" e "Quero ensinar" | Informada por você e associada à sua conta quando o recurso está habilitado; algumas preferências de interface ficam no navegador |

Os dados que você envia nos formulários de onboarding e perfil — como objetivos, disciplinas, disponibilidade, biografia, valores e formação — são tratados para manter seu perfil e oferecer busca e recursos da conta quando habilitados. Documentos de credenciamento são enviados para armazenamento privado e análise do processo.

Não pedimos ao Google acesso à sua agenda, ao Gmail, ao Drive ou a contatos. Pedimos apenas os dados básicos de login: identificação, e-mail e perfil.

## 5. Finalidades e bases legais

| Finalidade | Dados | Base legal (LGPD, art. 7º) |
| --- | --- | --- |
| Criar e manter sua conta e permitir o login | Dados de conta e sessão | Execução de contrato ou de procedimentos preliminares (inciso V) |
| Proteger contas, prevenir fraudes e abusos | Registros técnicos e de acesso | Legítimo interesse (inciso IX) [[REVISAR: avaliação de legítimo interesse]] |
| Guardar registros de acesso exigidos por lei, quando aplicável | Registros de acesso a aplicações | Cumprimento de obrigação legal (inciso II), conforme o art. 15 do Marco Civil da Internet |
| Entregar o site e o aplicativo com segurança | Dados técnicos de navegação | Legítimo interesse (inciso IX) |
| Atender solicitações e reclamações | Dados de contato e da solicitação | Execução de contrato (inciso V) e exercício regular de direitos (inciso VI) |
| Enviar e-mails de confirmação e de recuperação de senha (quando liberado) | E-mail | Execução de contrato (inciso V) |

Entrar com o Google **não significa consentimento** para todo e qualquer uso dos seus dados. Cada tratamento tem finalidade e base legal próprias, descritas nesta Política. Quando o consentimento for a base legal, ele será pedido de forma específica e poderá ser revogado.

## 6. Dados de alunos e professores

Quando informados no cadastro e nos recursos habilitados, tratamos:

- **Alunos:** objetivo de aprendizagem, disciplinas de interesse, nível, dificuldades, disponibilidade, modalidade preferida e faixa de valor por aula, para recomendar professores e organizar as aulas.
- **Professores:** biografia, disciplinas, especialidades, formação, experiência, metodologia, valores, duração das aulas, modalidade e disponibilidade, para montar o perfil público e permitir agendamentos.
- **Credenciamento de professores:** dados profissionais e documentos de formação, com armazenamento privado, acesso restrito e análise do processo.

Esses dados são tratados para operar a conta, o perfil, a busca e o credenciamento. Prazos e canais de exercício de direitos dependem dos dados empresariais pendentes deste documento.

## 7. Dados financeiros e pagamentos

Embora a integração de pagamentos de produção esteja configurada, sua homologação comercial está pendente e a contratação paga não está disponível. Se os pagamentos forem abertos, serão tratados os dados necessários à transação por meio da AbacatePay e os dados necessários a eventuais repasses e obrigações fiscais, com os detalhes e bases legais revisados antes da ativação. O EduSearch não deve receber dados completos de cartão ou credenciais bancárias.

[[REVISAR: processador de pagamentos, dados compartilhados, bases legais e prazos de guarda de dados fiscais]]

## 8. Agenda e reuniões

Os recursos de disponibilidade e agendamento podem usar Google Calendar e Meet quando habilitados. Conectar a agenda depende de uma **autorização separada e específica**, solicitada apenas quando você optar por usar esse recurso. Ela não faz parte do login com Google. Os agendamentos atuais são de teste e não têm cobrança.

## 9. Recomendações

O catálogo permite filtrar perfis por critérios como disciplina, disponibilidade, orçamento, experiência e modalidade. A API também contém um serviço determinístico de compatibilidade, sem IA generativa; ele só processa os dados da consulta quando chamado por um fluxo habilitado.

## 10. Serviços de terceiros que usamos hoje

| Fornecedor | Função | Dados envolvidos |
| --- | --- | --- |
| Google (Google Identity Services) | Login com conta Google | Dados básicos do perfil Google, conforme seção 4 |
| Supabase | Autenticação, contas e sessões | Dados de conta, sessão e registros de segurança |
| Cloudflare | Hospedagem, entrega do site e do aplicativo e proteção contra ataques | Dados técnicos de navegação |
| Provedor de e-mail transacional (quando o login por e-mail for liberado) | Envio de confirmação e recuperação de senha | E-mail e conteúdo da mensagem [[REVISAR: provedor de SMTP]] |

Esses fornecedores atuam como operadores ou como agentes independentes, conforme seus próprios termos. Não vendemos dados pessoais.

### 10.1 Dados do Google

O uso e a transferência de informações recebidas das APIs do Google seguem a Política de Dados do Usuário dos Serviços de API do Google, incluindo os requisitos de Uso Limitado. Os dados do Google são usados apenas para identificar você e manter sua conta no EduSearch. Não são usados para publicidade.

## 11. Cookies e armazenamento no navegador

O site institucional não usa cookies próprios. O aplicativo não usa cookies próprios e guarda informações no armazenamento local do navegador:

| Item | Onde | Para quê | Quando é apagado |
| --- | --- | --- | --- |
| `edusearch-auth` | Armazenamento local | Manter sua sessão (tokens de acesso e de renovação e dados básicos da conta) | Ao sair da conta ou limpar os dados do navegador |
| `edusearch-account-role:<identificador>` | Armazenamento local | Lembrar se você escolheu aprender ou ensinar | Ao sair da conta |
| `edusearch-theme` | Armazenamento local | Lembrar o tema claro ou escuro | Ao limpar os dados do navegador |
| Cache do aplicativo | Cache do navegador | Abrir o aplicativo mais rápido e sem conexão (apenas arquivos do aplicativo, sem dados pessoais) | Nas atualizações do aplicativo ou ao limpar o navegador |

O botão de login do Google é carregado a partir dos servidores do Google, que podem usar cookies próprios conforme a política de privacidade do Google.

Senhas e o token de identificação do Google nunca são guardados no navegador pelo EduSearch.

## 12. Segurança da informação

Adotamos medidas técnicas e administrativas compatíveis com a fase do projeto, entre elas:

- conexões criptografadas (HTTPS);
- senhas armazenadas apenas como hash pelo serviço de autenticação, sem acesso da equipe;
- verificação criptográfica do login com Google (com proteção contra reutilização);
- chaves secretas mantidas fora do aplicativo e do site;
- acesso restrito a dados de produção;
- controle de acesso no banco de dados [[REVISAR: políticas de segurança em nível de linha (RLS) revisadas e aprovadas]].

Nenhum sistema é totalmente imune a incidentes. Em caso de incidente de segurança que possa causar risco ou dano relevante, comunicaremos a ANPD e os titulares afetados, conforme o art. 48 da LGPD.

## 13. Compartilhamento de dados

Compartilhamos dados apenas:

- com os fornecedores da seção 10, na medida necessária para operar a Plataforma;
- entre aluno e professor, quando necessário para combinar e realizar aulas, quando esse recurso for liberado;
- com autoridades, quando houver obrigação legal, ordem judicial ou para proteger direitos.

## 14. Transferência internacional de dados

Alguns fornecedores (Google, Supabase e Cloudflare) podem tratar dados em servidores fora do Brasil. Essas transferências ocorrem conforme o art. 33 da LGPD e a regulamentação da ANPD.

[[REVISAR: região de hospedagem do projeto Supabase, países envolvidos e mecanismo de transferência adotado, como as cláusulas-padrão contratuais aprovadas pela ANPD]]

## 15. Por quanto tempo guardamos os dados

Usamos os seguintes critérios:

- **dados da conta:** enquanto a conta estiver ativa ou enquanto forem necessários para as finalidades desta Política;
- **após o pedido de exclusão:** os dados são eliminados ou anonimizados, salvo quando a lei exigir ou permitir sua conservação (art. 16 da LGPD);
- **registros de acesso a aplicações:** pelo prazo exigido pelo art. 15 do Marco Civil da Internet, quando aplicável;
- **registros técnicos dos fornecedores:** conforme a configuração e os prazos de cada fornecedor;
- **dados no seu navegador:** até você sair da conta ou limpar os dados do navegador, conforme a seção 11.

[[REVISAR: prazos efetivos de exclusão após o encerramento da conta, prazos de backups e de registros do Supabase e da Cloudflare]]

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

Envie sua solicitação para [[REVISAR: canal de privacidade]]. Podemos pedir informações para confirmar sua identidade e proteger seus dados. A confirmação de existência ou o acesso aos dados serão fornecidos de forma simplificada imediatamente ou por declaração completa em até 15 dias, conforme o art. 19 da LGPD.

Você também pode apresentar reclamação à Autoridade Nacional de Proteção de Dados (ANPD).

### 16.2 Revogação do consentimento

Quando o tratamento depender do seu consentimento, você poderá revogá-lo a qualquer momento, de forma gratuita e facilitada, sem afetar os tratamentos já realizados. Revogar a autorização de acesso do EduSearch na sua conta Google interrompe novos logins com o Google, mas não exclui a conta no EduSearch. Para isso, faça um pedido de exclusão.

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

Esta Política pode ser atualizada para refletir novas funcionalidades, fornecedores ou exigências legais. Mudanças relevantes, especialmente o início dos tratamentos planejados, serão comunicadas antes de entrarem em vigor. A versão vigente e sua data ficam sempre disponíveis nesta página.

## 19. Contato

Para dúvidas sobre esta Política ou sobre seus dados: [[REVISAR: canal de privacidade]].
