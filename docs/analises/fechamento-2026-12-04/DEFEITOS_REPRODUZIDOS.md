# Defeitos reproduzidos no fechamento de 04/12/2026

Cada defeito com o que se viu, onde, como foi reproduzido e a situação. A correção de cada um está em `CORRECOES_APLICADAS.md`.

| # | Defeito | Onde | Como foi reproduzido | Situação |
|---:|---|---|---|---|
| 1 | A tela Lojas dizia "não vende: falta o CNPJ" nas 11 lojas que o banco libera pela referência comercial desde 03/12 | `/lojas` | A tela deduzia a liberação só pelo CNPJ próprio. O banco (`privado.unidade_com_cadastro_comercial`, a regra do gatilho OR038) libera também pelo documento comercial e pela referência. Teste do banco e da tela com as duas regras lado a lado (`lojas.test.ts`, ORG-ELEG) | Corrigido em `a1e8467`. Migration aplicada em 04/12, 14:40:51. Publicação depois das verificações |
| 2 | A mensagem do OR038 na venda não citava a referência comercial | PDV, ao abrir a venda numa loja sem cadastro comercial | Leitura do texto em `lib/vendas/regras.ts` contra a regra do banco | Corrigido em `a1e8467`, com o item 1 |
| 3 | Quem confere o caixa não via os caixas que outras pessoas deixaram abertos na loja, e o próprio caixa não dizia desde quando estava aberto | `/caixa` | O caixa da Santa Cândida aberto desde 02/12 pela conta de dono não aparecia para a gerência. Teste da tela com a sessão simulada (`caixa.test.ts`) | Corrigido em `e87186f`. CI dos 13 passos verde em 04/12, 14:55. A publicação espera a liberação do proprietário |
| 4 | A recarga por link não pago não tem fim: fica esperando a operadora para sempre, e a gerência não consegue encerrá-la | Ora Connect, recargas com pagamento por link | Leitura das funções (`connect_resolver` só aceita resultado desconhecido e erro da operadora; `connect_cancelar` só vale antes do envio) e das 6 recargas reais paradas (`DIAGNOSTICO_ORA_CONNECT.md`, seções 3 e 5) | **Aberto.** Pede a resposta da Nogle (quanto tempo o link vale), uma migration e a autorização do proprietário |

## O que não é defeito, mas falta

- Mudar a quantidade no carrinho leva dois passos (`DIAGNOSTICO_PDV_E_PAGAMENTOS.md`, seção 4). Um botão direto pede uma função
  nova no banco e a autorização do proprietário.
- Só 10 das 227 variações de acessório com saldo na Santa Cândida têm código de barras (trabalho de dados).
- As páginas e funções sem teste próprio estão no `INVENTARIO_DE_PAGINAS_E_FUNCOES.csv`: nenhuma função do banco sem teste;
  as páginas sem teste de tela são a home, `/aprovacoes`, `/entrar`, `/saude` e a demonstração (desligada), cobertas por e2e.
