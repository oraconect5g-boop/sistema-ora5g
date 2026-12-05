# 07 — Compatibilidade com o banco atual

- **SHA:** `56a17da` · **Ambiente:** Supabase `ora5g-dev` (o único banco) · **Data:** 05/12/2026, consulta só de leitura às ~12:30
- **Fontes:** `execute_sql` (SELECT) no ora5g-dev; migrations da main; os patches e branches candidatos (`05`, `06`); `scripts/gerar_csvs2.py` (contagem de definições).

## 1. Estado do banco confirmado hoje

| Medida | Valor |
|---|---|
| Migrations aplicadas | 172 = 172 no repositório; última `20261204170000` |
| Funções em `public` | 429; 291 SECURITY DEFINER executáveis por `authenticated` |
| As 2 RPCs do B2 (`venda_cadastrar_cliente`, `nota_no_nome_completar`) | existem (versão da main) |
| Tabela `privado.nfe55_b2_operacoes` (B2 local) | não existe |
| Funções de piso ou retenção | 0 |
| `connect_operacoes.cliente_id` | não existe |

## 2. Candidatos ao reaproveitamento

| Candidato | Objetos do banco que usa | Existe hoje? | Choque com migrations posteriores | Integridade financeira / estoque | Veredito |
|---|---|---|---|---|---|
| `71a211b` busca do PDV a 360 px | nenhum | — | nenhum | não toca | **Compatível** (só tela) |
| `057c8d5` + `bcaa2b0` nascimento no assistente | lê a regra de `connect_registrar` (nascimento exigido desde `20261109123402`, mantido nas 5 definições) | sim | nenhum | não toca | **Compatível** (só tela e teste) |
| Patch do Codex PAY-015a (QR e copia-e-cola) | lê `caixa_pix` (imagem, copia_e_cola, expira_em) | sim | nenhum; aplica limpo | não toca | **Compatível** |
| #138 prova da prévia CSV | nenhum | — | — | — | **Compatível** (só teste) |
| `75395fa` travas do varredor | nenhum | — | — | — | **Compatível** (script) |
| Testes QA do Bob (duas abas; caixa, estoque e vendedor) | `selecionar_unidade`, `unidade_atual`, `concluir_venda`, `caixa_movimentos`, `venda_pagamentos` | sim | a última definição de `concluir_venda` é de 26/11 (`20261126224000`), anterior aos testes (27/11); o patch não aplica porque `vendas.test.ts` mudou em volta | prova que não há lançamento sem venda | **Adaptar** o encaixe no arquivo de teste atual; sem migration |
| Piso absoluto do PDV (Bob) | cria `privado.pisos_do_pdv` e 4 triggers em `venda_itens`, aprovação, conclusão e cobrança | não | não redefine `concluir_venda`: soma triggers. Precisa de timestamp novo (> `20261204170000`) | pode **recusar** vendas hoje aceitas; exige o valor do piso | **Adaptar**, com migration nova e decisão do piso (autorização) |
| Retenção Asaas por estorno/contestação (Bob) | `loja_pagamentos.atendimento_retido_em` (coluna nova), 2 triggers, `create or replace pagamento_consulta_aplicar` | coluna não | o patch parte da definição de `20261126230400`, idêntica à atual `20261128203400`. **Não** há definição posterior | impede entrega/conclusão com pagamento contestado; reforça a integridade | **Adaptar**, com migration nova (autorização) |
| NF-e B2 local (`a7d84a7`, `7b3d927`, `40a21de`) e referência `7e92e887` | `create function venda_cadastrar_cliente` e `nota_no_nome_completar` **sem** `or replace`; tabela própria | funções sim, tabela não | a main redefiniu as duas em `20261202190500` e `20261202221500` | — | **Incompatível**: a migration falha ao criar função existente; e trocaria o desenho aplicado. Não reaproveitar |
| Ensaios `0d21d07`, `4252628` | as 4 migrations `20261126230100–230400` | conteúdo idêntico já aplicado com os nomes `20261128203100–203400` | reaplicar com o nome antigo criaria versões duplicadas no histórico | — | **Não reaplicar** |
| Contas bancárias wip `96566d3` | `20261118235952_contas_bancarias` | a da main (`20261118201911`) está aplicada | objetos com o mesmo nome | — | **Incompatível / substituído** |
| PR #140 | nenhum | — | conflito de tela | — | **Substituído** |

## 3. Regras para qualquer migration de consolidação

1. **Nunca** reaplicar migration antiga nem restaurar banco antigo sobre o atual.
2. Toda migration nova parte da **última definição** de cada função (copiar de `pg_proc` / da última migration e conferir `md5(prosrc)` antes, como já é a regra da casa).
3. Timestamp depois de `20261204170000` e só depois do merge do lote anterior (senão o "Supabase Preview" falha com *Remote migration versions not found*).
4. Reversão escrita junto (`packages/banco/supabase/reversao/`), testada no PGlite com a suíte inteira do banco.
5. Tabela nova com RLS e sem política leva o comentário na mesma migration.
6. Nenhuma das adaptações acima apaga ou reescreve dado histórico. A retenção e o piso só **impedem** operações futuras.

## 4. Migrations que a consolidação pediria (todas com autorização)

| # | Para quê | Origem | Depende de |
|---:|---|---|---|
| M1 | Piso absoluto do PDV | rascunho do Bob (27/11) | decisão do valor/regra do piso |
| M2 | Retenção da entrega com estorno/contestação Asaas | rascunho do Bob (27/11) | — (Asaas segue desligado) |
| M3 | Saída de estado para recarga LINK não paga | novo (decisão A5 do pacote anterior) | decisão e prazo da Nogle |
| M4 | `cliente_id` em `connect_operacoes` e `loja_reservas` + backfill | novo (integração do cadastro) | regra de casamento por documento/WhatsApp |
| M5 | Prazo/alerta de `estorno_pendente` e caixa de outro dia | novo, pequeno | — |
