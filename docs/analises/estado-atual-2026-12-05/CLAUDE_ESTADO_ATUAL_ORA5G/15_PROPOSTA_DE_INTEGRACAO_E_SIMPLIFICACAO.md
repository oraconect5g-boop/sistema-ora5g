# 15 — Proposta de integração e simplificação (interface orientada a jornadas)

- **SHA:** `56a17da` · **Data:** 05/12/2026 · **Situação:** análise e proposta, **sem redesign implementado**.
- **Fontes:** `apps/plataforma/src/lib/acesso/menu.ts` (o menu real), as 118 páginas e 50 arquivos de Server Actions (`02_INVENTARIO_TECNICO.csv`), as RPCs por tela (`04_MAPA_DE_APIS_RPC_WORKERS.csv`), os diagnósticos de 04/12 (setores 03 e 05–08) e o relatório de teste das telas (`docs/analises/teste-de-telas-2026-11-24/RELATORIO.md`).

## 1. O que a interface é hoje

- **36 entradas de menu** em 5 grupos: Operação (8), Clientes (5), Estoque e catálogo (4), **Gestão (16)**, Administração (3). Cada entrada aparece conforme a permissão.
- **118 páginas** (19 de demonstração, desligadas), organizadas **por módulo do banco** (caixa, vendas, estoque, notas, pagamentos…), não pela tarefa do vendedor.
- O PDV (`/vender`) é um formulário de servidor por ação (cada clique = um envio + redirecionamento), com a carga numa ida só (`consultarTelaDoPdv`).

## 2. Achados

| # | Achado | Evidência | Efeito |
|---:|---|---|---|
| 1 | **Cliente cadastrado por 5 caminhos** | `/clientes/novo` (`cliente_salvar`), PDV (`venda_cadastrar_cliente`, `venda_vincular_cliente`), assistente do Connect (nome e documento soltos na operação; `connect_cadastro_da_nogle`), OS (`os_abrir` com `cliente_id` ou nome), site (`loja_pedir`/`loja_reservar`: nome + WhatsApp) | cadastros duplicados (há tela de duplicados e mesclagem: `/clientes/duplicados`, `clientes_mesclar`) e cliente sem histórico único |
| 2 | **Ativação/recarga fora do PDV** | a venda do chip/serviço é no `/vender`; a operação é no `/connect/ativar` (o atalho do #117 leva e volta) | o vendedor muda de módulo no meio da venda; o vínculo venda↔operação depende de escolher o item certo |
| 3 | **Nota fiscal fora da venda** | pedido em `/vendas/[id]` → aprovação em `/notas` → emissão no emissor externo → registro em `/notas/[id]/emitir` | 4 telas e 2 sistemas por nota |
| 4 | **Caixa em tela própria** | abrir no `/vender` ou `/caixa`, sangria e fechamento em `/caixa`, conferência em `/caixa` (gerente) | aceitável; o caixa esquecido aberto não aparecia (corrigido em 04/12 na tela) |
| 5 | **Gestão com 16 entradas** que se sobrepõem | Financeiro, Relatórios, Resultado, Previsão, Conciliação, Recebíveis, Financeiras, Maquininhas, Contas a pagar… cada uma com seu painel (`paineis-de-vendas.tsx`, `paineis-de-metas.tsx`, `paineis-do-connect.tsx`, `graficos.tsx`) | o gerente procura o número em 3 lugares; os cálculos são do banco (bom), a navegação é que se repete |
| 6 | **Busca de produto compartilhada** (bom) | `lib/catalogo/busca.ts` usada por `/vender`, `/estoque`, `/catalogo`, `/produtos`, `/transferencias/remessa`, entrada | manter; é o molde do que deve ser serviço comum |
| 7 | **Página do projeto dentro do sistema** | "Entregas do projeto" (`/entregas`) no grupo Gestão | página de acompanhamento do desenvolvimento no menu operacional |
| 8 | **Telas de administração usadas no dia a dia** | `/lojas` (cadastro comercial), `/integracoes` (chaves), `/equipe` (convites) são do dono; o gerente de loja precisa de `/caixa`, `/aprovacoes`, `/transferencias` diariamente e elas estão espalhadas em Operação/Gestão/Estoque | — |
| 9 | **Rotas sem uso operacional** | 19 páginas `/demo/*` + `demo/loja/usar`, `demo/perfil/usar` (desligadas por `ORA_DEMO_DESLIGADA`) | código morto no build de homologação |
| 10 | **Ações de GET com efeito** | `/vender` e `/reservas-do-site` expiram reserva no GET; a ficha do cliente grava acesso no GET | impede rondas automáticas e pré-carga segura; precisa ficar explícito no desenho |
| 11 | **Mudar a quantidade no carrinho em dois passos** | tirar e pôr (`remover_item` + `adicionar_item`) | lentidão no balcão (precisa função nova = migration) |
| 12 | **Funções do banco sem chamador TypeScript** | 295 (muitas são auxiliares chamadas por outras funções ou pelo worker por nome dinâmico) | levantar as realmente órfãs antes de remover qualquer uma (não removi nada) |

## 3. Dependências que impedem simplificar o PDV agora
1. A operação do Connect exige a venda concluída (forma SALDO): juntar no mesmo passo pede uma função que conclua a venda e registre a operação na mesma transação.
2. O pedido de nota é por venda e o Dono confirma: integrar ao PDV só faz sentido com o emissor integrado.
3. O cliente sem `cliente_id` no Connect e no site: unificar o cadastro pede coluna nova + migração de dados.
4. Cada ação do PDV é um envio de formulário com redirecionamento: tornar o carrinho fluido (quantidade, troca de item) pede funções novas e o componente do lado do cliente.

## 4. Proposta: navegação por jornada, preservando as funções

| Jornada (J) | Uma tela/fluxo | Reaproveita (sem mudar o banco) | Precisa projetar |
|---|---|---|---|
| **Atender e vender** (J05, J06, J10, J11) | **Balcão**: cliente → carrinho (aparelho, chip, acessório, serviço Connect, OS a cobrar, pedido do site) → pagamento (inclusive financeira) → comprovante → "pedir nota" | `criar_venda`, `adicionar_item`, `concluir_venda`, `loja_pedido_atender`, `os_cobrar`, `connect_registrar`, `notas_solicitar` | concluir venda + operação Connect na mesma transação; cliente obrigatório e único; quantidade no carrinho |
| **Meu caixa** (J08) | abrir, sangria, fechar, ver o que falta conferir | `abrir_caixa`, `caixa_pedir_saida`, `fechar_caixa`, `conferir_caixa` | alerta de caixa aberto de outro dia |
| **Minha loja hoje** (gerente) | aprovações pendentes, caixas a conferir, transferências a receber, reservas do site, OS paradas, estornos pendentes, operações Connect paradas | as filas já calculadas em `/operacao`, sino, `alertas_das_filas` | estornos e recargas paradas entrarem na fila |
| **Estoque** (J02, J03, J04) | buscar, receber compra, transferir, contar | `lib/catalogo/busca.ts`, `entrada_*`, `transferencia_*`, `inventario_*` | — |
| **Clientes** (J06, J13) | ficha única: compras, OS, linhas Connect, notas, consentimentos, (futuro) contratos | `cliente_ficha` | `cliente_id` em Connect e site |
| **Gestão** | um painel com abas (vendas, financeiro, metas, Connect) e as telas de conciliação atrás dele | as funções de painel existentes | — |
| **Administração** | lojas, equipe, integrações, auditoria, saúde | as telas atuais | tirar "Entregas do projeto" do menu operacional |

**Ordem sugerida:** (1) "Minha loja hoje" (só leitura, junta filas que já existem); (2) cliente único (coluna + backfill, com autorização); (3) Balcão com Connect na mesma transação; (4) nota integrada quando o emissor existir.
