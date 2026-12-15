# Emissão de nota fiscal pela Asaas — desenho (15/12/2026)

**Situação:** só desenho, nada implementado. Pedido do proprietário (tarefa 2f da revisão de 14/12): listar o que falta
para emitir nota pela Asaas, com os endpoints, o tipo de nota e o que o banco já tem. A implementação espera o sim dele.

## 1. O que o sistema tem hoje

- **A fila fiscal** (migration `20261109123757_fila_fiscal`), feita para a venda de produto:
  - `notas_pedidos`: um pedido de nota por venda concluída (`venda_id` obrigatório). Situações: `aguardando_aprovacao`,
    `correcao_solicitada`, `aprovada`, `emitida`, `cancelada`.
  - `notas_eventos` guarda o histórico; `notas_documentos`, o PDF e o XML anexados (com sha256);
    `notas_cartas_de_correcao` e `notas_divergencias_conferidas` completam a fila.
- **A emissão acontece fora do sistema** (portal ou emissor da loja). A tela `/notas` só registra o resultado com
  `notas_registrar_emissao(pedido, chave_acesso, observacao)`:
  - a chave passa por `privado.chave_de_acesso_valida`, que confere a chave da NF-e/NFC-e;
  - `origem_emissao` aceita `manual_portal` ou `emissor`. O `emissor` já está previsto para um emissor automático, ainda
    sem código.
- **As outras funções:** `notas_solicitar`, `notas_decidir`, `notas_dados_para_emitir`, `notas_registrar_cancelamento`,
  `notas_registrar_carta_de_correcao`, `notas_anexar_documento`, `notas_conciliacao` e `notas_vendas_sem_pedido`.
- **A Asaas no sistema:** já faz cobrança Pix e cartão (`apps/worker/src/pagamentos`), assinatura no cartão
  (`assinaturas.ts`, PAY-015c) e estorno (`apps/worker/src/devolucao`), e recebe o aviso dos pagamentos em
  `apps/plataforma/src/app/api/pagamentos/asaas/route.ts`. Não há nenhum código de nota fiscal.

## 2. O que a API da Asaas oferece

Lido em 14/12/2026 nas páginas públicas: [notas fiscais](https://docs.asaas.com/docs/notas-fiscais),
[emitindo notas de serviço](https://docs.asaas.com/docs/emitindo-notas-fiscais-de-servico),
[agendar](https://docs.asaas.com/reference/agendar-nota-fiscal),
[emitir](https://docs.asaas.com/reference/emitir-uma-nota-fiscal),
[webhook](https://docs.asaas.com/docs/webhook-para-notas-fiscais),
[Reforma Tributária](https://docs.asaas.com/docs/adequando-sua-integra%C3%A7%C3%A3o-%C3%A0-reforma-tribut%C3%A1ria) e a
[página comercial](https://asaas.com/nota-fiscal).

| Para quê | Chamada |
|---|---|
| Ler as exigências do município | `GET /v3/fiscalInfo/municipalOptions` |
| Gravar as informações fiscais da conta | `POST /v3/fiscalInfo` |
| Listar os serviços municipais | `GET /v3/fiscalInfo/services` |
| Agendar a nota (cria) | `POST /v3/invoices` |
| Emitir antes da data agendada | `POST /v3/invoices/{id}/authorize` |
| Consultar uma nota ou listar (inclui o filtro `externalReference`) | `GET /v3/invoices/{id}` e `GET /v3/invoices` |
| Corrigir uma nota agendada ou com erro | `PUT /v3/invoices/{id}` |
| Cancelar | `POST /v3/invoices/{id}/cancel` |
| Emitir automaticamente nas assinaturas | `POST /v3/subscriptions/{id}/invoiceSettings` |

- **Origem da nota:** pelo menos um entre `payment` (uma cobrança), `installment` (um parcelamento) e `customer` (nota
  avulsa). O `externalReference` leva o id da nota no nosso sistema.
- **Campos obrigatórios:** a descrição, o valor, as deduções, a data de emissão, o serviço municipal e os impostos
  (`taxes`: retenção de ISS, ISS, PIS, COFINS, CSLL, INSS e IR).
- **Estados:** `SCHEDULED`, `AUTHORIZED`, `PROCESSING_CANCELLATION`, `CANCELED`, `CANCELLATION_DENIED` e `ERROR`.
- **Eventos do aviso (webhook):** `INVOICE_CREATED`, `INVOICE_UPDATED`, `INVOICE_SYNCHRONIZED`, `INVOICE_AUTHORIZED`,
  `INVOICE_PROCESSING_CANCELLATION`, `INVOICE_CANCELED`, `INVOICE_CANCELLATION_DENIED` e `INVOICE_ERROR`.
  - Agendar não é emitir: a nota só conta como emitida com `INVOICE_AUTHORIZED`, que traz número, código de
    verificação, PDF e XML.
  - O aviso pode chegar repetido, então a idempotência vai pelo id do evento.
- **Tipo de nota:** a API trata **só de NFS-e** (nota de serviço). A página comercial diz que a NF-e de produto sai pela
  integração com o ERP "Base by Asaas". Nas páginas lidas não há API de NF-e (modelo 55) nem de NFC-e (modelo 65).
- **Antes de emitir:** pessoa jurídica, inscrição municipal, a prefeitura habilitada para emitir por webservice, a
  autenticação que a prefeitura pede (usuário e senha, certificado ou token) e as informações fiscais configuradas. No
  sandbox dá para agendar, mas a emissão depende do município de teste.
- **Reforma Tributária:** obrigatória para a NFS-e em geral desde 01/10/2026, com casos específicos desde 01/12/2026 e
  IBS/CBS no Simples a partir de 01/01/2027.
  - Campos novos em `taxes`: `nbsCode`, `taxSituationCode`, `taxClassificationCode` e `operationIndicatorCode`.
  - O guia e o schema divergem sobre onde vai o `federalServiceTaxCode`; confirmar no sandbox.
- **Custo:** R$ 0,49 por NFS-e, sem mensalidade (página comercial; o contrato da conta prevalece).

## 3. O que isso quer dizer para a Ora

1. **Produto (aparelho e acessório, NF-e ou NFC-e):** a API da Asaas não emite. A fila de hoje (por venda) continua com
   a emissão fora do sistema e o registro na `/notas`. Para automatizar o produto falta outro emissor, ou a Base by
   Asaas se ela tiver API. A escolha é do proprietário.
2. **Serviço com ISS (o conserto da assistência técnica):** cabe na NFS-e da Asaas.
3. **Plano da Ora Connect (assinatura, Pix automático):** antes de ligar a nota automática da assinatura, o proprietário
   precisa confirmar quem emite o documento fiscal do plano (a Ora ou a operadora) e qual documento é. Serviço de
   comunicação pode não ser ISS e, nesse caso, a NFS-e não serve.

## 4. Desenho proposto (para depois do sim)

O desenho reaproveita o que existe e não mexe na fila de produto.

1. **Banco** (uma migration nova, com reversão):
   - Tabela `notas_servico`: organização, unidade, origem (`os`, `assinatura` ou `avulsa`) com a referência dela,
     cliente, descrição, valor em centavos, serviço municipal, data de emissão e situação. As situações são `pedida`,
     `aprovada`, `agendada`, `autorizada`, `erro`, `cancelando`, `cancelada` e `cancelamento_negado`. Guarda também o
     id da nota na Asaas (único), o número, o código de verificação, o erro e quem aprovou e quando.
   - Tabela `notas_servico_eventos`: o id do evento da Asaas é único, e isso garante a idempotência.
   - RLS por organização e unidade, como as outras tabelas fiscais. As escritas passam só por funções
     `security definer`, que pedir, aprovar (só o dono, pela regra de 28/11), entregar ao worker o que agendar,
     registrar o agendamento, aplicar o evento e cancelar, com o motivo na auditoria.
2. **Worker** (`apps/worker/src/notas/asaas.ts`): agenda com `POST /v3/invoices`, com o `externalReference` igual ao
   id da `notas_servico`.
   - Antes de criar de novo uma nota que ficou sem resposta, procura pelo nosso id (`GET /v3/invoices?externalReference=`),
     o mesmo cuidado que as assinaturas já têm.
   - O log fica só com contagens. Ele usa a mesma chave da Asaas da central de integrações, e o ambiente sai do começo
     da chave.
3. **Aviso:** o registro do webhook (`executar-pagamentos.ts`) passa a pedir também os eventos `INVOICE_*`.
   - A rota `api/pagamentos/asaas` grava o evento e muda a situação.
   - A nota só fica emitida com `INVOICE_AUTHORIZED`.
4. **Telas:**
   - A `/notas` ganha a guia "Serviço": a lista, o pedido a partir da OS ou da assinatura, a aprovação do dono e o PDF
     depois de autorizada.
   - O cartão da Asaas na central de integrações mostra se a nota de serviço está configurada, lendo a configuração
     fiscal da conta, sem segredo.
5. **Configuração na Asaas:** o proprietário faz no painel da Asaas as informações fiscais, o serviço municipal e a
   autenticação da prefeitura. O sistema só lê.
6. **Testes:**
   - de unidade: a montagem do pedido e a leitura do evento;
   - do banco (PGlite): só o dono aprova, o evento repetido não muda nada e não se emite sem aprovação;
   - de navegador: a guia "Serviço" com dados de mentira.
   - No sandbox, só o agendamento.

## 5. O que falta, em ordem

1. O proprietário decide o que vai pela Asaas (a OS da assistência? o plano?) e confirma o documento de cada um.
2. A conta Asaas da empresa com as informações fiscais, a inscrição municipal, a prefeitura habilitada e a autenticação
   dela. Também falta confirmar onde o ISS é devido quando o conserto é feito numa loja de outro município.
3. Os códigos da Reforma Tributária para cada serviço (NBS, classificação e situação tributária).
4. O código: a migration com reversão, o worker, o aviso, a guia da `/notas` e os testes. Tamanho médio a grande.
5. O sim do proprietário para aplicar a migration e publicar, e uma prova no sandbox antes da primeira nota de verdade.
