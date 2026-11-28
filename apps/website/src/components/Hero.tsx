import { ArrowRightIcon, Badge, buttonClasses } from "@edusearch/ui";
import { STUDENT_SIGNUP_URL, TEACHER_SIGNUP_URL, trackConversion } from "../constants";

export default function Hero() {
  return (
    <section aria-labelledby="hero-titulo" className="relative isolate overflow-hidden">
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-x-0 top-0 -z-10 h-[520px] bg-gradient-to-b from-soft/80 to-transparent"
      />
      <div className="mx-auto grid w-full grid-cols-1 max-w-6xl items-center gap-12 px-5 pt-12 pb-20 sm:px-8 sm:pt-20 sm:pb-28 lg:grid-cols-[1.15fr_1fr] lg:gap-16">
        <div className="min-w-0">
          <Badge tone="primary" dot className="border border-primary/15 bg-surface">
            Uma jornada de aprendizagem
          </Badge>
          <h1
            id="hero-titulo"
            className="mt-6 text-4xl leading-[1.08] font-bold tracking-tight text-balance text-fg-strong sm:text-5xl lg:text-6xl"
          >
            Encontre o professor certo para o seu próximo passo.
          </h1>
          <p className="mt-6 max-w-xl text-lg leading-relaxed text-pretty text-fg">
            Explore perfis, use os filtros disponíveis e escolha como iniciar sua jornada de aprendizagem.
          </p>
          <div className="mt-10 flex flex-col gap-3 sm:flex-row">
            <a href={STUDENT_SIGNUP_URL} onClick={() => trackConversion("commercial_journey")} className={buttonClasses({ size: "lg" })}>Quero aprender <ArrowRightIcon className="h-5 w-5" /></a>
            <a href={TEACHER_SIGNUP_URL} onClick={() => trackConversion("commercial_journey")} className={buttonClasses({ variant: "secondary", size: "lg" })}>Quero ensinar</a>
          </div>
          <p className="mt-4 text-sm text-fg-muted">Você escolhe seu perfil depois de entrar. Perfis, agenda e outros recursos dependem da disponibilidade e da etapa de liberação da plataforma.</p>
        </div>
        <aside aria-label="Educação que começa pelo seu objetivo" className="relative min-w-0 overflow-hidden rounded-panel bg-profundo p-7 text-white shadow-raised sm:p-10">
          <span aria-hidden="true" className="absolute -right-12 -top-12 h-56 w-56 rounded-full border-[28px] border-verde-claro/10" />
          <p className="text-sm font-semibold uppercase tracking-widest text-verde-claro">EduSearch</p>
          <p className="mt-8 max-w-sm text-3xl font-semibold leading-tight text-balance sm:text-4xl">Aprender melhor começa com a conexão certa.</p>
          <p className="mt-5 max-w-sm leading-relaxed text-slate-200">Compare perfis e encontre professores alinhados aos seus objetivos de aprendizagem.</p>
          <a href="#como-funciona" className="mt-8 inline-flex min-h-11 items-center gap-2 font-semibold text-verde-claro underline underline-offset-4">Conheça a jornada <ArrowRightIcon className="h-4 w-4" /></a>
        </aside>
      </div>
    </section>
  );
}
