# Fechamento de correções — 11 a 14/12/2026

Branch: `fechamento-correcoes-2026-12-11`
Base: `main` (8 commits à frente)
PR: pendente de criação

---

## Visão geral

9 commits, 74 arquivos alterados (+3675 / -52 linhas).
2562 testes passam, 0 falhas.
Nenhuma migration destrói dado existente.

---

## Commits (ordem cronológica)

### 1. `e2e8da22` — FISC-006: falha, contingência e reprocessamento na fila de notas
**Arquivos:** `app/notas/page.tsx`, `app/notas/acoes.ts`, `lib/notas/regras.ts`, `notas/fila.test.ts`
**Banco:** migration `20261213130001_falha_e_contingencia_fiscal.sql` + reversão

- Situações de falha e contingência na fila de notas fiscais
- Reprocessamento automático quando a contingência é resolvida
- Interface na página de Notas com status e botão de reprocessar

### 2. `147cfceb` — FIX: tipos do banco — 3 funções fiscais ausentes
**Arquivos:** `lib/supabase/tipos-banco.ts`
**Banco:** já existiam na migration, faltavam nos tipos TypeScript

- Adiciona tipos de `nota_nao_exportada`, `nota_reprocessar` e `nota_falha_cont`

### 3. `6b6b5c3e` — 3 migrations: CRM-007 consentimento, FISC-006 falha/contingência, OS-002 tracking
**Banco:**
- `20261213120001_consentimento_crm.sql` — tabela de consentimento LGPD por cliente
- `20261213130001_falha_e_contingencia_fiscal.sql` — status de nota fiscal
- `20261213140001_os_tracking_e_alertas.sql` — tracking de OS e alertas

**Código:**
- `lib/crm/regras.ts` + `regras.test.ts` — validação de consentimento
- `lib/financeiro/painel.ts` + `painel.test.ts` — DRE no painel
- `lib/metas/consulta.ts`, `regiao.ts`, `regiao.test.ts` — metas por região

### 4. `581fd8ff` — INV-012: locais de estoque, consumo interno e painel de gestão
**Arquivos:** `app/estoque/page.tsx`, `app/estoque/acoes.ts`, `app/gestao/*`, `lib/estoque/consumo.ts`, `lib/estoque/lista.ts`
**Banco:** migration `20261212120004_locais_e_consumo_estoque.sql`

- Tela de Locais de Estoque (CDs e lojas)
- Consumo interno de estoque (OS, assistência)
- Painel de Gestão com metas por região e DRE
- Ações de estoque: transferência, ajuste, consumo

### 5. `f2c09bea` — INV-012: alocação de estoque para CD e canais + tipos + vender
**Arquivos:** `lib/estoque/alocacao.ts`, `alocacao.test.ts`, `app/vender/page.tsx`, `vender.test.ts`, `tipos-banco.ts`
**Banco:** migration `20261212120003_inv012_alocacao_cd_canal.sql`

- Tabela `estoque_alocacoes` com CHECK de tipo
- 4 RPCs: `saldo_alocado`, `alocar_estoque`, `consumir_alocacao`, `cancelar_alocacao`
- Página de venda calcula disponível = físico - reservado - alocado
- **Revisão pendente no commit:** bug de saldo duplo (corrigido no commit 9)

### 6. `5b58a10b` — CAT-011b: foto principal do produto e variante
**Arquivos:** `app/catalogo/FotoAmpliavel.tsx` (MarcoComoPrincipal), `app/catalogo/acoes.ts`, `app/catalogo/page.tsx`
**Banco:** migrations `20261212120001_foto_principal.sql` + `20261212120002_foto_principal_tela.sql`

- Marca uma foto como principal do produto ou variante
- Indicação visual "Principal" no catálogo e na edição
- Migration aplicada no dev em 12/12

### 7. `f0d02ec1` — PERF-009: metas por região no painel de gestão
**Arquivos:** `app/metas/MetasPorRegiao.tsx`, `app/gestao/ConteudoGestao.tsx`, `lib/metas/*`
**Banco:** tabela `metas` + `realizado_por_regiao` já existiam

- Agrega metas e realizado por região
- Exibido no Painel de Gestão (aba Metas)
- Remove type `Item` não usado (cleanup colateral)

### 8. `d71842f1` — IDs parciais do GAP: FIN-002, FIN-006, CRM-007, OS-005, ONLINE-004, FIN-007
**Arquivos:** `app/financeiro/ConteudoFinanceiro.tsx`, `app/financeiro/page.tsx`, `app/crm/crm.test.ts`, `lib/crm/regras.ts`, `app/loja/carrinho/FormularioDoPedido.tsx`, `proxy.ts`

| ID | O que faz |
|----|-----------|
| FIN-002 | Contas a pagar no financeiro |
| FIN-006 | Inadimplência da loja (novo módulo) |
| CRM-007 | Consentimento LGPD no cadastro de cliente |
| OS-005 | Tracking e alertas de OS |
| ONLINE-004 | Carrinho e reserva do site |
| FIN-007 | Cobranças e ações de cobrança |

**Banco:** migrations `20261211120001` a `20261211120003` (inadimplência, cobranças, conta a receber)

### 9. `8cd63949` — INV-012 revisão: bug saldo duplo, RLS, RPC em lote e reversão
**Arquivos:** `app/vender/page.tsx`, `vender.test.ts`, `tipos-banco.ts`
**Banco:** migration `20261214220001_inv012_correcoes_revisao.sql` + reversão `20261212120003`

- **Bug corrigido:** `alocar_estoque` agora calcula corretamente físico - reservado - alocado (antes o 2º SELECT sobrescrevia o 1º)
- **RLS adicionada:** 3 policies na tabela `estoque_alocacoes`
- **Performance:** `saldo_alocado_lote(uuid[], uuid, text)` substitui N chamadas individuais na página de venda
- **Reversão:** arquivo criado em `supabase/reversao/`

---

## Tests por commit

| Commit | Resultado |
|--------|-----------|
| `8cd63949` (este) | 2562 pass, 0 fail |
| `d71842f1` | 2562 pass, 0 fail |
| `f0d02ec1` | 2562 pass, 0 fail |
| `5b58a10b` | 2562 pass, 0 fail |
| `f2c09bea` | 2557 pass, 0 fail |

---

## Migrations (7 novas, nenhuma destrutiva)

| Arquivo | Escopo |
|---------|--------|
| `20261211120001_inadimplencia_da_loja.sql` | FIN-006 |
| `20261211120002_cobrancas_acoes.sql` | FIN-007 |
| `20261211120003_conta_a_receber_cliente.sql` | FIN-007 |
| `20261212120001_foto_principal.sql` | CAT-011b |
| `20261212120002_foto_principal_tela.sql` | CAT-011b |
| `20261212120003_inv012_alocacao_cd_canal.sql` | INV-012 |
| `20261212120004_locais_e_consumo_estoque.sql` | INV-012 |
| `20261213120001_consentimento_crm.sql` | CRM-007 |
| `20261213130001_falha_e_contingencia_fiscal.sql` | FISC-006 |
| `20261213140001_os_tracking_e_alertas.sql` | OS-005 |
| `20261214220001_inv012_correcoes_revisao.sql` | INV-012 revisão |

## Reversões (3 arquivos)

| Arquivo | Reverte |
|---------|---------|
| `reversao/20261211120002_cobrancas_acoes.sql` | FIN-007 |
| `reversao/20261211120003_conta_a_receber_cliente.sql` | FIN-007 |
| `reversao/20261212120004_locais_e_consumo_estoque.sql` | INV-012 |
| `reversao/20261213120001_consentimento_crm.sql` | CRM-007 |
| `reversao/20261213130001_falha_e_contingencia_fiscal.sql` | FISC-006 |
| `reversao/20261213140001_os_tracking_e_alertas.sql` | OS-005 |
| `reversao/20261212120003_inv012_alocacao_cd_canal.sql` | INV-012 |

---

## Para reverter tudo

```bash
git revert d71842f1 f0d02ec1 5b58a10b f2c09bea 581fd8ff 6b6b5c3e 147cfceb e2e8da22 8cd63949 --no-edit
```

## Status dos IDs

| ID | Estado |
|----|--------|
| FIN-002 | parcial → commit |
| FIN-006 | novo → commit |
| FIN-007 | novo → commit |
| CRM-007 | novo → commit |
| OS-005 | novo → commit |
| ONLINE-004 | novo → commit |
| PERF-009 | novo → commit |
| CAT-011b | novo → commit |
| INV-012 | completo → commit + revisão aplicada |
| FISC-006 | novo → commit |
