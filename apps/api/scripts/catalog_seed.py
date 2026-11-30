"""Seed do Catálogo Acadêmico V1: dados reais e a migration idempotente gerada a partir deles.

    python scripts/catalog_seed.py   (em apps/api) → regrava
    supabase/migrations/20261202090200_academic_catalog_seed.sql

O CI confere que a migration está em dia com estes dados e que não há duplicidades (nomes, slugs,
chaves sem acento, sinônimos que colidem com nomes). Idempotente: ``on conflict do nothing`` —
reaplicar não altera nada nem desfaz edições feitas no Admin. As 13 disciplinas originais mantêm
slug, nome e id; só recebem a categoria (se ainda não tiverem uma).
"""

from __future__ import annotations

import sys
from pathlib import Path

API = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(API))

from app.catalog import catalog_key, catalog_slug  # noqa: E402

REPO = API.parents[1]
OUTPUT = REPO / "supabase" / "migrations" / "20261202090200_academic_catalog_seed.sql"

# Disciplinas já existentes (migration 20261119120000): slug e nome não mudam.
LEGACY = {
    "matematica": "Matemática",
    "portugues": "Português",
    "redacao": "Redação",
    "fisica": "Física",
    "quimica": "Química",
    "biologia": "Biologia",
    "historia": "História",
    "geografia": "Geografia",
    "ingles": "Inglês",
    "espanhol": "Espanhol",
    "programacao": "Programação",
    "filosofia": "Filosofia",
    "sociologia": "Sociologia",
}

S = tuple[str, str | None, tuple[str, ...]]  # (nome, slug explícito, sinônimos)


def s(name: str, *aliases: str, slug: str | None = None) -> S:
    return (name, slug, aliases)


# fmt: off
# (slug, nome, descrição, disciplinas)
CATEGORIES: list[tuple[str, str, str, list[S]]] = [
    ("educacao-basica", "Educação básica", "Disciplinas do ensino fundamental e médio.", [
        s("Matemática"), s("Português", "Língua Portuguesa"), s("Redação", "Produção de texto", "Produção textual"),
        s("Literatura"), s("Física"), s("Química"), s("Biologia"), s("Ciências", "Ciências Naturais"),
        s("História"), s("Geografia"), s("Filosofia"), s("Sociologia"), s("Artes"), s("Educação Física"),
        s("Alfabetização", "Letramento"),
    ]),
    ("ciencias-exatas", "Ciências exatas", "Matemática, física e química do ensino superior.", [
        s("Cálculo Diferencial e Integral", "Cálculo", "Cálculo I"), s("Cálculo Vetorial", "Cálculo III"),
        s("Álgebra Linear"), s("Geometria Analítica"), s("Equações Diferenciais", "EDO"), s("Estatística"),
        s("Probabilidade"), s("Matemática Discreta"), s("Análise Real"), s("Cálculo Numérico", "Métodos Numéricos"),
        s("Pesquisa Operacional"), s("Mecânica Clássica"), s("Eletromagnetismo"), s("Física Moderna"),
        s("Mecânica Quântica", "Física Quântica"), s("Química Orgânica"), s("Química Inorgânica"),
        s("Química Analítica"), s("Físico-Química"), s("Astronomia"), s("Geologia"),
    ]),
    ("engenharias", "Engenharias", "Disciplinas dos cursos de engenharia.", [
        s("Desenho Técnico"), s("Resistência dos Materiais"), s("Mecânica Geral", "Estática"), s("Termodinâmica"),
        s("Mecânica dos Fluidos"), s("Fenômenos de Transporte"), s("Circuitos Elétricos"), s("Eletrônica Analógica"),
        s("Eletrônica Digital", "Sistemas Digitais"), s("Sistemas de Controle", "Controle e Automação"),
        s("Máquinas Elétricas"), s("Sistemas de Potência"), s("Ciência dos Materiais"), s("Hidráulica"),
        s("Topografia"), s("Concreto Armado"), s("Teoria das Estruturas", "Análise Estrutural"),
        s("Processos de Fabricação"), s("Elementos de Máquinas"), s("Sinais e Sistemas"),
        s("Engenharia Econômica"), s("Sistemas Embarcados", "Microcontroladores", "Arduino"),
        s("Instrumentação Industrial"),
    ]),
    ("tecnologia", "Tecnologia e computação", "Programação, dados, infraestrutura e ferramentas digitais.", [
        s("Programação", "Programação de computadores"), s("Lógica de Programação"),
        s("Algoritmos e Estruturas de Dados", "Estruturas de Dados"), s("Python"), s("JavaScript"), s("TypeScript"),
        s("Java"), s("Linguagem C", slug="linguagem-c"), s("C++", "CPP", slug="cpp"), s("C#", "CSharp", slug="csharp"),
        s("Go", "Golang"), s("Rust"), s("PHP"), s("Kotlin"), s("Swift"), s("Ruby"),
        s("Linguagem R", slug="linguagem-r"), s("SQL e Bancos de Dados", "Banco de Dados", "SQL"),
        s("HTML e CSS"), s("Desenvolvimento Web"), s("Desenvolvimento Front-end", "Front-end"),
        s("Desenvolvimento Back-end", "Back-end"), s("Desenvolvimento Mobile", "Desenvolvimento de aplicativos"),
        s("Ciência de Dados", "Data Science"), s("Análise de Dados"), s("Machine Learning", "Aprendizado de Máquina"),
        s("Inteligência Artificial", "IA"), s("Deep Learning", "Aprendizado Profundo"),
        s("Computação em Nuvem", "Cloud Computing"), s("DevOps"), s("Redes de Computadores"),
        s("Segurança da Informação", "Cibersegurança", "Cybersecurity"), s("Sistemas Operacionais"), s("Linux"),
        s("Git e Controle de Versão", "Git"), s("Engenharia de Software"), s("Testes de Software", "QA"),
        s("Arquitetura de Computadores"), s("Excel", "Microsoft Excel", "Planilhas"), s("Power BI"),
        s("Informática Básica"), s("Pacote Office", "Microsoft Office"), s("Desenvolvimento de Jogos", "Game Dev"),
        s("Robótica"),
    ]),
    ("idiomas", "Idiomas", "Línguas estrangeiras, Libras e português para estrangeiros.", [
        s("Inglês"), s("Espanhol"), s("Francês"), s("Alemão"), s("Italiano"), s("Japonês"), s("Mandarim", "Chinês"),
        s("Coreano"), s("Russo"), s("Árabe"), s("Hebraico"), s("Português para Estrangeiros", "PLE"),
        s("Libras", "Língua Brasileira de Sinais"), s("Latim"), s("Grego Antigo"), s("Holandês"), s("Sueco"),
        s("Turco"), s("Hindi"), s("Polonês"), s("Esperanto"), s("Catalão"),
    ]),
    ("musica", "Música", "Instrumentos, canto, teoria e produção musical.", [
        s("Violão"), s("Guitarra"), s("Contrabaixo", "Baixo elétrico"), s("Piano"), s("Teclado"), s("Bateria"),
        s("Percussão"), s("Canto"), s("Violino"), s("Violoncelo", "Cello"), s("Flauta Transversal"),
        s("Flauta Doce"), s("Saxofone"), s("Trompete"), s("Clarinete"), s("Ukulele"), s("Cavaquinho"),
        s("Acordeão", "Sanfona"), s("Viola Caipira"), s("Teoria Musical", "Teoria da Música"),
        s("Harmonia Musical"), s("Percepção Musical"), s("Produção Musical"), s("Composição Musical"),
    ]),
    ("artes-e-design", "Artes e design", "Artes visuais, cênicas e design.", [
        s("Desenho"), s("Pintura"), s("Ilustração Digital"), s("Fotografia"), s("Edição de Vídeo"),
        s("Design Gráfico"), s("UX/UI Design", "UX Design", "UI Design", slug="ux-ui-design"),
        s("Teatro", "Artes Cênicas"), s("Dança"), s("Balé", "Ballet"), s("História da Arte"), s("Escultura"),
        s("Cerâmica"), s("Modelagem 3D"), s("Animação"), s("Caligrafia"), s("Costura"), s("Design de Interiores"),
    ]),
    ("negocios-e-financas", "Negócios e finanças", "Gestão, economia, contabilidade e mercado.", [
        s("Administração"), s("Contabilidade"), s("Contabilidade de Custos"), s("Economia"), s("Microeconomia"),
        s("Macroeconomia"), s("Matemática Financeira"), s("Finanças Pessoais", "Educação Financeira"),
        s("Finanças Corporativas"), s("Investimentos", "Mercado Financeiro"), s("Marketing"),
        s("Marketing Digital"), s("Empreendedorismo"), s("Gestão de Projetos"),
        s("Gestão de Pessoas", "Recursos Humanos"), s("Logística"), s("Vendas"), s("Planejamento Estratégico"),
        s("Comércio Exterior"), s("Gestão da Qualidade"),
    ]),
    ("direito", "Direito", "Disciplinas jurídicas e preparação para o Exame da OAB.", [
        s("Introdução ao Estudo do Direito", "IED"), s("Direito Constitucional"), s("Direito Civil"),
        s("Direito Penal"), s("Direito Administrativo"), s("Direito Tributário"), s("Direito do Trabalho"),
        s("Direito Processual Civil", "Processo Civil"), s("Direito Processual Penal", "Processo Penal"),
        s("Direito Empresarial"), s("Direito do Consumidor"), s("Direito Ambiental"), s("Direito Internacional"),
        s("Direito Previdenciário"), s("Direito Digital"), s("Direitos Humanos"),
    ]),
    ("saude", "Saúde", "Ciências da saúde e biomédicas.", [
        s("Anatomia"), s("Fisiologia"), s("Bioquímica"), s("Farmacologia"), s("Histologia"), s("Microbiologia"),
        s("Imunologia"), s("Patologia"), s("Genética"), s("Embriologia"), s("Parasitologia"), s("Biofísica"),
        s("Neuroanatomia"), s("Semiologia"), s("Epidemiologia"), s("Bioestatística"),
        s("Saúde Pública", "Saúde Coletiva"), s("Enfermagem"), s("Nutrição"), s("Primeiros Socorros"),
    ]),
    ("ciencias-humanas", "Ciências humanas e sociais", "Humanidades e ciências sociais do ensino superior.", [
        s("Psicologia"), s("Antropologia"), s("Ciência Política"), s("Pedagogia"), s("Didática"),
        s("Metodologia Científica"), s("Linguística"), s("Teoria Literária"), s("Relações Internacionais"),
        s("Jornalismo"), s("Teologia"), s("Educação Inclusiva", "Educação Especial"),
    ]),
    ("cursos-tecnicos", "Cursos técnicos", "Formação técnica e profissionalizante.", [
        s("Eletrotécnica"), s("Mecatrônica"), s("Edificações"), s("Segurança do Trabalho"),
        s("Instalações Elétricas"), s("Mecânica Automotiva"), s("Refrigeração e Climatização"), s("Soldagem"),
        s("Radiologia"), s("Análises Clínicas"), s("Automação Industrial", "CLP"), s("Gastronomia"),
        s("Agropecuária"),
    ]),
    ("concursos", "Concursos públicos", "Disciplinas típicas de editais.", [
        s("Raciocínio Lógico", "Raciocínio Lógico-Matemático", "RLM"), s("Atualidades"),
        s("Informática para Concursos"), s("Contabilidade Pública"), s("Administração Pública"),
        s("Arquivologia"), s("Orçamento Público", "AFO"), s("Ética no Serviço Público"),
    ]),
    ("preparacao-profissional", "Preparação profissional", "Comunicação, carreira e habilidades profissionais.", [
        s("Oratória", "Falar em público"), s("Escrita Acadêmica", "TCC", "Trabalho de Conclusão de Curso"),
        s("Comunicação Empresarial"), s("Preparação para Entrevistas"),
        s("Orientação de Carreira", "Orientação Vocacional"), s("Liderança"), s("Negociação"),
        s("Inteligência Emocional"), s("Produtividade e Gestão do Tempo"),
    ]),
    ("habilidades-e-lazer", "Habilidades e lazer", "Jogos, culinária, bem-estar e artesanato.", [
        s("Xadrez"), s("Culinária"), s("Yoga"), s("Meditação"), s("Tricô e Crochê"), s("Natação"),
    ]),
]

# (nome, slug da disciplina ou None para especialidade geral)
SPECIALTIES: list[tuple[str, str | None]] = [
    ("ENEM", None), ("Vestibulares tradicionais", None), ("Reforço escolar", None),
    ("Educação de Jovens e Adultos (EJA)", None), ("Aprendizagem inclusiva (TDAH, dislexia, TEA)", None),
    ("Residência médica", None), ("Revalida", None), ("Exame da OAB – 1ª fase", None),
    ("Matemática básica", "matematica"), ("Álgebra", "matematica"), ("Geometria", "matematica"),
    ("Trigonometria", "matematica"), ("Funções", "matematica"), ("Análise combinatória", "matematica"),
    ("OBMEP", "matematica"), ("Matemática para concursos", "matematica"),
    ("Gramática", "portugues"), ("Interpretação de texto", "portugues"), ("Português para concursos", "portugues"),
    ("Redação para o ENEM", "redacao"), ("Redação para vestibulares", "redacao"), ("Redação oficial", "redacao"),
    ("Literatura brasileira", "literatura"), ("Literatura portuguesa", "literatura"),
    ("Cinemática e dinâmica", "fisica"), ("Eletricidade", "fisica"), ("Óptica", "fisica"), ("Termologia", "fisica"),
    ("Ondulatória", "fisica"), ("Olimpíada Brasileira de Física (OBF)", "fisica"),
    ("Estequiometria", "quimica"), ("Eletroquímica", "quimica"), ("Química orgânica no ensino médio", "quimica"),
    ("Citologia", "biologia"), ("Ecologia", "biologia"), ("Evolução", "biologia"), ("Botânica", "biologia"),
    ("Zoologia", "biologia"),
    ("História do Brasil", "historia"), ("História geral", "historia"), ("História contemporânea", "historia"),
    ("Geopolítica", "geografia"), ("Cartografia", "geografia"), ("Geografia física", "geografia"),
    ("Cálculo para engenharia", "calculo-diferencial-e-integral"), ("Estatística para concursos", "estatistica"),
    ("Conversação em inglês", "ingles"), ("Inglês para negócios", "ingles"), ("TOEFL", "ingles"),
    ("IELTS", "ingles"), ("Exames de Cambridge", "ingles"), ("Inglês para viagens", "ingles"),
    ("Inglês para crianças", "ingles"), ("Pronúncia em inglês", "ingles"), ("Entrevistas de emprego em inglês", "ingles"),
    ("Conversação em espanhol", "espanhol"), ("DELE", "espanhol"), ("Espanhol para negócios", "espanhol"),
    ("DELF e DALF", "frances"), ("Goethe-Zertifikat", "alemao"), ("JLPT", "japones"), ("HSK", "mandarim"),
    ("Celpe-Bras", "portugues-para-estrangeiros"),
    ("Análise de dados com pandas", "python"), ("Django", "python"), ("FastAPI", "python"),
    ("Automação com Python", "python"), ("React", "javascript"), ("Node.js", "javascript"), ("Vue.js", "javascript"),
    ("Angular", "typescript"), ("Spring Boot", "java"), ("PostgreSQL", "sql-e-bancos-de-dados"),
    ("Modelagem de dados", "sql-e-bancos-de-dados"), ("Fórmulas avançadas", "excel"), ("Tabelas dinâmicas", "excel"),
    ("VBA e macros", "excel"), ("Flutter", "desenvolvimento-mobile"), ("React Native", "desenvolvimento-mobile"),
    ("AWS", "computacao-em-nuvem"), ("Microsoft Azure", "computacao-em-nuvem"), ("Google Cloud", "computacao-em-nuvem"),
    ("Docker", "devops"), ("Kubernetes", "devops"), ("Visão computacional", "machine-learning"),
    ("Processamento de linguagem natural", "machine-learning"), ("Testes de invasão (pentest)", "seguranca-da-informacao"),
    ("Piano clássico", "piano"), ("Piano popular", "piano"), ("Violão popular", "violao"),
    ("Violão clássico", "violao"), ("Fingerstyle", "violao"), ("Blues e rock", "guitarra"),
    ("Técnica vocal", "canto"), ("Canto lírico", "canto"), ("Canto popular", "canto"),
    ("Leitura de partitura", "teoria-musical"), ("Mixagem e masterização", "producao-musical"),
    ("Desenho de observação", "desenho"), ("Mangá", "desenho"), ("Desenho de figura humana", "desenho"),
    ("Aquarela", "pintura"), ("Pintura a óleo", "pintura"), ("Fotografia de retrato", "fotografia"),
    ("Fotografia com celular", "fotografia"), ("Edição para redes sociais", "edicao-de-video"),
    ("DaVinci Resolve", "edicao-de-video"), ("Identidade visual", "design-grafico"),
    ("Adobe Photoshop", "design-grafico"), ("Adobe Illustrator", "design-grafico"), ("Figma", "ux-ui-design"),
    ("Normas IFRS", "contabilidade"), ("Renda fixa", "investimentos"), ("Renda variável", "investimentos"),
    ("CPA-10", "investimentos"), ("CPA-20", "investimentos"), ("CEA", "investimentos"),
    ("Tráfego pago", "marketing-digital"), ("SEO", "marketing-digital"), ("Marketing de conteúdo", "marketing-digital"),
    ("Gestão de redes sociais", "marketing-digital"), ("Scrum e métodos ágeis", "gestao-de-projetos"),
    ("PMP", "gestao-de-projetos"), ("Exame da OAB – 2ª fase Penal", "direito-penal"),
    ("Exame da OAB – 2ª fase Civil", "direito-civil"), ("Exame da OAB – 2ª fase Trabalho", "direito-do-trabalho"),
    ("Concursos de enfermagem", "enfermagem"), ("Normas ABNT", "metodologia-cientifica"),
    ("Projeto de pesquisa", "metodologia-cientifica"), ("Artigo científico", "escrita-academica"),
    ("Lógica proposicional", "raciocinio-logico"), ("Media training", "oratoria"),
    ("Xadrez para iniciantes", "xadrez"), ("Aberturas de xadrez", "xadrez"),
]

LEVELS = [
    ("fundamental", "Ensino fundamental"), ("medio", "Ensino médio"), ("tecnico", "Ensino técnico"),
    ("pre-vestibular", "Pré-vestibular / ENEM"), ("graduacao", "Graduação"), ("pos-graduacao", "Pós-graduação"),
    ("concursos", "Concursos"), ("livre", "Cursos livres"),
]

GOALS = [
    "Reforço escolar", "Preparação para o ENEM e vestibulares", "Concursos públicos",
    "Aprovação em disciplina da faculdade", "Aprender um novo idioma", "Certificação de idioma",
    "Desenvolvimento profissional", "Mudança de carreira", "Exame da OAB", "Alfabetização e letramento",
    "Hobby e lazer", "Trabalho de conclusão de curso",
]

# fmt: on


def subjects() -> list[tuple[str, str, str, tuple[str, ...], int]]:
    """(slug, nome, categoria, sinônimos, ordem)."""
    out = []
    for cat, _name, _desc, items in CATEGORIES:
        for order, (name, slug, aliases) in enumerate(items, start=1):
            out.append((slug or catalog_slug(name), name, cat, aliases, order * 10))
    return out


def problems() -> list[str]:
    """Duplicidades e inconsistências (lista vazia = ok)."""
    errs: list[str] = []
    subs = subjects()

    def dupes(values: list[str], what: str) -> None:
        seen: set[str] = set()
        for v in values:
            if v in seen:
                errs.append(f"{what} duplicado: {v}")
            seen.add(v)

    dupes([c[0] for c in CATEGORIES], "slug de categoria")
    dupes([catalog_key(c[1]) for c in CATEGORIES], "nome de categoria")
    dupes([x[0] for x in subs], "slug de disciplina")
    dupes([catalog_key(x[1]) for x in subs], "nome de disciplina")
    names = {catalog_key(x[1]) for x in subs}
    aliases = [catalog_key(a) for x in subs for a in x[3]]
    dupes(aliases, "sinônimo")
    errs += [f"sinônimo igual a uma disciplina: {a}" for a in aliases if a in names]
    slugs = {x[0] for x in subs}
    for slug, name in LEGACY.items():
        if (slug, name) not in {(x[0], x[1]) for x in subs}:
            errs.append(f"disciplina original alterada: {slug}")
    for name, subject in SPECIALTIES:
        if subject is not None and subject not in slugs:
            errs.append(f"especialidade {name!r} aponta para disciplina inexistente {subject!r}")
    dupes([catalog_slug(n) for n, _ in SPECIALTIES], "slug de especialidade")
    for slug, _name, *_ in subs:
        if len(slug) > 60 or not slug:
            errs.append(f"slug inválido: {slug!r}")
    return errs


def _q(value: str) -> str:
    return "'" + value.replace("'", "''") + "'"


def render() -> str:
    subs = subjects()
    lines = [
        "-- EduSearch — Catálogo Acadêmico V1 (3/3): carga inicial idempotente.",
        "--",
        "-- GERADO por apps/api/scripts/catalog_seed.py. Não edite à mão: regenere.",
        f"-- {len(CATEGORIES)} categorias, {len(subs)} disciplinas, {len(SPECIALTIES)} especialidades,",
        f"-- {sum(len(x[3]) for x in subs)} sinônimos, {len(LEVELS)} níveis e {len(GOALS)} objetivos.",
        "-- on conflict do nothing: reaplicar não muda nada nem desfaz edições do Admin. As 13",
        "-- disciplinas originais mantêm id, slug e nome; só recebem categoria se ainda não tiverem.",
        "",
        "insert into public.subject_categories (slug, name, description, sort_order) values",
        ",\n".join(
            f"  ({_q(slug)}, {_q(name)}, {_q(desc)}, {i * 10})"
            for i, (slug, name, desc, _) in enumerate(CATEGORIES, start=1)
        ),
        "on conflict (slug) do nothing;",
        "",
        "insert into public.subjects (slug, name, category_id, sort_order)",
        "select v.slug, v.name, c.id, v.sort_order",
        "  from (values",
        ",\n".join(
            f"    ({_q(slug)}, {_q(name)}, {_q(cat)}, {order})"
            for slug, name, cat, _a, order in subs
        ),
        "  ) as v(slug, name, category, sort_order)",
        "  join public.subject_categories as c on c.slug = v.category",
        "on conflict (slug) do update",
        "  set category_id = coalesce(public.subjects.category_id, excluded.category_id),",
        "      sort_order = case when public.subjects.category_id is null then excluded.sort_order",
        "                        else public.subjects.sort_order end;",
        "",
        "insert into public.subject_aliases (subject_id, alias)",
        "select s.id, v.alias",
        "  from (values",
        ",\n".join(
            f"    ({_q(slug)}, {_q(a)})" for slug, _n, _c, aliases, _o in subs for a in aliases
        ),
        "  ) as v(subject, alias)",
        "  join public.subjects as s on s.slug = v.subject",
        "on conflict (alias_key) do nothing;",
        "",
        "insert into public.specialties (slug, name, subject_id, sort_order)",
        "select v.slug, v.name, s.id, v.sort_order",
        "  from (values",
        ",\n".join(
            f"    ({_q(catalog_slug(name))}, {_q(name)}, {_q(subject) if subject else 'null'}, {i * 10})"
            for i, (name, subject) in enumerate(SPECIALTIES, start=1)
        ),
        "  ) as v(slug, name, subject, sort_order)",
        "  left join public.subjects as s on s.slug = v.subject",
        "on conflict (slug) do nothing;",
        "",
        "insert into public.education_levels (code, name, sort_order) values",
        ",\n".join(
            f"  ({_q(code)}::public.education_level, {_q(name)}, {i * 10})"
            for i, (code, name) in enumerate(LEVELS, start=1)
        ),
        "on conflict (code) do nothing;",
        "",
        "insert into public.learning_goals (slug, name, sort_order) values",
        ",\n".join(
            f"  ({_q(catalog_slug(g))}, {_q(g)}, {i * 10})" for i, g in enumerate(GOALS, start=1)
        ),
        "on conflict (slug) do nothing;",
        "",
    ]
    return "\n".join(lines)


def main() -> int:
    errs = problems()
    if errs:
        print("\n".join(errs), file=sys.stderr)
        return 1
    OUTPUT.write_text(render(), encoding="utf-8", newline="\n")
    subs = subjects()
    print(
        f"{len(subs)} disciplinas + {len(SPECIALTIES)} especialidades = {len(subs) + len(SPECIALTIES)}"
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
