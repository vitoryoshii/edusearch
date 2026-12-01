# Configuração de produção — edusearch-app

Aplicar somente em Cloudflare Pages → edusearch-app → Production. Preview e CI mantêm suas configurações atuais. Não copiar secrets para arquivos.

```dotenv
VITE_STAGE_GOOGLE_AUTH=production
VITE_STAGE_PROFILE_PERSISTENCE=production
VITE_STAGE_SCHEDULING=production
VITE_STAGE_EMAIL_AUTH=off
VITE_STAGE_EMAIL_SIGNUP=off
VITE_DEMO_MODE=off
VITE_LEGAL_TERMS_URL=https://edusearch.com.br/termos-de-uso
VITE_LEGAL_PRIVACY_URL=https://edusearch.com.br/politica-de-privacidade
```

Configuração preparada; ainda não aplicada. URLs não comprovam vigência: publicar e conferir os documentos e promover as versões antes de liberar a operação comercial. Manter VITE_STAGE_PAYMENTS no valor atual até homologação financeira e vigência jurídica comprovadas. O backend continua sendo responsável pelo ambiente efetivo de cada cobrança. Manter API_SUBACCOUNT_WITHDRAWALS_ENABLED=false.

Auditoria inicial do painel em 30/11/2026: produção com perfil e agenda `testing`, pagamentos `sandbox`; preview com pagamentos `off`. Nenhum secret alterado. O código permite agenda production somente quando os pré-requisitos de autenticação, persistência e links jurídicos também permitem production.

Avisos preservados: cobrança e financeiro usam `environment` da API; simulação Pix exige sandbox na resposta e no recurso; demonstração depende de VITE_DEMO_MODE=on. Configurações distingue login Google da autorização separada de Agenda/Meet; o status real da conexão permanece na Agenda.
