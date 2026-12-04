# Correções e testes do fechamento de 04/12/2026

O que mudou, em que commit, com que prova e onde está. "Na `main`" não quer dizer publicado: o que está no ar é sempre o
que `https://ora5g.com.br/saude/versao` responde.

## Correções que mudam o site

| Commit | O que muda | Prova | Banco | Onde está |
|---|---|---|---|---|
| `a1e8467` (ORG-ELEG) | A tela Lojas lê a liberação para vender pela regra do banco. A mensagem do OR038 cita a referência comercial | Testes do banco e da tela; 13 passos verdes em `6008e45` (14:25 a 14:39) | Migration `20261204170000`, só leitura, aplicada pela integração às 14:40:51 e conferida (o texto igual ao do arquivo, as permissões, a mesma liberação das 11 lojas) | Na `main` desde 14:40:06; verificações do GitHub às 15:00:58; publicado às 15:05:41 (`6008e45`; ronda 12 e pós-deploy 17 sem falha, zero erro do servidor; sem prova com login) |
| `e87186f` (setor 07) | O caixa mostra desde quando está aberto. Quem confere vê os outros caixas abertos da loja (quem, desde quando, o fundo), sem botão | `caixa.test.ts` (15 testes); 13 passos verdes em `8cbef2e` (14:39 a 14:55) | Nenhum | Na `main` desde 15:51:56 (`275d340`, com os testes e os documentos); verificações do GitHub às 16:15:49; publicado às 16:16:22 (ronda 12 e pós-deploy 17 sem falha, zero erro do servidor; sem prova com login) |
| `0f8507d` e `65b3642` (PR #148) | O cartão da Asaas na central de integrações: um campo só para a chave de API (cadastrar ou trocar) e, à parte, o ambiente (sandbox ou produção) e o e-mail dos avisos, pela mesma ação e a mesma função do banco | As Verificações do PR reprovaram 2 testes da tela no `0f8507d`; o `65b3642` ajusta o teste e acrescenta um teste do cartão. 13 passos na junção `e9b3b73`. Tela fotografada com o Dono sintético num ambiente descartável, sem rede | Nenhum | No lote do PR #148. A publicação, quando houver, fica no registro das publicações (branch `registro/publicacoes`) |

## Testes e documentos, sem mudar o site

| Commit | O que acrescenta |
|---|---|
| `bacd333` | Os 19 cenários de estoque pelo caminho do balcão e o diagnóstico do estoque local |
| `33d0cc6` | O diagnóstico do acesso da equipe e a lista do que depende do proprietário |
| `bf85d09` | A regressão J3-b no banco (a venda com desconto e três formas, uma vez só) e o diagnóstico do PDV e dos pagamentos |
| `6008e45` | A conferência do ambiente servido e o diagnóstico das lojas e do CNPJ |
| `8cbef2e` | O diagnóstico da Ora Connect: as 62 funções da Nogle, as telas, as recargas paradas e os cenários de pagamento |
| `a84728c` | Fluxo G: o cancelamento da venda mista (dinheiro, Pix e cartão), com estornos, caixa, estoque e painel |
| `c94691a` | Fluxo K: a loja liberada pela referência vende, mas a nota espera o CNPJ da própria loja |
| `9fc8185` | A matriz dos fluxos A a K, o checklist da Santa Cândida e o plano de reversão |

## O que não foi mexido

O caixa aberto da Santa Cândida, as 6 recargas paradas, o estoque, o cadastro das lojas, os vínculos da equipe, as chaves e
as integrações. Nenhum dado comercial foi gravado por este fechamento.
