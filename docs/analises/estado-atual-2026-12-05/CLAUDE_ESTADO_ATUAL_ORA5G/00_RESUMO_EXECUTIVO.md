# CLAUDE_ESTADO_ATUAL_ORA5G — Resumo executivo

- **SHA auditado:** `56a17da6453817e7dade376b572eb4908f19bac5` (main no GitHub = versão servida em `ora5g.com.br` = última publicação registrada `4833be4`)
- **Ambiente:** homologação no Ora Dev + Supabase `ora5g-dev` (o único banco; guarda lojas de teste e as 11 comerciais)
- **Data:** 05/12/2026, coleta das 09:55 às 10:20 (Brasília)
- **Modo:** só leitura. Nenhum commit, merge, migration, reinício, deploy, transação real ou chamada externa com efeito. Nenhum valor de segredo foi lido para a tela.
- **Autor:** Claude Code (sessão de auditoria), com o Ponytail no nível lite e a skill do projeto `sistema-supercell`.

## Em uma página

1. **O código, o banco e o servidor estão alinhados.** main = servida = registrada (`56a17da`); 172 migrations no repositório = 172 aplicadas; 317 RPCs chamadas pelo código, nenhuma sem definição; CI verde no último merge. Não há correção integrada esperando publicação.
2. **A arquitetura é boa e coerente.** Monólito Next 16 que delega toda regra crítica a funções do Postgres (394 SECURITY DEFINER com permissão por loja, chave de idempotência, trava e livros imutáveis de estoque e caixa). Integrações externas só por worker com fila no banco. RLS em todas as tabelas. Ver `01` e `05`.
3. **O sistema nunca operou de verdade.** 0 funcionários nas lojas comerciais, 0 vendas reais (as 29 são de teste, até 27/11), estoque = corte da Rein de 10/11, 0 maquininhas, empresa sem CNPJ real, nenhuma nota emitida, nenhum pagamento automático ligado.
4. **Os 179 requisitos:** 73 testados, 96 parciais, 7 bloqueados, 2 respeitados, 1 não iniciado, **0 homologados**. Só **18** dependem principalmente de código; o resto espera aceite (80), parceiro (44), decisão (32) ou configuração (3). Ver `08`.
5. **As 15 jornadas:** 103 lotes com roteiro de aceite pedido ao proprietário; **1 respondido** (PWA-b). Ver `09`.
6. **Ora Connect:** 62 funções da Nogle no código; as reais foram leituras, 1 transferência eSIM e **6 recargas por link, todas "aguardando operadora", nenhuma paga, sem como encerrar** (confirmadas hoje: 15 a 35 reconsultas cada). Nenhuma ativação ou portabilidade real. Ver `05 §3.6` e `17_EVIDENCIAS/supabase-leitura-05dez.md`.
7. **Fora da main agora:** duas correções do piloto da Santa Cândida no GitHub **sem PR** (`71a211b`, `057c8d5`) e a junção `9746a1e` com os 13 passos do CI rodando em outra sessão; 20 PRs abertos (14 só de documentação do Codex, 4 do dependabot, 2 rascunhos superados ou de teste); 11 commits só locais (6 deles "ensaio, não enviar"). Ver `07`.
8. **Por que estagna** (com evidência, `12`): o aceite não acontece e é condição de conclusão; não há dados nem pessoas para a operação real; parceiros sem contrato/chave; decisões em aberto; correções param antes do PR (o PR exige o clique do proprietário, e a revisão do Codex exige o PR); várias fontes de estado em paralelo (uma delas parada em 24/11); um banco só para teste e operação.
9. **Riscos comprovados de segurança e operação** (`11`): banco único compartilhado; proteção contra senha vazada desligada; estados sem saída (recargas, caixas abertos há até 23 dias, estornos pendentes sem prazo); disco do servidor a 90%; repositório público.
10. **Crédito e MDM** não têm planejamento técnico anterior além de uma linha cada no kit de 02/12. Os arquivos `13` e `14` propõem arquitetura legítima, separando crédito próprio, parceiro, intermediação e locação, e restringindo o MDM a aparelhos da empresa (nunca do consumidor, nunca por dívida).

## O que pode ser reaproveitado

Quase tudo: o núcleo transacional (venda, caixa, estoque, devolução, transferência, OS), o adaptador da Nogle com fila e reconsulta, os receptores de aviso com token, o molde de alçada (`aprovacoes_desconto`), a separação de dado pessoal (`privado.cliente_dados`), os painéis calculados no banco, a publicação versionada com registro.

## O que precisa ser integrado

Connect e nota fiscal dentro da jornada do balcão; cliente único (`cliente_id` no Connect e no site); pagamentos automáticos (Asaas) quando houver chave; o emissor fiscal; uma fila "Minha loja hoje" com tudo o que está parado.

## O que precisa ser corrigido

Saída de estado para link Connect não pago; prazo/alerta para estorno pendente e caixa de outro dia; quantidade no carrinho num passo; proteção de senha vazada; limpeza de disco; fontes de estado desatualizadas.

## O que precisa ser projetado

Contrato (entidade genérica), parcelas e política de crédito; aparelho gerenciado (MDM); comissão por evento; integração fiscal; ambiente de produção separado.

## Próximos passos sugeridos (na ordem)

1. Abrir os dois PRs do piloto e concluir o lote `9746a1e` (A1).
2. Vincular a equipe da Santa Cândida, decidir o caixa de 02/12, cadastrar as maquininhas e o estoque atual (A3, A4, A6, A7).
3. Homologar com login **uma jornada por vez**, começando por J01 → J05 → J08 na Santa Cândida (A2).
4. Decidir as 6 recargas e pedir à Nogle o prazo do link e a linha de teste (A5, B4).
5. Unificar a fonte de estado (C6) e fechar os PRs de documentação (A11).
6. Só depois abrir crédito, MDM e novas integrações.

## Mapa do pacote

| Arquivo | Conteúdo |
|---|---|
| `01_ARQUITETURA_REAL.md` | componentes, módulos, autenticação, assíncrono, publicação, observabilidade, fonte de verdade (Mermaid) |
| `02_INVENTARIO_TECNICO.csv` | 2.534 linhas: páginas, rotas, actions, componentes, módulos, workers, adaptadores, testes, scripts, tabelas, funções, triggers, políticas, cron, migrations |
| `03_MODELO_DE_DADOS_E_RELACIONAMENTOS.md` | entidades existentes × planejadas, chaves, unicidade, ER |
| `04_MAPA_DE_APIS_RPC_WORKERS.csv` | cada RPC com definição, chamadores, grants, escrita; rotas HTTP; workers; 62 rotas da Nogle |
| `05_FLUXOS_TRANSACIONAIS_E_DIAGRAMAS.md` | a venda em 22 etapas, falhas, estados e 12 diagramas de sequência |
| `06_MATRIZ_DE_DEPENDENCIAS_CRUZADAS.csv` | módulo de origem × módulo das tabelas que lê/escreve |
| `07_AUDITORIA_DE_PRS_E_BRANCHES.csv` | 57 PRs + 13 branches/commits sem PR, classificados |
| `08_MATRIZ_DOS_179_REQUISITOS.csv` | os 179 com estado, prova, bloqueio, jornada, código, testes, PRs, lacunas |
| `09_MATRIZ_DAS_15_JORNADAS.csv` | lotes, requisitos e aceites por jornada |
| `10_GITHUB_SUPABASE_SERVIDOR.md` | estado exato de Git, CI, migrations, workers, serviços, erros |
| `11_DIAGNOSTICO_DE_SEGURANCA.md` | comprovado × potencial |
| `12_CAUSAS_DA_ESTAGNACAO.md` | causas com evidência |
| `13_PLANEJAMENTO_PRELIMINAR_ORA_CREDITO.md` | proposta sem implementação |
| `14_PLANEJAMENTO_PRELIMINAR_ORA_MDM_APPLE.md` | arquitetura e dependências |
| `15_PROPOSTA_DE_INTEGRACAO_E_SIMPLIFICACAO.md` | interface por jornada |
| `16_BLOQUEIOS_E_DECISOES_NECESSARIAS.md` | quem decide o quê |
| `17_EVIDENCIAS/` | leituras do banco, advisors, branches, commits locais, diffs dos PRs abertos, os scripts que geraram os CSVs |
| `18_MANIFESTO_DA_AUDITORIA.json` | fontes, horários, SHAs, hashes dos arquivos, limitações |

## Limitações

Não encontrei a "Base Operacional v1.1" com esse nome (usei a Base do Bob de 01/12 e os arquivos de `~/planos/fechamento-04dez/`); não há planejamentos próprios de crédito e MDM; não li o painel de backup do Supabase; os CSVs gerados por script classificam por padrão de nome e texto (a coluna `situacao` do inventário é heurística); a classificação dos 179 é a do repositório, sem alteração.
