# A matriz das APIs: uma linha por integração

**Atualizada em:** 04/12/2026 (a coluna da publicação depois dos lotes 3, 4 e 5 no ar: o WhatsApp, a PicPay online, os marketplaces pela API, a Meta, o Google e a IA; antes, a linha da Asaas: o estorno da desistência do pedido pago pelo site, ADR-032; antes, 03/12/2026: a linha nova da PicPay online, o Pix do pedido do site, ADR-030; a das maquininhas diz que a PicPay do balcão segue manual; antes, 25/11, lote PAY-015c: a linha da Asaas, com a assinatura no cartão; antes, o PAY-015b: o cartão no caixa; antes, o CONNECT-l: a linha da Nogle, com o Pix da Nogle na loja; antes, o PAY-015a: a linha da Asaas, com o Pix no caixa; antes, 23/11, lote REIN-d) · **Por:** Claude Code · **Revisor:** Codex · **Para:** o proprietário

**A fonte é o arquivo [`MATRIZ_DAS_APIS.json`](MATRIZ_DAS_APIS.json):** um teste confere que cada linha tem todas as colunas, que a situação é uma das sete da orientação de 18/11 e que cada variável existe no `.env.example`. Aqui aparecem só os **nomes** das variáveis, nunca os valores. Os fatos vêm da [lista de APIs](APIS_E_HABILITACOES_NECESSARIAS.md), da [referência da Nogle](NOGLE_API_REFERENCIA.md), do [ADR-020](../adr/ADR-020-integracoes-que-esperam-contrato.md), do código do worker e da PR #97. O que não se sabe fica "a confirmar", com quem confirma.

**As sete situações:** não iniciado, parcial, código testado, configuração pendente, publicado, homologado, bloqueio externo. "Bloqueio externo" quer dizer que só a chamada ou a decisão que depende de fora espera; o resto segue (a coluna "o que pode andar").

## O resumo

| API | Situação | O que falta (o mínimo) | Quem fornece | O que pode andar sem isso |
|---|---|---|---|---|
| **Supabase: login, banco e arquivos** | configuração pendente | O SMTP próprio, os dois modelos de e-mail e a Site URL no painel; para a produção, outro projeto com backup (D-027). A SUPABASE_SECRET_KEY está no servidor desde 18/11 (só os workers a leem) | O proprietário (o SMTP, os modelos e a Site URL, no painel) | Tudo: o código, os testes e as provas autenticadas por perfil seguem; só o e-mail do convite e o da recuperação de senha esperam o SMTP |
| **Nogle: Ora Connect (chips, ativação, recarga, portabilidade, carteira)** | bloqueio externo | O tipo da chave (P9) e, se ele pedir, a segunda chave (a de acesso está no servidor desde 18/11, só no worker); quais operações ligar; as respostas às perguntas 6, 7, 11 e 12 e, da 10, o nome do uuid e a liberação de /consultaPagamento; uma linha e um chip de teste autorizados. Comissões e bonificações: a Nogle respondeu que não há na API; a fonte oficial (relatório ou extrato da Nogle) precisa ser indicada (D-016, #54) | A Nogle (chaves, respostas, linha de teste e a fonte das comissões), pelo proprietário | Feito no CONNECT-c: a conciliação com os relatórios, provada com os exemplos oficiais; a conferência real espera a Nogle ligada |
| **Emissor fiscal (NFC-e, NF-e, NFS-e)** | bloqueio externo | Acessos dos emissores, certificados A1 e cadastro fiscal das filiais. Regime por filial, CFOP, CST/CSOSN e NCM dos produtos são dependências técnicas da configuração do emissor. | O Dono providencia os acessos. O contador orienta a parametrização técnica. | A preparação por filial e a fila fiscal já existem. A homologação do emissor precede a ativação da emissão automática. |
| **WhatsApp Business Platform (Cloud API)** | configuração pendente | A verificação da empresa na Meta, o número habilitado, o token de usuário do sistema, o segredo do app, o token da verificação cadastrado no aviso do app e os modelos de utilidade aprovados (pedido, nota e pós-venda) | O proprietário, no Meta for Developers | Com as chaves no servidor, o Dono liga o número em Conversas do WhatsApp, Ajustes, e escolhe a finalidade de cada modelo aprovado; sem elas, tudo fica desligado e diz "aguardando chave" |
| **Link de pagamento e Pix online (Asaas)** | parcial | A conta de teste da Asaas com uma chave Pix aleatória, a chave de API de teste e o e-mail dos avisos, gravados pelo comando da lista única (o sim para o teste veio em 25/11) | O proprietário | A conciliação com o extrato, sem a chave; o ensaio no sandbox espera a conta de teste |
| **PicPay: Pix online do pedido do site** | configuração pendente | O contrato do e-commerce da PicPay; as credenciais de teste (client_id e client_secret do "Teste Checkout API") e o token da URL de notificação, gravados no servidor pelo comando da lista única, nunca no chat | O proprietário, no Painel PicPay Empresas (com o contrato do e-commerce) | Tudo do lado do sistema: o código e os testes com fixtures; o pedido do site segue com a Asaas e com o pagamento na loja |
| **PayJoy (financiamento do aparelho)** | bloqueio externo | O contrato e a documentação da conta da Ora; o valor e o prazo do repasse (P8) | A PayJoy, pelo proprietário | O modelo por capacidade (em preparação, aguardando contrato, em homologação, ativo), sem nenhum botão de aprovar que só grave sucesso local |
| **Aiva (financiamento do aparelho)** | bloqueio externo | A documentação e a parceria pelo canal oficial; o valor e o prazo do repasse (P8) | A Aiva, pelo proprietário | O mesmo modelo por capacidade da PayJoy |
| **QI Tech (crédito; extensão futura)** | não iniciado | O produto e a parceria da Ora, o acesso provisionado e os requisitos de produção | A QI Tech, pelo proprietário | Nada específico até a parceria |
| **J7 (crédito; extensão futura)** | não iniciado | A identidade da empresa, o produto de crédito e a API | O proprietário | Nada até a identidade |
| **Mercado Livre (marketplace)** | bloqueio externo | A conta de desenvolvedor, o app aprovado e a autorização da conta vendedora | O proprietário, no portal do canal | O mapeamento do catálogo e do estoque por canal no sistema; a ligação espera o app aprovado |
| **Shopee (marketplace)** | bloqueio externo | A conta de desenvolvedor, o app aprovado e a autorização da conta vendedora | O proprietário, no portal do canal | O mapeamento do catálogo e do estoque por canal no sistema; a ligação espera o app aprovado |
| **TikTok Shop (marketplace)** | bloqueio externo | A conta de desenvolvedor, o app aprovado e a autorização da conta vendedora | O proprietário, no portal do canal | O mapeamento do catálogo e do estoque por canal no sistema; a ligação espera o app aprovado |
| **Meta: gasto e atribuição dos anúncios (Marketing API)** | bloqueio externo | A verificação da empresa na Meta e o acesso à conta de anúncios | O proprietário | Nada: o arquivo já cobre a leitura; a API espera o acesso |
| **Meta: eventos de conversão (Conversions API)** | configuração pendente | O pixel da loja e o token da API de conversões (Gerenciador de Eventos), o sim do jurídico ao texto do aviso (D-048) e o sim do dono para agendar o worker | O proprietário (o Gerenciador de Eventos da Meta) e o jurídico (o texto do aviso) | Tudo o que não chama a Meta: o aviso, o registro e a fila; sem a chave, nada sai |
| **Meta: comércio (catálogo no Facebook e no Instagram)** | configuração pendente | A senha do feed no servidor, o catálogo no Commerce Manager e o feed programado cadastrado pelo dono | O administrador do servidor (a senha) e o proprietário (o Commerce Manager) | Publicar produtos e fotos na loja do site, que é a mesma base do feed; o feed fica pronto e fechado até a senha |
| **Google Analytics 4 (Measurement Protocol)** | configuração pendente | O ID da métrica e o segredo da API do Measurement Protocol do fluxo da web (GA4), o sim do jurídico ao texto do aviso (D-048) e o sim do dono para agendar o worker | O proprietário (o GA4) e o jurídico (o texto do aviso) | Tudo o que não chama o Google: o aviso, o registro e a fila; sem a chave, nada sai |
| **Google Merchant Center (feed dos produtos)** | configuração pendente | A senha do feed no servidor, a conta do Merchant Center da Ora com o site da loja e a fonte de dados (busca programada) cadastrada pelo dono | O administrador do servidor (a senha) e o proprietário (o Merchant Center) | Publicar produtos e fotos na loja do site, que é a mesma base do feed; o feed fica pronto e fechado até a senha |
| **Avisos no celular (Web Push)** | homologado | Nada (as quatro WEB_PUSH_* preenchidas, conferido só pelos nomes em 18/11) | Ninguém | Nada pendente |
| **E-mail de envio (SMTP)** | configuração pendente | A caixa nao-responda@ora5g.com.br no cPanel e o SMTP no painel do Supabase, com os dois modelos de e-mail | O proprietário | O e-mail continua opcional no cadastro do cliente |
| **Maquininhas PicPay POS e PagSeguro** | configuração pendente | Um extrato real de cada maquininha, como arquivo (18/11: nenhum carregado) | O proprietário | Nada: espera o arquivo |
| **Extratos do banco e Pix** | configuração pendente | Um extrato real do banco; a decisão D-011 para a API | O proprietário | Nada: espera o arquivo |
| **Frete, etiqueta e rastreio da loja online** | bloqueio externo | As decisões P10 e D-025 (o CNPJ da nota online, de onde sai o estoque, a transportadora) | O proprietário | A disponibilidade por loja e a retirada |
| **Rein (sistema atual)** | publicado | As decisões do proprietário (a tabela de preço, o tipo das famílias e o código do produto) e o sim dele para a prévia; a planilha chegou em 23/11 e fica em ~/entrada/rein/, fora do GitHub | O proprietário | Tudo o que não usa o catálogo de verdade |
| **IA pela API da Claude (atendimento e análises)** | configuração pendente | A chave da API criada pelo proprietário no Claude Console (platform.claude.com, Settings, API keys), com a conta da Anthropic com crédito e os termos comerciais aceitos (o uso dos dados pela API), colada na central em Integrações; o orçamento do mês e as funções que o Dono liga em IA | O proprietário, no Claude Console da Anthropic | Tudo do lado do sistema: o código, os testes com as respostas gravadas e a tela; sem a chave, nada sai e a tela diz "aguardando chave" |
| **Monitoramento de erros** | não iniciado | A escolha (opcional) | O proprietário | Nada |

## Cada API, coluna por coluna

### Supabase: login, banco e arquivos

**Situação:** configuração pendente · **Requisitos:** ORA-ORG-001 a 010; a jornada com login por perfil (J1)

| Coluna | Detalhe |
|---|---|
| Documentação oficial e revisão | Oficial: Admin API de usuários (createUser, generateLink), login no servidor (SSR), SMTP próprio e controle de acesso do Storage, em supabase.com/docs. Conferida em 06/11 e 14/11 (lista de APIs, A1) |
| Operações necessárias | Login por senha e sessão por turno; Admin API para convidar, criar as contas de teste e bloquear; banco PostgreSQL com RLS; Storage privado (fotos, documentos e notas) |
| O que já existe | O banco com RLS, auditoria e as funções de cada módulo (as migrations em packages/banco); o login SSR, a escolha da loja e a sessão por turno; a tela da equipe; o Storage privado; o worker de identidade (apps/worker/src/identidade.ts), que convida pela Admin API |
| Código que falta | Nada para o piloto. A jornada por perfil foi provada no domínio com as contas de teste (lotes J1 a J3, de 19 a 21/11) |
| Acesso ou contrato que falta | O SMTP próprio, os dois modelos de e-mail e a Site URL no painel; para a produção, outro projeto com backup (D-027). A SUPABASE_SECRET_KEY está no servidor desde 18/11 (só os workers a leem) |
| Variáveis (só os nomes) | `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`, `SUPABASE_SECRET_KEY`, `SUPABASE_STORAGE_BUCKET_DOCUMENTOS` |
| Ambiente de teste | O projeto ora5g-dev, com dados fictícios; é o banco da homologação ora5g.com.br |
| Autenticação | O par público no navegador e no servidor web (a RLS decide); a chave secreta só no worker (ADR-002, 2.5) |
| Limites | Sem SMTP próprio, o Supabase manda pouquíssimos e-mails por hora; a API corta cada resposta em 1.000 linhas (as leituras grandes vão em páginas, B5) |
| Idempotência | Chave de idempotência nas funções do banco que mudam dinheiro e estoque (venda, reserva, transferência, carga); o convite repetido não duplica a pessoa |
| Aviso (webhook) ou reconsulta | Não há aviso externo; o bloqueio de acesso vale na hora pela RLS |
| Conciliação | Não se aplica: é a própria base. As divergências do estoque têm a função privado.divergencias_estoque |
| Testes | packages/banco (PGlite e PostgreSQL 17 com duas conexões); apps/worker/src/identidade.test.ts |
| Publicação | No ar na homologação, com as migrations aplicadas no ora5g-dev |
| Homologação | O login do dono em uso; as cinco contas de teste (vendedor, dois gerentes, administrador e dono) criadas em 18, 19 e 21/11, com as provas J1 a J3 passando no domínio; nenhum desses roteiros aceito ainda pelo proprietário |

### Nogle: Ora Connect (chips, ativação, recarga, portabilidade, carteira)

**Situação:** bloqueio externo · **Requisitos:** ORA-CONNECT-001 a 011 (o 009, parcial desde o CONNECT-c: a produção conciliada; as comissões sem fonte na API)

| Coluna | Detalhe |
|---|---|
| Documentação oficial e revisão | Oficial: docs.nogle.tech, lida por inteiro em 07/11 (62 funções; cópia com SHA-256 no repositório e o catálogo conferido no CI). Respostas da Nogle de 10/11 aos itens 5 a 7 (docs/integracoes/NOGLE_API_REFERENCIA.md, 3.1) |
| Operações necessárias | Ativação de chip físico e eSIM, recarga, portabilidade, consulta de linha, plano e saldo; estoque de chips do PDV e da MVNO; transferência de chips entre PDVs; o extrato do saldo (GET /saldo/extrato) e os relatórios de ativações, recargas e transações (GET /relatorios/*); a consulta do pagamento pelo uuid, prometida pela Nogle e fora da coleção oficial; o pagamento da operação da loja pelo Pix da Nogle (o LINK, com o QR Code do link na tela; CONNECT-l) |
| O que já existe | As regras em packages/dominio/src/nogle.ts (só campos documentados; resposta, evidência e listas oficiais); o worker em apps/worker/src/connect (token, envio, consulta e listas; resultado desconhecido nunca é reenviado); as operações persistentes no banco (ADR-005); as telas /connect e /demo/connect; desde o CONNECT-c (18/11), a conciliação com os relatórios oficiais de ativações e de recargas (o comando --conciliar do worker e a tela /connect/conciliacao); CONNECT-f a CONNECT-i (25/11): as operações ligadas, as consultas, os relatórios e as ações, as 62 funções em uso; CONNECT-l (25/11; a D-062): o Pix da Nogle como o padrão da loja |
| Código que falta | O extrato do saldo na conciliação (espera a primeira resposta real, porque o exemplo oficial não traz os campos); a compra com entrega, o bloqueio, o consumo e a transferência de chips no PDV da Nogle; o agendamento do worker (com autorização) |
| Acesso ou contrato que falta | O tipo da chave (P9) e, se ele pedir, a segunda chave (a de acesso está no servidor desde 18/11, só no worker); quais operações ligar; as respostas às perguntas 6, 7, 11 e 12 e, da 10, o nome do uuid e a liberação de /consultaPagamento; uma linha e um chip de teste autorizados. Comissões e bonificações: a Nogle respondeu que não há na API; a fonte oficial (relatório ou extrato da Nogle) precisa ser indicada (D-016, #54) |
| Variáveis (só os nomes) | `NOGLE_API_BASE_URL`, `NOGLE_AUTH_KEY_TYPE`, `NOGLE_ACCESS_KEY`, `NOGLE_SECONDARY_KEY`, `NOGLE_OPERACOES_HABILITADAS`, `NOGLE_GET_COM_CORPO`, `NOGLE_CONSULTA_PAGAMENTO` |
| Ambiente de teste | Sem sandbox documentado: pedido à Nogle um ambiente ou uma linha e um chip de teste; nenhuma operação real sem essa autorização |
| Autenticação | POST /auth/token com a chave de acesso (e a secundária, de franquia ou PDV); o token temporário fica só na memória do worker e é pedido de novo no 401 (validade não documentada) |
| Limites | Não documentados (perguntado à Nogle) |
| Idempotência | Cada operação é um registro com chave própria e estado; resultado desconhecido não reenvia: consulta, e a gerência decide. A Nogle diz validar a duplicidade de pagamentos |
| Aviso (webhook) ou reconsulta | Nenhum aviso documentado; o worker reconsulta o estado (ativação, recarga, portabilidade) |
| Conciliação | Os relatórios oficiais de ativações e de recargas, ligados à operação confirmada (CONNECT-c: conferida, valor diferente, só na Nogle, só na Ora); o extrato do saldo e o custo da carteira por linha (#56) esperam a primeira resposta real; as comissões não têm fonte na API |
| Testes | packages/dominio/src/nogle.test.ts; apps/worker/src/connect/*.test.ts (ponta a ponta contra um servidor local com os exemplos oficiais, inclusive a conciliação); packages/banco/src/connect-conciliacao.test.ts; o catálogo das 62 funções no CI |
| Publicação | No ar: as telas e o worker (as operações, as consultas, as ações e as transferências a cada minuto; o estoque de chips a cada 30 minutos; as listas uma vez por dia), ligados pelo proprietário em 25/11 (a D-058 e a D-061) |
| Homologação | Não homologado |

### Emissor fiscal (NFC-e, NF-e, NFS-e)

**Situação:** bloqueio externo · **Requisitos:** ORA-FISC-001 a 010

| Coluna | Detalhe |
|---|---|
| Documentação oficial e revisão | O Dono confirmou o Base ERP para a NF-e modelo 55 de mercadorias. A NFS-e de serviços segue pela API Asaas v3. Para NFC-e, confirmar o emissor aplicável. |
| Operações necessárias | Emitir por operação e por filial, consultar, cancelar, carta de correção, contingência, XML e PDF, envio ao cliente |
| O que já existe | A fila fiscal com a aprovação que não segura a emissão; o registro da nota pela chave de acesso (dígito e CNPJ conferidos); os dados para emitir no portal (K1b); o PDF e o XML guardados com SHA-256 (L10a); a conciliação fiscal (L10b); o cancelamento e a carta de correção registrados (L10c, FISC-009b); o envio da nota pelo WhatsApp em fila (K1c, desligado) |
| Código que falta | O adaptador do emissor escolhido: a emissão a partir da venda, a autorização e a rejeição, o cancelamento e a contingência, com a identidade da operação |
| Acesso ou contrato que falta | Acessos dos emissores, certificados A1 e cadastro fiscal das filiais. Regime por filial, CFOP, CST/CSOSN e NCM dos produtos são dependências técnicas da configuração do emissor. |
| Variáveis (só os nomes) | `FISCAL_PROVIDER`, `FISCAL_API_BASE_URL`, `FISCAL_API_TOKEN`, `FISCAL_ENVIRONMENT` |
| Ambiente de teste | Modelo 55: Sandbox Base ERP com credencial própria e SEFAZ em homologação. NFS-e: Sandbox Asaas com serviço municipal definido. |
| Autenticação | Conforme o emissor; o certificado A1 fica com o emissor ou no cofre de segredos, nunca no projeto |
| Limites | Conforme o emissor e a SEFAZ |
| Idempotência | Uma nota por operação (a venda); a chave de acesso é única no registro |
| Aviso (webhook) ou reconsulta | A aprovação interna de cada solicitação é exclusiva do Dono. NF-e 55 exige retorno fiscal autorizado do emissor e independe do meio de pagamento. Para NFS-e, aguardar INVOICE_AUTHORIZED. WhatsApp depende da autorização fiscal e do canal oficial habilitado. |
| Conciliação | A conciliação fiscal (L10b) confere a venda com a nota registrada |
| Testes | Os testes das funções fiscais no banco e das telas fiscais |
| Publicação | As telas fiscais estão no ar (o registro da nota emitida no portal) |
| Homologação | Não homologado; a emissão automática não existe |

### WhatsApp Business Platform (Cloud API)

**Situação:** configuração pendente · **Requisitos:** ORA-WHATS-001 a 008, ORA-OS-005, ORA-CRM-007 e o contato do ORA-META-002

| Coluna | Detalhe |
|---|---|
| Documentação oficial e revisão | Oficial: developers.facebook.com/docs/whatsapp/cloud-api (envio, modelos, consentimento, códigos de erro e avisos), consultada em 03/12/2026; as páginas lidas estão no cabeçalho de apps/worker/src/whatsapp/meta.ts |
| Operações necessárias | Enviar modelo de utilidade com documento (a nota, o orçamento da OS); receber e verificar o aviso (as mensagens e a situação de cada envio); a caixa de entrada do atendimento, com histórico, etiquetas, distribuição e pós-venda |
| O que já existe | WHATS-b (03/12, sem publicar): o adaptador oficial no worker (texto na janela de 24 horas, modelo de utilidade com o documento, a lista dos modelos aprovados, os erros da Meta lidos pelo código); a rota pública do aviso (/api/whatsapp/aviso: o desafio da verificação e a assinatura X-Hub-Signature-256; só enfileira, sem a chave secreta do Supabase), conferida de novo no worker; a caixa de entrada por loja e atendente (/atendimento: atribuição, transferência, respostas rápidas, etiquetas, SLA, pedido de uma pessoa e a história por cliente) e os ajustes do Dono; a nota pelo WhatsApp (K1c) só com o consentimento "Avisos do pedido e da nota"; os ganchos do WHATS-007 e 008, desligados |
| Código que falta | O download das mídias recebidas, a automação das palavras de saída do cliente e o pós-venda automático (os ganchos do WHATS-007 e 008 existem, desligados) |
| Acesso ou contrato que falta | A verificação da empresa na Meta, o número habilitado, o token de usuário do sistema, o segredo do app, o token da verificação cadastrado no aviso do app e os modelos de utilidade aprovados (pedido, nota e pós-venda) |
| Variáveis (só os nomes) | `WHATSAPP_GRAPH_API_VERSION`, `WHATSAPP_BUSINESS_ACCOUNT_ID`, `WHATSAPP_PHONE_NUMBER_ID`, `WHATSAPP_ACCESS_TOKEN`, `WHATSAPP_APP_SECRET`, `WHATSAPP_WEBHOOK_VERIFY_TOKEN` |
| Ambiente de teste | O número de teste do app na Meta (a confirmar ao ligar); nos testes, uma Meta de mentira local (apps/worker/src/whatsapp/ponta-a-ponta.test.ts) |
| Autenticação | O token de acesso do usuário do sistema (Bearer), só no worker; o segredo do app confere a assinatura de cada aviso, no web e de novo no worker (ADR-029); o token de verificação do aviso o Claude gera, com autorização |
| Limites | Fora da janela de 24 horas, só modelo aprovado; um cliente de cada vez, com limite por cliente por dia e por atendente por hora (nos ajustes); nada de envio em massa; a Meta pede espera nos códigos 4, 80007, 130429 e 131056 |
| Idempotência | A fila nunca marca "enviado" sem a resposta da Meta; o mesmo pedido não sai duas vezes; o aviso repetido é guardado uma vez; a resposta incerta fica "desconhecido" e não se reenvia |
| Aviso (webhook) ou reconsulta | O aviso verificado traz as mensagens recebidas e a situação de cada envio (enviado, entregue, lido, falhou); o worker confere a assinatura de novo antes de aplicar |
| Conciliação | A situação de cada envio (enviado, entregue, lido, falhou) contra a fila |
| Testes | packages/banco/src/whatsapp-caixa.test.ts, apps/worker/src/whatsapp/*.test.ts, apps/plataforma/src/app/api/whatsapp/aviso/route.test.ts e apps/plataforma/src/app/atendimento/atendimento.test.ts |
| Publicação | No ar desde 04/12 às 07:32 (b9f370e, lote 3), desligado até as chaves: a caixa de entrada, a rota do aviso e os ajustes; a migration aplicada no ora5g-dev às 07:08; o worker do WhatsApp fora do crontab até o sim do proprietário; o botão que abre a conversa pronta segue no ar |
| Homologação | Não homologado |

### Link de pagamento e Pix online (Asaas)

**Situação:** parcial · **Requisitos:** ORA-PAY-008, ORA-PAY-013, ORA-PAY-014, ORA-POS-009, o pagamento do ORA-ONLINE-002 e o estorno do ORA-ONLINE-005

| Coluna | Detalhe |
|---|---|
| Documentação oficial e revisão | Oficial: a documentação da Asaas (docs.asaas.com), lida em 24/11: a autenticação (access_token e User-Agent), o sandbox e a produção, os links de pagamento, as cobranças, os avisos (o cabeçalho asaas-access-token, o id do evento único, a entrega pelo menos uma vez e a fila que para depois de 15 falhas) e os limites. O que ela não diz está na ADR-025; lida de novo em 25/11 para o caixa (PAY-015a): as chaves Pix da conta, o QR Code estático, a cobrança criada ao receber pelo QR (pixQrCodeId), a exclusão do QR e o teste do pagamento de QR no sandbox; e para o cartão no caixa (PAY-015b): o link só no cartão, a alteração do link, a lista das cobranças com os filtros billingType e dateCreated[ge] (sem filtro pelo link), os campos do cartão na cobrança e o teste de cartão no sandbox; e para a assinatura (PAY-015c): o link recorrente, a assinatura, as cobranças da assinatura e a remoção |
| Operações necessárias | Criar o link de pagamento (Pix, uma venda só), procurar pelo nosso identificador, desativar, consultar a cobrança (a reconsulta), registrar e receber o aviso; o estorno é feito no painel da Asaas e volta pelo aviso, e o da desistência do pedido pago pelo site (ONLINE-005, ADR-032) sai pelo worker da devolução (POST /payments/{id}/refund, lido em 04/12/2026), com a consulta antes e depois; no caixa (PAY-015a): conferir a chave Pix ativa, criar o QR estático com valor, consultar as cobranças do QR e excluir o QR cancelado ou vencido; no caixa (PAY-015b): criar o link só no cartão, ler as cobranças de cartão do período e desativar o link cancelado ou vencido; a assinatura (PAY-015c): criar o link recorrente, ler a assinatura e as cobranças dela e remover a assinatura |
| O que já existe | PAY-014a: o cliente da Asaas no worker (o transporte de verdade, provado contra um servidor local no papel da Asaas), o worker dos pagamentos (cria o link, confere o aviso com a Asaas e desativa o link que não serve mais), a rota do aviso no site (/api/pagamentos/asaas, que só repassa ao banco), as tabelas e as regras no banco (o pago fica guardado 7 dias e não se cancela pelo sistema) e o Pix no pedido e na tela da loja. O meio "link" segue recusado no PDV (D-050). PAY-014b (24/11): o balcão do pedido pago. PAY-015a (25/11; a D-062): o Pix pela Asaas no caixa, com o QR Code na tela, confirmado pela consulta das cobranças do QR, e a linha do Pix posta pelo banco na conclusão. PAY-015b (25/11): o cartão pela Asaas no caixa, à vista, com o QR Code do link na tela, confirmado pela leitura das cobranças de cartão, e a linha do cartão posta pelo banco na conclusão. PAY-015c (25/11): a assinatura no cartão, na ficha do cliente, com o cartão guardado na Asaas, a assinatura e as cobranças acompanhadas e a remoção no cancelamento. Desligado até a conta de teste |
| Código que falta | A conciliação com o extrato da Asaas; o parcelamento no cartão pela Asaas (depois do ensaio); a recarga automática da linha pela assinatura (a D-063, decisão do proprietário) |
| Acesso ou contrato que falta | A conta de teste da Asaas com uma chave Pix aleatória, a chave de API de teste e o e-mail dos avisos, gravados pelo comando da lista única (o sim para o teste veio em 25/11) |
| Variáveis (só os nomes) | `ASAAS_API_KEY`, `ASAAS_EMAIL_DOS_AVISOS` (o ambiente sai do começo da chave: `$aact_hmlg_` é o sandbox, `$aact_prod_` a produção; desde 14/12/2026) |
| Ambiente de teste | O sandbox da Asaas (api-sandbox.asaas.com), com a chave de teste: lá se confirma um pagamento sem dinheiro de verdade |
| Autenticação | A chave da API no cabeçalho access_token (a de teste começa com $aact_hmlg_) e o User-Agent; o aviso traz no cabeçalho asaas-access-token o token que o worker gerou |
| Limites | 25 mil pedidos a cada 12 horas; o 429 sem prazo para tentar de novo (o worker espera a próxima rodada); a fila de avisos para depois de 15 falhas seguidas |
| Idempotência | O nosso identificador (externalReference) em todo link; o resultado desconhecido procura o link antes de criar outro; o aviso é guardado uma vez só, pelo id do evento |
| Aviso (webhook) ou reconsulta | O aviso (com o token conferido pelo banco) só leva à reconsulta da cobrança; só a reconsulta confirma (PAY-b), conferindo o link, o valor e a passagem da situação |
| Conciliação | O que não fecha (pago depois de cancelado, estorno sem pagamento, outro valor) vira divergência para a conciliação; o extrato da Asaas fecha o dia (a fazer) |
| Testes | apps/worker/src/pagamentos/ (asaas, processar e ponta-a-ponta); packages/banco/src/pagamento-pelo-site.test.ts; apps/plataforma/src/app/api/pagamentos/asaas/route.test.ts; apps/worker/src/cobranca/cobranca.test.ts; packages/banco/src/pix-da-asaas-no-caixa.test.ts; apps/worker/src/pagamentos/caixa.test.ts; apps/plataforma/src/app/vender; packages/banco/src/cartao-da-asaas-no-caixa.test.ts; apps/worker/src/pagamentos/cartao.test.ts; packages/banco/src/assinatura-no-cartao.test.ts; apps/worker/src/pagamentos/assinaturas.test.ts; apps/worker/src/devolucao/ (processar e ponta-a-ponta); packages/banco/src/devolucao-do-site.test.ts e devolucao-do-site-concorrencia.test.ts |
| Publicação | No ar e desligado: o site, o caixa e a ficha do cliente seguem sem a Asaas até a conta de teste |
| Homologação | Não homologado |

### PicPay: Pix online do pedido do site

**Situação:** código testado · **Requisitos:** ORA-PAY-014, ORA-ONLINE-002, ORA-PAY-003, a parte do provedor do ORA-PAY-008 e o recebido pelo site no ORA-REPORT-005

| Coluna | Detalhe |
|---|---|
| Documentação oficial e revisão | Oficial: a documentação do Pix da API de e-commerce da PicPay (developers-business.picpay.com/pix/docs: introdução, autenticação, token, charge-pix, find-charge, charge-refund, o cancelamento total e parcial, o webhook, os cenários do sandbox e os códigos de erro) e a especificação OpenAPI oficial (en-transactions-external.yaml, versão 1.5.0), lidas em 03/12/2026. O que ela não diz ou diverge está na ADR-030 e no cabeçalho de apps/worker/src/pagamentos/picpay/cliente.ts |
| Operações necessárias | Pedir o token (client_credentials, 5 minutos); criar a cobrança Pix com o nosso merchantChargeId e o valor em centavos (o QR e o copia e cola na página do pedido); consultar a cobrança (a única que confirma); cancelar a que não foi paga e estornar a paga (o mesmo refund); receber o aviso (o token da URL de notificação no Authorization) |
| O que já existe | 03/12: o cliente da PicPay no worker (o transporte de verdade, provado contra um servidor local no papel da PicPay), a configuração num lugar só e a descrição para a central, o worker da PicPay (criar, conferir, cancelar e estornar), a rota do aviso (/api/pagamentos/picpay, que só repassa ao banco), as funções no banco (um pagamento por pedido, de um provedor só), o QR no pedido do site (só com a PicPay ligada), o estorno pedido pelo Dono em Reservas do site (com a senha recente) e o recebido pelo site no financeiro, cada provedor à parte. Desligado até as chaves |
| Código que falta | O agendamento do worker (deploy/homologacao/worker-picpay.sh, fora do crontab até o sim do proprietário); a conciliação com o extrato da PicPay; os pontos a confirmar no sandbox (ADR-030) |
| Acesso ou contrato que falta | O contrato do e-commerce da PicPay; as credenciais de teste (client_id e client_secret do "Teste Checkout API") e o token da URL de notificação, gravados no servidor pelo comando da lista única, nunca no chat |
| Variáveis (só os nomes) | `PICPAY_AMBIENTE`, `PICPAY_CLIENT_ID`, `PICPAY_CLIENT_SECRET`, `PICPAY_WEBHOOK_SECRET` |
| Ambiente de teste | O sandbox da PicPay (checkout-api-sandbox.picpay.com), com as credenciais de teste: os cenários oficiais (por exemplo, a validade 321 responde 502; o estorno só com o valor inteiro do QR) |
| Autenticação | POST /oauth2/token com client_id e client_secret; o token (5 minutos) no Authorization: Bearer. O aviso traz no Authorization, puro, o token que o painel gera ao salvar a URL de notificação; o banco guarda só a impressão digital dele |
| Limites | A documentação não traz limites; o 429 e o 401 contam como falha passageira (o worker tenta na rodada seguinte); o cancelamento que falhou só depois de 3 minutos |
| Idempotência | O merchantChargeId é o id do nosso pagamento; o resultado desconhecido consulta a cobrança antes de criar de novo (a PicPay recusa o mesmo merchantChargeId); o aviso é guardado uma vez só, pela impressão do que chegou; o estorno sem resposta vira incerto e só o Dono pede de novo |
| Aviso (webhook) ou reconsulta | O aviso (com o token conferido pelo banco) só leva à consulta da cobrança; só a consulta confirma, conferindo a cobrança, o id, o valor e a passagem da situação; sem aviso, a conferência periódica acha o pagamento |
| Conciliação | O que não fecha (o pago depois de cancelado, o estorno parcial, a contestação, o estorno sem resposta, outro valor) vira divergência em Reservas do site; o financeiro mostra o recebido pelo site de cada provedor à parte (a PicPay não informa o líquido na consulta); o extrato da PicPay fecha o dia (a fazer) |
| Testes | apps/worker/src/pagamentos/picpay/ (cliente, configuração, processar e ponta-a-ponta, com as fixtures no formato oficial); packages/banco/src/picpay-cobranca-online.test.ts; apps/plataforma/src/app/api/pagamentos/picpay/route.test.ts; apps/plataforma/src/app/loja/carrinho; apps/plataforma/src/app/reservas-do-site/reservas.test.ts; apps/plataforma/src/app/financeiro/financeiro.test.ts |
| Publicação | No ar desde 04/12 às 07:32 (b9f370e, lote 3), desligado até o contrato e as chaves; a migration aplicada no ora5g-dev às 07:08; o worker da PicPay fora do crontab até o sim do proprietário |
| Homologação | Não homologado |

### PayJoy (financiamento do aparelho)

**Situação:** bloqueio externo · **Requisitos:** ORA-POS-013, ORA-PAY-002, ORA-PAY-011 e o vencimento do ORA-FIN-003

| Coluna | Detalhe |
|---|---|
| Documentação oficial e revisão | Pública: Retail Partner API (índice, endpoints, autenticação e avisos), consultada pelo Codex em 14/11 (PR #97). Ela não confirma a originação e a aprovação no Brasil, o sandbox nem o escopo da conta da Ora |
| Operações necessárias | As que o contrato liberar: proposta, consulta, aprovação, contrato e termos, cancelamento, o aviso de volta, o repasse, as taxas e os prazos. Não inferir o endpoint de aprovação a partir da API de consulta |
| O que já existe | A venda financiada manual: o registro da venda e do a receber de cada financeira; o e-mail opcional na PayJoy (INTEG-a) |
| Código que falta | O adaptador por capacidade, depois do contrato: os estados, a proposta persistida, a fila, a caixa de entrada dos avisos, a idempotência e a reconciliação |
| Acesso ou contrato que falta | O contrato e a documentação da conta da Ora; o valor e o prazo do repasse (P8) |
| Variáveis (só os nomes) | Nenhuma ainda: os nomes entram com o contrato e o adaptador (nada inventado) |
| Ambiente de teste | A confirmar com a PayJoy |
| Autenticação | Chave de parceiro (documentação pública); o escopo da conta a confirmar |
| Limites | A confirmar |
| Idempotência | A projetar com o contrato: o resultado desconhecido consulta, nunca cria outro financiamento |
| Aviso (webhook) ou reconsulta | O aviso de volta com assinatura (documentação pública), e a reconsulta antes de mudar a venda |
| Conciliação | O repasse contra o a receber da financeira (hoje manual, em /pagamentos/recebiveis) |
| Testes | Os testes da venda financiada manual |
| Publicação | O registro manual está no ar |
| Homologação | Não homologado |

### Aiva (financiamento do aparelho)

**Situação:** bloqueio externo · **Requisitos:** ORA-POS-013, ORA-PAY-002 e ORA-PAY-011

| Coluna | Detalhe |
|---|---|
| Documentação oficial e revisão | Só o site oficial (aivapay.com.br); não foi localizada documentação pública suficiente de API (PR #97, 14/11). Isso não significa que não exista |
| Operações necessárias | As que o contrato liberar (as mesmas perguntas da PayJoy: proposta, decisão, contrato, cancelamento, repasse) |
| O que já existe | A venda financiada manual, como na PayJoy |
| Código que falta | O adaptador, depois da documentação |
| Acesso ou contrato que falta | A documentação e a parceria pelo canal oficial; o valor e o prazo do repasse (P8) |
| Variáveis (só os nomes) | Nenhuma ainda: os nomes entram com o contrato e o adaptador (nada inventado) |
| Ambiente de teste | A confirmar com a Aiva |
| Autenticação | A confirmar |
| Limites | A confirmar |
| Idempotência | A projetar com o contrato |
| Aviso (webhook) ou reconsulta | A confirmar |
| Conciliação | O repasse contra o a receber da financeira (manual hoje) |
| Testes | Os testes da venda financiada manual |
| Publicação | O registro manual está no ar |
| Homologação | Não homologado |

### QI Tech (crédito; extensão futura)

**Situação:** não iniciado · **Requisitos:** Extensão pedida para análise e aprovação de crédito, empréstimo e compra do aparelho

| Coluna | Detalhe |
|---|---|
| Documentação oficial e revisão | Pública: docs.qitech.com.br (primeiros passos e referência da API), consultada pelo Codex em 14/11 (PR #97) |
| Operações necessárias | A definir com o produto e a parceria |
| O que já existe | Nada (extensão futura, por decisão) |
| Código que falta | O adaptador por capacidade, depois da parceria |
| Acesso ou contrato que falta | O produto e a parceria da Ora, o acesso provisionado e os requisitos de produção |
| Variáveis (só os nomes) | Nenhuma ainda: os nomes entram com o contrato e o adaptador (nada inventado) |
| Ambiente de teste | A homologação da QI Tech, depois do provisionamento |
| Autenticação | A confirmar com o provisionamento |
| Limites | A confirmar |
| Idempotência | A projetar com o contrato |
| Aviso (webhook) ou reconsulta | A confirmar |
| Conciliação | A projetar (dinheiro aprovado não é dinheiro recebido; juros da financeira não são receita da Ora) |
| Testes | Nenhum |
| Publicação | Nada |
| Homologação | Não homologado |

### J7 (crédito; extensão futura)

**Situação:** não iniciado · **Requisitos:** A mesma extensão de crédito

| Coluna | Detalhe |
|---|---|
| Documentação oficial e revisão | Nenhuma: o nome oficial, o CNPJ, o site e a API não foram confirmados. Não confundir com a J17 por semelhança de nome |
| Operações necessárias | A definir |
| O que já existe | Nada |
| Código que falta | Tudo, depois da identidade e da documentação |
| Acesso ou contrato que falta | A identidade da empresa, o produto de crédito e a API |
| Variáveis (só os nomes) | Nenhuma ainda: os nomes entram com o contrato e o adaptador (nada inventado) |
| Ambiente de teste | A confirmar |
| Autenticação | A confirmar |
| Limites | A confirmar |
| Idempotência | A projetar |
| Aviso (webhook) ou reconsulta | A confirmar |
| Conciliação | A projetar |
| Testes | Nenhum |
| Publicação | Nada |
| Homologação | Não homologado |

### Mercado Livre (marketplace)

**Situação:** bloqueio externo · **Requisitos:** ORA-MKTPL-001 a 008

| Coluna | Detalhe |
|---|---|
| Documentação oficial e revisão | Oficial: autenticação e autorização em developers.mercadolivre.com.br, consultada em 06/11; o resto a conferir ao ligar |
| Operações necessárias | A autorização da conta, o catálogo e os anúncios, o preço, o estoque, os pedidos, os cancelamentos, as devoluções, os repasses e as notificações |
| O que já existe | Os códigos do canal em cada variação; os pedidos por arquivo do canal, sem repetir pedido, com o lucro (MKTPL-a) e os canais lado a lado (CANAIS-a); o adaptador escrito e desligado (apps/worker/src/marketplaces/adaptadores.ts) |
| Código que falta | O adaptador oficial: a autorização, o catálogo, o preço, o estoque, os pedidos, os cancelamentos, as devoluções e os repasses, com o monitoramento. O arquivo não encerra a automação pedida |
| Acesso ou contrato que falta | A conta de desenvolvedor, o app aprovado e a autorização da conta vendedora |
| Variáveis (só os nomes) | `MERCADOLIVRE_APP_ID`, `MERCADOLIVRE_CLIENT_SECRET`, `MERCADOLIVRE_REDIRECT_URI`, `MERCADOLIVRE_WEBHOOK_PATH` |
| Ambiente de teste | A confirmar no portal do canal |
| Autenticação | OAuth com token de 6 horas renovado (documentação oficial), guardado criptografado no banco; o endereço de retorno idêntico ao cadastrado |
| Limites | A confirmar na documentação do canal |
| Idempotência | O pedido do canal entra uma vez (pelo código do pedido, já no arquivo) |
| Aviso (webhook) ou reconsulta | O aviso do canal leva à reconsulta do recurso avisado |
| Conciliação | O repasse do canal contra o pedido; hoje pelo arquivo |
| Testes | apps/worker/src/marketplaces/adaptadores.test.ts; os testes da importação por arquivo |
| Publicação | A importação por arquivo está no ar (/relatorios/marketplaces e /relatorios/canais); a integração pela API está no ar desde 04/12 às 07:32 (b9f370e, lote 3), desligada até as chaves; o worker dos marketplaces fora do crontab até o sim do proprietário |
| Homologação | Não homologado |

### Shopee (marketplace)

**Situação:** bloqueio externo · **Requisitos:** ORA-MKTPL-001 a 008

| Coluna | Detalhe |
|---|---|
| Documentação oficial e revisão | Oficial: Shopee Open Platform (cadastro de parceiro); a conferir ao ligar |
| Operações necessárias | A autorização da conta, o catálogo e os anúncios, o preço, o estoque, os pedidos, os cancelamentos, as devoluções, os repasses e as notificações |
| O que já existe | Os códigos do canal em cada variação; os pedidos por arquivo do canal, sem repetir pedido, com o lucro (MKTPL-a) e os canais lado a lado (CANAIS-a); o adaptador escrito e desligado (apps/worker/src/marketplaces/adaptadores.ts) |
| Código que falta | O adaptador oficial: a autorização, o catálogo, o preço, o estoque, os pedidos, os cancelamentos, as devoluções e os repasses, com o monitoramento. O arquivo não encerra a automação pedida |
| Acesso ou contrato que falta | A conta de desenvolvedor, o app aprovado e a autorização da conta vendedora |
| Variáveis (só os nomes) | `SHOPEE_ENVIRONMENT`, `SHOPEE_PARTNER_ID`, `SHOPEE_PARTNER_KEY`, `SHOPEE_REDIRECT_URI` |
| Ambiente de teste | A confirmar no portal do canal |
| Autenticação | Parceiro aprovado pela Shopee; cada loja autoriza o app (shop_id e tokens) |
| Limites | A confirmar na documentação do canal |
| Idempotência | O pedido do canal entra uma vez (pelo código do pedido, já no arquivo) |
| Aviso (webhook) ou reconsulta | O aviso do canal leva à reconsulta do recurso avisado |
| Conciliação | O repasse do canal contra o pedido; hoje pelo arquivo |
| Testes | apps/worker/src/marketplaces/adaptadores.test.ts; os testes da importação por arquivo |
| Publicação | A importação por arquivo está no ar (/relatorios/marketplaces e /relatorios/canais); o adaptador da API está no ar desde 04/12 às 07:32 (b9f370e, lote 3), bloqueado por inteiro até o contrato conferido |
| Homologação | Não homologado |

### TikTok Shop (marketplace)

**Situação:** bloqueio externo · **Requisitos:** ORA-MKTPL-001 a 008

| Coluna | Detalhe |
|---|---|
| Documentação oficial e revisão | Oficial: TikTok Shop Partner Center; os detalhes (inclusive a assinatura do aviso) a confirmar |
| Operações necessárias | A autorização da conta, o catálogo e os anúncios, o preço, o estoque, os pedidos, os cancelamentos, as devoluções, os repasses e as notificações |
| O que já existe | Os códigos do canal em cada variação; os pedidos por arquivo do canal, sem repetir pedido, com o lucro (MKTPL-a) e os canais lado a lado (CANAIS-a); o adaptador escrito e desligado (apps/worker/src/marketplaces/adaptadores.ts) |
| Código que falta | O adaptador oficial: a autorização, o catálogo, o preço, o estoque, os pedidos, os cancelamentos, as devoluções e os repasses, com o monitoramento. O arquivo não encerra a automação pedida |
| Acesso ou contrato que falta | A conta de desenvolvedor, o app aprovado e a autorização da conta vendedora |
| Variáveis (só os nomes) | `TIKTOKSHOP_APP_KEY`, `TIKTOKSHOP_APP_SECRET`, `TIKTOKSHOP_SERVICE_ID`, `TIKTOKSHOP_REDIRECT_URI` |
| Ambiente de teste | A confirmar no portal do canal |
| Autenticação | App no Partner Center; cada loja autoriza e gera o token |
| Limites | A confirmar na documentação do canal |
| Idempotência | O pedido do canal entra uma vez (pelo código do pedido, já no arquivo) |
| Aviso (webhook) ou reconsulta | O aviso do canal leva à reconsulta do recurso avisado |
| Conciliação | O repasse do canal contra o pedido; hoje pelo arquivo |
| Testes | apps/worker/src/marketplaces/adaptadores.test.ts; os testes da importação por arquivo |
| Publicação | A importação por arquivo está no ar (/relatorios/marketplaces e /relatorios/canais); a conexão pela API e os avisos assinados estão no ar desde 04/12 às 07:32 (b9f370e, lote 3), desligados até as chaves; os pedidos, o preço e o estoque pela API seguem bloqueados |
| Homologação | Não homologado |

### Meta: gasto e atribuição dos anúncios (Marketing API)

**Situação:** bloqueio externo · **Requisitos:** ORA-META-001, 003, 004 e 006

| Coluna | Detalhe |
|---|---|
| Documentação oficial e revisão | Oficial: Marketing API da Meta, a conferir ao ligar (nada implementado contra ela) |
| Operações necessárias | Importar o gasto por campanha e por dia; a atribuição às reservas e às vendas. Atribuição não prova causa |
| O que já existe | A origem e a campanha (UTM) da reserva do site (MKT-a); o gasto por arquivo do Gerenciador, com CPL, CPA, ROAS, margem e CAC e as devoluções (META-a, AUD-a) |
| Código que falta | A importação automática do gasto pela API |
| Acesso ou contrato que falta | A verificação da empresa na Meta e o acesso à conta de anúncios |
| Variáveis (só os nomes) | `META_APP_ID`, `META_APP_SECRET`, `META_SYSTEM_USER_TOKEN`, `META_AD_ACCOUNT_IDS` |
| Ambiente de teste | A conta de anúncios real, só leitura |
| Autenticação | O token de usuário do sistema |
| Limites | A confirmar |
| Idempotência | O mesmo dia e a mesma campanha entram uma vez (como no arquivo) |
| Aviso (webhook) ou reconsulta | Leitura periódica, sem aviso |
| Conciliação | O gasto contra o extrato da conta de anúncios |
| Testes | Os testes da importação por arquivo e do painel |
| Publicação | O painel por arquivo está no ar (/relatorios/anuncios) |
| Homologação | Não homologado |

### Meta: eventos de conversão (Conversions API)

**Situação:** código testado · **Requisitos:** ORA-META-005

| Coluna | Detalhe |
|---|---|
| Documentação oficial e revisão | Oficial, lida em 03/12/2026: a API de conversões (developers.facebook.com/docs/marketing-api/conversions-api: o envio, os parâmetros do evento, do cliente e da compra, o fbp e o fbc e a deduplicação com o pixel) e a resposta do pixel (marketing-api/reference/ads-pixel/events), na versão v27.0 da Graph API; as URLs no cabeçalho de apps/worker/src/meta/conversoes.ts (ADR-027) |
| Operações necessárias | Mandar à Meta, do servidor, a visita ao produto (ViewContent), o carrinho (AddToCart), o início da compra (InitiateCheckout) e a compra (Purchase) da loja online, cada um com o event_id, só de quem disse sim no aviso da loja |
| O que já existe | INTEG-MG (03/12): o aviso e a escolha no rodapé da loja (a decisão registrada no banco; a última vale), os eventos gravados pelo banco com o valor e os itens dele mesmo (o navegador não manda preço), a compra gerada pelo banco quando o pedido do site é pago ou atendido, a fila com o prazo de 167 horas e o envio pelo worker (apps/worker/src/meta/conversoes.ts e src/executar-medicao.ts, npm run medicao); sem as chaves, desligado ("aguardando chave") |
| Código que falta | Nada para os quatro eventos. Fora deste lote: o pixel no navegador (o event_id já serve para deduplicar quando ele vier), o reembolso e os dados do cliente (e-mail e telefone) |
| Acesso ou contrato que falta | O pixel da loja e o token da API de conversões (Gerenciador de Eventos), o sim do jurídico ao texto do aviso (D-048) e o sim do dono para agendar o worker |
| Variáveis (só os nomes) | `META_PIXEL_ID`, `META_SYSTEM_USER_TOKEN`, `META_TEST_EVENT_CODE` |
| Ambiente de teste | O código de teste do Gerenciador de Eventos (META_TEST_EVENT_CODE: os eventos aparecem em Testar eventos); aqui, os testes contra um transporte de mentira |
| Autenticação | O token de acesso da API de conversões (gerado no Gerenciador de Eventos ou de um usuário do sistema), só no worker |
| Limites | Até 1.000 eventos por pedido (o worker manda 100); o evento até 7 dias depois (o banco desiste em 167 horas); a Meta deduplica o mesmo event_id e event_name em 48 horas |
| Idempotência | O event_id é o identificador do evento no banco (o da compra é o do pedido); o evento enviado não volta à fila |
| Aviso (webhook) ou reconsulta | Não se aplica (envio); a resposta diz quantos eventos a Meta recebeu |
| Conciliação | Não se aplica; cada evento guarda a situação em cada destino (enviado, recusado, falhou ou sem consentimento) |
| Testes | apps/worker/src/meta/conversoes.test.ts; apps/worker/src/medicao/processar.test.ts; packages/banco/src/medicao-e-feeds.test.ts; apps/plataforma/src/app/loja/medicao.test.ts; apps/plataforma/src/lib/loja/medicao.test.ts |
| Publicação | No ar desde 04/12 às 07:32 (b9f370e, lote 3), desligado até as chaves e o D-048; a migration da medição aplicada no ora5g-dev às 07:08; o worker da medição fora do crontab até o sim do proprietário |
| Homologação | Não homologado |

### Meta: comércio (catálogo no Facebook e no Instagram)

**Situação:** código testado · **Requisitos:** O comércio pedido na orientação de 18/11, separado dos anúncios e das conversões; ORA-ONLINE-001 em parte (o mesmo catálogo e o mesmo estoque, sem outro sistema de venda)

| Coluna | Detalhe |
|---|---|
| Documentação oficial e revisão | Oficial, lida em 03/12/2026: os campos do catálogo (developers.facebook.com/docs/marketing-api/catalog/reference) e o feed programado (marketing-api/catalog/guides/scheduled-feeds); as URLs no cabeçalho de apps/plataforma/src/lib/loja/feeds.ts (ADR-027) |
| Operações necessárias | Publicar no catálogo da Meta (Facebook e Instagram) os produtos da loja online com estoque elegível, com o preço, a disponibilidade, as fotos e o link da página do produto |
| O que já existe | INTEG-MG (03/12): o feed em CSV em /loja/feed/meta.csv, com usuário e senha (a autenticação básica do HTTP), que o Commerce Manager busca no horário marcado: uma linha por variação com foto e estoque elegível (o banco decide: public.loja_feed_produtos), o menor preço entre as lojas, o link do produto e as fotos por um endereço estável (/loja/foto/...); sem a senha configurada, o endereço responde 404 ("aguardando chave") |
| Código que falta | Nada para o feed. Fora deste lote: a API do catálogo (empurrar a mudança na hora) e a venda dentro do Facebook ou do Instagram (a compra segue no site) |
| Acesso ou contrato que falta | A senha do feed no servidor, o catálogo no Commerce Manager e o feed programado cadastrado pelo dono |
| Variáveis (só os nomes) | `META_CATALOGO_SENHA_DO_FEED` |
| Ambiente de teste | Não há sandbox: o dono confere o resultado da primeira busca no Commerce Manager; aqui, os testes do formato, da senha e do banco |
| Autenticação | A autenticação básica do HTTP no feed (a senha só no servidor; o usuário não importa); o feed não usa token da Meta |
| Limites | Os campos nos tamanhos da Meta (o id até 100, o título até 200, a descrição até 9.999); até 10 fotos adicionais por item |
| Idempotência | O id é o da variação, o mesmo a cada busca (o feed vem inteiro a cada vez) |
| Aviso (webhook) ou reconsulta | Reconsulta: a Meta busca o feed no horário marcado pelo dono |
| Conciliação | Não se aplica; o preço e a disponibilidade vêm do banco a cada busca |
| Testes | apps/plataforma/src/lib/loja/feeds.test.ts; apps/plataforma/src/lib/loja/feeds-no-servidor.test.ts; packages/banco/src/medicao-e-feeds.test.ts |
| Publicação | No ar desde 04/12 às 07:32 (b9f370e, lote 3), desligado: o feed responde 404 até a senha dele no servidor; a migration aplicada no ora5g-dev às 07:08 |
| Homologação | Não homologado |

### Google Analytics 4 (Measurement Protocol)

**Situação:** código testado · **Requisitos:** O pedido do proprietário de 03/12 (os mesmos eventos da Meta, no Google, só com o consentimento); ORA-META-005 no que vale para o Google

| Coluna | Detalhe |
|---|---|
| Documentação oficial e revisão | Oficial, lida em 03/12/2026: o envio pelo Measurement Protocol (developers.google.com/analytics/devguides/collection/protocol/ga4/sending-events), a referência do protocolo e os eventos do comércio (protocol/ga4/reference e reference/events); as URLs no cabeçalho de apps/worker/src/google/ga4.ts (ADR-027) |
| Operações necessárias | Mandar ao fluxo de dados da web da Ora, do servidor, a visita ao produto (view_item), o carrinho (add_to_cart), o início da compra (begin_checkout) e a compra (purchase), só de quem disse sim no aviso da loja |
| O que já existe | INTEG-MG (03/12): o mesmo aviso, o mesmo registro no banco e a mesma fila da Meta; o envio pelo worker (apps/worker/src/google/ga4.ts), com o client_id do navegador na loja, a sessão de 30 minutos e o consentimento GRANTED, sem o endereço de internet nem o navegador; sem as chaves, desligado ("aguardando chave") |
| Código que falta | Nada para os quatro eventos. Fora deste lote: a tag do Google no navegador, o reembolso, o Google Ads e o Perfil da Empresa |
| Acesso ou contrato que falta | O ID da métrica e o segredo da API do Measurement Protocol do fluxo da web (GA4), o sim do jurídico ao texto do aviso (D-048) e o sim do dono para agendar o worker |
| Variáveis (só os nomes) | `GA4_MEASUREMENT_ID`, `GA4_API_SECRET` |
| Ambiente de teste | Os relatórios em tempo real do GA4, ao ligar; aqui, os testes contra um transporte de mentira |
| Autenticação | O segredo da API do Measurement Protocol (api_secret) na URL, só no worker |
| Limites | Até 25 eventos por pedido e o corpo com menos de 130 kB; o evento até 72 horas para trás (o banco desiste em 71 horas); a resposta 2xx não confirma que o evento estava certo |
| Idempotência | O evento enviado não volta à fila; a compra leva o transaction_id (o identificador do pedido) |
| Aviso (webhook) ou reconsulta | Não se aplica (envio) |
| Conciliação | Não se aplica; cada evento guarda a situação em cada destino |
| Testes | apps/worker/src/google/ga4.test.ts; apps/worker/src/medicao/processar.test.ts; packages/banco/src/medicao-e-feeds.test.ts; apps/plataforma/src/app/loja/medicao.test.ts |
| Publicação | No ar desde 04/12 às 07:32 (b9f370e, lote 3), desligado até as chaves e o D-048; a migration da medição aplicada no ora5g-dev às 07:08; o worker da medição fora do crontab até o sim do proprietário |
| Homologação | Não homologado |

### Google Merchant Center (feed dos produtos)

**Situação:** código testado · **Requisitos:** O pedido do proprietário de 03/12; ORA-ONLINE-001 em parte (o mesmo catálogo e o mesmo estoque, sem outro sistema de venda)

| Coluna | Detalhe |
|---|---|
| Documentação oficial e revisão | Oficial, lida em 03/12/2026: a especificação dos dados do produto (support.google.com/merchants/answer/7052112), o RSS 2.0 (answer/160589), a busca programada com usuário e senha (answer/14991445) e a taxonomia dos produtos do Google; as URLs no cabeçalho de apps/plataforma/src/lib/loja/feeds.ts (ADR-027) |
| Operações necessárias | Publicar no Merchant Center os produtos da loja online com estoque elegível, com o preço, a disponibilidade, as fotos e o link da página do produto |
| O que já existe | INTEG-MG (03/12): o feed em RSS 2.0 (o namespace g) em /loja/feed/google.xml, com usuário e senha, que o Merchant Center busca no horário marcado: o mesmo conteúdo do feed da Meta (public.loja_feed_produtos; as fotos por /loja/foto/...); sem a senha configurada, o endereço responde 404 ("aguardando chave") |
| Código que falta | Nada para o feed. Fora deste lote: a API do Merchant (empurrar a mudança na hora), o frete no feed (configurado no próprio Merchant Center), o Google Ads e o Perfil da Empresa |
| Acesso ou contrato que falta | A senha do feed no servidor, a conta do Merchant Center da Ora com o site da loja e a fonte de dados (busca programada) cadastrada pelo dono |
| Variáveis (só os nomes) | `GOOGLE_MERCHANT_SENHA_DO_FEED` |
| Ambiente de teste | Não há sandbox: o dono confere o diagnóstico da primeira busca no Merchant Center; aqui, os testes do formato, da senha e do banco |
| Autenticação | A autenticação básica do HTTP no feed (a senha só no servidor; o usuário não importa); o feed não usa chave do Google |
| Limites | Os campos nos tamanhos do Google (o id até 50, o título até 150, a descrição até 5.000); até 10 fotos adicionais por item |
| Idempotência | O id é o da variação, o mesmo a cada busca (o feed vem inteiro a cada vez) |
| Aviso (webhook) ou reconsulta | Reconsulta: o Merchant Center busca o feed no horário marcado pelo dono |
| Conciliação | Não se aplica; o preço e a disponibilidade vêm do banco a cada busca |
| Testes | apps/plataforma/src/lib/loja/feeds.test.ts; apps/plataforma/src/lib/loja/feeds-no-servidor.test.ts; packages/banco/src/medicao-e-feeds.test.ts |
| Publicação | No ar desde 04/12 às 07:32 (b9f370e, lote 3), desligado: o feed responde 404 até a senha dele no servidor; a migration aplicada no ora5g-dev às 07:08 |
| Homologação | Não homologado |

### Avisos no celular (Web Push)

**Situação:** homologado · **Requisitos:** O item 7 da onda 1 do plano (o dono aprova em um toque) e o aviso fora da tela do ORA-QUAL-006

| Coluna | Detalhe |
|---|---|
| Documentação oficial e revisão | Os padrões oficiais RFC 8291 e RFC 8188 (a cifra) e RFC 8292 (VAPID), implementados com o próprio Node e conferidos byte a byte com o exemplo da RFC (ADR-014) |
| Operações necessárias | Inscrever cada celular, mandar o aviso e retirar a inscrição que expirou |
| O que já existe | A inscrição em Minha conta, a fila no banco e o worker dos avisos (apps/worker/src/avisos), agendado a cada minuto desde 17/11 16:32 |
| Código que falta | Nada para o aviso de teste; as aprovações reais aparecem quando houver aprovações |
| Acesso ou contrato que falta | Nada (as quatro WEB_PUSH_* preenchidas, conferido só pelos nomes em 18/11) |
| Variáveis (só os nomes) | `NEXT_PUBLIC_WEB_PUSH_PUBLIC_KEY`, `WEB_PUSH_PRIVATE_KEY`, `WEB_PUSH_SUBJECT`, `WEB_PUSH_SEGREDO_DA_FILA` |
| Ambiente de teste | O próprio celular do dono |
| Autenticação | Chaves VAPID geradas no servidor; o segredo da fila só no worker |
| Limites | Os do serviço de push de cada navegador |
| Idempotência | Cada aviso da fila sai uma vez |
| Aviso (webhook) ou reconsulta | A inscrição expirada é retirada pela resposta do serviço de push |
| Conciliação | Não se aplica |
| Testes | apps/worker/src/avisos/*.test.ts |
| Publicação | No ar desde 17/11 |
| Homologação | O lote PWA-b aceito pelo proprietário em 17/11 (o aviso de teste) |

### E-mail de envio (SMTP)

**Situação:** configuração pendente · **Requisitos:** O convite de gente nova e o "esqueci minha senha" (ORA-ORG), os comprovantes por e-mail (opcionais)

| Coluna | Detalhe |
|---|---|
| Documentação oficial e revisão | Oficial: o SMTP próprio no Supabase (supabase.com/docs, auth-smtp), conferido em 06/11 |
| Operações necessárias | Mandar o convite, a troca de senha e, opcionalmente, o comprovante |
| O que já existe | Os modelos com o link que funciona em qualquer celular (/auth/confirmar); o worker de identidade |
| Código que falta | Nada |
| Acesso ou contrato que falta | A caixa nao-responda@ora5g.com.br no cPanel e o SMTP no painel do Supabase, com os dois modelos de e-mail |
| Variáveis (só os nomes) | `EMAIL_FROM`, `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASSWORD` |
| Ambiente de teste | Um e-mail de teste do próprio dono |
| Autenticação | Usuário e senha do SMTP, no painel do Supabase |
| Limites | Os do provedor do e-mail |
| Idempotência | O convite repetido não duplica a pessoa |
| Aviso (webhook) ou reconsulta | Não se aplica |
| Conciliação | Não se aplica |
| Testes | apps/worker/src/identidade.test.ts |
| Publicação | O convite funciona até o envio do e-mail, que espera o SMTP |
| Homologação | Não homologado |

### Maquininhas PicPay POS e PagSeguro

**Situação:** configuração pendente · **Requisitos:** ORA-PAY-009, ORA-PAY-010, ORA-PAY-013

| Coluna | Detalhe |
|---|---|
| Documentação oficial e revisão | A maquininha PicPay é registro manual no balcão: a documentação da API de e-commerce da PicPay não tem o QR de balcão. Online, o pedido do site paga pela Asaas e, desde 03/12, também pela PicPay (a linha própria, só com ela ligada). PagSeguro/PagBank permanece referência histórica de conciliação por arquivo. |
| Operações necessárias | Registrar o comprovante e conciliar pelo extrato |
| O que já existe | O registro do comprovante no PDV (L7a) e o extrato por arquivo com a conciliação assistida (EXT-a) |
| Código que falta | Nada por arquivo; a API, só com contrato |
| Acesso ou contrato que falta | Um extrato real de cada maquininha, como arquivo (18/11: nenhum carregado) |
| Variáveis (só os nomes) | Nenhuma ainda: os nomes entram com o contrato e o adaptador (nada inventado) |
| Ambiente de teste | Um extrato real com dados de teste |
| Autenticação | Não se aplica (arquivo) |
| Limites | Não se aplica |
| Idempotência | A mesma linha do extrato entra uma vez |
| Aviso (webhook) ou reconsulta | Não se aplica |
| Conciliação | O bruto, as taxas, o líquido e o que ainda vai cair, linha a linha (EXT-a) |
| Testes | Os testes dos extratos no banco e nas telas |
| Publicação | No ar (/pagamentos/extratos) |
| Homologação | Não homologado (falta o primeiro extrato real) |

### Extratos do banco e Pix

**Situação:** configuração pendente · **Requisitos:** ORA-FIN-006 e o Pix direto (D-011)

| Coluna | Detalhe |
|---|---|
| Documentação oficial e revisão | O extrato por arquivo (CSV, Excel ou OFX); a API Pix do banco só com a decisão D-011 |
| Operações necessárias | Conciliar o que caiu na conta |
| O que já existe | O extrato por arquivo e a conciliação assistida (EXT-a); cada linha com um uso só: uma venda, um repasse de marketplace ou fora da conta (AUD-c) |
| Código que falta | Nada por arquivo; a API Pix, só com a D-011 |
| Acesso ou contrato que falta | Um extrato real do banco; a decisão D-011 para a API |
| Variáveis (só os nomes) | Nenhuma ainda: os nomes entram com o contrato e o adaptador (nada inventado) |
| Ambiente de teste | Um extrato real |
| Autenticação | Não se aplica (arquivo); a API Pix pede certificado próprio |
| Limites | Não se aplica |
| Idempotência | A mesma linha do extrato entra uma vez e tem um uso só (AUD-c); repetir a conciliação ou o repasse devolve o que já estava gravado |
| Aviso (webhook) ou reconsulta | Não se aplica |
| Conciliação | Por linha do extrato (EXT-a) |
| Testes | Os testes dos extratos e os da linha com um uso só, inclusive com duas conexões num PostgreSQL de verdade (packages/banco/src/extratos.test.ts e linha-do-extrato-um-uso*.test.ts) |
| Publicação | No ar (/pagamentos/extratos) |
| Homologação | Não homologado |

### Frete, etiqueta e rastreio da loja online

**Situação:** bloqueio externo · **Requisitos:** O frete e a entrega do ORA-ONLINE-004

| Coluna | Detalhe |
|---|---|
| Documentação oficial e revisão | Nenhuma: a transportadora não foi escolhida |
| Operações necessárias | Cotar o frete, gerar a etiqueta, rastrear e devolver |
| O que já existe | A retirada na loja, com a reserva de 24 horas (ONLINE-b) e o pedido do site (ONLINE-d) |
| Código que falta | Tudo do frete, depois da escolha |
| Acesso ou contrato que falta | As decisões P10 e D-025 (o CNPJ da nota online, de onde sai o estoque, a transportadora) |
| Variáveis (só os nomes) | Nenhuma ainda: os nomes entram com o contrato e o adaptador (nada inventado) |
| Ambiente de teste | A confirmar |
| Autenticação | A confirmar |
| Limites | A confirmar |
| Idempotência | A projetar |
| Aviso (webhook) ou reconsulta | A confirmar |
| Conciliação | A projetar |
| Testes | Os testes da retirada na loja |
| Publicação | A retirada na loja está no ar |
| Homologação | Não homologado |

### Rein (sistema atual)

**Situação:** publicado · **Requisitos:** ORA-CAT-002 e ORA-INV-004

| Coluna | Detalhe |
|---|---|
| Documentação oficial e revisão | Sem API por decisão do projeto: só o arquivo de importação |
| Operações necessárias | Importar produtos, preços e o estoque de cada loja pela planilha |
| O que já existe | A importação do catálogo (REIN-a, AUD-b) e a carga do estoque por loja com prévia, decisão e aprovação (REIN-b, REIN-c); a leitura do relatório de verdade, provada com o arquivo original (REIN-d) |
| Código que falta | Nada para a importação nem para a carga |
| Acesso ou contrato que falta | As decisões do proprietário (a tabela de preço, o tipo das famílias e o código do produto) e o sim dele para a prévia; a planilha chegou em 23/11 e fica em ~/entrada/rein/, fora do GitHub |
| Variáveis (só os nomes) | Nenhuma ainda: os nomes entram com o contrato e o adaptador (nada inventado) |
| Ambiente de teste | A própria planilha, primeiro na prévia |
| Autenticação | Não se aplica |
| Limites | 5 MB e 10.000 linhas por arquivo; 3.000 produtos por loja |
| Idempotência | O mesmo arquivo da mesma loja devolve a mesma prévia; o aplicado não se aplica de novo |
| Aviso (webhook) ou reconsulta | Não se aplica |
| Conciliação | A data de corte, o saldo no sistema na data e a decisão de cada diferença |
| Testes | apps/plataforma/src/lib/importacao (com a prova do arquivo original, só no servidor) e lib/estoque; packages/banco/src/estoque-carga.test.ts |
| Publicação | No ar |
| Homologação | Não homologado (falta a importação de verdade e o aceite) |

### IA pela API da Claude (atendimento e análises)

**Situação:** código testado · **Requisitos:** ORA-AI-002 (sugestão de resposta), ORA-AI-003 (qualificação do contato), ORA-WHATS-007 (sugestão no atendimento, com os produtos com estoque), ORA-AI-004 (resumo verificável), ORA-PERF-010 (recomendação de campanha e meta com aprovação humana), ORA-AI-006 (custo e guarda), ORA-AI-007 (avaliação com casos de ataque) e ORA-AI-005 (a IA só sugere); D-030

| Coluna | Detalhe |
|---|---|
| Documentação oficial e revisão | Oficial, lida em 04/12/2026 pela skill claude-api (a referência da API da Claude e do SDK oficial em TypeScript, @anthropic-ai/sdk 1.17.0): o POST /v1/messages (platform.claude.com/docs/en/api/messages/create), o formato JSON da resposta (output_config.format), o pensamento adaptativo e o esforço, a recusa (stop_reason refusal), os erros e a tabela de preços por modelo. O que se usa e o que ficou de fora está na ADR-031 e no cabeçalho de apps/worker/src/ia/cliente.ts |
| Operações necessárias | Uma chamada por pedido ao POST /v1/messages, sem ferramenta e sem nova tentativa automática: a sugestão de resposta com a qualificação e os produtos com estoque da loja do turno; o resumo dos números que o banco calculou, com cada número conferido; as recomendações de campanha e meta; os 4 casos de ataque da avaliação. Nunca autoriza pagamento, desconto, crédito, nota ou ativação: a pessoa revisa, edita e envia, e a recomendação aprovada vira só rascunho |
| O que já existe | 04/12 (branch integ/ia-03dez): as funções no banco (permissões, fila, orçamento do mês com a reserva do pior caso, aviso de 80% no sino, bloqueio a 100%, base de conhecimento em versões, o texto do cliente mascarado antes de guardar e de mandar, a guarda dos textos por 30 dias, ajustável pelo Dono, e o rascunho da recomendação aprovada), o worker da IA (o cliente com o SDK oficial, o processamento, o verificador dos números e a avaliação), a tela /ia (orçamento e consumo, funções, base, resumo, recomendações e avaliação) e o componente da sugestão pronto para a conversa do WhatsApp, sem ligar. Desligado até a chave ("aguardando chave") |
| Código que falta | O agendamento do worker (npm run ia a cada minuto e npm run ia -- --limpar uma vez por dia), fora do crontab até o sim do proprietário; ligar o componente da sugestão na conversa do WhatsApp (Atendimento), na sessão que cuida daquela tela |
| Acesso ou contrato que falta | A chave da API criada pelo proprietário no Claude Console (platform.claude.com, Settings, API keys), com a conta da Anthropic com crédito e os termos comerciais aceitos (o uso dos dados pela API), colada na central em Integrações; o orçamento do mês e as funções que o Dono liga em IA |
| Variáveis (só os nomes) | `ANTHROPIC_API_KEY` |
| Ambiente de teste | A Anthropic não tem sandbox: o primeiro teste de verdade é a avaliação que o Dono pede na tela /ia, com um orçamento pequeno (4 chamadas); aqui, um servidor local no papel da API, com as respostas escritas à mão no formato oficial |
| Autenticação | A chave da API no cabeçalho (o SDK oficial manda Authorization: Bearer) e a versão da API (anthropic-version); só o worker lê a chave, do cofre da central; o site nunca a recebe (ADR-002, seção 2.5) |
| Limites | Os limites de uso da conta (requisições e tokens por minuto, por modelo) e o limite de gasto do mês no Claude Console; o 429 e o 529 não se repetem sozinhos: o pedido falha com o motivo e a pessoa pede de novo; o orçamento do Dono vem antes (a reserva do pior caso, com 8.000 tokens de saída) |
| Idempotência | Cada pedido leva a chave da tela (duas abas, um pedido); o worker não repete a chamada; a chamada sem resposta conta a reserva inteira no orçamento |
| Aviso (webhook) ou reconsulta | Não se aplica (a resposta vem na mesma chamada) |
| Conciliação | O custo estimado de cada chamada (os tokens que a API devolve, pela tabela de preços) fica no banco, por função e por dia; o Dono compara com o uso no Claude Console |
| Testes | packages/dominio/src/integracoes/ia/ia.test.ts; packages/banco/src/ia.test.ts e o inventário de autorização; apps/worker/src/ia/ (cliente, processar, executar e ponta-a-ponta, com as respostas no formato oficial); apps/plataforma/src/app/ia e src/lib/ia |
| Publicação | No ar desde 04/12 às 10:01 (df3efcc, lote 4), desligada até a chave; a migration aplicada no ora5g-dev às 09:40; a sugestão na conversa do WhatsApp desde as 12:24 (eefda4c, lote 5); o worker da IA fora do crontab até o sim do proprietário |
| Homologação | Não homologado |

### Monitoramento de erros

**Situação:** não iniciado · **Requisitos:** A observabilidade antes da produção

| Coluna | Detalhe |
|---|---|
| Documentação oficial e revisão | Opcional; o fornecedor a decidir antes da produção |
| Operações necessárias | Receber os erros do aplicativo e do worker |
| O que já existe | O log de tempos (ORA_MEDIR_TEMPOS) e a página /saude |
| Código que falta | A ligação com o fornecedor, se escolhido |
| Acesso ou contrato que falta | A escolha (opcional) |
| Variáveis (só os nomes) | `SENTRY_DSN` |
| Ambiente de teste | A homologação |
| Autenticação | O endereço do projeto no fornecedor |
| Limites | Os do plano do fornecedor |
| Idempotência | Não se aplica |
| Aviso (webhook) ou reconsulta | Não se aplica |
| Conciliação | Não se aplica |
| Testes | Os testes da /saude |
| Publicação | A /saude está no ar |
| Homologação | Não homologado |
