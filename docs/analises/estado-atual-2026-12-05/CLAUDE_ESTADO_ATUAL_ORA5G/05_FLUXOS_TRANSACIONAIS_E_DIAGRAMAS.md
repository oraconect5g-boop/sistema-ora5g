# 05 — Fluxos transacionais e diagramas

- **SHA:** `56a17da` · **Ambiente:** homologação + `ora5g-dev` · **Data:** 05/12/2026
- **Fontes:** `apps/plataforma/src/app/vender/acoes.ts`, `lib/vendas/*`, a última definição de cada função em `packages/banco/supabase/migrations/` (a de `concluir_venda` é `20261126224000_cartao_manual_pdv.sql`; a de `cancelar_venda`, `20261125204032_cartao_da_asaas_no_caixa.sql`), os testes do banco citados, e os diagnósticos de 04/12 em `docs/analises/fechamento-2026-12-04/` (setores 03, 05–08), relidos e não repetidos.

## 1. Anatomia de uma venda no balcão

Tudo o que muda dinheiro ou estoque é **síncrono e numa transação só** dentro de uma função do Postgres. Assíncronos são só: o Pix/cartão da Asaas (worker), a operação do Connect (worker), o aviso da nota e a emissão fiscal (externa, manual).

| # | Etapa | Arquivo / função | O que acontece | Evidência (teste) |
|---:|---|---|---|---|
| 1 | Rota | `/vender` → `app/vender/page.tsx` (+ `layout.tsx`, `loading.tsx`) | carrega a tela do PDV numa ida (`lib/vendas/pdv-tela.ts` → `consultarTelaDoPdv`) | `lib/vendas/pdv-tela.test.ts` |
| 2 | Componente | `page.tsx` (formulários), `IdentificarCliente.tsx`, `FormasDePagamento.tsx`, `componentes/LerCodigo.tsx` (leitor), `BotaoDeEnvio.tsx` | cada botão é um `<form action={serverAction}>` com `chave` UUID gerada na montagem | `app/vender/vender.test.ts` |
| 3 | Dados do formulário | `venda`, `variante`, `item` (IMEI), `quantidade` (1–99), `desconto`, `motivo`, `pagamentos[0..7]` (meio, valor, comprovante, terminal, parcelas, entrada), `cliente_id`/`cliente_nome`/`cliente_email`, `pago_pelo_site`, `chave` | `lib/vendas/regras.ts` (`lerPagamentos`, `lerValor`) | `app/vender/valores-invalidos.test.ts`, `lib/vendas/regras.test.ts` |
| 4 | Server Action | `app/vender/acoes.ts`: `abrirCaixa`, `novaVenda`, `adicionarItem`, `removerItem`, `aplicarDesconto`, `pedirAprovacao`, `concluirVenda`, `cancelarVenda`, `pedirPixAsaas`, `pedirCartaoAsaas`, `devolverItens`, `confirmarEstorno`, `conferirRetorno` | valida forma (UUID, inteiro, valor), chama **uma** RPC, traduz o erro (`erroDaVenda`, `erroDoPagamento`) e redireciona | idem |
| 5 | Validações | na action (forma) e na função (regra): itens, preço vigente, desconto aprovado, reserva viva, meio conhecido, parcelas 1–48, comprovante nos eletrônicos, entrada só em financiamento, PayJoy/Aiva só sobre o celular, soma ≥ total, troco só do dinheiro | `concluir_venda` linhas 74–295 | `vendas.test.ts`, `regressao-j3b.test.ts`, `integridade-lote2.test.ts` |
| 6 | Autorização | `obterSessao({exigirLoja:true})` (sessão + loja do turno) e, no banco, `tem_permissao('venda.registrar', unidade_atual())`; `cliente.buscar` para vincular cliente da rede | `lib/acesso/sessao.ts`; `concluir_venda` l. 50 e 115 | `permissoes-numa-conta.test.ts`, `autorizacao` (inventário com o atacante "semPermissao") |
| 7 | Função de domínio | regras puras espelhadas em `packages/dominio/src/venda.ts`, `pagamento.ts`, `desconto.ts`, `dinheiro.ts` (usadas pela tela e pelos testes; **o banco é quem decide**) | — | `packages/dominio/src/venda.test.ts`, `desconto-propriedades.test.ts` |
| 8 | RPC | `criar_venda` → `adicionar_item` (reserva) → `aplicar_desconto`/`pedir_aprovacao` → `concluir_venda(p_venda, p_pagamentos, p_cliente, p_chave)` | SECURITY DEFINER, `search_path` fixo | `04_MAPA_DE_APIS_RPC_WORKERS.csv` |
| 9 | Transação | uma transação do Postgres por chamada; trava a chave (`pg_advisory_xact_lock(privado.trava_da_chave('vendas_conclusao',…))`) e as linhas (`for update`: venda, Pix, cartão, IMEIs, OS) em ordem de id | l. 63–128 | `vendas.test.ts` (concorrência) |
| 10 | Reserva de estoque | feita em `adicionar_item` (`estoque_reservas`, expira; IMEI vira reservado). Na conclusão, a reserva vencida recusa (OR002) | `privado.encerrar_reserva(…, 'consumida')` l. 300 | `vendas.test.ts`, pg_cron `reservas_vencidas` |
| 11 | Pagamento | linhas em `venda_pagamentos` (uma por forma); o Pix/cartão Asaas pagos entram sozinhos (l. 324–343); QR/link esperando segura a conclusão (OR059) | l. 308–375 | `pix-da-asaas-no-caixa.test.ts`, `cartao-manual-pdv.test.ts` |
| 12 | Idempotência | a mesma `p_chave` devolve o mesmo resultado (`repetida:true`); outro conteúdo com a mesma chave → OR004; `chave_idempotencia` em cada `caixa_movimentos` (`venda:<id>:pagamento:<ordem>`, `:troco`) | l. 63–72 | "a mesma conclusão repetida devolve o mesmo resultado…" (`vendas.test.ts`) |
| 13 | Conclusão | `update vendas set situacao='concluida', concluida_em, totais, caixa_id, chave_conclusao, cliente_id…` | l. 382–388 | idem |
| 14 | Baixa de estoque | `privado.lancar_movimento(unidade, variante, -qtd, 'venda', item_serializado…)` → livro `estoque_movimentos` → trigger `estoque_movimentos_saldo` atualiza `estoque_saldos`; IMEI vira vendido | l. 297–306 | `estoque.test.ts`, `regressao-j3b.test.ts` ("uma capa a menos") |
| 15 | Caixa | `caixa_movimentos` tipo `recebimento` por forma e `troco` negativo; venda só no caixa aberto de quem vende (`privado.meu_caixa_aberto()`, OR008) | l. 104, 318–379 | `vendas.test.ts` ("caixa: um aberto por pessoa e loja") |
| 16 | Recebíveis | PayJoy/Aiva: `contas_a_receber` (devedor = financeira) pelo financiado menos a entrada; cartão: o recebível nasce da linha do pagamento (parcelas, terminal) e é conciliado depois | l. 365–372 | `financeiras-a-receber.test.ts`, `recebiveis.test.ts` |
| 17 | Metas | **não gravadas na venda**: `metas_painel`, `connect_somas_por` e os painéis calculam sob demanda sobre `vendas`/`venda_itens`; o bônus grava um fechamento mensal (`bonus_fechamento_*`) | `20261114012538_metas.sql`, `20261118192056_chips_nas_metas.sql` | `metas.test.ts` |
| 18 | Auditoria | trigger `vendas_auditar`, `venda_pagamentos_auditar`, `caixas_auditar`, `aprovacoes_auditar` → `privado.auditar_mudanca()` → `auditoria` | — | `auditoria*.test.ts` |
| 19 | Comprovante | redireciona para `/vendas/[id]?concluida=1`; `lib/vendas/comprovante.ts` monta; `BotaoImprimir.tsx`; anexos em `/vendas/[id]/anexos` | `acoes.ts` l. 113 | `lib/vendas/anexos.test.ts` |
| 20 | Fiscal | **não automático**: o vendedor pede a nota (`notas_solicitar`); o Dono confirma (`notas_decidir`); a emissão é feita no emissor externo e registrada à mão (`notas_registrar_emissao`, chave de acesso de 44 dígitos); cancelamento da venda cancela o pedido de nota (trigger `vendas_notas` → `notas_da_venda_cancelada`) | `lib/notas`, `app/notas/*` | `notas*.test.ts`, `nfe-modelo-55-ponta-a-ponta.test.ts` |
| 21 | Integrações externas | nenhuma chamada síncrona. Assíncronas: Pix/cartão Asaas (desligado), operação Connect (forma SALDO exige a venda concluída do serviço) | worker | `connect.test.ts` |
| 22 | Cancelamento e reversão | `cancelar_venda`: rascunho → libera reservas, invalida aprovações, cancela QR/link; concluída → só `venda.cancelar` (gerência), dinheiro sai do caixa de quem cancela (recusa sem saldo), Pix/cartão manual viram `estorno_pendente` em `estornos_externos` até o comprovante (`confirmarEstorno`), a receber da financeira é cancelado, os itens viram `venda_retornos` e só voltam ao estoque na conferência (`conferir_retorno`, com a condição); venda com operação Connect viva recusa (OR013); Pix/cartão Asaas pago numa venda aberta recusa (OR048) | `20261125204032_…` | `regressao-j3b.test.ts` (fluxo G), `vendas.test.ts`, `devolucao.test.ts` |

### O que acontece se uma etapa falhar depois de outra

| Falha | Efeito | Por quê |
|---|---|---|
| Qualquer erro dentro de `concluir_venda` | nada é gravado (rollback); reserva, caixa e estoque intactos; repetir com a mesma chave conclui uma vez | uma transação; trava pela chave |
| A rede cai depois do commit e antes da resposta | o vendedor reenvia o mesmo formulário (mesma `chave`) e recebe `repetida:true` | idempotência |
| O vendedor abre outra aba e manda **outra** chave para a mesma venda | a venda já está concluída: a função recusa por situação | `situacao` conferida sob `for update` |
| Pix Asaas pago e a venda nunca é concluída | o dinheiro está na Asaas e a venda em rascunho; o cancelamento é recusado (OR048) e manda estornar pelo painel da Asaas | **estado intermediário sem saída automática** (desligado hoje) |
| A Asaas confirma depois que o QR foi cancelado | o worker registra a divergência (`divergencia`), nada muda sozinho | `caixa_pix_consulta_aplicar` |
| Estorno manual não confirmado | `venda_pagamentos.situacao='estorno_pendente'` até `confirmarEstorno` | estado explícito, sem prazo nem alerta |
| Reserva vence no meio do atendimento | a conclusão recusa (OR002); tirar e colocar o item de novo | pg_cron a cada 5 min |
| Emissão fiscal não feita | a venda está concluída; o pedido de nota fica aprovado/aberto; `notas_vendas_sem_pedido` lista vendas sem pedido | sem integração com emissor |

## 2. Estados (venda × pagamento × recebível × liquidação)

- **Venda concluída**: `vendas.situacao='concluida'` — o balcão entregou e a soma das formas cobriu o total. Não diz que o dinheiro chegou.
- **Pagamento confirmado**: `venda_pagamentos.situacao='confirmado'` — dinheiro contado na gaveta, ou comprovante digitado (NSU/código) para os eletrônicos manuais, ou aviso/consulta do provedor (Asaas). Para o manual, "confirmado" = **declarado pelo vendedor com comprovante**, não liquidado.
- **Recebível futuro**: o que falta entrar na conta: cartão (D+n, parcelado), financeira (`contas_a_receber` aberta), link do site. Fica em `contas_a_receber` (financeira) ou implícito na linha do pagamento (cartão) até a conciliação.
- **Valor liquidado**: só depois da **conciliação** com o extrato (`extrato_linhas`, `maquininha_depositos`, `venda_pagamentos.liquidado_em/valor_liquido/conciliado_em`); a diferença é a taxa. Sem extrato importado (0 linhas hoje), **nada está liquidado no sistema**.

## 3. Diagramas de sequência

### 3.1 Venda convencional (dinheiro)
```mermaid
sequenceDiagram
  participant V as Vendedor
  participant T as /vender (Server Action)
  participant DB as Postgres
  V->>T: abrirCaixa(fundo, chave)
  T->>DB: abrir_caixa → caixas + caixa_movimentos(fundo)
  V->>T: novaVenda(chave) → criar_venda
  V->>T: adicionarItem(variante, IMEI, chave)
  T->>DB: adicionar_item → venda_itens + estoque_reservas (IMEI reservado)
  V->>T: concluirVenda([dinheiro], cliente, chave)
  T->>DB: concluir_venda (1 transação)
  DB->>DB: trava chave e linhas · confere preço/reserva/soma
  DB->>DB: reserva consumida · estoque_movimentos(-1) · saldo
  DB->>DB: venda_pagamentos · caixa_movimentos(recebimento, troco)
  DB->>DB: vendas=concluida · auditoria
  DB-->>T: {venda, numero, troco, repetida:false}
  T-->>V: /vendas/[id]?concluida=1 (comprovante)
```

### 3.2 Venda mista (dinheiro + Pix direto + cartão na maquininha)
```mermaid
sequenceDiagram
  participant V as Vendedor
  participant DB as concluir_venda
  V->>DB: pagamentos=[dinheiro 30, pix_direto 20 (comprovante), cartao_picpay 24 (NSU, terminal, bandeira, parcelas)]
  DB->>DB: validar_tender_manual + terminal_do_pagamento por linha
  DB->>DB: soma ≥ total; excedente só com dinheiro (troco)
  DB->>DB: 3 venda_pagamentos (confirmado) + 3 caixa_movimentos por meio
  Note over DB: o fechamento do caixa conta só o dinheiro; Pix e cartão vão para a conciliação
```

### 3.3 Venda com desconto
```mermaid
sequenceDiagram
  participant V as Vendedor
  participant G as Gerente
  participant DB as Postgres
  V->>DB: aplicar_desconto(item, valor)
  DB-->>V: ok | precisa_aprovacao | abaixo_do_custo
  V->>DB: pedir_aprovacao(item, motivo) → aprovacoes_desconto(pendente, expira)
  G->>DB: decidir (aprovar/negar) — ninguém aprova o próprio
  V->>DB: concluir_venda → recusa OR010 se a aprovação não está válida
```

### 3.4 Venda financiada (PayJoy/Aiva)
```mermaid
sequenceDiagram
  participant V as Vendedor
  participant F as Financeira (app dela)
  participant DB as concluir_venda
  V->>F: cadastro e aprovação no app da financeira (fora do Ora)
  V->>DB: pagamentos=[payjoy valor=celular, parcelas=12, entrada=200 (dinheiro, comprovante)]; chip/acessório em outra forma
  DB->>DB: só o celular é financiável · entrada em dinheiro/Pix/cartão
  DB->>DB: caixa_movimentos(entrada) + contas_a_receber(devedor=payjoy, valor-entrada)
  Note over DB: repasse depois: contas_a_receber recebida (total ou parcial #111) e a diferença vira taxa
```

### 3.5 Venda com crédito próprio — **planejada** (ver arquivo 13)
```mermaid
sequenceDiagram
  participant V as Vendedor
  participant C as Módulo de crédito (a projetar)
  participant A as Analista / alçada
  participant DB as Venda
  V->>C: solicitar crédito (cliente existente, valor do celular)
  C->>C: identidade verificada · documentos · política versionada · capacidade
  C->>A: revisão humana quando fora da alçada automática
  A-->>C: aprovado com proposta (entrada, parcelas, CET)
  V->>C: aceite do contrato pelo cliente
  V->>DB: concluir_venda com forma "credito_proprio" referenciando o contrato
  Note over C,DB: a aprovação NÃO conclui a venda; a venda é que consome a aprovação (uma vez)
```

### 3.6 Venda com ativação Ora Connect (forma SALDO)
```mermaid
sequenceDiagram
  participant V as Vendedor
  participant PDV as /vender
  participant C as /connect/ativar
  participant DB as Postgres
  participant W as worker connect
  participant N as Nogle
  V->>PDV: chip + serviço "ativação plano X" na venda
  PDV->>DB: concluir_venda (o cliente paga a Ora no balcão)
  V->>C: assistente (plano, ICCID, titular, DDD, SALDO, venda_item)
  C->>DB: connect_registrar(chave) → connect_operacoes(registrada)
  Note over DB: SALDO exige a venda concluída; o item vale uma operação; trigger vendas_com_connect impede cancelar a venda com operação viva
  W->>DB: connect_worker_reivindicar_envios
  W->>N: POST /ativacao/solicitar
  N-->>W: 200 + id | erro | sem resposta
  W->>DB: registrar_envio → aguardando_operadora | recusada | resultado_desconhecido
  loop reconsulta 2 min, 10 min, 1 h, depois 6 h
    W->>N: GET detalhar / histórico
    W->>DB: registrar_resposta_da_consulta → concluida (só com a linha ativa) ou segue
  end
  Note over DB: resultado desconhecido não é reenviado: a gerência resolve (connect_resolver)
```

### 3.7 Cancelamento
```mermaid
sequenceDiagram
  participant G as Gerente
  participant DB as cancelar_venda
  G->>DB: cancelar(venda, motivo)
  alt rascunho
    DB->>DB: reservas liberadas · aprovações invalidadas · QR/link cancelando
  else concluída
    DB->>DB: recusa se operação Connect viva (OR013)
    DB->>DB: dinheiro: caixa_movimentos(estorno) do caixa do gerente (recusa sem saldo)
    DB->>DB: Pix/cartão manual: estorno_pendente + estornos_externos
    DB->>DB: contas_a_receber cancelada · venda_retornos (itens a conferir)
    DB->>DB: notas_pedidos canceladas (trigger) · OS volta a não cobrada (trigger)
  end
  G->>DB: confirmarEstorno(comprovante) · conferirRetorno(condição) → estoque volta pelo livro
```

### 3.8 Devolução (parcial)
```mermaid
sequenceDiagram
  participant G as Gerente/vendedor
  participant DB as devolver_itens
  G->>DB: itens, condição (obrigatória), motivo, reembolso: vale | dinheiro | estorno
  DB->>DB: venda_devolucoes + itens + reembolsos · vendas.devolvido_centavos
  DB->>DB: vale_troca (saldo) ou caixa_movimentos(saída) ou estornos_externos
  DB->>DB: retorno ao estoque pela condição (vendável ou DEFEITOS)
  Note over DB: vale paga outra venda até o saldo (trigger venda_pagamentos_vale)
```

### 3.9 Transferência entre lojas
```mermaid
sequenceDiagram
  participant O as Loja origem
  participant D as Loja destino
  participant DB as Postgres
  D->>DB: transferencia_solicitar (reserva na origem)
  O->>DB: transferencia_separar → transferencia_enviar (estoque sai: em trânsito)
  D->>DB: transferencia_receber (quantidade recebida)
  alt divergência
    D->>DB: transferencia_resolver_divergencia (pendência da falta)
  end
  DB->>DB: estoque_movimentos nas duas lojas · auditoria
  Note over O,D: remessa com vários itens (transferencia_remessa_enviar); leitor na nova remessa (#131)
```

### 3.10 Pedido online (retirada na loja)
```mermaid
sequenceDiagram
  participant C as Cliente (anon)
  participant L as /loja
  participant DB as Postgres
  participant W as worker pagamentos (desligado)
  participant A as Asaas
  participant P as PDV
  C->>L: carrinho por loja
  L->>DB: loja_pedir(nome, WhatsApp, itens, chave) → loja_pedidos + loja_reservas + estoque_reservas (24 h)
  opt Pix ligado
    L->>DB: loja_pagamento_pedir → loja_pagamentos(criando)
    W->>A: cria cobrança → QR
    A-->>L: webhook /api/pagamentos/asaas → pagamento_aviso_receber(token) → pago
  end
  P->>DB: loja_pedido_atender → itens no carrinho do PDV (preço do site) → concluir_venda (link_pagamento entra sozinho)
  Note over DB: desistência (CDC art. 49): loja_arrependimento_pedir → loja_devolucoes → estorno pelo worker de devoluções (desligado)
```

### 3.11 Assistência técnica
```mermaid
sequenceDiagram
  participant A as Atendente
  participant T as Técnico
  participant DB as Postgres
  A->>DB: os_abrir(cliente, aparelho, IMEI, defeito, acessórios) → ordens_servico(aberta)
  T->>DB: os_orcar → os_responder_orcamento (cliente aprova)
  T->>DB: os_usar_peca (estoque da peça) · os_concluir_servico
  A->>DB: cobrança: o conserto entra na venda só pela OS (adicionar_item recusa avulso) → concluir_venda marca cobrada
  A->>DB: os_entregar (custódia encerrada)
```

### 3.12 Fechamento de caixa
```mermaid
sequenceDiagram
  participant V as Operador
  participant G as Gerente
  participant DB as Postgres
  V->>DB: caixa_pedir_saida (sangria) → G caixa_decidir_saida (ninguém aprova o próprio)
  V->>DB: fechar_caixa(contado, observação) → esperado = soma do dinheiro do livro; diferença exige explicação
  G->>DB: conferir_caixa (não confere o próprio)
  Note over DB: fundo de troco (D-017: R$ 100 de referência) fica fora do resultado
```

## 4. Inconsistências possíveis encontradas

| # | Onde | O quê | Comprovado/potencial |
|---:|---|---|---|
| 1 | Connect, forma LINK | a operação fica `aguardando_operadora` sem prazo; nenhuma função encerra o link não pago (`connect_resolver` só aceita resultado desconhecido/erro; `connect_cancelar` só antes do envio) | **comprovado**: 6 recargas, 15–35 reconsultas cada |
| 2 | Pix/cartão Asaas pagos numa venda que não conclui | dinheiro recebido sem venda; só o estorno manual no painel da Asaas | potencial (desligado) |
| 3 | `estorno_pendente` sem prazo nem alerta | o valor fica devido ao cliente sem aparecer na fila de operação | potencial |
| 4 | Recebível do cartão sem maquininha cadastrada | a conciliação fica sem par (0 terminais nas lojas comerciais) | comprovado (0 terminais) |
| 5 | Caixas abertos há dias | o "esperado" acumula; o fechamento de um dia antigo mistura turnos | comprovado (4 abertos, desde 12/11) |
| 6 | Cliente copiado em 5 lugares | correção de nome/documento não propaga; Connect e reserva do site sem `cliente_id` | comprovado no esquema |
| 7 | Chip em dois estoques (Ora e Nogle) | 2 chips da SC no estoque da Ora que a Nogle não lista | comprovado (checkpoint 05/12) |
| 8 | Bônus fechado e estorno posterior | o fechamento é um retrato; contestação manual (`bonus_contestacoes`) | potencial |
| 9 | Nota fiscal registrada à mão | a chave pode ser digitada para a venda errada; há conferência (`notas_conferir_divergencia`), não integração | potencial |
| 10 | Migration aplicada no merge, antes do deploy | janela em que o banco está à frente do código servido (compatibilidade obrigatória) | processo (regra seguida até aqui) |
