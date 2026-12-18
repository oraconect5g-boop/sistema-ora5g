# Painel do assistente de IA com sugestões por área — desenho (15/12/2026)

**Requisito:** ORA-AI-004, o resumo verificável ("parcial" em `docs/alinhamento/status-requisitos.json`). Toca também:

- ORA-AI-001, os painéis e alertas por regra ("testado"), de onde saem os números;
- ORA-AI-005, a IA só sugere;
- ORA-AI-006, o custo e a guarda ("parcial");
- a decisão pendente D-030, os limites de autonomia, a base e o orçamento da IA (`docs/10_DECISOES_PENDENTES.md:36`);
- a decisão D-037: só o dono vê o resultado do mês (`docs/10_DECISOES_PENDENTES.md:43`).

**Situação:** só desenho, nada implementado. É o pedido do dono na tarefa 6f da versão única de 15/12, e a
implementação espera o sim dele.

**Onde ficam os arquivos:**

- as migrations ficam em `packages/banco/supabase/migrations/` e são citadas pelo nome do arquivo;
- `app/` e `lib/` ficam em `apps/plataforma/src/`.

As linhas foram conferidas no commit `c51c758f`. A migration da IA, `20261204074350_ia_pela_api_da_claude.sql`,
aparece abaixo só como "a migration da IA".

## 1. O pedido

Um painel do assistente de IA com sugestões em seis áreas:

- atendimento;
- estoque;
- margem e risco;
- cartão;
- recebíveis;
- financeiro.

**Fica desligado até a chave da Anthropic.**

## 2. O que já existe (conferido no código)

### A IA está escrita e desligada

- **A decisão** é a ADR-031 (`docs/adr/ADR-031-ia-pela-api-da-claude.md`):
  - a chave fica só no worker, nunca no site (decisão 1);
  - o site pede pela fila do banco (decisão 2);
  - a IA só sugere (decisão 3, ORA-AI-005);
  - dado pessoal não vai ao modelo (decisão 4);
  - o orçamento e a guarda são do dono (decisão 5);
  - cada número do resumo tem de estar nos dados (decisão 6, ORA-AI-004);
  - tudo começa desligado (decisão 9).
- **O worker da IA está fora do crontab** até o sim do dono (`docs/adr/ADR-031-ia-pela-api-da-claude.md:3`). O que o
  dono faz para ligar está em `:21`.

### O banco (a migration da IA)

- **As permissões** (`:37-46`):
  - `ia.sugerir`: dono, gerente e vendedor;
  - `ia.base` e `ia.analisar`: dono e gerente;
  - `ia.gerir`: só o dono.
- **As tabelas**, todas no esquema privado e só por funções:
  - `privado.ia_ajustes` (`:53-62`): o orçamento do mês em centavos de dólar (sem orçamento, nada sai), os dias de
    guarda, as funções ligadas e o último sinal do worker;
  - `privado.ia_pedidos` (`:89`): a fila. A função pode ser `sugestao`, `resumo`, `recomendacao` ou `avaliacao` (`:93`),
    e os números da análise ficam em `contexto`;
  - `privado.ia_chamadas` (`:123`): o custo de cada chamada, sem o texto;
  - `privado.ia_rascunhos` (`:149-160`): a recomendação aprovada vira rascunho, só do tipo `campanha` ou `meta` (`:155`).
- **`ia_pedir_analise(p_funcao, p_entrada, p_chave)`** (`:557-600`):
  - pede `ia.analisar` na loja do turno (`:572`);
  - só aceita `resumo` e `recomendacao` (`:575`);
  - os números vêm num objeto de até 30.000 caracteres (`:585`);
  - recusa a entrada com dado pessoal ou número longo (`privado.ia_mascarar`, `:588-590`);
  - a mesma chave devolve o mesmo pedido (`:581-584`).
- **`ia_painel()`** (`:258`) devolve, entre outras coisas, as 6 últimas análises de quem pede (`:320-326`).
- **O orçamento:** a 80% o sino avisa o dono, e a 100% o banco não aceita pedido (OR091; cabeçalho, `:27-30`).

### O domínio e o worker

- `packages/dominio/src/integracoes/ia/funcoes.ts`:
  - as funções da IA (`:13`);
  - **o resumo** tem uma instrução geral, sobre vendas, metas, filas e saúde do sistema (`:231-237`);
    `requisicaoDoResumo` (`:251`) monta o pedido, e `lerResumo` (`:260`) confere cada número contra a entrada;
  - **a recomendação** é só de campanha e de meta (`:273`).
- O worker usa o `contexto` do pedido como a entrada do resumo e da recomendação
  (`apps/worker/src/ia/processar.ts:172-186`).

### A tela `/ia`

- **O título** é "Assistente de IA", e o subtítulo diz que ela só sugere (`app/ia/page.tsx:72-73`).
- **Sem a chave**, o aviso "Aguardando a chave da Anthropic" (`:77-82`).
- **Os quatro números do topo** (`:84-102`): a situação, as funções ligadas, a base e o consumo do mês.
- **Os cartões** (`:104-115`). O cartão das análises aparece só com `ia.analisar` (`:114`).
- **A análise de hoje usa só as vendas** (`app/ia/acoes.ts:64-84`):
  - lê as vendas com a sessão de quem pede: a rede para quem tem `venda.ver_todas`, senão a loja do turno;
  - monta a entrada com `entradaDaAnalise` (`lib/ia/regras.ts:365-380`), só com números somados, sem id, vendedor ou
    cliente;
  - confere a entrada com `entradaSemDadoPessoal` (`:384`) e chama `ia_pedir_analise`;
  - a tela mostra a fonte de cada número pelos rótulos de `ROTULOS_DAS_FONTES` (`:386`).
- **O menu** "Assistente de IA" está em `lib/acesso/menu.ts:52-55`.

### As leituras que cada área pode usar

Todas já existem e já respeitam quem pode ver o quê:

| Área | Leitura | Quem lê hoje |
|---|---|---|
| Atendimento | as contagens de `atendimento_caixa` (`20261203203331_whatsapp_caixa_de_entrada.sql:716-729`) e `crm_funil()` (`20261111193816_crm_funil_e_agenda.sql:606`) | `crm.atender`; a loja toda, com `crm.gerir` |
| Estoque | `estoque_painel(p_unidade)` (`20261114012407_estoque_painel.sql:29`): físico, reservado, disponível, em trânsito, abaixo do mínimo, parado há 60 dias e pendências (`:9-24`) | as lojas com `estoque.consultar` (`:45`) |
| Margem e risco | `margem_painel(início, fim, loja)` (`20261113065706_margem_painel.sql:41`); os descontos, cancelamentos e devoluções de `vendas_painel` (`20261112195200_vendas_painel.sql:43`) | o custo, só com `custo.ver` (`:6-12`): dono e gerente |
| Cartão | `pagamentos_por_terminal(início, fim, loja)` (`20261115043059_pagamentos_por_terminal.sql:13`) e `maquininha_depositos_painel(início, fim)` (`20261124111725_deposito_da_maquininha_no_banco.sql:266`) | a regra de leitura dos pagamentos; os depósitos, com `pagamento.conciliar` na rede (`:277`) |
| Recebíveis | `recebiveis_painel(p_unidade, p_dias)` (`20261126223000_repasses_parciais_das_financeiras.sql:1034`) e `financeiras_a_receber()` (`:291`) | `pagamento.conciliar` (`:1049`) |
| Financeiro | `financeiro_painel` (`:908`), `previsao_de_caixa` (`20261126224500_mercado_pago_na_previsao_e_no_resultado.sql:14`) e `resultado_do_mes` (`:178`) | a previsão e o resultado só para quem tem as permissões da rede inteira (`:33-36` e `:199-202`): na prática, o dono (D-037) |

### KPA

As branches paralelas (`sistema/kpa` e `sistema/fechamento-correcoes-2026-12-11`) não têm nada da IA além do que já
está na `main`.

## 3. Como funcionaria

### 3.1 Seis cartões, um por área (média, sem banco)

1. **Na `/ia`**, o cartão das análises dá lugar a **"Sugestões por área"**, com seis cartões: Atendimento, Estoque,
   Margem e risco, Cartão, Recebíveis e Financeiro.
2. **Cada cartão** tem o botão **"Pedir sugestão"**, o período (7 ou 30 dias, como hoje,
   `lib/ia/regras.ts:355`) e a última sugestão daquela área, com a fonte de cada número.
3. **Ao tocar**, o servidor:
   1. lê os números da área com a sessão de quem pede, pelas leituras da tabela acima (a regra de leitura do banco
      decide o recorte);
   2. monta a entrada só com números somados, sem id, sem nome de pessoa e sem cliente, com a área escrita nela
      (`area: "estoque"`);
   3. confere a entrada com `entradaSemDadoPessoal`;
   4. chama `ia_pedir_analise('resumo', entrada, chave)`, a mesma função de hoje.
4. **No domínio**, o resumo ganha uma linha de instrução para cada área, escolhida no código a partir de uma lista fixa
   (`atendimento`, `estoque`, `margem`, `cartao`, `recebiveis`, `financeiro`). Por exemplo, no estoque: "aponte o que
   está parado, abaixo do mínimo ou em trânsito há muito tempo". O texto da instrução nunca vem da tela.
5. **O resultado** é o resumo verificável de hoje: o texto e até 5 destaques, que são as sugestões. Número que não
   está nos dados bloqueia o texto inteiro, e a tela mostra só o motivo (ADR-031, decisão 6).
6. **A sugestão não executa nada** (ORA-AI-005): ela não transfere estoque, não muda preço nem desconto, não concede
   crédito, não mexe em cartão nem em conta. Quem decide é uma pessoa, pelas telas de sempre.

Isso cabe na migration da IA como está: `ia_pedir_analise` já aceita qualquer objeto de números somados, e o banco já
recusa dado pessoal.

### 3.2 Quem vê cada área

O cartão só aparece para quem já vê aqueles números na tela de origem. A regra de leitura do banco confere de novo:

| Área | Aparece para |
|---|---|
| Atendimento | quem tem `ia.analisar` e `crm.atender` |
| Estoque | quem tem `ia.analisar` e `estoque.consultar` |
| Margem e risco | quem tem `ia.analisar` e `custo.ver` (dono e gerente) |
| Cartão | quem tem `ia.analisar` e lê os pagamentos; os depósitos, só com `pagamento.conciliar` |
| Recebíveis | quem tem `ia.analisar` e `pagamento.conciliar` |
| Financeiro | o dono; o resultado do mês nunca vai para o gerente (D-037) |

O gerente vê as áreas da loja do turno; o dono, da rede inteira, como a análise de hoje.

### 3.3 O que fica para depois (com banco, só com o sim do dono)

- **Sugestão que vira rascunho para aprovar** em outras áreas, além de campanha e meta: pede um tipo novo em
  `ia_rascunhos` (`:155`) e uma instrução de recomendação por área. É uma migration.
- **A última sugestão de cada área sempre à mão:** hoje `ia_painel` devolve as 6 últimas análises de quem pede
  (`:320-326`). Com seis áreas, cabe uma de cada, mas um pedido repetido empurra outra área para fora. Redefinir
  `ia_painel` para devolver a última de cada área é uma migration com a mesma assinatura.
- **Sugestões todo dia, sozinhas:** pede uma rotina agendada, o worker da IA no crontab e o sim separado do dono.
- **Orçamento separado por área:** hoje o orçamento é um só, do mês (`privado.ia_ajustes`).

## 4. Tabelas e funções novas

### Parte 3.1 e 3.2

Nenhuma tabela, nenhuma função e nenhuma migration. Muda:

- `app/ia/acoes.ts`: uma ação por área, ou uma só com a área, que lê os números com a sessão de quem pede e chama
  `ia_pedir_analise`, como `pedirAnalise` (`:64-84`);
- `lib/ia/regras.ts`: uma função de entrada para cada área, ao lado de `entradaDaAnalise`, e os rótulos das fontes
  novas em `ROTULOS_DAS_FONTES`;
- `packages/dominio/src/integracoes/ia/funcoes.ts`: a linha de instrução de cada área no resumo, escolhida pela área
  da entrada; a regra da conferência dos números não muda;
- `app/ia/page.tsx` e `app/ia/componentes.tsx`: os seis cartões.

A contagem de funções expostas (303, `packages/banco/src/autorizacao-funcoes.test.ts:1713`) não muda.

### Parte 3.3 (opcional)

Uma migration nova para cada item escolhido, com versão depois de `20261214200000` e a reversão de mesmo nome em
`packages/banco/supabase/reversao/`. A rotina agendada pede também o sim do crontab.

## 5. Telas

- **`/ia`, "Sugestões por área":**
  - no computador, os seis cartões em duas ou três colunas; a 360 px, um embaixo do outro;
  - cada cartão: o nome da área, o período, "Pedir sugestão", a última sugestão com a data e "de onde veio cada
    número";
  - enquanto o pedido espera na fila, a tela se atualiza sozinha, como hoje (`app/ia/page.tsx:116`).
- **Sem a chave:** os cartões aparecem com "Aguardando a chave da Anthropic" e o botão desligado.
- **Sem orçamento ou com o orçamento esgotado:** o botão desligado e o motivo (OR091).

## 6. Testes

- **Regras** (`lib/ia/regras.test.ts`):
  - cada entrada de área sai só com números somados e passa em `entradaSemDadoPessoal`;
  - nenhuma entrada leva id, nome de vendedor, cliente ou número longo;
  - a área de margem sem `custo.ver` não monta entrada.
- **Domínio** (`packages/dominio/src/integracoes/ia/ia.test.ts`):
  - cada área escolhe a sua linha de instrução; área desconhecida fica com o resumo geral;
  - o número que não está na entrada continua bloqueando o resumo.
- **Tela** (`app/ia/ia.test.ts`, no padrão de `:101-170`):
  - cada perfil vê só as áreas que pode; o gerente não vê o financeiro;
  - "Aguardando a chave" deixa os botões desligados;
  - a falha de leitura de uma área não vira zero nem sugestão vazia.
- **Worker** (`apps/worker/src/ia/processar.test.ts`): o pedido com a área na entrada é montado igual aos de hoje.
- **Banco:** nada novo na parte 3.1; o teste de hoje (`packages/banco/src/ia.test.ts`) continua valendo.

## 7. Parceiros e chaves

- **Anthropic:** a chave da API (`ANTHROPIC_API_KEY`), colada pelo dono em Integrações e lida só pelo worker (ADR-031,
  decisão 1), com crédito na conta.
- **O dono** define o orçamento do mês e liga a função `resumo` em Ajustes da `/ia`.
- **O worker da IA no crontab**, com o sim do dono.
- O preço de cada chamada sai da tabela do código (`packages/dominio/src/integracoes/ia/precos.ts`), que precisa ser
  conferida na referência oficial antes de ligar (ADR-031, consequência 2). Este desenho não estima valor.

## 8. Riscos

- **Custo:** cada "Pedir sugestão" é uma chamada paga. O orçamento do mês já segura isso (reserva do pior caso, aviso a
  80% e bloqueio a 100%), mas seis áreas multiplicam os pedidos. Sem rotina automática até o dono decidir.
- **D-037:** a margem e o resultado não podem aparecer para quem não os vê hoje. O cartão segue a permissão da tela de
  origem, e o banco recorta de novo.
- **LGPD:** nada de dado de cliente ou de vendedor vai ao modelo. As entradas são números somados por loja, por
  categoria ou por meio de pagamento. O banco recusa de novo a entrada com dado pessoal (`:588-590`).
- **Sugestão que parece ordem:** "risco" e "crédito" são temas sensíveis. A sugestão nunca concede crédito, desconto,
  estorno ou nota (D-030, ADR-031 decisão 3).
- **Números errados:** a conferência de cada número contra a entrada (decisão 6) bloqueia o texto que inventa número.

## 9. Perguntas ao dono

1. As sugestões saem quando alguém pede (o botão) ou também todo dia sozinhas (com o sim da rotina e do crontab)?
2. Quem vê cada área? O gerente vê a margem e os recebíveis da loja dele? O financeiro fica só com o dono?
3. Qual é o limite de gasto da IA por mês, em dólar?
4. "Risco" é risco de quê: inadimplência, desconto acima do teto, cancelamentos e devoluções, ou estoque parado?
5. "Cartão" é a conferência das maquininhas e dos depósitos, o cartão pela Asaas, ou os dois?
6. Quer aprovar uma sugestão como rascunho também fora de campanha e meta (por exemplo, uma transferência de estoque),
   ou basta ler a sugestão?
