"""Seed do Catálogo Acadêmico V1: dados reais e a migration idempotente gerada a partir deles.

    python scripts/catalog_seed.py   (em apps/api) → regrava
    supabase/migrations/20261202090500_academic_catalog_seed_v1_1.sql

A carga inicial (20261202090200) já está em main e não é editada: esta migration leva o banco ao
estado descrito aqui (adiciona o que falta e move só as disciplinas reorganizadas na V1.1).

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
OUTPUT = REPO / "supabase" / "migrations" / "20261202090500_academic_catalog_seed_v1_1.sql"
# Categorias da carga inicial que foram reorganizadas na V1.1: só disciplinas delas são movidas
# (nenhuma categoria escolhida no Admin é sobrescrita). "ciencias-exatas" foi dividida em duas.
RESTRUCTURED = ("ciencias-exatas", "ciencias-humanas", "cursos-tecnicos", "habilidades-e-lazer")
RETIRED = ("ciencias-exatas",)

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
    ("matematica-e-estatistica", "Matemática e estatística", "Matemática do ensino superior, estatística e otimização.", [
        s("Cálculo Diferencial e Integral", "Cálculo", "Cálculo I"), s("Cálculo Vetorial", "Cálculo III"),
        s("Álgebra Linear"), s("Geometria Analítica"), s("Equações Diferenciais", "EDO"), s("Estatística"),
        s("Probabilidade"), s("Matemática Discreta"), s("Análise Real"), s("Cálculo Numérico", "Métodos Numéricos"),
        s("Pesquisa Operacional"),
    ]),
    ("fisica-quimica-e-terra", "Física, química e ciências da Terra", "Física, química e geociências do ensino superior.", [
        s("Mecânica Clássica"), s("Eletromagnetismo"), s("Física Moderna"), s("Mecânica Quântica", "Física Quântica"),
        s("Química Orgânica"), s("Química Inorgânica"), s("Química Analítica"), s("Físico-Química"),
        s("Astronomia"), s("Geologia"),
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
    ("arquitetura-e-urbanismo", "Arquitetura e urbanismo", "Projeto, urbanismo, paisagismo e tecnologia da construção.", [
        s("Projeto Arquitetônico"), s("Urbanismo", "Planejamento Urbano"), s("Paisagismo"), s("Conforto Ambiental"),
        s("BIM", "Modelagem da Informação da Construção"), s("História da Arquitetura"), s("Técnicas Construtivas"),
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
    ("comunicacao-e-midias", "Comunicação e mídias", "Jornalismo, publicidade, conteúdo e roteiro.", [
        s("Jornalismo"), s("Publicidade e Propaganda"), s("Relações Públicas"), s("Produção de Conteúdo Digital"),
        s("Roteiro"),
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
        s("Psicologia"), s("Antropologia"), s("Ciência Política"), s("Metodologia Científica"), s("Linguística"),
        s("Teoria Literária"), s("Relações Internacionais"), s("Teologia"),
    ]),
    ("educacao-e-docencia", "Educação e docência", "Formação de professores, pedagogia e educação inclusiva.", [
        s("Pedagogia"), s("Didática"), s("Educação Inclusiva", "Educação Especial"), s("Psicopedagogia"),
        s("Tecnologias Educacionais"), s("Educação Infantil"),
    ]),
    ("ciencias-agrarias-e-ambientais", "Ciências agrárias e ambientais", "Produção agropecuária, solo e meio ambiente.", [
        s("Agronomia"), s("Zootecnia"), s("Ciência do Solo"), s("Gestão Ambiental"), s("Silvicultura"),
        s("Agropecuária"),
    ]),
    ("cursos-tecnicos", "Cursos técnicos", "Formação técnica e profissionalizante.", [
        s("Eletrotécnica"), s("Mecatrônica"), s("Edificações"), s("Segurança do Trabalho"),
        s("Instalações Elétricas"), s("Mecânica Automotiva"), s("Refrigeração e Climatização"), s("Soldagem"),
        s("Radiologia"), s("Análises Clínicas"), s("Automação Industrial", "CLP"), s("Gastronomia"),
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
    ("esportes-e-atividades-fisicas", "Esportes e atividades físicas", "Modalidades com professor ou instrutor.", [
        s("Natação"), s("Yoga"), s("Pilates"), s("Treinamento Funcional"), s("Musculação"), s("Judô"),
        s("Jiu-jitsu", "Jiu-jitsu brasileiro"), s("Tênis"),
    ]),
    ("habilidades-e-lazer", "Habilidades e lazer", "Jogos, culinária, bem-estar e artesanato.", [
        s("Xadrez"), s("Culinária"), s("Meditação"), s("Tricô e Crochê"),
    ]),
]

# (nome, slug da disciplina ou None para especialidade geral)
SPECIALTIES: list[tuple[str, str | None]] = [
    # Gerais
    ("ENEM", None), ("Vestibulares tradicionais", None), ("Reforço escolar", None),
    ("Educação de Jovens e Adultos (EJA)", None), ("Aprendizagem inclusiva (TDAH, dislexia, TEA)", None),
    ("Residência médica", None), ("Residência multiprofissional em saúde", None), ("Revalida", None),
    ("Exame da OAB – 1ª fase", None), ("Aulas para crianças", None), ("Homeschooling", None),
    # Educação básica
    ("Matemática básica", "matematica"), ("Álgebra", "matematica"), ("Geometria", "matematica"),
    ("Geometria espacial", "matematica"), ("Trigonometria", "matematica"), ("Funções", "matematica"),
    ("Análise combinatória", "matematica"), ("Frações e porcentagem", "matematica"),
    ("Progressões aritméticas e geométricas", "matematica"), ("Matrizes e determinantes", "matematica"),
    ("Logaritmos", "matematica"), ("Números complexos", "matematica"), ("OBMEP", "matematica"),
    ("Matemática para concursos", "matematica"),
    ("Gramática", "portugues"), ("Interpretação de texto", "portugues"), ("Português para concursos", "portugues"),
    ("Ortografia e acentuação", "portugues"), ("Concordância e regência", "portugues"), ("Crase", "portugues"),
    ("Pontuação", "portugues"), ("Sintaxe", "portugues"),
    ("Redação para o ENEM", "redacao"), ("Redação para vestibulares", "redacao"), ("Redação oficial", "redacao"),
    ("Redação para concursos", "redacao"), ("Revisão de textos", "redacao"),
    ("Literatura brasileira", "literatura"), ("Literatura portuguesa", "literatura"),
    ("Obras obrigatórias de vestibulares", "literatura"), ("Análise literária", "literatura"),
    ("Cinemática e dinâmica", "fisica"), ("Eletricidade", "fisica"), ("Óptica", "fisica"), ("Termologia", "fisica"),
    ("Ondulatória", "fisica"), ("Hidrostática", "fisica"), ("Gravitação", "fisica"),
    ("Olimpíada Brasileira de Física (OBF)", "fisica"),
    ("Estequiometria", "quimica"), ("Eletroquímica", "quimica"), ("Química orgânica no ensino médio", "quimica"),
    ("Soluções", "quimica"), ("Termoquímica", "quimica"), ("Cinética química", "quimica"),
    ("Equilíbrio químico", "quimica"), ("Química ambiental", "quimica"),
    ("Citologia", "biologia"), ("Ecologia", "biologia"), ("Evolução", "biologia"), ("Botânica", "biologia"),
    ("Zoologia", "biologia"), ("Biologia molecular", "biologia"), ("Biotecnologia", "biologia"),
    ("Corpo humano", "ciencias"), ("Experimentos de ciências", "ciencias"),
    ("História do Brasil", "historia"), ("História geral", "historia"), ("História contemporânea", "historia"),
    ("História antiga", "historia"), ("História medieval", "historia"), ("História da América", "historia"),
    ("História da África", "historia"),
    ("Geopolítica", "geografia"), ("Cartografia", "geografia"), ("Geografia física", "geografia"),
    ("Geografia humana", "geografia"), ("Geografia do Brasil", "geografia"), ("Climatologia", "geografia"),
    ("Ética", "filosofia"), ("Filosofia política", "filosofia"), ("Lógica formal", "filosofia"),
    ("Filosofia antiga", "filosofia"), ("Sociologia clássica", "sociologia"), ("Movimentos sociais", "sociologia"),
    ("Método fônico", "alfabetizacao"), ("Consciência fonológica", "alfabetizacao"),
    # Matemática e estatística; física e química do ensino superior
    ("Limites e derivadas", "calculo-diferencial-e-integral"), ("Integrais", "calculo-diferencial-e-integral"),
    ("Séries", "calculo-diferencial-e-integral"), ("Cálculo para engenharia", "calculo-diferencial-e-integral"),
    ("Autovalores e autovetores", "algebra-linear"), ("Inferência estatística", "estatistica"),
    ("Regressão linear", "estatistica"), ("Estatística para concursos", "estatistica"),
    ("Mecânica lagrangiana", "mecanica-classica"), ("Reações orgânicas", "quimica-organica"),
    ("Nomenclatura orgânica", "quimica-organica"),
    # Engenharias e arquitetura
    ("AutoCAD", "desenho-tecnico"), ("Leitura de projetos", "desenho-tecnico"),
    ("Análise de circuitos CC", "circuitos-eletricos"), ("Circuitos CA", "circuitos-eletricos"),
    ("FPGA e VHDL", "eletronica-digital"), ("Projetos com Arduino", "sistemas-embarcados"),
    ("ESP32 e IoT", "sistemas-embarcados"), ("Raspberry Pi", "sistemas-embarcados"),
    ("Georreferenciamento", "topografia"), ("Dimensionamento de vigas e lajes", "concreto-armado"),
    ("Revit", "bim"), ("Renderização (Lumion e V-Ray)", "projeto-arquitetonico"),
    ("Acessibilidade (NBR 9050)", "projeto-arquitetonico"), ("Plano diretor", "urbanismo"),
    # Tecnologia
    ("Programação para iniciantes", "programacao"), ("Programação para crianças", "programacao"),
    ("Portugol", "logica-de-programacao"), ("Programação competitiva", "algoritmos-e-estruturas-de-dados"),
    ("Entrevistas técnicas de programação", "algoritmos-e-estruturas-de-dados"),
    ("Análise de dados com pandas", "python"), ("Django", "python"), ("FastAPI", "python"),
    ("Automação com Python", "python"), ("Web scraping", "python"), ("Python para finanças", "python"),
    ("React", "javascript"), ("Node.js", "javascript"), ("Vue.js", "javascript"), ("Next.js", "javascript"),
    ("Angular", "typescript"), ("NestJS", "typescript"), ("Spring Boot", "java"),
    ("Programação orientada a objetos", "java"), (".NET", "csharp"), ("Unity com C#", "csharp"),
    ("Laravel", "php"), ("WordPress", "php"), ("Ruby on Rails", "ruby"),
    ("Visualização de dados com ggplot2", "linguagem-r"), ("PostgreSQL", "sql-e-bancos-de-dados"),
    ("MySQL", "sql-e-bancos-de-dados"), ("MongoDB e NoSQL", "sql-e-bancos-de-dados"),
    ("Modelagem de dados", "sql-e-bancos-de-dados"), ("Tailwind CSS", "html-e-css"),
    ("Acessibilidade web", "html-e-css"), ("APIs REST", "desenvolvimento-web"),
    ("Arquitetura de microsserviços", "desenvolvimento-back-end"), ("Flutter", "desenvolvimento-mobile"),
    ("React Native", "desenvolvimento-mobile"), ("Android nativo", "desenvolvimento-mobile"),
    ("iOS nativo", "desenvolvimento-mobile"), ("Análise exploratória de dados", "ciencia-de-dados"),
    ("Dashboards", "analise-de-dados"), ("Tableau", "analise-de-dados"), ("Looker Studio", "analise-de-dados"),
    ("Visão computacional", "machine-learning"), ("Processamento de linguagem natural", "machine-learning"),
    ("Scikit-learn", "machine-learning"), ("MLOps", "machine-learning"),
    ("IA generativa e LLMs", "inteligencia-artificial"), ("Engenharia de prompts", "inteligencia-artificial"),
    ("PyTorch", "deep-learning"), ("TensorFlow", "deep-learning"),
    ("AWS", "computacao-em-nuvem"), ("Microsoft Azure", "computacao-em-nuvem"), ("Google Cloud", "computacao-em-nuvem"),
    ("Docker", "devops"), ("Kubernetes", "devops"), ("CI/CD", "devops"), ("Terraform", "devops"),
    ("CCNA", "redes-de-computadores"), ("Testes de invasão (pentest)", "seguranca-da-informacao"),
    ("Segurança em aplicações web (OWASP)", "seguranca-da-informacao"), ("CompTIA Security+", "seguranca-da-informacao"),
    ("Shell script", "linux"), ("Certificação LPI", "linux"), ("Fluxos de trabalho com Git", "git-e-controle-de-versao"),
    ("Arquitetura de software", "engenharia-de-software"), ("Código limpo e refatoração", "engenharia-de-software"),
    ("UML e modelagem", "engenharia-de-software"), ("Testes automatizados", "testes-de-software"),
    ("Testes end-to-end", "testes-de-software"), ("Fórmulas avançadas", "excel"), ("Tabelas dinâmicas", "excel"),
    ("VBA e macros", "excel"), ("Power Query", "excel"), ("Excel para finanças", "excel"),
    ("DAX", "power-bi"), ("Informática para idosos", "informatica-basica"), ("Digitação", "informatica-basica"),
    ("Microsoft Word", "pacote-office"), ("PowerPoint", "pacote-office"), ("Google Workspace", "pacote-office"),
    ("Unreal Engine", "desenvolvimento-de-jogos"), ("Godot", "desenvolvimento-de-jogos"),
    ("Robótica educacional", "robotica"), ("Olimpíada Brasileira de Robótica (OBR)", "robotica"),
    # Idiomas
    ("Conversação em inglês", "ingles"), ("Inglês para negócios", "ingles"), ("TOEFL", "ingles"),
    ("IELTS", "ingles"), ("Exames de Cambridge", "ingles"), ("Inglês para viagens", "ingles"),
    ("Inglês para crianças", "ingles"), ("Pronúncia em inglês", "ingles"), ("Entrevistas de emprego em inglês", "ingles"),
    ("Inglês para TI", "ingles"), ("Inglês acadêmico", "ingles"), ("Inglês para aviação (ICAO)", "ingles"),
    ("Conversação em espanhol", "espanhol"), ("DELE", "espanhol"), ("SIELE", "espanhol"),
    ("Espanhol para negócios", "espanhol"), ("DELF e DALF", "frances"), ("Conversação em francês", "frances"),
    ("Goethe-Zertifikat", "alemao"), ("Conversação em alemão", "alemao"), ("CELI e CILS", "italiano"),
    ("JLPT", "japones"), ("Hiragana e katakana", "japones"), ("Kanji", "japones"), ("HSK", "mandarim"),
    ("Pinyin e pronúncia", "mandarim"), ("TOPIK", "coreano"), ("TORFL", "russo"),
    ("Celpe-Bras", "portugues-para-estrangeiros"), ("Português para hispanofalantes", "portugues-para-estrangeiros"),
    ("Prolibras", "libras"), ("Latim jurídico", "latim"),
    # Música
    ("Piano clássico", "piano"), ("Piano popular", "piano"), ("Violão popular", "violao"),
    ("Violão clássico", "violao"), ("Fingerstyle", "violao"), ("Blues e rock", "guitarra"),
    ("Guitarra jazz", "guitarra"), ("Improvisação na guitarra", "guitarra"), ("Slap", "contrabaixo"),
    ("Teclado para louvor", "teclado"), ("Leitura rítmica", "bateria"), ("Técnica vocal", "canto"),
    ("Canto lírico", "canto"), ("Canto popular", "canto"), ("Canto coral", "canto"), ("Método Suzuki", "violino"),
    ("Samba e choro no cavaquinho", "cavaquinho"), ("Leitura de partitura", "teoria-musical"),
    ("Solfejo", "teoria-musical"), ("Harmonia funcional", "harmonia-musical"),
    ("Mixagem e masterização", "producao-musical"), ("Ableton Live", "producao-musical"),
    ("FL Studio", "producao-musical"), ("Composição de letras", "composicao-musical"),
    # Artes e design
    ("Desenho de observação", "desenho"), ("Mangá", "desenho"), ("Desenho de figura humana", "desenho"),
    ("Aquarela", "pintura"), ("Pintura a óleo", "pintura"), ("Pintura acrílica", "pintura"),
    ("Procreate", "ilustracao-digital"), ("Concept art", "ilustracao-digital"),
    ("Fotografia de retrato", "fotografia"), ("Fotografia com celular", "fotografia"),
    ("Fotografia de produto", "fotografia"), ("Adobe Lightroom", "fotografia"),
    ("Edição para redes sociais", "edicao-de-video"), ("DaVinci Resolve", "edicao-de-video"),
    ("Adobe Premiere Pro", "edicao-de-video"), ("Identidade visual", "design-grafico"),
    ("Adobe Photoshop", "design-grafico"), ("Adobe Illustrator", "design-grafico"), ("Tipografia", "design-grafico"),
    ("Figma", "ux-ui-design"), ("Pesquisa com usuários", "ux-ui-design"), ("Improvisação teatral", "teatro"),
    ("Dança de salão", "danca"), ("Hip hop", "danca"), ("Jazz dance", "danca"),
    ("Arte moderna e contemporânea", "historia-da-arte"), ("Blender", "modelagem-3d"), ("Animação 2D", "animacao"),
    ("Motion design", "animacao"), ("Modelagem de roupas", "costura"), ("SketchUp", "design-de-interiores"),
    # Comunicação e mídias
    ("Fotojornalismo", "jornalismo"), ("Jornalismo de dados", "jornalismo"),
    ("Redação publicitária", "publicidade-e-propaganda"), ("Assessoria de imprensa", "relacoes-publicas"),
    ("Copywriting", "producao-de-conteudo-digital"), ("Podcast", "producao-de-conteudo-digital"),
    ("Roteiro para vídeos curtos", "roteiro"), ("Roteiro para cinema", "roteiro"),
    # Negócios e finanças
    ("Teoria geral da administração", "administracao"), ("Demonstrações contábeis", "contabilidade"),
    ("Normas IFRS", "contabilidade"), ("Economia brasileira", "economia"), ("Teoria dos jogos", "microeconomia"),
    ("Política monetária", "macroeconomia"), ("Calculadora HP 12C", "matematica-financeira"),
    ("Planejamento financeiro pessoal", "financas-pessoais"), ("Valuation", "financas-corporativas"),
    ("Análise de demonstrações financeiras", "financas-corporativas"), ("Renda fixa", "investimentos"),
    ("Renda variável", "investimentos"), ("Fundos imobiliários", "investimentos"), ("Criptoativos", "investimentos"),
    ("CPA-10", "investimentos"), ("CPA-20", "investimentos"), ("CEA", "investimentos"),
    ("Branding", "marketing"), ("Pesquisa de mercado", "marketing"), ("Tráfego pago", "marketing-digital"),
    ("SEO", "marketing-digital"), ("Marketing de conteúdo", "marketing-digital"),
    ("Gestão de redes sociais", "marketing-digital"), ("E-mail marketing", "marketing-digital"),
    ("Plano de negócios", "empreendedorismo"), ("Pitch para investidores", "empreendedorismo"),
    ("Scrum e métodos ágeis", "gestao-de-projetos"), ("PMP", "gestao-de-projetos"), ("Kanban", "gestao-de-projetos"),
    ("Recrutamento e seleção", "gestao-de-pessoas"), ("Departamento pessoal", "gestao-de-pessoas"),
    ("Gestão de estoques", "logistica"), ("Cadeia de suprimentos", "logistica"), ("Técnicas de vendas", "vendas"),
    ("CRM", "vendas"), ("OKRs", "planejamento-estrategico"), ("Balanced Scorecard", "planejamento-estrategico"),
    ("Incoterms", "comercio-exterior"), ("ISO 9001", "gestao-da-qualidade"), ("Lean e Seis Sigma", "gestao-da-qualidade"),
    # Direito
    ("Controle de constitucionalidade", "direito-constitucional"), ("Contratos", "direito-civil"),
    ("Direito de família", "direito-civil"), ("Responsabilidade civil", "direito-civil"),
    ("Teoria do crime", "direito-penal"), ("Licitações e contratos administrativos", "direito-administrativo"),
    ("Planejamento tributário", "direito-tributario"), ("Cálculos trabalhistas", "direito-do-trabalho"),
    ("Recursos cíveis", "direito-processual-civil"), ("Direito societário", "direito-empresarial"),
    ("Cálculos previdenciários", "direito-previdenciario"), ("LGPD", "direito-digital"),
    ("Exame da OAB – 2ª fase Penal", "direito-penal"), ("Exame da OAB – 2ª fase Civil", "direito-civil"),
    ("Exame da OAB – 2ª fase Trabalho", "direito-do-trabalho"),
    # Saúde e humanas
    ("Anatomia palpatória", "anatomia"), ("Fisiologia do exercício", "fisiologia"), ("Farmacologia clínica", "farmacologia"),
    ("Patologia geral", "patologia"), ("Genética humana", "genetica"), ("Exame físico", "semiologia"),
    ("Vigilância em saúde", "epidemiologia"), ("Cálculo de medicação", "enfermagem"),
    ("Concursos de enfermagem", "enfermagem"), ("Nutrição esportiva", "nutricao"), ("Nutrição clínica", "nutricao"),
    ("Suporte básico de vida", "primeiros-socorros"), ("Psicologia do desenvolvimento", "psicologia"),
    ("Neuropsicologia", "psicologia"), ("Antropologia cultural", "antropologia"),
    ("Normas ABNT", "metodologia-cientifica"), ("Projeto de pesquisa", "metodologia-cientifica"),
    ("Pesquisa qualitativa", "metodologia-cientifica"), ("Revisão sistemática", "metodologia-cientifica"),
    ("Fonética e fonologia", "linguistica"), ("Política externa brasileira", "relacoes-internacionais"),
    ("Hermenêutica bíblica", "teologia"),
    # Educação e docência
    ("BNCC", "pedagogia"), ("Gestão escolar", "pedagogia"), ("Metodologias ativas", "didatica"),
    ("Planejamento de aulas", "didatica"), ("Atendimento educacional especializado (AEE)", "educacao-inclusiva"),
    ("Braille", "educacao-inclusiva"), ("Ferramentas digitais para sala de aula", "tecnologias-educacionais"),
    # Agrárias e ambientais
    ("Agricultura de precisão", "agronomia"), ("Manejo de pastagens", "zootecnia"),
    ("Fertilidade do solo", "ciencia-do-solo"), ("Licenciamento ambiental", "gestao-ambiental"),
    # Técnicos
    ("NR-10", "eletrotecnica"), ("Orçamento de obras", "edificacoes"), ("NR-35", "seguranca-do-trabalho"),
    ("Gerenciamento de riscos ocupacionais (PGR)", "seguranca-do-trabalho"),
    ("Instalações elétricas residenciais", "instalacoes-eletricas"), ("Injeção eletrônica", "mecanica-automotiva"),
    ("Ar-condicionado split", "refrigeracao-e-climatizacao"), ("Solda MIG/MAG", "soldagem"), ("Solda TIG", "soldagem"),
    ("Tomografia", "radiologia"), ("Hematologia", "analises-clinicas"), ("Linguagem Ladder", "automacao-industrial"),
    ("Confeitaria", "gastronomia"), ("Panificação", "gastronomia"),
    # Concursos e carreira
    ("Lógica proposicional", "raciocinio-logico"), ("Lógica de argumentação", "raciocinio-logico"),
    ("Gestão documental", "arquivologia"), ("Lei de Responsabilidade Fiscal", "orcamento-publico"),
    ("Regime jurídico dos servidores (Lei 8.112)", "etica-no-servico-publico"),
    ("Media training", "oratoria"), ("Apresentações executivas", "oratoria"), ("Artigo científico", "escrita-academica"),
    ("Normas APA", "escrita-academica"), ("E-mails profissionais", "comunicacao-empresarial"),
    ("Entrevistas por competências", "preparacao-para-entrevistas"), ("Transição de carreira", "orientacao-de-carreira"),
    ("LinkedIn e currículo", "orientacao-de-carreira"), ("Liderança de equipes", "lideranca"),
    ("Negociação comercial", "negociacao"), ("GTD (Getting Things Done)", "produtividade-e-gestao-do-tempo"),
    # Esportes e lazer
    ("Natação infantil", "natacao"), ("Hatha yoga", "yoga"), ("Pilates de solo", "pilates"),
    ("Xadrez para iniciantes", "xadrez"), ("Aberturas de xadrez", "xadrez"), ("Táticas de xadrez", "xadrez"),
    ("Culinária vegana", "culinaria"), ("Culinária japonesa", "culinaria"), ("Mindfulness", "meditacao"),
    ("Amigurumi", "trico-e-croche"),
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
        "-- EduSearch — Catálogo Acadêmico V1.1 (2/2): catálogo completo, idempotente.",
        "--",
        "-- GERADO por apps/api/scripts/catalog_seed.py. Não edite à mão: regenere.",
        f"-- {len(CATEGORIES)} categorias, {len(subs)} disciplinas, {len(SPECIALTIES)} especialidades,",
        f"-- {sum(len(x[3]) for x in subs)} sinônimos, {len(LEVELS)} níveis e {len(GOALS)} objetivos.",
        "-- on conflict do nothing: reaplicar não muda nada nem desfaz edições do Admin. As 13",
        "-- disciplinas originais mantêm id, slug e nome. Disciplinas de categorias reorganizadas",
        "-- (" + ", ".join(RESTRUCTURED) + ") vão para a categoria nova; categorias",
        "-- aposentadas que ficarem vazias são desativadas (nunca apagadas).",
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
        "update public.subjects as s",
        "   set category_id = c.id, sort_order = v.sort_order",
        "  from (values",
        ",\n".join(f"    ({_q(slug)}, {_q(cat)}, {order})" for slug, _n, cat, _a, order in subs),
        "  ) as v(slug, category, sort_order)",
        "  join public.subject_categories as c on c.slug = v.category",
        " where s.slug = v.slug and s.category_id is distinct from c.id",
        "   and s.category_id in (select id from public.subject_categories where slug in ("
        + ", ".join(_q(x) for x in RESTRUCTURED)
        + "));",
        "",
        "update public.subject_categories as c set is_active = false",
        " where c.slug in (" + ", ".join(_q(x) for x in RETIRED) + ") and c.is_active",
        "   and not exists (select 1 from public.subjects s where s.category_id = c.id);",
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
