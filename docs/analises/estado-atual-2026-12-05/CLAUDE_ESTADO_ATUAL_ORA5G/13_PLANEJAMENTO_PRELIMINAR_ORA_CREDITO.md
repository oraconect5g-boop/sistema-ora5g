# 13 — Planejamento preliminar: Ora Crédito integrado ao PDV

- **SHA de partida:** `56a17da` · **Data:** 05/12/2026 · **Situação:** proposta técnica, **sem implementação**, sem tabela nova.
- **Fontes:** o que existe no código e no banco (abaixo); `docs/10_DECISOES_PENDENTES.md` (D-013: "não assumir análise de crédito por IA; jurídico/financeiro"); `docs/00_CONTEXTO_E_DECISOES.md` (PayJoy em uso; boleto/financiamento exigem homologação); PLAN-06 e PLAN-08 do kit de 02/12 (`~/entrada/kit-execucao-02dez/.../10-FRENTES-PLANEJADAS-EXECUCAO.md`). Não há outro planejamento de crédito no servidor nem no repositório.

## 1. O que já existe e serve

| Peça | Onde | Serve para |
|---|---|---|
| Financiamento por parceiro (PayJoy, Aiva) | `concluir_venda` (meios `payjoy`/`aiva`, 1–48 parcelas, entrada à parte, só sobre o celular) | modelo de "forma de pagamento que vira recebível de terceiro" |
| Recebível de terceiro | `contas_a_receber` (devedor, valor, vencimento, recebido parcial #111), `prazos_de_repasse`, `privado.repasses_das_financeiras` | o recebível da Ora quando o credor é a financeira |
| Cobrança recorrente no cartão | `assinaturas`, `assinatura_cobrancas`, `assinatura_pedir/cancelar` (Asaas, desligado; D-063 pendente) | cobrança de parcela no cartão do cliente |
| Pix pela Asaas | `caixa_pix`, `loja_pagamentos`, worker de pagamentos, receptor `pagamento_aviso_receber` | entrada e parcela por Pix com confirmação do provedor |
| Cliente com dado sensível separado | `clientes` (máscara) + `privado.cliente_dados` + `cliente_revelar` (motivo + trilha) + `cliente_consentimentos` + `relatorio_do_titular` | base do cadastro de crédito, consentimento e LGPD |
| Alçada e aprovação | `aprovacoes_desconto` (pedido, valor, motivo, expira, ninguém aprova o próprio) | molde para a aprovação de crédito por alçada |
| Documentos | `venda_anexos`, Storage com URL privada | contrato assinado e documentos |
| Conciliação | `extratos`, `extrato_linhas`, `financeiro_conciliacao`, `estornos_externos` | baixa de parcela pelo extrato |
| Avisos | `privado.avisos` (push), WhatsApp oficial (desligado), modelos de utilidade | lembrete de vencimento com consentimento |
| Trilha | `auditoria` | toda decisão de crédito auditável |
| IMEI vendido | `itens_serializados` | identificar o bem financiado (sem uso para bloqueio) |

**Não existe:** entidade de contrato com cláusulas e versão; cronograma de parcelas; política de crédito; análise; renegociação; inadimplência; boleto (só citado em D-013/PAY-002).

## 2. Separar as modalidades antes de qualquer código

| Modalidade | Quem assume o risco | Natureza | Validação necessária |
|---|---|---|---|
| **A. Financiamento por parceiro** (PayJoy, Aiva, banco) | o parceiro | a Ora é correspondente/intermediária; recebe repasse | contrato com o parceiro; a Ora **não** decide o crédito; já existe |
| **B. Intermediação** (a Ora encaminha a proposta a uma financeira e recebe comissão) | o parceiro | intermediação de crédito | contrato e enquadramento (correspondente bancário, Res. CMN 4.935/2021) |
| **C. Crédito próprio / crediário** (a Ora vende a prazo e recebe as parcelas) | a Ora | venda a prazo (contas a receber próprias) | jurídico e contábil: limites legais de juros e encargos para não financeira, CDC (informação do CET, direito de arrependimento quando aplicável), cobrança sem constrangimento (CDC art. 42), registro contábil do recebível e provisão de perda |
| **D. Locação / assinatura do aparelho** | a Ora (é a dona do bem) | locação de bem móvel | contrato de locação, devolução, seguro, tributação diferente (sem venda) |

**Recomendação:** começar por A/B (já operam no balcão) e só projetar C depois do parecer jurídico e contábil; D é outra jornada (não é venda).

## 3. Fluxo proposto (C, crédito próprio)

```mermaid
stateDiagram-v2
  [*] --> rascunho: vendedor inicia (cliente já cadastrado)
  rascunho --> em_analise: dados completos + consentimento + documentos
  em_analise --> pendente_revisao: fora da alçada automática ou política pede humano
  em_analise --> aprovada: dentro da política e da alçada
  em_analise --> recusada
  pendente_revisao --> aprovada: analista com alçada
  pendente_revisao --> recusada
  aprovada --> proposta_emitida: entrada, parcelas, CET, vencimentos
  proposta_emitida --> contratada: aceite do cliente (assinatura) + entrada paga
  proposta_emitida --> expirada: prazo
  contratada --> consumida_pela_venda: concluir_venda referencia o contrato (uma vez)
  consumida_pela_venda --> em_dia
  em_dia --> em_atraso: parcela vencida sem baixa
  em_atraso --> em_dia: pagamento conciliado
  em_atraso --> renegociada: novo contrato substitui o saldo
  em_dia --> quitada
  em_atraso --> perda: política de baixa contábil
  aprovada --> cancelada
  contratada --> cancelada: venda não concluída (desfaz sem efeito financeiro)
```

### Regras de consistência
1. **A aprovação não conclui a venda.** A venda é concluída por `concluir_venda` com uma forma `credito_proprio` que referencia um contrato `contratada`; a função consome o contrato uma vez (mesmo padrão do item de serviço do Connect).
2. **O IMEI** só é vinculado ao contrato na conclusão da venda (o mesmo da reserva). Recusa/expiração não reserva nada.
3. **Entrada** é um pagamento normal no caixa (dinheiro, Pix, cartão) dentro da mesma transação.
4. **Parcelas** nascem na conclusão (cronograma imutável; renegociação cria contrato novo e encerra o anterior com trilha).
5. **Baixa** só por evidência confiável (aviso do provedor, extrato conciliado, dinheiro no caixa com recibo) — nunca por clique.
6. **Política versionada**: cada análise grava a versão da política e os dados usados; mudar a política não muda análises antigas.
7. **Alçada**: limite por papel e loja (molde `aprovacoes_desconto`); ninguém aprova o próprio pedido; vendedor não aprova crédito.
8. **Idempotência** em solicitar, aprovar, contratar, baixar, renegociar (chave por operação).
9. **Cancelamento da venda** com contrato: estorna a entrada, cancela as parcelas não pagas, registra.

### Análise legítima
- **Identidade:** documento oficial + selfie/biometria por provedor homologado **com consentimento**, ou validação em bureau; confirmação de telefone/e-mail.
- **Capacidade de pagamento:** renda declarada e comprovada, comprometimento de renda, histórico interno de pagamentos na Ora, consulta a bureau de crédito **autorizada** pelo cliente (Lei do Cadastro Positivo, LGPD art. 7º X).
- **Proibido como critério:** aparência, raça, gênero, idade fora do legal, religião, orientação, localização pessoal/endereço como proxy discriminatório, dados de saúde, conteúdo de redes sociais. A IA **não decide** crédito (D-013); pode resumir documentos para o analista.
- **Explicação:** o motivo da recusa é registrado e comunicável ao cliente (LGPD art. 20, revisão de decisão automatizada).

## 4. Entidades a projetar (sem criar agora)
`credito_politicas` (versão, regras, limites), `credito_solicitacoes` (cliente, valor, bem, situação, chave), `credito_analises` (versão da política, entradas, resultado, quem), `credito_documentos` (Storage privado), `credito_aprovacoes` (alçada), `contratos` (genérico: tipo, versão do modelo, partes, aceite, vigência — serve também para locação e MDM corporativo), `contrato_parcelas` (nº, vencimento, valor, juros, situação, baixa), `contrato_eventos` (trilha), `contrato_renegociacoes`. Ligações: `vendas.contrato_id` (ou via `venda_pagamentos`), `clientes.id`, `itens_serializados.id`.

## 5. Decisões e validações pendentes
1. Parecer jurídico sobre a modalidade C (juros, encargos, multa, CET, cobrança) e enquadramento de B.
2. Parecer contábil (recebível, provisão para perdas, tributação dos juros).
3. Provedor de identidade e bureau (contrato, custo, consentimento).
4. Política inicial (limites, prazo máximo, entrada mínima) — do proprietário.
5. Cobrança: boleto (Asaas?) / Pix / cartão recorrente; régua de cobrança com consentimento.
6. Se o crédito próprio for aprovado, **nenhum** mecanismo de bloqueio do aparelho por dívida (ver arquivo 14).
