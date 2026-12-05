# 12 — Causas da estagnação (por que os parciais não fecham)

- **SHA:** `56a17da` · **Data:** 05/12/2026
- **Fontes:** `docs/alinhamento/status-requisitos.json` (04/12) e `execucao-integral-status.json` (24/11) de 56a17da; `docs/aceite/jornadas.json` e `JORNADAS.md`; `~/relatorios/AUDITORIA-04DEZ/auditoria.json`; `~/planos/fechamento-04dez/CHECKPOINT.md` e `PUBLICACOES_E_PENDENCIAS.csv`; o Git; o GitHub; o banco. Os números são de `08_MATRIZ_DOS_179_REQUISITOS.csv` e `09_MATRIZ_DAS_15_JORNADAS.csv`.
- **Regra:** nenhuma causa é atribuída a um agente ou pessoa sem evidência; onde a causa é de processo, digo o processo.

## O retrato

| Medida | Valor | Fonte |
|---|---|---|
| Requisitos | 179: 73 testados, 96 parciais, 7 bloqueados, 2 respeitados, 1 não iniciado, **0 homologados** | `status-requisitos.json` |
| Prova no domínio (04/12) | 48 com prova, 47 com parte, 74 sem prova, 8 fora, 2 regra | `auditoria.json` + `lotes-04dez.json` |
| O que segura cada um (principal) | aceite 80, parceiro 44, decisão 32, código **18**, configuração 3, nada 2 | idem |
| Lotes com roteiro de aceite pedido | 103 | `execucao-integral-status.json` (`aceites`) |
| Lotes com resposta do proprietário | **1** (PWA-b, "aceito") | idem |
| Funcionários vinculados às 11 lojas comerciais | 0 | banco |
| Vendas reais | 0 (as 29 vendas são das lojas de teste, 12/11–27/11) | banco |

**Leitura:** só 18 requisitos dependem principalmente de código. Os outros ~160 estão parados por aceite, parceiro, decisão ou dado. Escrever mais código não fecha a maior parte do que está aberto.

## Causas com evidência

### 1. O aceite não acontece, e o critério de conclusão depende dele
- O estado "homologado" é definido como "aceito pelo proprietário em homologação (nenhum ainda)" (`status-requisitos.json → _status_validos`).
- 103 roteiros de aceite foram pedidos; 102 sem resposta (`aceites[*].resposta = null`).
- As publicações de 04/12 estão como `PUBLICADO_NAO_VALIDADO`: "conferidas sem login; o login no domínio é do dono" (memória do fechamento, `PUBLICACOES_E_PENDENCIAS.csv`).
- **Efeito:** um requisito pode estar testado, integrado e publicado e continuar "parcial" para sempre.

### 2. A operação real não tem dados para ser exercida
- 0 vínculos de funcionário nas lojas comerciais; 0 maquininhas cadastradas; estoque da Santa Cândida = corte da Rein de 10/11; empresa sem CNPJ real; só 3 lojas com endereço e horário (`BLOQUEIOS_E_DEPENDENCIAS.md` de 04/12, itens 2–10; banco de 05/12).
- **Efeito:** não há como homologar venda, caixa, conciliação, metas ou Connect com gente e produto reais; tudo é provado em cópia isolada ou na loja de teste.

### 3. Parceiros e contratos externos
- Asaas sem chaves (Pix e cartão no caixa, site, assinatura prontos e desligados); PicPay sem API (PAY-013); Meta sem conta (WhatsApp, medição); marketplaces sem contas; Nogle sem linha de teste, sem a `/consultaPagamento`, sem prazo do link; emissor fiscal (Base ERP) decidido em 03/12 e não integrado.
- 44 requisitos têm "parceiro" como bloqueio principal.
- **Efeito:** código "no ar desligado" conta como parcial e não gera prova.

### 4. Decisões do proprietário em aberto
- 32 requisitos com "decisão" como bloqueio principal; exemplos: valores e faixas do bônus (D-014), o que fazer com as 6 recargas (D-recargas), o caixa aberto de 02/12, a política de crédito (D-013), a guarda de documentos (D-045), comissões do Connect (D-016).
- Lista viva: `docs/PENDENCIAS_DO_PROPRIETARIO.md` e `docs/10_DECISOES_PENDENTES.md`.

### 5. Correções que existem e não chegam à main (investigado)
Hoje **main = servida = registrada** (`56a17da`): não há correção integrada e não publicada. O que fica de fora fica **antes** do merge, por estes caminhos, todos com evidência:

| Caminho | Exemplo de hoje | Por que trava |
|---|---|---|
| Branch enviada sem PR | `fix/pdv-busca-celular-05dez`, `fix/connect-nascimento-05dez` | o conector do GitHub só abre o **formulário** do PR; o PR exige o clique do proprietário (memória: "PR pelo conector só com pedido do dono; create_pull_request abre formulário") |
| Revisão do Codex exigida pela ADR-001 | o lote do piloto `9746a1e` foi liberado "depois da revisão do Codex" | o Codex revisa no PR; sem PR, sem revisão; sem revisão, sem merge |
| Ensaios locais "não enviar" | 6 commits de 03/12 (`4d42420`…`4252628`) | composição de teste do lote do banco; o lote real entrou por outro caminho; ficaram como lixo local |
| Trabalho local antigo nunca enviado | NF-e B2 (3 commits de 28/11), wip J1-a (19/11), wip CONTAS-a (18/11) | sem branch remota: invisível para o Codex, o Bob e o GitHub |
| PR de código em rascunho | #140 (V6 home, superado pelo #141), #138 (prova J03) | ninguém fecha o rascunho superado |
| Pacotes/ZIPs do Codex fora do Git | o "candidato de 30/11" do D-017 não existia no servidor nem no GitHub (memória D-017) | patch descrito em texto ≠ commit |
| Migration amarrada ao merge | a integração do Supabase aplica a migration no merge na main | migration só depois do merge do lote anterior; um lote com banco espera os outros (memória do servidor) |
| Liberação por lote + ronda | cada lote pede "Sim, liberar" específico e a ronda-sem-efeitos antes do seguinte (memória "Publicar ao fim de cada lote") | gargalo humano serial |

### 6. Documentação e filas em paralelo, sem uma fonte única
Fontes de "estado" que coexistem: `status-requisitos.json` (04/12, **sem** os lotes 3–5), `execucao-integral-status.json` (**24/11**, 11 dias atrás), `FILA_INTEGRAL_2026-11-23.md`, `auditoria.json` + `lotes-04dez.json` (fora do Git), o artefato "Mapa dos 179", `PUBLICACOES_E_PENDENCIAS.csv`, `CHECKPOINT.md`, `ESTADO-POR-ID-02DEZ.md`, os kits do Codex em `~/entrada/kit-*` e 14 PRs de documentação do Codex abertos (#33 a #109) com relatórios e prompts nunca integrados nem fechados.
- **Efeito:** cada sessão nova reconcilia antes de trabalhar; a contagem muda conforme a fonte (ex.: "97 com prova" em 03/12 × "48 ok + 47 parte" em 04/12).

### 7. Descontinuidade e dispersão do ambiente de trabalho
- 274 worktrees e ~400 pastas em `~/ci`; o checkout principal `~/sistema-ora5g` está em `fix/residuos-codex-2026-11-07` (07/11); três processos de sessão do Claude Code abertos há 3 dias.
- 26 branches remotas com commits fora da main; 11 commits só locais.
- **Efeito:** o estado verdadeiro está espalhado; achar "onde está a correção" custa tempo de cada sessão.

### 8. Critério "testado" não implica prova no domínio
- 21 requisitos "testado" sem prova no domínio (`g = semprova`) — os testes são de banco descartável/PGlite.
- 24 requisitos com estado ≠ não iniciado não têm o ID citado no código: o rastreio é só pela nota.
- 4 evidências citadas no `status-requisitos.json` apontam para caminho inexistente.

### 9. Ambiente único compartilhado
- Testes que gravariam no domínio exigem "sim" a cada função (memória "Funcionalidades antes da velocidade"); `/vender` e `/reservas-do-site` ficam fora das rondas automáticas porque o GET expira reserva; a ficha do cliente grava acesso no GET.
- **Efeito:** a prova real de ponta a ponta é rara e cara; a prova isolada (cópia descartável) não conta como homologação.

### 10. Escopo crescendo durante o fechamento
- Lotes 3–5 (central de integrações, WhatsApp, PicPay online, marketplaces API, Meta/Google, IA, devolução do site) entraram em 03–04/12, todos desligados à espera de contrato. V6 da vitrine (3D) entrou em 03/12. Cada frente nova abre requisitos "parciais" que dependem de parceiro.

## O que não é causa (verificado)
- **Divergência banco × código:** 172 = 172 migrations; nenhuma RPC chamada sem definição (317 chamadas, 0 órfãs).
- **Versão servida desatualizada:** main = servida = registrada.
- **Falha de CI:** verde no último merge.
