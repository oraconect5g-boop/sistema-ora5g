# 02 — Histórico evolutivo dos módulos

- **SHA:** `56a17da` (main = servida = registrada `4833be4`) · **Ambiente:** repositório do Ora Dev + espelho do GitHub + Supabase `ora5g-dev` · **Data:** 05/12/2026
- **Fontes:** `git log` da main (989 commits de 06/11 a 04/12, sendo 342 de merge), `18_EVIDENCIAS/modulos-historico.json` (gerado por `scripts/modulos.py`), `01` e `05` deste pacote, `CHECKPOINT.md` de 05/12.
- **Como ler:** a atribuição de commits a módulos é por caminho de arquivo e nome de migration (heurística declarada em `modulos.py`). Um commit pode contar em mais de um módulo.

## 1. Conclusão geral

A história é **cumulativa**. Nenhum módulo foi substituído por uma versão pior:

| Medida | Valor | Evidência |
|---|---:|---|
| Commits de revert na main | 0 | `_reverts_globais` em `modulos-historico.json` |
| Funções SQL removidas sem recriar | 0 de 668 | `_funcoes_sql.removidas_sem_recriar` |
| Funções SQL redefinidas (`create or replace`) | 130 | evolução: cada nova versão parte da anterior |
| Arquivos de código removidos | 8, todos ativos da V6 (fotos e texturas) | `git log --diff-filter=D` (removidos de propósito em `6650bb3` por direito de uso) |
| Refs com código fora da main | 21 de 362 SHAs distintos | `01_INVENTARIO_DE_VERSOES.csv` |
| Dessas, com trabalho útil ainda ausente | 4 em Git + 4 em patches | `05`, `06` |

O padrão de trabalho explica isso. Cada lote nasceu de uma branch a partir da main do momento e voltou por merge. As versões publicadas (235 commits em `~/homologacao/versoes`) estão todas na linha da main. A "multiplicação de versões" é de **cópias** (builds, clones do CI), não de implementações paralelas.

## 2. Linha do tempo por módulo

| Módulo | Commits | Primeira implementação | Última mudança | Correções | Migrations |
|---|---:|---|---|---:|---:|
| Organização | 10 | `9a884ad` 10/11 cadastro de lojas com vigência | `a1e8467` 04/12 ORG-ELEG: lojas liberadas para vender | 0 | (nas de lojas) |
| Funcionários | 7 | `bf3986b` 08/11 acesso real com loja do turno e equipe | `472e028` 18/11 permissões do molde da sessão | 0 | — |
| Login | 31 | `1b7eb81` 07/11 login real | `baffecd` 29/11 pausa reversível do 2FA (#122) | 7 | 2 |
| Permissões | 36 | `bf3986b` 08/11 | `9a7ad66` 04/12 (permissões da IA) | 1 | 2 |
| Página inicial | 39 | `bf3986b` 08/11 | `9a7ad66` 04/12 | 5 | — |
| Catálogo | 40 | `d4fcda9` 08/11 catálogo, preço, custo, IMEI/ICCID | `90f078e` 30/11 busca de sufixo pela loja e permissão | 9 | 9 |
| Estoque | 47 | `d4fcda9` 08/11 | 04/12 | 10 | 15 |
| IMEI e ICCID | 4 | `c1167fd` 07/11 regras puras | `02a86e5` 26/11 IMEI 1 e 2 (#110) | 0 | 1 |
| Transferências | 18 | `7a8a47c` 09/11 pedidos internos | `fd3ecba` 03/12 quantidades na remessa (#142) | 5 | 8 |
| PDV | 72 | `c1167fd` 07/11; banco em `2ebdd52` 08/11 (ADR-004) | 04/12 | 12 | 13 |
| Pagamentos | 43 | 07/11 | `931fac8` 04/12 arrependimento pelo site | 5 | 14 |
| Caixa | 16 | `2ebdd52` 08/11 | `e87186f` 04/12 hora de abertura e alerta na tela | 1 | 6 |
| Ora Connect | 47 | `a6baa65` 08/11 operações persistentes e worker | `265c9d0` 03/12 central de integrações | 5 | 16 |
| Financeiras | 11 | `02d4f26` 13/11 a receber das financeiras | `763ca0f` 26/11 repasse parcial (#111) | 2 | 8 |
| Financeiro | 54 | `dc775b0` 10/11 /financeiro real | `d32cf40` 04/12 PicPay online | 6 | 17 |
| CRM | 21 | `357fc3b` 11/11 cliente compartilhado | `16a43e5` 04/12 busca de cliente | 0 | 5 |
| Fiscal | 37 | `82c71ef` 08/11 fila fiscal interna | 04/12 (B2 em 02–03/12) | 11 | 14 |
| Metas | 11 | `6f91f25` 13/11 | `b1cef3d` 01/12 período preservado (#128) | 2 | 3 |
| Bônus | 6 | `4bcd4cb` 13/11 | `5ad3ca2` 18/11 chips à parte | 0 | 2 |
| Assistência | 11 | `0103fcb` 14/11 OS com custódia e fotos | `0d1b317` 02/12 aviso do técnico (#135) | 1 | 1 |
| Site | 23 | `4873657` 06/11 esqueleto | V6 em `8aec4d7` 03/12; `eefda4c` 04/12 | 1 | 8 |
| Loja online | 40 | 10/11 | ONLINE-k `e405247` 03/12; ORG-ELEG 04/12 | 5 | 7 |
| WhatsApp | 5 | `133d15a` 14/11 cadastro com WhatsApp | `396690f` 04/12 Cloud API e caixa de entrada (desligado) | 0 | 3 |
| Marketplaces | 4 | `eb7641e` 17/11 lucro por pedido | `7440b36` 04/12 API ML/TikTok/Shopee (desligado) | 1 | 3 |
| Marketing | 11 | `bd0c57c` 11/11 preço por canal e campanha | `36b00ab` 03/12 medição (ADR-027) | 2 | 6 |
| Inteligência artificial | 13 | 08/11 (auditoria automática) | `dfb9c9f` 04/12 sugestão na conversa (lote 5) | 2 | 10 |
| Central de integrações | 12 | `eb3710d` 07/11 | `65b3642` 04/12 (#148) | 1 | 2 |
| **Crédito** | 0 | — | — | — | — |
| **MDM** | 0 | — | — | — | — |

## 3. Os 10 pontos pedidos, por módulo

Coluna "Exclusivo não integrado" = trabalho que existe fora da main (branch, commit local, patch) e ainda falta nela. "Melhor recuperável" = o que reaproveitar.

| Módulo | Melhorias e correções importantes | Substituições | Preservado | Perdido / regressão comprovada | Exclusivo não integrado | Melhor recuperável | Integra à arquitetura atual? |
|---|---|---|---|---|---|---|---|
| Organização / Lojas | cadastro operacional (17/11), elegibilidade para vender (04/12), CNPJ raiz × regional (#133) | nenhuma | tudo | nenhuma | — | main | sim |
| Funcionários / Login / Permissões | loja do turno, molde da sessão, 2FA, pausa reversível (#122), seleção pelo vínculo (#143) | wip `37c5714` (login real) substituído por `41b8b07a` | tudo | nenhuma | teste QA do Bob "duas abas" | main + teste | sim |
| Página inicial | Início por papel, sino de pendências, operação | nenhuma | tudo | nenhuma | "Pendências de desconto" no Início (rascunho do Bob) | main + rascunho adaptado | sim, com migration |
| Catálogo | busca compartilhada, sufixo de IMEI por permissão (#124), fotos em lote | testes do lote 01 reescritos mais rígidos | tudo | nenhuma | — | main | sim |
| Estoque / IMEI / Transferências | livro imutável, IMEI duplo (#110), leitor na remessa (#131), prévia CSV (#136), quantidades (#142) | nenhuma | tudo | nenhuma | #138 (só teste) | main + #138 | sim |
| PDV | ADR-004; `concluir_venda` 11 versões; maquininha manual (#112), balcão simplificado (#114), atalho Connect (#117) | rascunho de maquininhas e `~/ci/pdv-patches` absorvidos | tudo | nenhuma; **defeito** da busca a 360 px achado no piloto | `71a211b`; piso absoluto (Bob) | main + `71a211b` (+ piso, se decidido) | sim |
| Pagamentos | Pix/cartão/assinatura Asaas (desligados), PicPay online, Mercado Pago na leitura (#115) | nenhuma | tudo | nenhuma | QR+copia-e-cola PAY-015a (Codex); retenção por estorno/contestação (Bob) | main + os dois | sim (o QR sem banco; a retenção com migration) |
| Caixa | troco fixo D-017 (#130), conferência, alerta de caixa aberto (04/12) | nenhuma | tudo | nenhuma | — | main | sim |
| Ora Connect | 62 rotas da Nogle, worker com reconsulta, QR do Pix (#132, #139), telas no formato da demo (CONNECT-m/n/o) | formulário de ativação de página única → assistente (25/11) | tudo | nenhuma; **defeito de integração**: o assistente deixava seguir sem nascimento (regra do banco desde 09/11) | `057c8d5` + `bcaa2b0` | main + correção | sim |
| Financeiras / Financeiro | repasse parcial (#111), FIN-001 (#127), OFX (#134), resultado e previsão | contas bancárias: wip `96566d3` substituído pela versão da main | tudo | nenhuma | — | main | sim |
| CRM | cliente compartilhado, LGPD (máscara, revelar com motivo), mesclagem | — | tudo | nenhuma | — | main; **integrar** `cliente_id` no Connect e no site | sim, com migration de dados |
| Fiscal | fila interna, NFE55-a (#119), fila sem destinatário (#121), B2 (#116) | B2 local `a7d84a7` e referência do Bob **substituídos** pela main de 02/12 | tudo | nenhuma | — | main | sim; o B2 local é incompatível com o banco |
| Metas / Bônus | metas mensais, bônus por meta, período (#128) | — | tudo | nenhuma | — | main | sim; falta regra (D-014/D-016) |
| Assistência | OS com custódia, OS-006 (#126), aviso do técnico (#135) | — | tudo | nenhuma | — | main | sim |
| Site / Loja online | vitrine 60 em 60, cara de loja, V6 (#141), ONLINE-k | #140 substituído pelo #141 | tudo menos as fotos da V6 | **perda intencional**: fotos iPhone/POCO e texturas (direito de uso) | branch local `v6-fotos-fe2c719` | main (fotos só com licença) | sim |
| WhatsApp / Marketplaces / Marketing / IA / Central | código completo e desligado (lotes 3–5) | — | tudo | nenhuma | — | main | sim; dependem de contas, chaves e sim para os workers |
| Crédito | — | — | — | — | simulação em memória do Codex (03/12) | nenhuma implementação de produto | desenvolvimento novo |
| MDM | — | — | — | — | simulação em memória do Codex (03/12) | nenhuma implementação de produto | desenvolvimento novo |

## 4. "Mais recente" × "melhor"

Onde houve duas implementações, conferi qual escolher sem assumir que a mais nova vence:

- **NF-e B2:** a local (28/11) usa uma tabela `privado.nfe55_b2_operacoes` e `create function` sem `or replace`. A da main (02/12) atende os mesmos dois RPCs e já está aplicada no banco. A da main é a melhor por **compatibilidade**: a local nem roda no banco atual.
- **Ativação do Connect:** o assistente (25/11) é melhor de usar que o formulário antigo, mas perdeu a obrigatoriedade do nascimento. A correção `057c8d5` junta os dois.
- **Vitrine:** a V6 com fotos (`fe2c719`) é visualmente mais rica. A versão no ar (`6650bb3`) é a única publicável sem licença das imagens.
- **Contas bancárias:** a da main (20:19 de 18/11) é mais completa que o wip das 23:59 do mesmo dia (106 linhas a mais na tela e nos testes).
