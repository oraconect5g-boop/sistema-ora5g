# 14 — Base recomendada

- **SHA recomendado:** `56a17da6453817e7dade376b572eb4908f19bac5` (main no GitHub = versão servida em `ora5g.com.br`, build `2026-12-04T21:37:07Z` = última publicação registrada `4833be4`)
- **Ambiente:** homologação no Ora Dev + Supabase `ora5g-dev` (172 migrations, última `20261204170000`)
- **Data:** 05/12/2026
- **Fontes:** `/saude/versao` do domínio, `git rev-parse origin/main`, `registro/publicacoes`, `execute_sql` no banco, `01`, `13`.

## Por que esta base

| Critério | Evidência |
|---|---|
| É a versão no ar e registrada | `/saude/versao` → `56a17da`; `registro/publicacoes` → `4833be4` |
| Contém todas as versões anteriores | 324 dos 362 SHAs analisados são ancestrais dela; os outros 38 são documentação (15), dependências (8), unidades listadas em `13` ou trabalho substituído |
| Está alinhada com o banco | 172 migrations no repositório = 172 aplicadas |
| Não tem regressão comprovada | 0 reverts, 0 funções SQL removidas sem recriar, só 8 ativos da V6 removidos de propósito |
| CI verde | 13 passos OK em `56a17da` (04/12 17:29–17:43) e Verificações do PR #148 |

## O que fica de fora da base e entra por cima

| Ordem | Unidade | Origem |
|---:|---|---|
| 1 | busca do PDV a 360 px | `71a211b` (branch `fix/pdv-busca-celular-05dez`) |
| 1 | nascimento do titular com CPF no assistente | `057c8d5` + `bcaa2b0` (branch `fix/connect-nascimento-05dez`) |
| 2 | QR + copia-e-cola do Pix Asaas no caixa | patch do Codex `ASAAS-PAY015a-formato-disponivel-7c23e07.patch` |
| 2 | prova da privacidade da prévia CSV | PR #138 (`56baf53`) |
| 2 | travas do varredor | `75395fa` |
| 2 | 2 testes de QA do PDV | `e2141870-04-pdv-qa-referencias.txt` (Bob, 27/11) |
| 3 | retenção da entrega com estorno/contestação Asaas | `8366af1c-03-asaas-retencao-referencia.patch.txt` (Bob) |
| 3 | piso absoluto e Pendências de desconto | `c54b92c4-02-pdv-piso-pendencias.patch.txt` (Bob), depois da decisão do piso |

O item 1 já está montado e testado: a junção `9746a1e` (árvore `1ef8ae0`) passou nos 13 passos às 10:17 de 05/12. Falta o PR de cada branch e a revisão do Codex.

## O que não entra

B2 local e referência fiscal do Bob (incompatíveis e substituídos), ensaios locais `0d21d07`/`4252628`, wip de contas bancárias e de login real, PR #140, PRs de documentação #33–#109, dependabot de versão maior (#92, #93, #107) sem um lote próprio de migração de ferramentas. Detalhes em `05` e `06`.
