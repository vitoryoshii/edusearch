import { CheckIcon, GraduationIcon } from "@edusearch/ui";
import Section from "./Section";

const benefits = [
  "Comece pelo seu objetivo: reforço escolar, vestibular, concurso ou um novo idioma.",
  "Use os filtros de busca para comparar perfis por disciplina e disponibilidade.",
  "Consulte as informações dos professores publicados na plataforma.",
  "Acompanhe o cadastro e as etapas disponíveis para sua conta.",
];

const audiences = [
  "Ensino fundamental e médio",
  "Pré-vestibular e ENEM",
  "Graduação",
  "Concursos públicos",
  "Requalificação profissional",
  "Responsáveis em busca de apoio para filhos",
];

export default function ForStudents() {
  return (
    <Section
      id="estudantes"
      eyebrow="Para estudantes"
      title="Aprenda com quem entende o seu objetivo"
      description="Comece pelo que você deseja aprender e explore os perfis e recursos disponíveis na plataforma."
      className="bg-surface"
    >
      <div className="grid grid-cols-1 gap-10 lg:grid-cols-[1.4fr_1fr] lg:items-start">
        <ul className="grid grid-cols-1 gap-3">
          {benefits.map((b) => (
            <li key={b} className="flex items-start gap-3 rounded-card border border-line bg-bg p-5 text-fg-strong">
              <CheckIcon className="mt-0.5 h-5 w-5 shrink-0 text-success-text" />
              <span>{b}</span>
            </li>
          ))}
        </ul>
        <div className="rounded-panel bg-soft p-6 sm:p-8">
          <span className="flex h-11 w-11 items-center justify-center rounded-control bg-surface text-link">
            <GraduationIcon className="h-6 w-6" />
          </span>
          <h3 className="mt-5 text-lg font-semibold text-fg-strong">Para quem é</h3>
          <ul className="mt-4 flex flex-wrap gap-2">
            {audiences.map((a) => (
              <li key={a} className="rounded-full bg-surface px-3 py-1.5 text-sm font-medium text-fg-strong">
                {a}
              </li>
            ))}
          </ul>
          <p className="mt-5 text-sm leading-relaxed text-fg">A quantidade de perfis publicados pode variar. A contratação paga ainda não está aberta: a integração de pagamentos de produção está configurada, mas aguarda homologação comercial.</p>
        </div>
      </div>
    </Section>
  );
}
