import { GithubIcon, Logo } from "@edusearch/ui";
import { CHANNEL_ORDER, INSTITUTIONAL, INSTITUTIONAL_FOOTER } from "@edusearch/ui/institutional";
import { GITHUB_URL, LEGAL_LINKS, NAV_LINKS } from "../constants";

const LINK = "inline-flex min-h-9 items-center text-sm text-fg hover:text-link";

export default function Footer() {
  const [signature, cnpj, location, copyright] = INSTITUTIONAL_FOOTER;
  return (
    <footer className="border-t border-line bg-surface">
      <div className="mx-auto grid max-w-6xl grid-cols-1 gap-10 px-5 py-12 sm:px-8 lg:grid-cols-[1.1fr_2fr]">
        <div>
          <Logo className="h-8" />
          <p className="mt-4 max-w-xs text-fg">Encontre o professor certo para você.</p>
          <p className="mt-2 text-sm text-fg-muted">Plataforma de intermediação de serviços educacionais.</p>
          <a href="/contato" className="mt-4 inline-flex min-h-9 items-center text-sm font-medium text-link hover:underline">
            Contato e canais oficiais
          </a>
        </div>
        <div className="grid grid-cols-1 gap-8 sm:grid-cols-2 lg:grid-cols-4">
          <nav aria-label="Rodapé">
            <p className="text-sm font-semibold text-fg-strong">Navegação</p>
            <ul className="mt-3 space-y-1">
              {NAV_LINKS.map((l) => (
                <li key={l.href}>
                  <a href={l.href} className={LINK}>
                    {l.label}
                  </a>
                </li>
              ))}
            </ul>
          </nav>
          <nav aria-label="Documentos">
            <p className="text-sm font-semibold text-fg-strong">Documentos</p>
            <ul className="mt-3 space-y-1">
              {LEGAL_LINKS.map((l) => (
                <li key={l.href}>
                  <a href={l.href} className={LINK}>
                    {l.label}
                  </a>
                </li>
              ))}
            </ul>
          </nav>
          <div className="sm:col-span-2">
            <p className="text-sm font-semibold text-fg-strong">Atendimento</p>
            <ul className="mt-3 space-y-1" aria-label="Canais de atendimento">
              {CHANNEL_ORDER.map((key) => (
                <li key={key} className="min-w-0 text-sm">
                  <span className="text-fg-muted">{INSTITUTIONAL.channels[key].label}: </span>
                  <a href={`mailto:${INSTITUTIONAL.channels[key].email}`} className="inline-block py-1.5 break-all text-fg hover:text-link">
                    {INSTITUTIONAL.channels[key].email}
                  </a>
                </li>
              ))}
            </ul>
            <a href={GITHUB_URL} target="_blank" rel="noreferrer" className="mt-4 inline-flex min-h-9 items-center gap-2 text-sm text-fg hover:text-link">
              <GithubIcon className="h-4 w-4" />
              Código no GitHub
              <span className="sr-only"> (abre em nova aba)</span>
            </a>
          </div>
        </div>
      </div>
      <div className="border-t border-line">
        <div className="mx-auto max-w-6xl px-5 py-5 text-sm text-fg-muted sm:px-8" data-testid="institutional-signature">
          <p className="font-medium text-fg">{signature}</p>
          <p>{cnpj}</p>
          <p>{location}</p>
          <p className="mt-2">{copyright}</p>
        </div>
      </div>
    </footer>
  );
}
