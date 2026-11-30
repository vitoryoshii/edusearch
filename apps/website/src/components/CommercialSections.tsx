import { ArrowRightIcon, buttonClasses } from "@edusearch/ui";
import { INSTITUTIONAL } from "@edusearch/ui/institutional";
import Section from "./Section";
import { STUDENT_SIGNUP_URL, TEACHER_SIGNUP_URL, trackConversion } from "../constants";

const subjects = ["Matemática", "Língua Portuguesa", "Ciências", "Física", "Química", "História", "Redação", "Idiomas", "Preparação para vestibulares", "Apoio escolar"];

export function Areas() {
  return <Section id="areas" eyebrow="Áreas de conhecimento" title="Aprendizado para diferentes objetivos" description="Explore possibilidades de estudo e encontre a área que faz sentido para você.">
    <ul className="flex flex-wrap gap-3">{subjects.map((s) => <li key={s} className="rounded-full border border-line bg-surface px-4 py-2.5 text-sm font-medium text-fg-strong">{s}</li>)}</ul>
  </Section>;
}

export function Protection() {
  return <Section id="protecao" eyebrow="Cuidado em cada etapa" title="Proteção de Aula" description="Registros de check-in, confirmação, ausência, contestação e remarcação ajudam a acompanhar aulas elegíveis, conforme os recursos liberados para a conta.">
    <div className="grid grid-cols-1 gap-5 md:grid-cols-3">{[
      ["Registro da aula", "Consulte os registros e ações disponíveis na página da aula."],
      ["Acompanhamento", "Veja confirmações, ocorrências e solicitações registradas pelos participantes."],
      ["Limites claros", "A Proteção de Aula não é seguro nem garante resultado acadêmico ou reembolso."],
    ].map(([title, text]) => <article key={title} className="rounded-card border border-line bg-surface p-6"><h3 className="font-semibold text-fg-strong">{title}</h3><p className="mt-2 text-sm leading-relaxed text-fg">{text}</p></article>)}</div>
    <p className="mt-6 rounded-card bg-soft p-4 text-sm leading-relaxed text-fg">Os recursos dependem da elegibilidade da aula e da liberação na conta. Agendamentos atuais são de teste e não têm cobrança; pagamentos aguardam homologação comercial.</p>
  </Section>;
}

export function Partners() {
  return <Section id="parcerias" eyebrow="Parcerias institucionais" title="Construindo novas possibilidades de acesso" description="Escolas, organizações e projetos educacionais podem acompanhar o EduSearch e conhecer a proposta.">
    <div className="rounded-panel border border-line bg-surface p-6 sm:p-8">
      <p className="max-w-2xl leading-relaxed text-fg">Para conversar sobre parcerias, escreva para o canal comercial oficial. A resposta vem sempre de um endereço @edusearch.com.br.</p>
      <a href={`mailto:${INSTITUTIONAL.channels.commercial.email}`} onClick={() => trackConversion("institution_interest")} className={`${buttonClasses({ variant: "secondary" })} mt-5 break-all`}>
        {INSTITUTIONAL.channels.commercial.email}
      </a>
      <p className="mt-4 text-sm text-fg-muted">Esta página não coleta dados: o contato acontece pelo seu próprio e-mail.</p>
    </div>
  </Section>;
}

const questions: Array<[string, string]> = [
  ["Como começo?", "Acesse a plataforma pelo botão Quero aprender ou Quero ensinar. Depois da autenticação, escolha como deseja usar sua conta."],
  ["Já existem professores disponíveis?", "A quantidade de perfis publicados pode variar. Entre na plataforma para consultar os perfis disponíveis para sua busca."],
  ["Posso me cadastrar como professor?", "Sim. Você pode iniciar o cadastro, preencher seu perfil e acompanhar as etapas de credenciamento. Aprovação e publicação dependem da análise e dos requisitos aplicáveis."],
  ["Posso contratar e pagar uma aula agora?", "Ainda não. A integração de pagamentos de produção está configurada, mas a homologação comercial está pendente. Os agendamentos disponíveis são de teste e não confirmam uma contratação paga."],
  ["O que é Proteção de Aula?", "São recursos de registro e acompanhamento de aulas elegíveis, como check-in, confirmação, ausência, contestação e remarcação. Não é seguro nem garantia de reembolso."],
  ["A plataforma atende menores de idade?", "No momento, contas reais são destinadas a maiores de 18 anos. O atendimento a menores depende de salvaguardas verificáveis e revisão jurídica."],
];

export function FAQ() {
  return <Section id="duvidas" eyebrow="Perguntas frequentes" title="O que você precisa saber" className="bg-surface">
    <div className="divide-y divide-line rounded-panel border border-line bg-bg px-5">{questions.map(([q, a]) => <details key={q} className="group py-5"><summary className="min-h-11 cursor-pointer list-none py-2 font-semibold text-fg-strong marker:content-none focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-primary">{q}<span aria-hidden="true" className="float-right ml-4 text-link group-open:rotate-45">+</span></summary><p className="max-w-3xl pb-2 leading-relaxed text-fg">{a}</p></details>)}</div>
  </Section>;
}

export function FinalCTA() {
  return <section aria-labelledby="cta-final" className="bg-profundo py-16 sm:py-20"><div className="mx-auto flex max-w-6xl flex-col gap-8 px-5 sm:px-8 lg:flex-row lg:items-center lg:justify-between"><div><p className="text-sm font-semibold uppercase tracking-widest text-verde-claro">Seu próximo passo</p><h2 id="cta-final" className="mt-3 max-w-2xl text-3xl font-semibold text-balance text-white sm:text-4xl">Aprender ou ensinar: escolha por onde começar.</h2></div><div className="flex flex-col gap-3 sm:flex-row"><a href={STUDENT_SIGNUP_URL} onClick={() => trackConversion("commercial_journey")} className={buttonClasses({ size: "lg" })}>Quero aprender <ArrowRightIcon className="h-5 w-5" /></a><a href={TEACHER_SIGNUP_URL} onClick={() => trackConversion("commercial_journey")} className="inline-flex min-h-12 items-center justify-center rounded-control border border-white/30 px-5 font-semibold text-white hover:bg-white/10">Quero ensinar</a></div></div></section>;
}
