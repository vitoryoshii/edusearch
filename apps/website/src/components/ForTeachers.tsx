import { CheckIcon, ArrowRightIcon, buttonClasses } from "@edusearch/ui";
import Section from "./Section";
import { TEACHER_SIGNUP_URL, trackConversion } from "../constants";

const benefits = [
  "Perfil profissional com suas informações, credenciais e metodologia.",
  "Apresente suas especialidades e sua experiência profissional.",
  "Informe como você ensina e quais objetivos pode apoiar.",
  "Conclua as etapas de cadastro e credenciamento disponíveis no piloto.",
];

export default function ForTeachers() {
  return (
    <Section
      id="professores"
      eyebrow="Para professores"
      title="Mais tempo ensinando, menos tempo procurando alunos"
      description="O EduSearch está sendo pensado para que professores encontrem estudantes que realmente combinam com sua forma de ensinar."
      dark
    >
      <div className="grid grid-cols-1 gap-10 lg:grid-cols-[1.4fr_1fr] lg:items-start">
        <ul className="grid grid-cols-1 gap-3">
          {benefits.map((b) => (
            <li key={b} className="flex items-start gap-3 rounded-card border border-white/10 bg-white/5 p-5 text-slate-100">
              <CheckIcon className="mt-0.5 h-5 w-5 shrink-0 text-verde-claro" />
              <span>{b}</span>
            </li>
          ))}
        </ul>
        <div className="rounded-panel border border-white/10 bg-white/5 p-6 sm:p-8">
          <h3 className="text-lg font-semibold text-white">Comece seu cadastro</h3>
          <p className="mt-3 leading-relaxed text-slate-300">
            Perfis públicos e contratação de aulas dependem das etapas de credenciamento e dos recursos liberados. O cadastro não garante publicação, alunos ou remuneração.
          </p>
          <a href={TEACHER_SIGNUP_URL} onClick={() => trackConversion("teacher_signup")} className={`${buttonClasses({ size: "lg" })} mt-6`}>Quero ensinar <ArrowRightIcon className="h-5 w-5" /></a>
        </div>
      </div>
    </Section>
  );
}
