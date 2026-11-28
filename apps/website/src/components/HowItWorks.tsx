import { CalendarIcon, ChatIcon, SearchIcon, TrendIcon } from "@edusearch/ui";
import Section from "./Section";

const steps = [
  {
    icon: ChatIcon,
    title: "Conte o que deseja aprender.",
    text: "Descreva seu objetivo, seu nível atual, sua disponibilidade e quanto pode investir.",
  },
  {
    icon: SearchIcon,
    title: "Conheça os perfis disponíveis.",
    text: "Consulte os perfis publicados e compare as informações disponíveis.",
  },
  {
    icon: CalendarIcon,
    title: "Consulte a disponibilidade.",
    text: "Consulte a disponibilidade e use os recursos de agenda liberados para sua conta. Os agendamentos atuais são de teste, sem cobrança.",
  },
  {
    icon: TrendIcon,
    title: "Acompanhe sua jornada.",
    text: "Conheça as próximas etapas disponíveis para o seu perfil.",
  },
];

export default function HowItWorks() {
  return (
    <Section
      id="como-funciona"
      eyebrow="Como funciona"
      title="Uma jornada que começa pelo seu objetivo"
      description="Uma jornada direta para encontrar perfis, consultar disponibilidade e acompanhar as etapas liberadas na sua conta."
      className="bg-surface"
    >
      <ol className="grid grid-cols-1 gap-5 sm:grid-cols-2 lg:grid-cols-4">
        {steps.map((s, i) => (
          <li key={s.title} className="rounded-card border border-line bg-bg p-6">
            <div className="flex items-center justify-between">
              <span className="flex h-11 w-11 items-center justify-center rounded-control bg-primary text-primary-fg">
                <s.icon className="h-5 w-5" />
              </span>
              <span className="text-sm font-semibold text-fg-muted tabular-nums" aria-hidden="true">
                0{i + 1}
              </span>
            </div>
            <h3 className="mt-6 text-lg font-semibold text-fg-strong">{s.title}</h3>
            <p className="mt-2 text-sm leading-relaxed text-fg">{s.text}</p>
          </li>
        ))}
      </ol>
    </Section>
  );
}
