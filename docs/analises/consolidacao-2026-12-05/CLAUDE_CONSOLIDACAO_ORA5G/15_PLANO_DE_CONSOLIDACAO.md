# 15 — Plano de consolidação (para aprovar; não executado)

- **Base:** `56a17da` · **Ambiente:** fluxo oficial do Ora Dev (branch → 13 passos → "Sim, liberar" → main → Verificações → publicar-pacote → ronda 12 + pós-deploy 17 → "Sim, registrar") · **Data:** 05/12/2026
- **Fontes:** `13`, `14`, `07`, `09`, `10`; `~/planos/fechamento-04dez/CHECKPOINT.md`; memória da publicação.
- **Regra de cada pacote:** é cumulativo, parte da main publicada anterior, preserva tudo o que já foi aprovado e só usa código novo onde não existe implementação recuperável.

## Pacotes

### P0 — Lote do piloto (já montado)
| Campo | Conteúdo |
|---|---|
| Alterações | `71a211b` (busca a 360 px); `057c8d5` + `bcaa2b0` (nascimento) |
| Arquivos | `app/vender/*` (2), `app/connect/ativar/etapas.ts`, `assistente.test.ts`, e2e do assistente real |
| Estado | junção `9746a1e` (árvore `1ef8ae0`) com 13 passos OK às 10:17 de 05/12; "Sim, liberar" já dado às 09:58 |
| Falta | criar os 2 PRs (clique do proprietário), revisão do Codex no PR |
| Migrations | nenhuma |
| Testes do lote | suíte 2.459 + e2e 342; prova a 360 px; C6/C7 do piloto |
| Reversão | reverter o merge; sem banco |
| Conclusão | no ar, ronda e pós-deploy OK, registrado |

### P1 — Recuperações sem banco
| Campo | Conteúdo |
|---|---|
| Alterações | patch PAY-015a do Codex; #138; `75395fa`; 2 testes QA do Bob |
| Arquivos | `app/vender/page.tsx` + `vender.test.ts`; 1 teste e2e da prévia CSV; `scripts/varrer-telas.mjs` e afins; `packages/banco/src/vendas.test.ts` |
| Dependências | nenhuma entre si; P0 publicado antes |
| Conflitos previstos | os testes QA do Bob precisam ser encaixados à mão em `vendas.test.ts`; o patch PAY-015a aplica limpo em `56a17da` (conferir de novo sobre a base de P0) |
| Migrations | nenhuma |
| Testes | `vitest run src/app/vender/vender.test.ts -t "mostra o meio Pix disponível"`; suíte do banco; e2e da prévia CSV |
| Reversão | reverter o merge |
| Conclusão | 13 passos verdes, publicado, sem mudança visível fora do Pix (que segue desligado) |

### P2 — Banco: retenção Asaas e piso do PDV (depois das decisões)
| Campo | Conteúdo |
|---|---|
| Alterações | M2 retenção (Bob 8366af1c) adaptada; M1 piso (Bob c54b92c4) adaptado **só se** o proprietário decidir o piso |
| Arquivos | `lib/loja/reserva.ts`, `lib/vendas/regras.ts`, worker `pagamentos/*`, `app/aprovacoes`, `app/inicio`, `app/caixa/acoes.ts`, 2 migrations + reversões |
| Dependências | M2 parte de `pagamento_consulta_aplicar` de `20261128203400` (última); M1 soma triggers, não redefine `concluir_venda` |
| Conflitos previstos | mensagens de erro em `reserva.ts`; a tela de aprovações mudou desde 27/11 |
| Migrations | 2 novas, timestamp > `20261204170000`, com reversão |
| Testes | `piso-absoluto-pdv.test.ts`, `pedido-pago-no-balcao.test.ts`, `loja-online-concorrencia.test.ts`, worker `asaas.test.ts`/`processar.test.ts`; suíte inteira do banco no PGlite |
| Reversão | reverter o merge **e** rodar as reversões; só antes de haver pedidos retidos/pisos cadastrados, ou exportando-os antes |
| Conclusão | aplicado pelo merge (integração Supabase), Verificações OK, ronda e pós-deploy OK |

### P3 — Integrações pequenas que faltam (código novo mínimo, com autorização)
| Campo | Conteúdo |
|---|---|
| Alterações | M3 saída de estado para recarga LINK não paga; M4 `cliente_id` em Connect e site + backfill; M5 alerta de estorno pendente e caixa de outro dia; CRM-007 (automações consultam o consentimento) |
| Dependências | decisão A5 (recargas) e prazo do link pela Nogle; regra de casamento do cliente |
| Migrations | 3 novas |
| Testes | os das funções novas + a fila "Minha loja hoje" mostra os parados |
| Conclusão | as 6 recargas antigas saem da fila pela regra decidida |

### P4 — Homologação por jornada (sem código)
Ordem: J01 → J05 → J08 → J10 → J02/J03 → J04 → J11 → J13 → J07 → J09 → J06 → J14 → J12 (critérios em `10`). Cada jornada só conta como concluída com o aceite do proprietário registrado, na loja piloto, com login real.

### P5 — Configuração e terceiros (sem código ou com o código já pronto)
Ligar, um por vez e com sim: workers (pagamentos, devoluções, IA, WhatsApp, marketplaces, medição, PicPay), chaves (Asaas, Anthropic, Meta, canais), emissor fiscal (Base ERP), e-mail do sistema. Cada um com prova real e registro.

### Fora deste plano
Crédito próprio, MDM e WHATS-008 (carrinho abandonado) são desenvolvimento novo e esperam decisões (`16`).

## Dependências entre pacotes

```mermaid
flowchart LR
  P0[P0 piloto 9746a1e] --> P1[P1 sem banco]
  P1 --> P2[P2 retenção e piso]
  P0 --> P4[P4 homologação J01 J05 J08]
  P2 --> P3[P3 integrações pequenas]
  P4 --> P5[P5 configuração e terceiros]
  P3 --> P5
```

P4 começa logo depois de P0: não depende de código novo.
