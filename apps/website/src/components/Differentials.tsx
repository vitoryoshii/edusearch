import { ShieldIcon, SparkleIcon, UserIcon, VideoIcon } from "@edusearch/ui";
import Section from "./Section";

const items = [
  {
    icon: SparkleIcon,
    title: "Recomendações transparentes",
    text: "A proposta considera objetivo, disponibilidade, orçamento e metodologia de ensino quando esses critérios estão disponíveis.",
  },
  {
    icon: ShieldIcon,
    title: "Segurança e transparência",
    text: "Informações de perfil e credenciais passam pelas etapas de cadastro e análise disponíveis. Pagamentos reais ainda não estão ativos.",
  },
  {
    icon: VideoIcon,
    title: "Aulas online",
    text: "A jornada prevê agendamento e aulas online. Consulte o aplicativo para saber quais recursos estão liberados no piloto.",
  },
  {
    icon: UserIcon,
    title: "Aprendizado personalizado",
    text: "O produto está sendo desenvolvido para considerar objetivos e necessidades de aprendizagem de cada estudante.",
  },
];

export default function Differentials() {
  return (
    <Section
      id="diferenciais"
      eyebrow="Diferenciais"
      title="Conexões baseadas em necessidades reais"
      description="O diferencial do EduSearch é ir além da busca por disciplina e entender o contexto de cada estudante."
    >
      <ul className="grid grid-cols-1 gap-5 md:grid-cols-2">
        {items.map((d) => (
          <li key={d.title} className="flex gap-5 rounded-card border border-line bg-surface p-6 shadow-card sm:p-8">
            <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-control bg-primary-soft text-link">
              <d.icon className="h-6 w-6" />
            </span>
            <div>
              <h3 className="text-lg font-semibold text-fg-strong">{d.title}</h3>
              <p className="mt-2 leading-relaxed text-fg">{d.text}</p>
            </div>
          </li>
        ))}
      </ul>
    </Section>
  );
}
