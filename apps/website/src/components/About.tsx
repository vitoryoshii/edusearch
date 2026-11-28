import Section from "./Section";

const facts = [
  { label: "Evento", value: "HackBrasil 2026" },
  { label: "Trilha", value: "03 — Acesso à Educação" },
  { label: "Status", value: "Em desenvolvimento" },
];

export default function About() {
  return (
    <Section id="sobre" eyebrow="Sobre o EduSearch" title="Tornar o professor certo acessível a mais pessoas">
      <div className="grid grid-cols-1 gap-10 lg:grid-cols-[1.4fr_1fr]">
        <div className="space-y-5 text-lg leading-relaxed text-pretty text-fg">
          <p>
            O <strong className="font-semibold text-fg-strong">EduSearch</strong> é um marketplace
            educacional em desenvolvimento para aproximar estudantes e professores por meio de
            recomendações transparentes. A proposta considera objetivos de aprendizagem,
            disponibilidade, orçamento e metodologia de ensino.
          </p>
          <p>
            O projeto está sendo desenvolvido para o{" "}
            <strong className="font-semibold text-fg-strong">HackBrasil 2026</strong>, na{" "}
            <strong className="font-semibold text-fg-strong">Trilha 03 — Acesso à Educação</strong>.
            O piloto está em evolução. A disponibilidade de perfis, contratação e recursos pode
            variar; pagamentos de aulas reais ainda não estão ativos.
          </p>
        </div>
        <dl className="grid grid-cols-1 gap-3 self-start">
          {facts.map((f) => (
            <div key={f.label} className="rounded-card border border-line bg-surface p-5 shadow-card">
              <dt className="text-sm text-fg-muted">{f.label}</dt>
              <dd className="mt-1 font-semibold text-fg-strong">{f.value}</dd>
            </div>
          ))}
        </dl>
      </div>
    </Section>
  );
}
