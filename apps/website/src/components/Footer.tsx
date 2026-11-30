import { GithubIcon, Logo } from "@edusearch/ui";
import { INSTITUTIONAL } from "@edusearch/ui/institutional";
import { GITHUB_URL, LEGAL_LINKS, NAV_LINKS } from "../constants";

export default function Footer() {
  return (
    <footer className="border-t border-line bg-surface">
      <div className="mx-auto grid grid-cols-1 max-w-6xl gap-10 px-5 py-12 sm:px-8 md:grid-cols-[1.2fr_1fr]">
        <div>
          <Logo className="h-8" />
          <p className="mt-4 max-w-xs text-fg">Encontre o professor certo para você.</p>
          <p className="mt-4 text-sm text-fg-muted">Uma plataforma que aproxima estudantes e professores.</p>
          <ul className="mt-4 space-y-1 text-sm" aria-label="Atendimento">
            {(["support", "finance", "privacy"] as const).map((key) => (
              <li key={key}>
                <span className="text-fg-muted">{INSTITUTIONAL.channels[key].label}: </span>
                <a href={`mailto:${INSTITUTIONAL.channels[key].email}`} className="inline-flex min-h-9 items-center break-all text-fg hover:text-link">
                  {INSTITUTIONAL.channels[key].email}
                </a>
              </li>
            ))}
            <li>
              <a href="/contato" className="inline-flex min-h-9 items-center font-medium text-link hover:underline">
                Todos os canais de atendimento
              </a>
            </li>
          </ul>
          <p className="mt-3 max-w-md text-xs leading-relaxed text-fg-muted">Os documentos jurídicos estão em versão candidata e ainda não estão em vigor.</p>
        </div>
        <div className={`grid grid-cols-1 gap-8 ${LEGAL_LINKS.length ? "sm:grid-cols-3" : "sm:grid-cols-2"}`}>
          <nav aria-label="Rodapé">
            <p className="text-sm font-semibold text-fg-strong">Navegação</p>
            <ul className="mt-3 space-y-1">
              {NAV_LINKS.map((l) => (
                <li key={l.href}>
                  <a href={l.href} className="inline-flex min-h-9 items-center text-sm text-fg hover:text-link">
                    {l.label}
                  </a>
                </li>
              ))}
            </ul>
          </nav>
          <div>
            <p className="text-sm font-semibold text-fg-strong">Projeto</p>
            <a
              href={GITHUB_URL}
              target="_blank"
              rel="noreferrer"
              className="mt-3 inline-flex min-h-9 items-center gap-2 text-sm text-fg hover:text-link"
            >
              <GithubIcon className="h-4 w-4" />
              Código no GitHub
              <span className="sr-only"> (abre em nova aba)</span>
            </a>
          </div>
          {LEGAL_LINKS.length > 0 && (
            <nav aria-label="Documentos">
              <p className="text-sm font-semibold text-fg-strong">Documentos</p>
              <ul className="mt-3 space-y-1">
                {LEGAL_LINKS.map((l) => (
                  <li key={l.href}>
                    <a href={l.href} className="inline-flex min-h-9 items-center text-sm text-fg hover:text-link">
                      {l.label}
                    </a>
                  </li>
                ))}
              </ul>
            </nav>
          )}
        </div>
      </div>
      <div className="border-t border-line">
        <p className="mx-auto max-w-6xl px-5 py-5 text-sm text-fg-muted sm:px-8">
          <span data-testid="institutional-signature">
            <span className="font-medium text-fg">{INSTITUTIONAL.signature}</span> CNPJ: {INSTITUTIONAL.cnpj}.
          </span>{" "}
          <span className="whitespace-nowrap">© 2026 · Código sob Licença MIT</span>
        </p>
      </div>
    </footer>
  );
}
