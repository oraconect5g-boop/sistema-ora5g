# Emissão de nota fiscal pela Asaas — desenho (15/12/2026)

**Situação:** só desenho, nada implementado. Pedido do proprietário (tarefa 2f da revisão de 14/12): listar o que falta
para emitir nota pela Asaas, com os endpoints, o tipo de nota e o que o banco já tem. A implementação espera o sim dele.

## 1. O que o sistema tem hoje

1. **A fila fiscal é por venda de produto** (migration `20261109123757_fila_fiscal`).
   - `notas_pedidos` tem um pedido por venda concluída (`venda_id` obrigatório).
   - A nota só fica `emitida` com a chave de acesso de 44 dígitos. A chave é conferida pelo dígito
     (`privado.chave_de_acesso_valida`) e pelo CNPJ da loja, e a trava `emitida_tem_chave` garante isso. O protocolo
     tem 15 dígitos.
   - `origem_emissao` aceita `manual_portal` ou `emissor`. O `emissor` está previsto, mas ainda sem código.
   - Completam a fila: `notas_eventos` (só inserção), os destinatários guardados até a emissão, `notas_documentos` e o
     bucket privado `notas` (PDF e XML com sha256), o cancelamento, a correção da chave, a carta de correção, a
     conciliação e as vendas sem pedido.
   - Funções: `notas_solicitar`, `notas_decidir`, `notas_dados_para_emitir`, `notas_registrar_emissao`, `notas_cancelar`,
     `notas_registrar_cancelamento`, `notas_corrigir`, `notas_corrigir_chave`, `notas_registrar_carta_de_correcao`,
     `notas_anexar_documento`, `notas_conferir_divergencia`, `notas_conciliacao`, `notas_vendas_sem_pedido`,
     `nota_confirmar_destinatario`, `nota_no_nome_completar`, `nota_enviar_whatsapp` e `fiscal_definir_politica`.
2. **As telas:**
   - `/notas`: a fila da loja e o registro da emissão feita fora, pela chave;
   - `/notas/[id]/emitir`: os dados para digitar no emissor (grava auditoria ao abrir);
   - `/notas/[id]/documentos` e `/notas/conciliacao`.
3. **O domínio:** `packages/dominio/src/fiscal.ts` conhece os modelos 55, 65 e 62, sem NFS-e. O contrato
   `EmissorFiscal` está bloqueado e foi desenhado para chave de acesso e protocolo. O ADR-006 já deixava de fora a
   "NFS-e da assistência (sem chave de 44 dígitos)".
4. **A Asaas no sistema:**
   - O `ClienteAsaas` (`apps/worker/src/pagamentos/asaas.ts`) faz link, pagamento, estorno, Pix QR e assinatura.
   - O aviso registrado na Asaas tem só eventos `PAYMENT_*`. Ele chega em `api/pagamentos/asaas`, e `avisoDaAsaas` lê só
     o `payment`: hoje um `INVOICE_*` seria guardado e descartado sem aviso.
   - Não há código de nota nem de cliente da Asaas (`/v3/customers`).
   - O worker dos pagamentos não está agendado no servidor.
5. **A OS entregue vira venda com item `servico`.** Essa venda é a origem natural da NFS-e e hoje aparece em
   `notas_vendas_sem_pedido`.
6. **Na branch do KPA** (fora da main): a FISC-006 (falha, contingência e `notas_reprocessar`), ainda presa à chave de 44
   dígitos. Ela tem três problemas que precisam de correção antes de entrar:
   - refaz a lista de tipos de `notas_eventos` sem `ajustada_por_devolucao` e `carta_de_correcao`;
   - dá `nota.reprocessar` ao gerente, contra a regra de 28/11;
   - em `lib/notas/regras.ts`, repete a chave `dados` no mesmo objeto.

## 2. O que a API da Asaas oferece

Lido em 14/12/2026 nas páginas públicas: [notas fiscais](https://docs.asaas.com/docs/notas-fiscais),
[emitindo notas de serviço](https://docs.asaas.com/docs/emitindo-notas-fiscais-de-servico),
[agendar](https://docs.asaas.com/reference/agendar-nota-fiscal),
[emitir](https://docs.asaas.com/reference/emitir-uma-nota-fiscal),
[informações fiscais](https://docs.asaas.com/reference/criar-e-atualizar-informacoes-fiscais),
[webhook](https://docs.asaas.com/docs/webhook-para-notas-fiscais),
[nota na assinatura](https://docs.asaas.com/docs/emitir-notas-fiscais-automaticamente-para-assinaturas),
[Portal Nacional](https://docs.asaas.com/changelog/nfs-e-migra%C3%A7%C3%A3o-obrigat%C3%B3ria-do-simples-nacional-para-o-portal-nacional-em-01112026),
[Reforma Tributária](https://docs.asaas.com/docs/adequando-sua-integra%C3%A7%C3%A3o-%C3%A0-reforma-tribut%C3%A1ria) e a
[página comercial](https://asaas.com/nota-fiscal).

| Para quê | Chamada |
|---|---|
| Ler as exigências do município | `GET /v3/fiscalInfo/municipalOptions` |
| Gravar as informações fiscais da conta (multipart; o e-mail é obrigatório) | `POST /v3/fiscalInfo` |
| Listar os serviços municipais | `GET /v3/fiscalInfo/services` |
| Agendar a nota (cria) | `POST /v3/invoices` |
| Emitir antes da data agendada | `POST /v3/invoices/{id}/authorize` |
| Consultar uma nota ou listar (inclui o filtro `externalReference`) | `GET /v3/invoices/{id}` e `GET /v3/invoices` |
| Corrigir uma nota agendada ou com erro | `PUT /v3/invoices/{id}` |
| Cancelar (depende do `supportsCancellation` do município) | `POST /v3/invoices/{id}/cancel` |
| A nota automática das assinaturas | `POST`/`PUT /v3/subscriptions/{id}/invoiceSettings` e `GET /v3/subscriptions/{id}/invoices` |

- **Origem da nota:** pelo menos um entre `payment` (uma cobrança), `installment` (um parcelamento) e `customer` (nota
  avulsa).
  - A nota avulsa pede um cliente da Asaas, que é preciso achar ou criar (`/v3/customers`, a ler na documentação antes).
  - O `externalReference` leva o id da nota no nosso sistema.
- **Campos obrigatórios:** a descrição, o valor, as deduções, a data de emissão, o serviço municipal e os impostos
  (`taxes`: retenção de ISS, ISS, PIS, COFINS, CSLL, INSS e IR).
- **Estados:** `SCHEDULED`, `AUTHORIZED`, `PROCESSING_CANCELLATION`, `CANCELED`, `CANCELLATION_DENIED` e `ERROR`.
- **Eventos do aviso:** `INVOICE_CREATED`, `_UPDATED`, `_SYNCHRONIZED`, `_AUTHORIZED`, `_PROCESSING_CANCELLATION`,
  `_CANCELED`, `_CANCELLATION_DENIED` e `_ERROR`.
  - Agendar não é emitir: a nota só conta como emitida com `AUTHORIZED`, que traz número, código de verificação, PDF e
    XML.
  - O aviso pode chegar repetido.
- **Tipo de nota:** a API trata **só de NFS-e** (nota de serviço).
  - A página comercial diz que a NF-e de produto sai pela integração com o ERP "Base by Asaas". Se a Base tem API, está a
    confirmar.
  - A NFC-e não aparece em nenhuma página.
- **Antes de emitir:**
  - pessoa jurídica com inscrição municipal;
  - a prefeitura habilitada para emitir por webservice, com a autenticação que ela pede (usuário e senha, certificado ou
    token);
  - as informações fiscais configuradas.
  - **Simples Nacional:** a ME e a EPP do Simples emitem pelo Portal Nacional desde 01/11/2026. Sem lista de serviços,
    usam o `municipalServiceCode` e o certificado A1 e-CNPJ, ou o CNPJ e a senha do Portal.
  - **Sandbox:** dá para agendar, mas a emissão depende do município de teste.
- **Reforma Tributária:** obrigatória para a NFS-e em geral desde 01/10/2026, com casos específicos desde 01/12/2026 e
  IBS/CBS no Simples a partir de 01/01/2027.
  - Campos novos em `taxes`: `nbsCode`, `taxSituationCode`, `taxClassificationCode` e `operationIndicatorCode`.
  - O guia e o schema divergem sobre onde vai o `federalServiceTaxCode`; confirmar no sandbox.
- **Custo:** R$ 0,49 por NFS-e, sem mensalidade (página comercial; o contrato da conta prevalece).

## 3. O que isso quer dizer para a Ora

1. **Produto (aparelho, acessório e chip, NF-e ou NFC-e):** a API da Asaas não emite.
   - A fila de hoje continua com a emissão fora do sistema e o registro na `/notas`.
   - Pela regra de 28/11, a Asaas só entra na NF-e 55 com prova, e as páginas lidas não dão essa prova.
2. **Serviço com ISS (o conserto da assistência técnica):** cabe na NFS-e da Asaas, a partir da venda que a OS entregue
   gera.
3. **Plano da Ora Connect (assinatura, Pix automático):** antes de ligar a nota automática da assinatura, o proprietário
   precisa confirmar quem emite o documento fiscal do plano (a Ora ou a operadora) e qual documento é. Serviço de
   comunicação pode não ser ISS e, nesse caso, a NFS-e não serve.
4. **Venda com produto e serviço juntos:** vira dois documentos, um fora do sistema e a NFS-e pela Asaas.
5. **Uma conta Asaas é um CNPJ:** com a conta da matriz, todas as lojas emitem pela matriz.

## 4. Desenho proposto (para depois do sim)

O desenho reaproveita o que existe e não mexe na fila de produto: a chave de 44 dígitos, a trava e o protocolo não
servem à NFS-e.

1. **Banco** (uma migration nova com versão depois das que já estão no ramo, com a reversão de mesmo nome):
   - Tabela `notas_servico`: organização, unidade, `venda_id` (a venda da OS) e `os_id`, cliente, descrição, valor em
     centavos, serviço municipal, data de emissão e situação.
     - As situações são `pedida`, `aprovada`, `agendada`, `autorizada`, `erro`, `cancelando`, `cancelada` e
       `cancelamento_negado`.
     - Guarda também o id da nota na Asaas (único), o número, o código de verificação, o erro e quem aprovou e quando.
   - Tabela `notas_servico_eventos`: o id do evento da Asaas é único, e isso garante a idempotência.
   - RLS por organização e unidade. As escritas passam só por funções `security definer`, que pedir, aprovar (só o
     dono, pela regra de 28/11), entregar ao worker o que agendar, registrar o agendamento, aplicar a releitura e
     cancelar, com o motivo na auditoria.
   - Recriar `notas_vendas_sem_pedido` e `notas_conciliacao` para contarem a NFS-e: sem isso, a venda da OS continua
     "sem nota".
2. **Worker:** métodos novos no `ClienteAsaas` que já existe, sem um cliente HTTP novo, rodando no
   `executar-pagamentos`.
   - O agendamento usa `POST /v3/invoices` com o `externalReference` igual ao id da `notas_servico`.
   - Antes de criar de novo uma nota que ficou sem resposta, o worker procura pelo nosso id, como as assinaturas já
     fazem.
   - O log fica só com contagens.
3. **Aviso:** o aviso não confirma (ADR-025, item 4).
   - A rota só guarda o evento pelo id. O worker relê `GET /v3/invoices/{id}`, e só `AUTHORIZED` na releitura marca a
     nota como `autorizada`.
   - `avisoDaAsaas` passa a ler `invoice`.
   - O aviso já registrado com `PAYMENT_*` ganha os eventos `INVOICE_*`, ou se registra um segundo.
4. **Telas:**
   - A `/notas` ganha a guia "Serviço": a lista, o pedido a partir da OS, a aprovação do dono e o PDF depois de
     autorizada.
   - O site não tem a chave da Asaas (ADR-002, §2.5). Por isso o worker lê `/v3/fiscalInfo` e
     `/v3/fiscalInfo/municipalOptions` e grava um resumo sem segredo, que o cartão da Asaas na central mostra.
5. **Configuração na Asaas:** o proprietário faz no painel da Asaas as informações fiscais, o serviço municipal e a
   autenticação da prefeitura.
6. **Testes:**
   - de unidade: a montagem do pedido e a leitura do evento;
   - do banco (PGlite): só o dono aprova, o evento repetido não muda nada e não se emite sem aprovação;
   - de tela a 360 px: a guia "Serviço" com dados de mentira.
   - No sandbox, só o agendamento.

## 5. O que falta, em ordem

1. As decisões do proprietário (seção 7).
2. A conta Asaas da empresa com as informações fiscais, a inscrição municipal, a prefeitura habilitada e a autenticação
   dela.
3. Os códigos de cada serviço: NBS e o código de tributação nacional.
4. Agendar o worker dos pagamentos no servidor, que hoje não roda. Toda função da Asaas depende dele, e isso pede o sim do
   proprietário.
5. O código: a migration com reversão, o worker, o aviso, a guia da `/notas` e os testes. Tamanho grande.
6. O sim do proprietário para aplicar a migration e publicar, e uma prova no sandbox antes da primeira nota de verdade.

## 6. O que não fazer

- Emitir nota de verdade em teste.
- Dar a nota por emitida pelo aviso, sem a releitura.
- Prometer NF-e de produto pela Asaas.
- Esquecer a LGPD: o CPF e o endereço do cliente vão para a Asaas.
- Contar com o cancelamento em toda cidade: ele depende da prefeitura.

## 7. Perguntas ao proprietário

1. O que vai pela NFS-e da Asaas: só o conserto da OS, ou mais algum serviço?
2. O plano (assinatura, Pix automático): a Ora emite algum documento? Qual, e quem emite?
3. Aparelho, acessório e chip continuam emitidos fora e registrados na `/notas`, ou se contrata outro emissor de NF-e e
   NFC-e?
4. Venda com produto e serviço juntos: duas notas?
5. Quem aprova a NFS-e: só o dono, como na regra de 28/11?
6. Tudo pela matriz? E o ISS do conserto feito numa loja de outro município?
7. Qual o regime da empresa e qual a autenticação na prefeitura ou no Portal Nacional?
8. Cliente sem CPF ou CNPJ na OS: pedir sempre? (A Asaas pede um cliente na nota avulsa.)
9. Emitir na entrega ou no pagamento da OS, ou agendar?
10. Agendar o worker dos pagamentos no servidor?
