import type { ReactNode } from "react";
import { Logo } from "@edusearch/ui";
import { COMPACT_COPYRIGHT } from "@edusearch/ui/institutional";
import { CONTACT_URL, legalDocUrl } from "../lib/legalDocs";
import { EntryBackdrop } from "./EntryBackdrop";

/**
 * Moldura das telas de acesso: branco-gelo, curvas da marca, logo centralizado
 * (é o h1: nome acessível "EduSearch") e rodapé discreto.
 *
 * Coluna única centrada nos dois eixos: logo → slogan → ações, com o mesmo ritmo
 * vertical em qualquer largura. O rodapé fica fora do <main> e não desloca o centro.
 */
export function EntryFrame({ children, subtitle }: { children: ReactNode; subtitle?: string }) {
  return (
    <div data-entry-frame className="relative isolate flex min-h-dvh flex-col overflow-hidden bg-bg pt-[env(safe-area-inset-top)] pb-[env(safe-area-inset-bottom)]">
      <EntryBackdrop />
      {/* Respiro lateral de 24px, ou a safe area (entalhe em paisagem no PWA), o que for maior. */}
      <main
        id="conteudo-principal"
        className="relative z-10 flex flex-1 flex-col items-center justify-center pr-[max(1.5rem,env(safe-area-inset-right))] pl-[max(1.5rem,env(safe-area-inset-left))] py-16 sm:py-20"
      >
        <div className="w-full max-w-[22rem] animate-slide-up" data-testid="entry-column">
          <div className="text-center">
            <h1>
              <Logo className="mx-auto h-12 sm:h-14" />
            </h1>
            {subtitle && (
              <p className="mt-4 text-lg font-medium tracking-tight text-balance text-fg-strong sm:text-xl" data-testid="entry-subtitle">
                {subtitle}
              </p>
            )}
          </div>
          <div className="mt-9 sm:mt-10">{children}</div>
        </div>
      </main>
      <EntryFooter />
    </div>
  );
}

/**
 * Rodapé das telas de acesso: só os links essenciais e o copyright curto.
 *
 * A identificação empresarial completa (assinatura, CNPJ e localização) continua no website, nas
 * páginas jurídicas, na página de contato e nas Configurações da conta — não é repetida aqui.
 * Os links apenas dão acesso aos documentos: não registram aceite (o aceite versionado acontece
 * depois do login, em LegalAcceptanceGate).
 */
export function EntryFooter() {
  const links = [
    { href: legalDocUrl("terms"), label: "Termos de Uso" },
    { href: legalDocUrl("privacy"), label: "Privacidade" },
    { href: CONTACT_URL, label: "Ajuda" },
  ];
  return (
    <footer className="relative z-10 px-4 pb-5 text-center text-xs text-fg-muted" data-testid="entry-footer">
      {/* Fundo sólido da página: legível sobre as curvas decorativas, sem borda nem sombra. */}
      <div className="mx-auto w-fit max-w-full rounded-2xl bg-bg px-3 pb-1.5">
        <nav aria-label="Links institucionais">
          <ul className="flex flex-wrap items-center justify-center">
            {links.map((l, i) => (
              <li key={l.label} className="flex items-center">
                {i > 0 && (
                  <span aria-hidden="true" className="px-1 text-fg-muted">
                    ·
                  </span>
                )}
                <a
                  href={l.href}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex min-h-11 items-center px-1.5 font-medium text-fg underline-offset-4 hover:text-link hover:underline"
                >
                  {l.label}
                  <span className="sr-only"> (abre em nova aba)</span>
                </a>
              </li>
            ))}
          </ul>
        </nav>
        <p data-testid="entry-copyright">{COMPACT_COPYRIGHT}</p>
      </div>
    </footer>
  );
}
