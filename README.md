# Speed_inventario
Speed+ (SpeedMais) — Gestão de Inventário de TI

Aplicação web responsiva de Gestão de Inventário de TI (ITAM) desenvolvida para operações de Contact Center / BPO com múltiplas carteiras de clientes, consolidando o controle de estações de trabalho (PAs), headsets, estoque técnico reserva, rateio financeiro por contrato e trilha de auditoria.

Aviso de Privacidade: Todos os dados, clientes, valores contratuais, números de série e endereços MAC presentes neste repositório são 100% fictícios, criados exclusivamente para fins de demonstração e portfólio.

Estrutura do Projeto

speedmais-inventario-ti/
├── index.html            # Estrutura HTML5 semântica, layout responsivo e modais
├── style.css             # Estilização customizada, scrollbar e regras @media print (PDF)
├── app.js                # Lógica da aplicação, Sandbox fictício, gráficos, NLP/Gemini e relatórios
├── database_schema.sql   # Script DDL PostgreSQL/Supabase com índices e políticas RLS
└── README.md             # Documentação técnica do projeto
Principais Funcionalidades

Painel Executivo Interativo: KPIs consolidados em tempo real, gráficos dinâmicos (Chart.js) e filtro rápido por Operação/Cliente.

Rateio Financeiro por Contrato: Agrupamento de estações por fabricante (CMTech, Positivo, Lenovo, ByteOS, Dell) com cálculo automático de custo mensal por operação.

Inventário de Desktops & PAs: Busca instantânea, paginação, controle de S/N e MAC e edição com registro automático no histórico.

Mapeamento de Headsets: Vínculo direto sobre as PAs e setores Administrativos (com prefixo interno HS:: para evitar conflito de chave única em bancos relacionais), controle de conexão, condição física e status.

Estoque TI & Alocação: Controle de reserva técnica com fluxo de alocação direta para uma PA.

Assistente Inteligente (NLP Local + Gemini API opcional): Interpreta comandos em linguagem natural (ex.: Call 1 PA 15 a PA 20 headset Intelbras THS 55 USB novo) com pré-visualização antes de gravar.

Anotações por Técnico (Estilo Keep TI): Pastas por analista, cores, fixação no topo e envio rápido para o assistente de importação.

Central de Relatórios PDF & CSV: Exportação de Relatório Geral e relatórios segmentados por aba (Desktops & PAs, Estoque TI e Headsets).

Stack & Decisões Técnicas

Front-end: HTML5, Tailwind CSS, JavaScript Vanilla (ES6+) modularizado.

Visualização de Dados: Chart.js 4.

Persistência Desacoplada: Funciona 100% offline via localStorage (Sandbox com botão de restauração) e conta com adaptador REST opcional para Supabase (sem chaves expostas no código-fonte).
