# 06 — Integrações externas e políticas de adaptação

**REGRA UNIVERSAL:** nenhuma API externa é parte do modelo de domínio da Ora. Cada serviço tem interface/adapter, mapeamento, credencial protegida, estados, timeouts, retry controlado, idempotência, logs sem dados sensíveis, testes com mocks, testes de contrato, permissões e observabilidade. Não implementar chamadas fictícias como reais.

## Registro de fornecedores e validação
| Integração | Para quê | Status de conhecimento | Estratégia de v1 / dependências |
|---|---|---|---|
| Rein Sistemas | Produtos/preços legados | **Decisão de uso somente por arquivos**, não runtime | CSV/XLSX, staging, validação, dry-run, import auditado. NÃO criar cliente de API Rein. |
| Nogle (`https://docs.nogle.tech/`) | Ora Connect: chips, linha, plano, ativação/recarga e contratos | Documentação indicada; **endpoints exatos, auth, scopes, webhooks não estabelecidos neste pacote** | Inventário Swagger/OpenAPI/contratos com acesso autorizado; adapters tipados; mocks; homologação. |
| PicPay maquininha | Recebimentos POS no balcão | Uso frequente confirmado; **disponibilidade de API POS não estabelecida** | Registros de método/terminal/NSU/comprovantes conforme disponível, conciliação manual/arquivo primeiro; API somente após convênio/contrato. |
| Pix/checkout online | Cobrança e confirmação | Asaas escolhida em 24/11 (ADR-025); a PicPay entra em 03/12 como a outra forma de pagar o pedido do site (ADR-030) | Adapter; webhook e consulta com dedupe, antifraude e segurança; sem cartão bruto no banco. |
| PicPay online (Pix da API de e-commerce) | O Pix do pedido do site, com o QR Code e o copia e cola na página do pedido | Documentação oficial lida em 03/12/2026; código testado com fixtures; **desligada até o contrato do e-commerce e as quatro variáveis** (`PICPAY_AMBIENTE`, `PICPAY_CLIENT_ID`, `PICPAY_CLIENT_SECRET`, `PICPAY_WEBHOOK_SECRET`) | Worker com as credenciais (o site não guarda segredo); o aviso entra por `/api/pagamentos/picpay`, que só confere a forma e repassa ao banco (o token pela impressão digital); só a consulta confirma; o incerto vai para a conciliação; o estorno, só o Dono pede; o financeiro mostra a Asaas e a PicPay à parte. A maquininha PicPay do balcão continua manual. |
| Asaas: o estorno da desistência pelo site | Devolver o pagamento pelo site quando o cliente desiste do pedido (art. 49 do CDC; ADR-032) | Documentação oficial lida em 04/12/2026 (`https://docs.asaas.com/reference/estornar-cobranca`: `POST /v3/payments/{id}/refund`, com o valor e a descrição); código testado com fixtures; **desligado até `ASAAS_API_KEY`** (a mesma do pagamento pelo site; o ambiente sai do começo da chave desde 14/12/2026) e fora do crontab | O worker `executar-devolucoes.ts` consulta a cobrança antes de pedir (o que já foi estornado não sai de novo), envia uma vez e confere pela consulta. Sem resposta, o estorno fica incerto, vai para a conciliação, e só o Dono pede de novo. A PicPay usa o estorno dela (ADR-030), sem fila nova. |
| PayJoy | Financiamento de aparelhos | Uso presencial confirmado; API/integração digital não confirmadas | Fluxo manual assistido compatível com operação atual; validar acesso digital, elegibilidade e termos antes de automatizar. |
| Fiscal (NF-e/NFC-e/NFS-e/NFCom) | Documentos por natureza fiscal | Obrigação existe mas detalhe depende de contador, UF, CNPJ e operação | Contratar/validar provedor; matriz fiscal homologada; estados, idempotência e contingência. |
| WhatsApp Business Platform | Atendimento e vendas | Canal desejado; conta, número, templates e escopos não confirmados | API oficial autorizada, inbox multivendedor e política Meta; nada de spam. |
| Meta Marketing API / Ads | Métricas e atribuição | Requisito explícito; contas/scopes não conectados aqui | OAuth e acesso homologado; relatório e atribuição com consentimento e limites. |
| Mercado Livre | Marketplace | Canal planejado; endpoints e acesso devem ser confirmados na fase | Adapter de produtos, estoque, pedidos, logística, taxas, reembolsos. |
| Shopee | Marketplace | Canal planejado; contratos e escopos a homologar | Adapter separado; sem depender do formato Mercado Livre. |
| TikTok Shop | Marketplace | Canal planejado; elegibilidade/regra Brasil e APIs a validar | Adapter separado, produtos/pedidos/envio/cancelamento e custos. |
| E-commerce Ora | Site nacional | Planejado, plataforma não implementada | Pode compartilhar aplicação e backend; checkout, frete, estoque, fiscal e LGPD. |
| IA pela API da Claude (Anthropic) | Sugestão no atendimento, qualificação, resumo verificável, recomendações de campanha e meta | Referência oficial lida em 04/12/2026 (skill `claude-api`, SDK `@anthropic-ai/sdk` 1.17.0); código testado com fixtures; **desligada até a chave** (`ANTHROPIC_API_KEY`) (ADR-031) | Worker com a chave do cofre (o site não a recebe); a IA só sugere (sem ferramentas); máscara de dado pessoal antes de guardar e de mandar; orçamento do mês com reserva do pior caso; textos apagados depois dos dias de guarda; casos de ataque no CI e, de verdade, a pedido do Dono. |

## Nogle — contrato a obter antes de codificar

> **Atualização 07/11/2026:** endpoints, autenticação e formatos de resposta estão em `docs/integracoes/NOGLE_API_REFERENCIA.md` (62 funções, lidas da documentação oficial). Continuam em aberto: tipo de chave (P9), sandbox, idempotência, webhooks e limites.
1. Autenticação: método, scopes, ambientes, rotação e expiração de token, concessão de cliente/operadora.
2. Catálogo: planos e produtos realmente acessíveis à conta Ora.
3. Dados de cliente/contrato, limites de CPF e retenção, consentimentos e documentação.
4. Ativação SIM/ICCID/MSISDN/eSIM, retorno, consulta, rollback e idempotência quando suportados.
5. Recarga, confirmação, tarifa/comissão, cancelamento/reversão e conciliação.
6. Portabilidade/linha/planos/status, se realmente oferecidos e licenciados.
7. Webhooks vs polling, rate limits, paginação, sandbox, códigos de erro e tempos.
8. Protocolos de reprocessamento: consulta antes de reenviar comando após timeout.
9. Testes de contrato e mapeamento schema da Ora ↔ schema Nogle.
10. Referências: documentação oficial **https://docs.nogle.tech/**. As pesquisas históricas indicam limitação para extrair endpoints; **não presumir nomes de rotas**, ainda que produto Nogle divulgue recursos amplos.

**Nunca incluir segredos neste pacote ou em tickets.** Configurar secrets via ambiente seguro e autorização do proprietário; logar apenas ID de correlação, estados, hash/mascara de identificadores quando necessário.

## PicPay POS e conciliação
- Capturar no PDV: método `cash`, `pix_direct`, `pix_pos`, `debit_pos`, `credit_pos`, `financing`, `boleto`, `online` etc.; provedor PicPay (se aplicável), terminal, parcela, referência/NSU/TID quando comprovante trouxer, data, valor, status e taxa estimada/efetiva.
- Não assumir que Pix na maquininha e Pix via API e-commerce são a mesma integração.
- **Regra de 03/12/2026 (ADR-030): a PicPay online, além da maquininha.** O pedido do site pode ser pago pelo Pix da API de e-commerce da PicPay, ao lado da Asaas e sem misturar as duas: um pedido tem um pagamento só, de um provedor só. A PicPay só aparece no carrinho e no pedido quando está ligada (as quatro variáveis no worker e a resposta dela nos últimos 5 minutos); no caixa ela não aparece (a documentação de e-commerce não tem o QR de balcão: a maquininha segue com o registro manual do comprovante). O aviso nunca confirma: o worker consulta a PicPay. Pagamento incerto (o estorno sem resposta, a situação que não se conhece, o valor que não fecha) vai para a conciliação; a nova tentativa do estorno é só do Dono, com a senha recente. O recebido pelo site aparece no financeiro com cada provedor à parte.
- Primeiro: confirmação e conciliação conforme processos/extratos realmente disponíveis, sem marcar como conciliado por simples cadastro manual.
- Depois: automatizar quando uma API contratual específica e acesso à conta forem comprovados e testados.
- Tratar estornos, chargebacks, antecipações, taxas e data de liquidação.

## Desistência do pedido pago pelo site (ADR-032)
- **Regra de 04/12/2026 (ADR-032): o direito de arrependimento do pedido do site.** Quem pagou o pedido pelo site (Asaas ou PicPay) pode desistir em até 7 dias corridos da retirada, pela página do pedido, sem dar motivo. A regra vem do art. 49 do CDC e do art. 5º do Decreto 7.962/2013, lidos na fonte oficial em 04/12/2026. O pedido pago no balcão segue a política da loja (D-026).
- A loja confere a unidade antes de ela voltar ao estoque, e o gerente aprova o reembolso integral. O estorno sai pelo provedor que recebeu: a Asaas pela fila do worker da devolução (`POST /v3/payments/{id}/refund`); a PicPay pelo estorno que já existe (ADR-030).
- O estorno só é marcado quando a consulta ao provedor confirma. O incerto vai para a conciliação, e só o Dono pede de novo.

## Marketplaces
- ID externo NUNCA substitui ID interno; idempotência `(canal, conta, pedido_externo, evento)`.
- Reservar estoque físico, unificar SKU por variante, evitar venda simultânea do mesmo IMEI em PDV e online.
- Suportar anúncios, status de pedido, separação, frete, logística, cancelamento, devolução, fee e repasse; capacidades específicas dependem do canal.
- Integração por adapter, com filas de retry, limites de API, alarmes e reconciliação diária por divergência.
- Receita líquida por canal deve considerar taxas de marketplace e despesas por pedido; não confundir com pedido bruto.

## WhatsApp e Meta Ads
- Plataforma oficial com conta/números autorizados; templates/consentimento/janela de atendimento segundo política Meta vigente.
- Atendimento multiagente por loja, filas/atribuição e histórico acessível ao CRM conforme permissão.
- Origem orgânica/paga, UTMs, campanha/conjunto/anúncio, lead e venda quando possível; dedupe e transparência das limitações de atribuição.
- Métricas: investimento, alcance, impressões, CTR, CPC, CPM, CPL, CPA, conversões e ROAS **quando dados e fórmula permitirem**. Não tratar atribuição estimada como certeza.
- IA supervisionada: respostas sugeridas, qualificação, agendamento e roteamento; nunca enviar dados de cartão, negociar crédito/fiscal ou aprovar desconto autonomamente.

## IA pela API da Claude (ADR-031)
- **Contrato:** `POST /v1/messages` da Anthropic pelo SDK oficial em TypeScript, só no worker (`npm run ia`); modelos Claude Opus 5.5 (padrão), Sonnet 5.5 e Haiku 5.5, com esforço por função; JSON pelo formato pedido; nada de ferramentas.
- **Caminho:** o site pede por uma função do banco (permissão `ia.*`, função ligada, worker visto há pouco, orçamento) → o worker reserva o custo máximo, chama, registra o custo e conclui → a tela acompanha. A pessoa revisa, edita e envia; "Passar para uma pessoa" descarta a sugestão.
- **Dados:** o texto do cliente vai mascarado (CPF, CNPJ, telefone, e-mail, CEP, endereço e números longos); a análise leva só agregados; os textos são apagados depois dos dias de guarda (30 por padrão), e o registro das chamadas guarda só modelo, tokens e custo.
- **Custo:** orçamento do mês em dólar definido pelo Dono (sem ele, nada sai); aviso no sino a 80%; a 100% o banco recusa. O custo na tela é a estimativa pela tabela de preços; a conta é a do Claude Console.
- **Para ligar:** a chave do Claude Console (Settings → API keys, com crédito e os termos comerciais aceitos) colada em Integrações; o orçamento e as funções em `/ia`; o agendamento do worker com o sim do proprietário.

## Fiscal
A documentação fiscal brasileira muda. Não fixar por suposição o modelo de documento para recarga/chip/serviço de telecom. Validar responsabilidade da Ora vs operadora/Nogle, modalidade, CNPJ, operação e UF com contador/provedor e normas atuais. Emissão obrigatória não pode ficar bloqueada por aprovação interna não conformante.

## Checklist de homologação do adapter
- [ ] Documento oficial acessível e versão registrada; escopo de conta autorizado.
- [ ] Tabela endpoint→uso→método→auth→payload→resposta→erro→limite.
- [ ] Ambiente sandbox ou homologação permitido (sem cobranças reais).
- [ ] Contratos TypeScript/schema validados e mocks com fixtures redigidas.
- [ ] Idempotência e consulta de estado após timeout.
- [ ] Webhook com assinatura/replay protection ou polling seguro segundo docs.
- [ ] Logs sem payload pessoal indevido, segredo protegido.
- [ ] Testes unitários, de contrato, integração sandbox e E2E aprovados.
- [ ] Alerta operacional, reprocesso e suporte documentados.
- [ ] Aprovação de produção e rollback definidos.
