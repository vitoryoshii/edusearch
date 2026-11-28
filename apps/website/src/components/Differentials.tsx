import { ShieldIcon, SparkleIcon, UserIcon, VideoIcon } from "@edusearch/ui";
import Section from "./Section";

const items = [
  {
    icon: SparkleIcon,
    title: "Busca por critérios claros",
    text: "Use filtros como disciplina, disponibilidade, orçamento, experiência e modalidade para comparar os perfis publicados.",
  },
  {
    icon: ShieldIcon,
    title: "Segurança e transparência",
    text: "Professores podem preencher dados profissionais e enviar documentos pelo fluxo de credenciamento. O status depende da análise; cadastro não significa perfil verificado nem aprovação.",
  },
  {
    icon: VideoIcon,
    title: "Aulas online",
    text: "A agenda e a integração com Google Calendar/Meet estão disponíveis conforme a etapa de liberação da conta. Os agendamentos atuais são de teste e não representam contratação comercial.",
  },
  {
    icon: UserIcon,
    title: "Jornada na sua conta",
    text: "Cadastre seus objetivos e acompanhe as etapas disponíveis para seu perfil na plataforma.",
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
