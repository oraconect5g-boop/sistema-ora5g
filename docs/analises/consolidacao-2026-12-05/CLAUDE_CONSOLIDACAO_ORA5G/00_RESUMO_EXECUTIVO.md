# CLAUDE_CONSOLIDACAO_ORA5G — Resumo executivo

- **SHA auditado:** `56a17da6453817e7dade376b572eb4908f19bac5` (main = versão servida em `ora5g.com.br` = última publicação registrada `4833be4`)
- **Ambiente:** servidor Ora Dev (repositório, 275 worktrees, `~/ci`, `~/homologacao/versoes`, `~/entrada`, `~/.claude/uploads`), espelho do GitHub (344 branches, 66 PRs), Supabase `ora5g-dev` (só leitura)
- **Data:** 05/12/2026
- **Ponto de partida:** a auditoria de 05/12 (branch `docs/estado-atual-ora5g-05dez`, `caca579`). Os números dela foram conferidos de novo antes de ser usados: main, banco (172 = 172 migrations) e versão servida não mudaram.
- **Natureza:** só auditoria, engenharia reversa e planejamento. Nada foi alterado, integrado, publicado, aplicado ou apagado (`19_MANIFESTO_DA_AUDITORIA.json`).

## O que a investigação mostrou

1. **A história da main é cumulativa.** Foram 989 commits (342 merges) de 06/11 a 04/12. Não houve nenhum revert e nenhuma função SQL foi removida sem ser recriada. O único código apagado foram os 8 ativos visuais da V6, retirados de propósito por direito de uso (`02`, `04`).
2. **Nenhuma versão anterior é melhor que a main.** As 700 refs apontam para 362 versões distintas. Dessas, 324 são ancestrais da main e 2 têm o mesmo conteúdo dela. As 239 versões publicadas (235 commits) são todas da linha da main e todas estão no GitHub (`01`).
3. **Pouco código útil ficou fora da main, e ele está localizado** (`05`, `06`, `14`):
   - 5 unidades sem banco: busca do PDV a 360 px, nascimento no assistente, QR do Pix Asaas, prova da prévia CSV e travas do varredor;
   - 2 testes de QA;
   - 2 unidades com banco, ambas patches do Bob de 27/11 que nunca chegaram ao Git: o piso do PDV e a retenção da Asaas.
4. **Trabalho local fora do Git:**
   - 6 commits só locais, todos substituídos;
   - 0 stashes e 0 tags;
   - 0 worktrees com alterações, das 275;
   - os 2 commits do clone `integrar-loja-v6` são iguais, patch a patch, a commits da main (`06`).
5. **Banco:** as implementações antigas de NF-e B2 (local e a referência do Bob) são **incompatíveis** com o banco atual. Não devem ser reaplicadas (`07`).
6. **Armazenamento:** são 415 GB. 301 GB são as 239 versões publicadas, cada uma com cerca de 1,4 GB, e 100 GB são o CI. Tudo é reconstruível pelo GitHub, menos as provas e os patches do Bob e do Codex. **Nada foi apagado.** A política está em `12`.

## Reconciliação dos 179 requisitos (denominador 179)

Cada requisito foi contado uma vez, pelo trabalho principal que ainda falta (`09`, `16`).

| Categoria | Qtd. |
|---|---:|
| Somente homologação | **81** |
| Dependência externa | **52** |
| Decisão de negócio | **33** |
| Configuração | **10** |
| Recuperação de código existente | **1** |
| Integração de componentes existentes | **1** |
| Desenvolvimento realmente novo | **1** |
| Correção pontual / Adaptação ao banco / Não verificado | 0 / 0 / 0 |

Além disso, **7** requisitos vão precisar de código novo **depois** que o parceiro liberar. Essas contagens não dizem quanto do sistema está pronto: um requisito "só homologação" ainda pode falhar no uso real.

---

# PARECER FINAL OBRIGATÓRIO

**1. A Ora 5G pode ser consolidada a partir das implementações existentes?**
**Sim.** A main já reúne tudo o que foi feito em todas as versões. O código que falta trazer cabe em 3 lotes pequenos (`15`: P0, P1, P2). O que impede o sistema de funcionar é, sobretudo, homologação, decisão, configuração e terceiros. Não é código.

**2. Qual versão deve ser utilizada como base?**
`56a17da`, a main atual, que é a versão no ar e registrada (`14`). A estratégia é a C, que na prática é a A mais duas adaptações com banco (`13`). A estratégia B está descartada.

**3. Quais versões possuem funcionalidades úteis ausentes da main?**
| Unidade | Onde está |
|---|---|
| Busca do PDV a 360 px | branch `fix/pdv-busca-celular-05dez` (`71a211b`) |
| Nascimento no assistente | branch `fix/connect-nascimento-05dez` (`057c8d5`, `bcaa2b0`) |
| Lote do piloto que junta as duas | `9746a1e`, 13 passos OK |
| Prova da prévia CSV | PR #138 (`56baf53`) |
| Travas do varredor | `75395fa` |
| QR + copia-e-cola do Pix | patch PAY-015a do Codex (`~/entrada`) |
| Piso do PDV, retenção da Asaas e 2 testes de QA | patches do Bob de 27/11 (`~/.claude/uploads/4a69f6c3…`: `c54b92c4`, `8366af1c`, `e2141870`) |

**4. Quais implementações não devem ser reaproveitadas?**
- NF-e B2 local (`a7d84a7`, `7b3d927`, `40a21de`) e a referência fiscal do Bob (`7e92e887`): incompatíveis com o banco.
- Ensaios locais `0d21d07`/`4252628`: as migrations já estão na main com outro timestamp.
- Trabalho em andamento de login real (`37c5714`) e de contas bancárias (`96566d3`).
- PR #140 (V6 antiga).
- PRs só de documentação de #33 a #109.
- `v6-fotos-fe2c719`: bloqueado por direito de uso.
- Dependabot de versão maior (#92, #93, #107), fora de um lote próprio.
- Restaurar qualquer banco antigo ou reaplicar migrations antigas.

**5. Quantos requisitos exigem recuperação de código?**
**1 de 179** como trabalho principal (ORA-POS-002). Outros **16 de 179** têm trabalho fora da main que ajuda a fechá-los, mas o trabalho principal deles é outro (coluna `implementacao_em_outra_versao` em `09`).

**6. Quantos requisitos exigem integração?**
**1 de 179** (ORA-CRM-007: as automações passarem a ler o consentimento).

**7. Quantos requisitos exigem desenvolvimento realmente novo?**
**1 de 179** agora (ORA-WHATS-008, carrinho abandonado). Mais **7 de 179** depois do parceiro: PAY-013, FISC-003/004/007/010, ONLINE-007/008. No total, **8 de 179**.

**8. Quantos requisitos dependem apenas de homologação?**
**81 de 179.**

**9. Quais conflitos impedem a consolidação?**
**Nenhum impede.** Alguns pedem decisão ou cuidado:
- O piso do PDV recusa vendas abaixo de um valor e só entra depois da decisão do proprietário.
- A retenção da Asaas é uma migration nova e pede autorização.
- As triggers das duas, se ligadas sem dados, podem recusar operações legítimas.
- Os testes do Bob precisam ser encaixados à mão.
- O defeito do nascimento no Connect é de integração, não regressão, e já está corrigido no lote do piloto.
- Os 3 dependabot de versão maior conflitam com a ferramenta e ficam fora.

**10. Quais jornadas podem ser concluídas primeiro?**
| Ordem | Jornadas |
|---|---|
| Primeiro | J01 (acesso e loja) e J05 (venda presencial) |
| Segundo | J08 (caixa e financeiro) e J10 (Connect) |
| Terceiro | J02 e J03 (catálogo e estoque) |
| Quarto | J04, J11 e J13 |

Todas podem ser concluídas só com o que existe mais a homologação (`10`). Nenhuma conta como concluída antes do aceite do proprietário, com login, na loja piloto.

**11. Quais pendências dependem de terceiros?**
**52 de 179** requisitos:
| Terceiro | O que falta |
|---|---|
| Asaas | chave e contrato |
| Nogle | saldo da carteira e prazo do link |
| PicPay | contrato da API e da maquininha |
| Base ERP | emissor fiscal, certificado A1 |
| Meta e WhatsApp oficial | conta e aprovação |
| Marketplaces | contas |
| Anthropic | chave para a IA |
| e-mail do sistema | configuração |
| Crédito | parecer jurídico e contábil |
| MDM | conta Apple Business Manager |

J06, J07, J09, J12 e J14 dependem disso ou de decisão.

**12. Qual é a sequência recomendada?**
1. **P0:** publicar o lote do piloto `9746a1e`. Faltam os 2 PRs e a revisão do Codex.
2. **P1:** QR do Pix, #138, travas do varredor e testes do Bob, sem banco.
3. **P4, em paralelo desde o P0:** homologação J01 → J05 → J08 → J10 → J02/J03 → J04 → J11 → J13.
4. **P2:** retenção da Asaas e piso do PDV, depois das decisões e com autorização para as 2 migrations.
5. **P3:** saída de estado da recarga LINK, `cliente_id`, alertas e CRM-007.
6. **P5:** ligar terceiros e configurações, um por vez e com prova.
7. **Desenvolvimento novo** (WHATS-008, crédito, MDM), só depois das decisões.

Detalhes em `15` e `17`.

---

## Índice do pacote

| Arquivo | Conteúdo |
|---|---|
| `01_INVENTARIO_DE_VERSOES.csv` | 601 linhas: 362 SHAs distintos das 700 refs + 239 versões publicadas |
| `02_HISTORICO_EVOLUTIVO_DOS_MODULOS.md` | linha do tempo dos 29 módulos |
| `03_MATRIZ_DE_FUNCOES_E_IMPLEMENTACOES.csv` | 37 funções: implementações e a melhor |
| `04_DUPLICACOES_E_REGRESSOES.csv` | 26 achados, tipos A–H |
| `05_AUDITORIA_DE_PRS_E_PATCHES.csv` | 66 PRs + 18 patches/pacotes |
| `06_TRABALHOS_LOCAIS_RECUPERAVEIS.csv` | commits locais, clones, cópias, worktrees |
| `07_COMPATIBILIDADE_COM_BANCO.md` | candidatos contra as 172 migrations; M1–M5 |
| `08_DEPENDENCIAS_ENTRE_MODULOS.csv` | 12 cadeias |
| `09_MATRIZ_DE_REAPROVEITAMENTO_179.csv` | os 179 requisitos com categoria e origem |
| `10_CONSOLIDACAO_DAS_15_JORNADAS.csv` | as 15 jornadas |
| `11_REAPROVEITAMENTO_VISUAL.md` | componentes a preservar, sem redesenho |
| `12_INVENTARIO_DE_ARMAZENAMENTO.csv` | 24 locais, classe e retenção |
| `13`–`17` | estratégias, base, plano, o que falta, testes e reversão |
| `18_EVIDENCIAS/` | saídas brutas e os 5 scripts que geram os CSVs |
| `19_MANIFESTO_DA_AUDITORIA.json` | fontes, comandos, restrições, itens inacessíveis, SHA-256 |

**Não encontrados:** o arquivo "Base Operacional v1.1", citado em vários documentos, e o pacote BOB_ESTADO_ATUAL_ORA5G. Nenhuma conclusão depende deles.
