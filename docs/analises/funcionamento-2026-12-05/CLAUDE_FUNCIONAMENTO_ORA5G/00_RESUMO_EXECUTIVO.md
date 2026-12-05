# CLAUDE_FUNCIONAMENTO_ORA5G — Resumo executivo

- **SHA auditado:** `56a17da6453817e7dade376b572eb4908f19bac5` (main = única versão servida em `ora5g.com.br`, build `2026-12-04T21:37:07Z`)
- **Ambiente:** servidor Ora Dev (código, 239 versões publicadas, logs, crontab), Supabase `ora5g-dev` (só leitura), domínio (só GET sem login)
- **Data:** 05/12/2026
- **Natureza:** engenharia reversa do que funciona, do que não funciona e do que está parado. Nada foi alterado, publicado, aplicado ou apagado.
- **Critério:** uma parte só conta como "funciona" se houver uso gravado no banco de verdade ou log de execução sem falha. Passar nos testes automáticos não basta.

## 1. A estrutura do sistema

| Camada | Quantidade | Arquivo |
|---|---:|---|
| Telas | 118 (99 de verdade + 19 da demonstração); 34 no menu | `01_MAPA_DAS_TELAS.csv` |
| Rotas de API | 33 (24 das telas, 5 de parceiros, 2 feeds, 2 de saúde) | `02_MAPA_DAS_APIS.csv` |
| Funções do banco | 667 (429 públicas + 238 internas); 130 reescritas ao menos uma vez | `03_MAPA_DAS_FUNCOES_DO_BANCO.csv` |
| Workers | 11 | `04_WORKERS.csv` |
| Migrations | 172 no código = 172 aplicadas | pacote anterior |
| Arquivos na main | 2.055 | `18_EVIDENCIAS/arvore-da-main.txt` |

## 2. O estado real, em números

- Das **429 funções públicas** do banco, **173 já foram chamadas** desde 07/11 e **256 nunca foram**.
- Dos **11 workers**, **3 rodam** (avisos, identidade, Connect). Três têm script e não estão agendados. Cinco nem têm script de agendamento.
- Dos **32 módulos** (`05_ESTADO_POR_MODULO.csv`):

| Estado | Módulos |
|---|---:|
| Funciona, com uso real (3 deles lentos) | 10 |
| Funciona só em teste, sem uso desde 21–27/11 | 10 |
| Parado ou quase sem uso | 9 |
| Funciona em parte (Connect, loja online) | 2 |
| Desligado de propósito (demonstração) | 1 |

- A última venda no banco é de **27/11**. O banco tem 29 vendas, 15 caixas e 1 cliente.

## 3. O que não funciona bem hoje

1. **Painéis lentos e com erro.** Financeiro, relatórios, metas e estoque levam de 0,4 a 1,1 s em média, com picos de 6 a 8 s. Em 24 h, 11 pedidos deram erro 500 por tempo esgotado. Isso com o banco quase vazio.
2. **6 recargas do Connect presas** em "aguardando operadora" desde 29/11.
3. **Cada publicação quebra as abas abertas** até a pessoa recarregar. Foram 239 publicações em 27 dias.
4. **Pendências esquecidas:** 4 caixas abertos (o mais antigo de 12/11), 2 vendas em rascunho, 1 nota aprovada e não emitida.

A lista completa, com a ordem sugerida, está em `07_O_QUE_NAO_FUNCIONA_E_O_QUE_ESTA_PARADO.md`.

## 4. Sobre as versões passadas

O proprietário levantou a hipótese de que as versões não são cumulativas e que partes que funcionavam deixaram de funcionar. Testei de cinco jeitos (`06_VERSOES_PASSADAS_E_REGRESSOES.md`):

- As **239 versões publicadas** tiveram, somadas, 156 rotas. **As 156 estão na versão atual.**
- O Git não tem reverts nem funções do banco removidas.
- Das regras que saíram de funções reescritas, sobraram 19 para conferir à mão: 16 continuam ou mudaram de propósito, e **3 ficaram sem conferência linha a linha**.
- Só **uma** versão está no ar.

**Não encontrei parte do sistema que existia numa versão e sumiu.** O que encontrei explica a sensação:

1. A **demonstração** (19 telas com dados de mentira, tudo parecendo cheio) foi desligada em 30/11.
2. **Quase nada foi usado** depois de 21–27/11, então as telas de verdade aparecem vazias ou velhas.
3. Os **painéis ficaram lentos** e às vezes dão erro.
4. Há **peças construídas e nunca ligadas**: a tela existe e nada acontece.
5. **Abas abertas quebram** a cada publicação.

**Limite desta conclusão:** comparei código, rotas e regras. Não reexecutei cada versão antiga com os mesmos dados. Se houver um caso concreto (tela, o que fazia antes, quando), eu abro a versão daquela data e comparo.

## 5. Índice

| Arquivo | Conteúdo |
|---|---|
| `01_MAPA_DAS_TELAS.csv` | as 118 telas: menu, funções do banco que usam, quantas já foram chamadas |
| `02_MAPA_DAS_APIS.csv` | as 33 rotas de API: métodos e quem chama |
| `03_MAPA_DAS_FUNCOES_DO_BANCO.csv` | as 667 funções: quem chama, quantas vezes, tempo médio e máximo |
| `04_WORKERS.csv` | os 11 workers: agendamento, estado, o que falta |
| `05_ESTADO_POR_MODULO.csv` | os 32 módulos: estado, uso real, o que está parado |
| `06_VERSOES_PASSADAS_E_REGRESSOES.md` | o teste da hipótese das versões |
| `07_O_QUE_NAO_FUNCIONA_E_O_QUE_ESTA_PARADO.md` | defeitos, pendências, peças não ligadas e a ordem sugerida |
| `18_EVIDENCIAS/` | saídas brutas, consultas e os scripts |
| `19_MANIFESTO_DA_AUDITORIA.json` | fontes, comandos, limites, SHA-256 |

## 6. Limites desta análise

- O mapa "tela → funções do banco" segue o que cada tela importa até 2 níveis. Pode faltar ou sobrar alguma função por tela.
- A contagem de chamadas vem do banco desde 07/11 e inclui as chamadas dos testes no site e das rondas.
- Não entrei em nenhuma tela com login e não gravei nada. O estado de cada tela vem do banco e dos logs, não de um clique.
- O log do site não tem data nas linhas: sei quantos erros houve, não quando.
