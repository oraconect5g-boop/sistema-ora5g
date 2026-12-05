# 16 — O que realmente falta desenvolver

- **SHA:** `56a17da` · **Ambiente:** repositório, espelho do GitHub, Supabase `ora5g-dev`, pastas do servidor · **Data:** 05/12/2026
- **Fontes:** `09_MATRIZ_DE_REAPROVEITAMENTO_179.csv` (regras em `scripts/gerar_csvs.py`), `05`, `06`, `07`.
- **Aviso:** contar requisitos não é medir quanto do sistema está pronto. Um requisito "só homologação" pode esconder um defeito que só aparece no uso real.

## 1. Os 179 requisitos pelo trabalho principal que falta (denominador 179)

| Categoria | Qtd. | % | Critério usado |
|---|---:|---:|---|
| Somente homologação | 81 | 45% | código na main e bloqueio "aceite" (ou estado testado/respeitado); 3 conferidos à mão (ORG-002, POS-001, POS-003) |
| Dependência externa | 52 | 29% | bloqueio "parceiro" + 10 reclassificados de "código" (o código existe; falta conta/chave do canal ou sandbox) |
| Decisão de negócio | 33 | 18% | bloqueio "decisão" + ONLINE-005 e QUAL-009 |
| Configuração | 10 | 6% | 7 da IA (chave, orçamento, worker) + 3 com bloqueio "configuração" |
| Recuperação de código existente | 1 | 0,6% | ORA-POS-002 (`71a211b`) |
| Integração de componentes existentes | 1 | 0,6% | ORA-CRM-007 (as automações passarem a ler o consentimento) |
| Desenvolvimento realmente novo | 1 | 0,6% | ORA-WHATS-008 (recuperação de carrinho abandonado não existe em versão nenhuma) |
| Correção pontual | 0 | — | nenhum requisito tem como trabalho principal só uma correção |
| Adaptação ao banco atual | 0 | — | nenhuma implementação antiga precisa ser adaptada para cumprir um requisito |
| Não verificado | 0 | — | os 3 sem citação foram conferidos por tela, tabela e prova |

Além do trabalho principal:
- **7 requisitos** vão precisar de **código novo depois** que o terceiro liberar: PAY-013 (PicPay POS), FISC-003, FISC-004, FISC-007 e FISC-010 (emissor fiscal), ONLINE-007 (contratação online) e ONLINE-008 (interestadual).
- **16 requisitos** têm trabalho exclusivo fora da main que ajuda (coluna `implementacao_em_outra_versao` de `09`).

## 2. Código realmente novo (não existe em versão nenhuma)

| Item | Por quê é novo | Depende de |
|---|---|---|
| WHATS-008: carrinho abandonado e pós-venda | nenhuma implementação (main, 344 branches, 66 PRs, 290 locais, 27 patches) | WhatsApp oficial + consentimento |
| Integração com o emissor fiscal (Base ERP) | hoje a nota é emitida fora e registrada à mão | homologação no Base ERP, A1, CNPJ |
| PicPay POS integrado | só a maquininha manual | contrato e API |
| Saída de estado para recarga LINK não paga | o banco não tem estado final para isso | decisão e prazo da Nogle |
| `cliente_id` no Connect e no site | as operações guardam nome/documento soltos | regra de casamento |
| Alerta de estorno pendente e caixa de outro dia na fila | não existe prazo | — |
| Crédito próprio (contratos, parcelas, política) | só uma simulação em memória do Codex | parecer jurídico e contábil |
| MDM Apple corporativo | só uma simulação em memória do Codex | conta ABM, fornecedor |

## 3. O que **não** precisa ser desenvolvido de novo

Venda, caixa, estoque, IMEI, transferência, inventário, devolução, catálogo e importação, cliente e LGPD, NF-e interna (pedido, aprovação, B2, registro), financeiras e repasse, conciliação OFX, resultado e previsão, metas, OS, loja online com V6, Connect (62 rotas, worker e telas), Pix/cartão/assinatura Asaas, PicPay online, WhatsApp Cloud, marketplaces, medição, IA supervisionada, central de integrações, publicação e ronda. Todos estão na main. Falta ligar, configurar e homologar.
