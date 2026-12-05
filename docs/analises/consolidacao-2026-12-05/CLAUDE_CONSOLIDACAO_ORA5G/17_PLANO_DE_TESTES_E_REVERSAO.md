# 17 — Plano de testes e reversão

- **SHA:** `56a17da` · **Ambiente:** cópia do CI (13 passos), PGlite, ambiente descartável sem rede, domínio só para ronda sem efeitos · **Data:** 05/12/2026
- **Fontes:** CHECKPOINT de 05/12 (13 passos de `9746a1e`), `scripts/ronda-sem-efeitos.sh`, `pos-deploy`, a memória de publicação e as provas do piloto (`~/relatorios/provas/PILOTO-SC-05DEZ`).

## 1. Testes por pacote

| Pacote | Automáticos | Prova isolada | No domínio (sem efeitos) |
|---|---|---|---|
| P0 | 13 passos (suíte 2.459 + 310 + 1.547 + 66 + 211, build, orçamento, audit, e2e 342) — já OK em `9746a1e` | PDV a 360 px; assistente C6/C7 com nascimento | ronda 12, pós-deploy 17 |
| P1 | 13 passos; `vender.test.ts -t "mostra o meio Pix disponível"`; e2e da prévia CSV; os 2 testes QA do Bob no PGlite | Pix com só copia-e-cola e com imagem (mock) | ronda; o varredor com as travas não abre ficha de cliente |
| P2 | suíte inteira do banco antes do CI; `piso-absoluto-pdv.test.ts`; retenção: `loja-online-concorrencia`, `pedido-pago-no-balcao`, worker `asaas`/`processar` | pedido com contestação não entrega; item abaixo do piso recusa; acima pede aprovação | ronda; nenhuma operação real |
| P3 | testes das funções novas; reversão no PGlite | recarga LINK vencida sai da fila; mesmo CPF vira um cliente só | ronda |

## 2. Testes cruzados (rodar a cada pacote)

| Cadeia | Cenário |
|---|---|
| Venda → pagamento misto → caixa | dinheiro + Pix + cartão manual; mesma chave duas vezes = uma venda; caixa fecha com a soma |
| Venda → desconto → aprovação | acima do limite pede; vendedor não aprova o próprio; (P2) abaixo do piso recusa |
| Venda → estoque → IMEI | IMEI 2 vende; não vende duas vezes; cancelamento devolve uma vez |
| Pedido online → reserva → venda | reserva expira em 24 h; pago pelo site atende no balcão uma vez; (P2) contestado não entrega |
| Venda → Connect → Nogle (simulada) | SALDO exige venda concluída; LINK mostra QR; reconsulta não reativa |
| Login → loja → permissões | duas abas: trocar a loja numa não conclui o rascunho da outra (teste do Bob) |
| Cancelamento → estorno → metas | metas recalculam sem a venda cancelada |

## 3. Critérios de reversão

| Situação | Ação |
|---|---|
| Ronda ou pós-deploy falha depois de publicar | voltar para a versão anterior em `~/homologacao/versoes` (troca do link `plataforma`), registrar e investigar |
| Pacote com migration (P2, P3) dá erro de tela | reverter o código primeiro; as migrations só **acrescentam** regras e podem ficar |
| A regra nova (piso, retenção) recusa operação legítima | rodar a reversão da migration **depois** de exportar os registros (pisos, pedidos retidos); a reversão do P2 não apaga venda nem pagamento |
| CI quebra por dependência | não publicar; dependabot de versão maior só em lote próprio |

## 4. Critérios de conclusão (cada pacote)

1. 13 passos verdes na árvore exata que vai para a main.
2. "Sim, liberar" do proprietário para aquele lote.
3. Verificações do merge OK (inclusive "Supabase Preview" quando há migration).
4. Publicado; `/saude/versao` mostra o SHA; ronda 12 e pós-deploy 17 OK; `/saude/erros` 0.
5. "Sim, registrar" e a linha em `registro/publicacoes`.
6. Para requisito: o aceite do proprietário com login, na loja piloto.

## 5. O que preservar para reverter

A versão no ar e as 3 anteriores em `~/homologacao/versoes`, todos os commits no GitHub, as provas em `~/relatorios/provas`, os patches do Bob e do Codex em `~/.claude/uploads` e `~/entrada` (exclusivos, não reconstruíveis).
