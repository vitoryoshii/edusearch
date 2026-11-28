# edusearch-lesson-protection-cron

Cloudflare Worker **somente agendado** (`*/15 * * * *`) que aciona a varredura da Proteção de Aula:

```
POST https://api.edusearch.com.br/v1/internal/lessons/protection-sweep
X-Lesson-Sweep-Secret: <LESSON_SWEEP_SECRET>
```

A API executa `private.lesson_protection_sweep(lote)`: aulas que começaram passam a "em andamento" ou "aguardando confirmação", e aulas com **check-in dos dois, relato do professor e janela de contestação encerrada sem disputa** são concluídas (a parcela fica elegível). Sem essas evidências nada é concluído. A varredura é idempotente e usa `FOR UPDATE SKIP LOCKED`.

- Sem rota HTTP nem `workers.dev` (`fetch` responde 404).
- Timeout de 25 s, `redirect: manual`, uma execução por isolate, logs só com contadores.
- **Segredo próprio** (`LESSON_SWEEP_SECRET`, ≥ 32 caracteres), diferente do Trust Engine e das notificações. Na API: `API_LESSON_PROTECTION_SWEEP_SECRET` (mesmo valor). Sem ele, o endpoint responde 401.

## Implantação (somente com autorização)

```bash
cd workers/lesson-protection-cron
npx wrangler secret put LESSON_SWEEP_SECRET
npx wrangler deploy --dry-run   # conferir
npx wrangler deploy
```

Testes: `node --test test/dispatch.test.ts`.
