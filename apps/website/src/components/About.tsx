import Section from "./Section";

const facts = [
  { label: "Busca", value: "Perfis e filtros" },
  { label: "Para quem", value: "Alunos e professores" },
  { label: "Pagamentos", value: "Homologação comercial pendente" },
];

export default function About() {
  return (
    <Section id="sobre" eyebrow="Sobre o EduSearch" title="Tornar o professor certo acessível a mais pessoas">
      <div className="grid grid-cols-1 gap-10 lg:grid-cols-[1.4fr_1fr]">
        <div className="space-y-5 text-lg leading-relaxed text-pretty text-fg">
          <p>
            O <strong className="font-semibold text-fg-strong">EduSearch</strong> é uma plataforma
            educacional que aproxima estudantes e professores. A busca oferece filtros para comparar
            perfis por critérios como disciplina, disponibilidade, orçamento e modalidade.
          </p>
          <p>
            Cadastro, busca, agenda e credenciamento têm etapas próprias de liberação e podem variar
            conforme a conta. A integração de pagamentos de produção está configurada, mas a
            homologação comercial ainda está pendente; por isso, a contratação paga não está aberta.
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
