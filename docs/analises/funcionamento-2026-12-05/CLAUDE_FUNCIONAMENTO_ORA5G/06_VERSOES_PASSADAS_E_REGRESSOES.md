# 06 — Versões passadas: o que funcionava antes e não funciona agora

- **SHA:** `56a17da` (main = versão servida) · **Ambiente:** Ora Dev, 239 versões publicadas em `~/homologacao/versoes`, espelho do GitHub, Supabase `ora5g-dev` (só leitura) · **Data:** 05/12/2026
- **Fontes:** `18_EVIDENCIAS/rotas-por-build.tsv`, `regras-removidas.tsv`, `regras-extintas.tsv`, `logs-do-servidor-05dez.txt`, `get-publico-05dez.tsv`, e o pacote anterior `CLAUDE_CONSOLIDACAO_ORA5G` (`01`, `02`, `04`).

## A pergunta

A hipótese do proprietário: as versões não são cumulativas. Cada uma teria a sua "especialidade", e partes que funcionavam em versões passadas teriam deixado de funcionar.

Testei essa hipótese de cinco jeitos independentes. **Nenhum deles achou uma parte do sistema que existia numa versão publicada e sumiu ou foi desfeita no código.** Achei, sim, seis coisas reais que explicam a sensação de "funcionava e parou". Estão na seção 3.

## 1. Os cinco testes

| # | Teste | Resultado | Evidência |
|---|---|---|---|
| 1 | Telas e rotas de cada uma das 239 versões publicadas, lidas do que foi de fato construído e servido | 156 rotas já existiram em alguma versão. As 156 existem na versão atual. **0 sumiram.** | `rotas-por-build.tsv` |
| 2 | Histórico do Git da main | 989 commits, 0 reverts. O único código apagado foram 8 imagens da V6, de propósito. | pacote anterior, `02` e `04` |
| 3 | Funções do banco removidas | 0 funções removidas sem serem recriadas | pacote anterior, `02` |
| 4 | Regras que saíram de funções do banco ao serem reescritas | 130 funções foram reescritas ao menos uma vez. 35 frases de recusa saíram de alguma função. 16 continuam, com o mesmo texto, em outra função. Sobraram **19 para conferir à mão** (seção 2). | `regras-removidas.tsv`, `regras-extintas.tsv` |
| 5 | Versões no ar ao mesmo tempo | Só **uma** versão é servida: a `56a17da`, na porta 3100. Não há duas versões diferentes respondendo. | `logs-do-servidor-05dez.txt` |

### O que estes testes não provam

Eles comparam código, rotas e regras. **Não reexecutei cada versão antiga contra os mesmos dados** para comparar o comportamento tela a tela. Isso exigiria subir versões antigas contra um banco que já mudou, e eu não gravo no banco compartilhado. Um defeito de comportamento que não apareça como rota, função ou regra removida pode ter escapado. Por isso peço exemplos concretos na seção 4.

## 2. As 19 regras que deixaram de existir com o texto antigo

| Situação | Qtd. | Quais |
|---|---:|---|
| Só mudou o nome do parceiro no texto (Contel → Nogle) | 5 | `connect_cancelar` (1), `connect_registrar` (4: plano, DDD, cidade, operadora doadora) |
| A regra continua, com texto novo ou mais rígida | 5 | `inventario_decidir` (agora quem contou também não decide), `financeira_receber` (venda cancelada), `notas_da_venda_cancelada`, `concluir_venda` (limite de parcelas foi para `validar_tender_manual`), `validar_movimento` (virou duas mensagens) |
| Regra mudada de propósito, no lote que a explica | 6 | "Link de pagamento ainda não integrado" (passou a existir, 24/11); "PayJoy exige o e-mail" (e-mail opcional, 16/11); "Loja física precisa do CNPJ" em `loja_criar` e `loja_atualizar` (cadastro operacional, 17/11); "Use SALDO, o LINK cobraria de novo" (Pix da Nogle na loja, 25/11); "Ligue a venda ao cliente antes de enviar a nota" (destinatário fiscal, 16/11) |
| Mudou no mesmo lote, **motivo não conferido linha a linha** | 3 | `connect_consultar` (2 frases do saldo da carteira, 25/11), `importacao_aplicar` ("SKU cadastrado depois da prévia", 12/11) |

Nenhuma das 19 é uma regra que sumiu sem explicação. As 3 últimas merecem uma conferência do Codex.

## 3. O que explica "funcionava e parou"

| # | O que aconteceu | Desde | Por quê | Evidência |
|---|---|---|---|---|
| 1 | **A demonstração foi desligada.** As 19 telas de `/demo` mostravam o sistema inteiro com dados de mentira: tudo parecia cheio e funcionando. Hoje respondem 404. As telas de verdade mostram o banco de verdade, que está quase vazio. | 30/11 | ordem do proprietário | `get-publico-05dez.tsv` |
| 2 | **Quase nada foi usado depois de 21–27/11.** A última venda é de 27/11. Aprovação, devolução, estorno, inventário, OS, funil e contas a pagar tiveram uso só em 21/11. As telas abrem, mas mostram dados velhos ou vazios. | 21/11 a 27/11 | as provas que gravam pararam; as rodadas seguintes foram de leitura | `banco-resultados-05dez.md` |
| 3 | **Os painéis ficaram lentos e às vezes dão erro.** Financeiro, relatórios, metas e estoque levam de 0,4 a 1,1 s em média e chegam a 6–8 s. Em 24 h, 11 pedidos estouraram o tempo e devolveram erro 500. O banco tem só 29 vendas. | medido em 05/12 | consultas pesadas num banco de teste pequeno | `chamadas-por-funcao.txt`, `banco-resultados-05dez.md` |
| 4 | **Cada publicação derruba as abas abertas.** Foram 239 publicações em 27 dias. Uma aba aberta antes da troca falha ao clicar num botão ("ação de outra versão"), até recarregar. O log tem 4 casos explícitos e centenas de pedidos com identificador inválido. | sempre | comportamento do Next a cada versão nova | `logs-do-servidor-05dez.txt` |
| 5 | **Peças construídas que nunca foram ligadas.** 8 dos 11 workers não estão agendados. Pix e cartão da Asaas, PicPay, WhatsApp, IA, marketplaces e medição estão no código e no banco, mas parados. A tela existe; nada acontece ao usar. | desde que foram criados | faltam chave, conta no parceiro ou o sim para agendar | `04_WORKERS.csv` |
| 6 | **Quedas e trocas pontuais.** O domínio ficou em 403 em 03/12 (servidor web, já resolvido). As fotos da home V6 saíram por direito de uso. O login teve 2.070 recusas por limite de pedidos (sem data no log; nenhuma nas últimas 24 h). | 03/12 e outras | causas externas ao código das telas | `logs-do-servidor-05dez.txt`, memória do projeto |

Há ainda duas cópias antigas do código no servidor que **não são servidas**, mas que confundem quem abrir a pasta: `~/sistema-ora5g` está num commit de 08/11 e `~/ora5g-connect` num de 27/11. Nenhuma é a versão no ar.

## 4. O que preciso do proprietário para fechar a questão

Se houver uma função específica que funcionava numa data e hoje não funciona, preciso de três dados para cada uma:

1. a tela ou o caminho do menu;
2. o que fazia antes e o que faz agora;
3. mais ou menos quando funcionava.

Com isso eu abro a versão publicada daquela data (as 239 estão guardadas) e comparo com a atual num ambiente isolado, sem tocar no banco.
