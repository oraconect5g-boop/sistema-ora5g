# 03 — Modelo de dados e entidades centrais

- **SHA:** `56a17da` · **Banco:** `ora5g-dev`, 172 migrations · **Data:** 05/12/2026
- **Fontes:** `information_schema.columns` e contagens no banco (só leitura); as migrations de 56a17da; `02_INVENTARIO_TECNICO.csv` (linhas `tabela`, `trigger`, `politica_rls`).
- **Convenção do banco:** chave primária `id uuid` (exceto os livros `estoque_movimentos` e `caixa_movimentos`, `bigint`), `organizacao_id` em toda tabela de negócio, `unidade_id` quando o dado é da loja, valores em **centavos `bigint`**, `numero` sequencial legível por organização, `chave`/`chave_idempotencia` única por operação, `criado_em`/`atualizado_em timestamptz`.

## 1. Entidades pedidas: existe ou é planejada

| Entidade | Tabela(s) | Situação | PK | Vínculo org/loja | Unicidade e regra relevante |
|---|---|---|---|---|---|
| Empresa | `empresas` | **existe** (1 linha) | uuid | `organizacao_id` | `cnpj_raiz`; CNPJ real pendente (proprietário/contador) |
| Organização | `organizacoes` | existe (1) | uuid | — | — |
| Loja | `unidades` (+ `unidade_configuracoes`, `regioes`) | existe (15: 13 lojas, assistência, DEFEITOS) | uuid | `organizacao_id`, `empresa_id`, `unidade_emissora_id`, `unidade_referencia_comercial_id`, `regiao_id` | `codigo` por organização; `tipo` (loja_fisica, assistencia, excecao, deposito); a loja sem CNPJ vende pela referência comercial (#133, 20261202103000) |
| Funcionário | `perfis_usuario` (1:1 com `auth.users`) | existe (6) | uuid = auth.users.id | via `vinculos` | e-mail; `status` (ativo/bloqueado) |
| Perfil (papel) | `papeis` | existe (5) | `codigo` text | — | catálogo fixo |
| Permissão | `permissoes`, `papel_permissoes` | existe (57; 119 pares) | `codigo` | — | módulo + código (`venda.registrar`, `venda.cancelar`, `cliente.buscar`…) |
| Vínculo funcionário×loja | `vinculos` | existe (6) | uuid | `organizacao_id`, `unidade_id` (escopo loja) | vigência `inicio/fim`; **0 vínculos nas 11 lojas comerciais** |
| Sessão | `contexto_sessao` | existe (792) | `sessao_id` (do JWT) | `unidade_atual_id` | uma loja por sessão |
| Cliente | `clientes` + `privado.cliente_dados` + `cliente_consentimentos` + `cliente_nao_duplicados` | existe (1 cliente real de teste) | uuid | `organizacao_id` (cliente da rede, compartilhado entre lojas; `unidade_origem_id`) | documento e telefone só mascarados em `public`; dado completo em `privado`; mesclagem (`mesclado_em`) |
| Produto | `produtos` (+ `categorias`, `marcas`, `fornecedores`) | existe (2.278) | uuid | `organizacao_id` | `tipo` (aparelho, acessório, chip, serviço, peça); `publicar_online` |
| Variante | `variantes` (+ `variante_codigos_externos`) | existe (2.288) | uuid | `organizacao_id`, `produto_id` | `sku`, `codigo_barras` (217 de 227 acessórios com saldo sem código de barras) |
| Preço | `precos` | existe (2.286) | uuid | `variante_id`, `unidade_id` opcional, `canal` | vigência `inicio/fim`; cancelamento com motivo; histórico preservado |
| Custo | `custos`, `venda_itens_custos` | existe | uuid | — | custo na hora da venda copiado |
| Estoque | `estoque_movimentos` (livro), `estoque_saldos`, `estoque_reservas`, `entradas_estoque`, `estoque_cargas`, `inventarios` | existe | bigint / composta (org, unidade, variante) / uuid | `unidade_id` | livro imutável (triggers `livro_imutavel`, `so_insercao`); saldo por trigger; reserva com expiração (pg_cron a cada 5 min) |
| IMEI | `itens_serializados.imei`, `imei2`, `numero_serie` | existe (301) | uuid | `unidade_id` atual, `variante_id` | IMEI único por organização; `situacao` (em_estoque, reservado, vendido, em_transito, defeito…); `em_estoque` |
| ICCID | `itens_serializados.iccid` + `connect_chips_nogle` (espelho do estoque da Nogle) | existe (648 chips lidos) | uuid / composta | `unidade_id` / PDV da Nogle (`connect_pdvs`) | **dois cadastros do mesmo chip** (ver 01, §10) |
| Venda | `vendas` | existe (29) | uuid | `unidade_id`, `vendedor_id`, `caixa_id`, `cliente_id` | `chave_criacao`, `chave_conclusao` únicas por organização; `situacao` (rascunho, aguardando_aprovacao, concluida, cancelada) |
| Item de venda | `venda_itens` | existe (26) | uuid | `venda_id` | `chave`; `reserva_id`, `preco_id`, `os_id`, `loja_reserva_id`; o mesmo IMEI só uma vez |
| Pagamento | `venda_pagamentos` | existe (38) | uuid | `venda_id`, `terminal_id`, `caixa_pix_id`, `caixa_cartao_id`, `loja_pagamento_id` | `ordem` por venda; `situacao` (confirmado, estornado, estorno_pendente); NSU/comprovante obrigatório nos eletrônicos manuais |
| Caixa | `caixas`, `caixa_movimentos`, `caixa_saidas`, `caixa_pix`, `caixa_cartao` | existe (15 caixas, 4 abertos) | uuid / bigint | `unidade_id`, `operador_id` | um aberto por pessoa e loja; `chave_idempotencia` em cada movimento |
| Recebível | `contas_a_receber`, `venda_pagamentos.liquidado_em/valor_liquido`, `maquininha_depositos`, `prazos_de_repasse`, `privado.repasses_das_financeiras` | existe (1) | uuid | `unidade_id`, `pagamento_id` | a receber da financeira (PayJoy/Aiva) e da maquininha; repasse parcial (#111) |
| Contrato | `venda_anexos` (documento anexado), `assinaturas` (assinatura recorrente no cartão Asaas) | **parcial** | uuid | `venda_id` / `cliente_id` | **não há entidade "contrato" com cláusulas, versão e aceite**; só o arquivo anexado |
| Crédito | — | **planejada** (só PLAN-06 e D-013) | — | — | ver `13_PLANEJAMENTO_PRELIMINAR_ORA_CREDITO.md` |
| Parcela | `venda_pagamentos.parcelas` (número) | **parcial** | — | — | não há tabela de parcelas com vencimento por parcela; o recebível da financeira é um título só |
| Operação Ora Connect | `connect_operacoes` (+ `connect_eventos`, `connect_consultas`, `connect_acoes`, `connect_transferencias_chips`, `connect_conciliacao_*`, `connect_referencias`, `connect_habilitacoes`) | existe (6 operações) | uuid | `unidade_id`, `vendedor_id`, `venda_item_id`, `venda_chip_id`, `item_serializado_id` | `chave` única; **sem `cliente_id`** (só nome e documento mascarado) |
| Documento fiscal | `notas_pedidos`, `notas_eventos`, `notas_documentos`, `notas_cartas_de_correcao`, `fiscal_politicas`, `privado.notas_destinatarios` | existe (3 pedidos, nenhum emitido) | uuid | `unidade_id`, `venda_id`, `cliente_id`, `devolucao_id` | `chave_acesso` válida (44 dígitos) quando registrada; emissão externa registrada à mão |
| Meta | `metas` (versionada) | existe (2) | uuid | `unidade_id`, `vendedor_id`, `mes` | versão por (unidade, vendedor, mês, medida) |
| Comissão / bônus | `bonus_regras`, `bonus_fechamentos`, `bonus_fechamento_linhas`, `bonus_contestacoes` | existe (0 regras) | uuid | — | D-014: bônus mensal sem comissão por venda; faltam valores e faixas |
| Pedido online | `loja_pedidos`, `loja_reservas`, `loja_pagamentos`, `loja_devolucoes`, `privado.loja_*_contato` | existe (0 pedidos) | uuid | `unidade_id` (loja de retirada) | 2 reservas ativas por WhatsApp; 20/h por loja; expira em 24 h |
| Ordem de serviço | `ordens_servico`, `os_orcamentos`, `os_pecas`, `os_eventos`, `os_fotos` | existe (3) | uuid | `unidade_id`, `assistencia_id`, `cliente_id`, `venda_id` | cobrança uma vez (`venda_id`, `cobrada_em`) |
| Dispositivo gerenciado | — | **planejada** (só PLAN-07) | — | — | ver `14_PLANEJAMENTO_PRELIMINAR_ORA_MDM_APPLE.md` |

## 2. Diagrama (entidades existentes, núcleo)

```mermaid
erDiagram
  ORGANIZACOES ||--o{ EMPRESAS : tem
  EMPRESAS ||--o{ UNIDADES : tem
  UNIDADES ||--o| UNIDADES : "emissora / referencia_comercial"
  PERFIS_USUARIO ||--o{ VINCULOS : tem
  UNIDADES ||--o{ VINCULOS : "escopo loja"
  PAPEIS ||--o{ PAPEL_PERMISSOES : concede
  PERMISSOES ||--o{ PAPEL_PERMISSOES : ""
  PERFIS_USUARIO ||--o{ CONTEXTO_SESSAO : "loja do turno"
  PRODUTOS ||--o{ VARIANTES : tem
  VARIANTES ||--o{ PRECOS : "vigência"
  VARIANTES ||--o{ ITENS_SERIALIZADOS : "IMEI/ICCID"
  UNIDADES ||--o{ ESTOQUE_SALDOS : ""
  VARIANTES ||--o{ ESTOQUE_MOVIMENTOS : "livro"
  ESTOQUE_RESERVAS }o--|| VARIANTES : ""
  UNIDADES ||--o{ CAIXAS : ""
  CAIXAS ||--o{ CAIXA_MOVIMENTOS : "livro"
  UNIDADES ||--o{ VENDAS : ""
  CLIENTES ||--o{ VENDAS : "cliente_id (opcional)"
  VENDAS ||--o{ VENDA_ITENS : ""
  VENDA_ITENS }o--o| ITENS_SERIALIZADOS : "IMEI"
  VENDA_ITENS }o--o| ESTOQUE_RESERVAS : ""
  VENDA_ITENS }o--o| PRECOS : "preco_id"
  VENDAS ||--o{ VENDA_PAGAMENTOS : ""
  VENDA_PAGAMENTOS ||--o| CONTAS_A_RECEBER : "financiado"
  VENDA_PAGAMENTOS }o--o| CAIXA_PIX : ""
  VENDA_PAGAMENTOS }o--o| CAIXA_CARTAO : ""
  VENDAS ||--o{ NOTAS_PEDIDOS : ""
  VENDAS ||--o{ VENDA_DEVOLUCOES : ""
  VENDA_ITENS ||--o| CONNECT_OPERACOES : "venda_item_id (SALDO)"
  ITENS_SERIALIZADOS ||--o| CONNECT_OPERACOES : "chip"
  CLIENTES ||--o{ ORDENS_SERVICO : ""
  ORDENS_SERVICO ||--o| VENDA_ITENS : "os_id (cobrança)"
  LOJA_PEDIDOS ||--o{ LOJA_RESERVAS : ""
  LOJA_RESERVAS ||--o| ESTOQUE_RESERVAS : ""
  LOJA_PEDIDOS ||--o{ LOJA_PAGAMENTOS : ""
  LOJA_RESERVAS ||--o| VENDA_ITENS : "retirada no PDV"
  METAS }o--|| UNIDADES : ""
```

## 3. Relações completas e relações que faltam projetar

**Completas (com FK, regra no banco e teste):** organização→empresa→loja; usuário→vínculo→loja→sessão; produto→variante→preço; variante→IMEI→reserva→item de venda; venda→itens→pagamentos→caixa→recebível; venda→devolução→vale-troca; OS→cobrança na venda; pedido do site→reserva→venda no balcão; operação Connect→item de venda (forma SALDO).

**Incompletas ou ausentes (projetar antes do crédito/MDM):**
1. **Cliente nas operações do Connect e na reserva do site**: sem `cliente_id`; o vínculo é só por nome/documento mascarado. Impede histórico único do cliente (CRM, crédito, LGPD: acesso e exclusão do titular).
2. **Contrato**: não existe entidade; o "contrato" é um anexo. Crédito, locação, assinatura e MDM precisam de contrato versionado, partes, aceite e vigência.
3. **Parcela**: o financiamento guarda só o número de parcelas; não há cronograma, vencimento, juros, situação por parcela. Necessário para crédito próprio.
4. **Aparelho como ativo do cliente** (pós-venda): o IMEI vendido fica em `itens_serializados` com `situacao='vendido'`; não há "aparelho do cliente" com garantia, OS e (futuro) gerenciamento.
5. **Comissão por evento**: o requisito pede evento idempotente (AGENTS.md); hoje há metas calculadas e bônus mensal sem regra cadastrada.
6. **Emissão fiscal integrada**: `notas_pedidos` aguarda o emissor (Base ERP); não há tabela de retorno do emissor nem fila de envio.
7. **Pessoa jurídica cliente e empresa real**: `empresas` tem 1 linha sem CNPJ real; filiais com CNPJ pendente.

## 4. Unicidade e isolamento (amostra conferida no código das migrations)

- **Por organização (conferido nas migrations):** `vendas` unique `(organizacao_id, chave_criacao)` e `(organizacao_id, chave_conclusao)`; `itens_imei`/`itens_imei2` `(organizacao_id, imei|imei2)`; `variantes` `(organizacao_id, sku)` e `lower(sku)`, `codigo_barras` único quando presente; `produtos_chave_criacao`; `ordens_servico_imei_aberta` (uma OS aberta por IMEI); no Connect, `connect_uma_ativacao_por_chip (iccid)`, `connect_uma_recarga_em_curso (linha)`, `connect_uma_portabilidade_em_curso (linha_doadora)`, `connect_uma_operacao_por_uuid (uuid_externo)` e `por_evidencia`.
- **Por loja:** `caixas_um_aberto (unidade_id, operador_id) where situacao='aberto'`; saldo por (unidade, variante).
- **Isolamento:** toda política de RLS filtra por `organizacao_id` do vínculo ativo e, quando o papel é de loja, por `unidade_id` do escopo; as funções conferem `tem_permissao(codigo, unidade)`.
- **Números:** 400 FKs e 144 UNIQUE no esquema `public` (contagem do banco).
