# Variáveis de ambiente e credenciais — Ora 5G Platform

**Data:** 06/11/2026 · **Autor:** Claude Code · **Revisor esperado:** Codex + proprietário
**Arquivo modelo:** `.env.example` (raiz do repositório)
**Status:** proposta. **O que falta e como gravar sem passar pelo chat: `docs/PENDENCIAS_DO_PROPRIETARIO.md` (seção 4).** Nomes de variáveis são nossos; os **tipos de credencial** foram conferidos na documentação de cada plataforma na data acima. Itens "a confirmar" serão revalidados no momento da integração.

---

## 1. Regras de ouro

1. **Nenhum valor real entra no Git, no chat, em print ou em log.** O `.env.example` só tem nomes.
2. **Cada ambiente tem suas próprias chaves:** desenvolvimento, homologação e produção nunca compartilham credenciais.
3. **`NEXT_PUBLIC_` vai para o navegador.** Só endereços e chaves públicas usam esse prefixo.
4. **Credenciais do aplicativo ficam no `.env`; tokens de cada loja/conta ficam no banco, criptografados** com `APP_ENCRYPTION_KEY`. Motivo: Mercado Livre, Shopee e TikTok Shop entregam tokens que **vencem em horas** e são renovados automaticamente. Se ficassem no `.env`, o sistema pararia a cada vencimento.
5. **O sistema confere na inicialização** se as variáveis obrigatórias existem e recusa subir com configuração incompleta. Integração sem credencial aparece como **"desligada"** no painel — nunca finge funcionar.
6. **Troca de chave (rotação)** documentada: se uma chave vazar, troca-se no painel do fornecedor e no servidor, sem mudar código.
7. **Central de integrações do Dono (03/12/2026, ADR-026):** o Dono também pode colar as chaves das integrações na tela `/integracoes`. A chave vai ao cofre do banco (Supabase Vault) e nunca volta à tela; o worker lê primeiro o cofre e, sem valor nele, o ambiente, nome a nome. A infraestrutura (Supabase, Web Push, `APP_`, `ORA_`, `CRON_` e as outras) e os controles da Nogle continuam só no servidor.

---

## 2. Tabela de credenciais

| # | Grupo | Variáveis | O que é / onde se obtém | Quem providencia | Status |
|---|---|---|---|---|---|
| 1 | Aplicação | `APP_ENV`, `NEXT_PUBLIC_APP_URL`, `APP_TIMEZONE`, `APP_DEFAULT_CURRENCY`, `LOJA_ONLINE_ORGANIZACAO` (a organização que a loja online mostra; vazia, a loja fica desligada, ONLINE-a), `ORA_MEDIR_TEMPOS` (com `1`, o servidor escreve no log uma linha por ida ao banco, só com o caminho e o tempo; vazia, que é o normal, fica desligado; VEL-a, ADR-010), `ORA_NOTA_NA_VENDA` (NFE55-b, EM ESPERA desde a revisão de 27/11/2026: fica vazia e fora da lista do web até a etapa B2, e a tela da venda leva à ficha do cliente, como antes; não ligar) | Configuração geral | Claude/Codex | Pronto para usar |
| 1 | Aplicação | `APP_ENCRYPTION_KEY` | Chave aleatória gerada por nós (`openssl rand -base64 32`), uma por ambiente | Administrador, no servidor | Pronto para usar |
| 1 | Aplicação | `CRON_SECRET` | Senha aleatória das rotinas automáticas | Administrador | Pronto para usar |
| 2 | Supabase | `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`, `SUPABASE_SECRET_KEY`, `DATABASE_URL` | Painel do projeto Supabase → configurações de API e banco. **`DATABASE_URL` deve ser a do pooler compartilhado em modo sessão (porta 5432)**, porque a conexão direta é só IPv6 e o servidor é só IPv4 (ADR-001) | Proprietário cria o projeto; Claude configura | Projeto `ora5g-dev` criado em 07/11; endereço e chave pública configurados. Chave secreta e `DATABASE_URL` pendentes: ver `docs/PENDENCIAS_DO_PROPRIETARIO.md` |
| 3 | E-mail | `EMAIL_FROM`, `SMTP_*` | Servidor de e-mail do domínio `ora5g.com.br` (HostGator) ou serviço de envio transacional | Proprietário | A definir |
| 4 | Avisos no celular (PWA-b, ADR-014) | `NEXT_PUBLIC_WEB_PUSH_PUBLIC_KEY`, `WEB_PUSH_PRIVATE_KEY`, `WEB_PUSH_SUBJECT`, `WEB_PUSH_SEGREDO_DA_FILA` | Gerados no servidor pelo Claude Code, com a autorização do proprietário (17/11/2026); a pública vai ao navegador, a privada e o segredo da fila só ao worker dos avisos | Claude Code | Gravados na homologação em 17/11; o worker dos avisos roda a cada minuto desde 17/11 (16:32) |
| 5 | Nogle | `NOGLE_API_BASE_URL`, `NOGLE_AUTH_KEY_TYPE`, `NOGLE_ACCESS_KEY`, `NOGLE_SECONDARY_KEY` | Documentação oficial: login `POST /auth/token` com chave do tipo **franquia, marca/MVNO ou PDV**; devolve token temporário. Só no ambiente do **worker** (ADR-005) | Proprietário (chave já existe) | **Tipo da chave: marca** (conferido no login de verdade em 24/11/2026, com o sim do proprietário para só consultar; gravado no ambiente da homologação em 24/11) |
| 5 | Ora Connect (controles, sem segredo) | `NOGLE_OPERACOES_HABILITADAS`, `NOGLE_GET_COM_CORPO`, `NOGLE_CONSULTA_PAGAMENTO`, `NOGLE_TRANSFERENCIAS` (CONNECT-e: "habilitada" liga o envio dos pedidos de transferência do dono), `NOGLE_ACOES` (CONNECT-j: "habilitada" liga o envio das ações na Nogle do dono e dos gerentes), `ORA_ORGANIZACAO_ID`, `CONNECT_UFS` | Definidos por nós depois da homologação com a Nogle (ADR-005) | Claude, com aceite do proprietário | Vazios até homologar |
| 6 | Fiscal | `FISCAL_PROVIDER`, `FISCAL_API_BASE_URL`, `FISCAL_API_TOKEN`, `FISCAL_ENVIRONMENT` | Provedor de emissão por API, a contratar | Proprietário + contador | **Bloqueado** (provedor e contador) |
| 7 | PicPay online (o Pix do pedido do site, 03/12/2026, ADR-030; a maquininha segue manual) | `PICPAY_AMBIENTE`, `PICPAY_CLIENT_ID`, `PICPAY_CLIENT_SECRET`, `PICPAY_WEBHOOK_SECRET` | `PICPAY_AMBIENTE`: `sandbox` ou `producao`. `PICPAY_CLIENT_ID` e `PICPAY_CLIENT_SECRET`: Painel PicPay Empresas (painel-empresas.picpay.com) → Integrações → a integração do checkout → "Gerar token" (no teste, o cartão "Teste Checkout API"); **o segredo só aparece uma vez**. `PICPAY_WEBHOOK_SECRET`: Ajustes → Meu checkout → ligar a "URL de notificação" com `https://ora5g.com.br/api/pagamentos/picpay` e salvar; o painel mostra o token uma vez só (ele vem no cabeçalho `Authorization` de cada aviso). As quatro exigem o contrato do e-commerce da PicPay. Só no worker da PicPay: o site não recebe nenhuma | Proprietário | A gerar (as de teste primeiro); sem as quatro, a PicPay fica desligada e não aparece no carrinho |
| 7 | PagBank link | `PAGBANK_ENVIRONMENT`, `PAGBANK_API_TOKEN` | Conta PagBank → Venda online → Integrações → Gerar token (sandbox: Portal do Desenvolvedor → Tokens) | Proprietário | Não escolhido (24/11: a Asaas, D-052) |
| 7 | Asaas (o pagamento pelo site, PAY-014a, ADR-025) | `ASAAS_API_KEY`, `ASAAS_EMAIL_DOS_AVISOS` | A chave da API da conta Asaas (a de teste, numa conta do sandbox, começa com `$aact_hmlg_`, e a de produção com `$aact_prod_`: o ambiente sai daí, desde 14/12/2026; a documentação oficial, docs.asaas.com, seção de autenticação). Só no worker dos pagamentos: o site não recebe a chave. O token do aviso é gerado pelo worker | Proprietário | A gerar (a de teste primeiro) |
| 8 | WhatsApp oficial (WHATS-b, ADR-029) | `WHATSAPP_BUSINESS_ACCOUNT_ID`, `WHATSAPP_PHONE_NUMBER_ID`, `WHATSAPP_ACCESS_TOKEN`, `WHATSAPP_APP_SECRET`, `WHATSAPP_WEBHOOK_VERIFY_TOKEN`, `WHATSAPP_GRAPH_API_VERSION` | App na Meta for Developers com produto WhatsApp; token permanente de **Usuário do Sistema** no Gerenciador de Negócios; verificação da empresa na Meta; o segredo do app no painel do app; o token da verificação gerado por nós e cadastrado no aviso (webhook) do app, com o endereço `https://ora5g.com.br/api/whatsapp/aviso`. O worker do WhatsApp lê todas; o web recebe só `WHATSAPP_APP_SECRET` e `WHATSAPP_WEBHOOK_VERIFY_TOKEN` (a rota do aviso) | Proprietário (conta Meta da empresa) | A criar; o código está pronto e desligado ("aguardando chave") |
| 9 | Meta Ads | `META_APP_ID`, `META_APP_SECRET`, `META_SYSTEM_USER_TOKEN`, `META_AD_ACCOUNT_IDS`, `META_PIXEL_ID` | Mesmo app Meta, com permissão de leitura de anúncios; IDs das contas de anúncio | Proprietário | A criar; permissões a confirmar |
| 9 | Meta: API de conversões (INTEG-MG, ADR-027) | `META_PIXEL_ID`, `META_SYSTEM_USER_TOKEN`, `META_TEST_EVENT_CODE` (opcional) | O ID do pixel (conjunto de dados) e o token de acesso da API de conversões: **Gerenciador de Eventos da Meta → o pixel da loja → Configurações → API de conversões → Gerar token de acesso** (ou o token de um usuário do sistema do Gerenciador de Negócios com acesso ao pixel). O código de teste fica em **Gerenciador de Eventos → Testar eventos**. O pixel vai ao site (liga o aviso da medição) e ao worker; o token, só ao worker da medição | Proprietário | Escrito e desligado ("aguardando chave") |
| 9 | Meta: catálogo (INTEG-MG, ADR-027) | `META_CATALOGO_SENHA_DO_FEED` | Uma senha longa criada por nós (24 ou mais letras, sem espaço nem dois-pontos), gravada no servidor e posta no **Commerce Manager → Catálogo → Fontes de dados → Feed programado** (o endereço `https://<site>/loja/feed/meta.csv`, com usuário e senha) | Administrador, no servidor; o proprietário cadastra o feed | Escrito e desligado ("aguardando chave") |
| 9b | Google Analytics 4 (INTEG-MG, ADR-027) | `GA4_MEASUREMENT_ID`, `GA4_API_SECRET` | **GA4 → Administrador → Fluxos de dados → o fluxo da web da loja**: o ID da métrica (`G-...`) e, em **Chaves secretas da API do Measurement Protocol → Criar**, o segredo. O ID vai ao site (liga o aviso da medição) e ao worker; o segredo, só ao worker | Proprietário | Escrito e desligado ("aguardando chave") |
| 9b | Google Merchant Center (INTEG-MG, ADR-027) | `GOOGLE_MERCHANT_SENHA_DO_FEED` | Uma senha longa criada por nós (24 ou mais letras, sem espaço nem dois-pontos), gravada no servidor e posta no **Merchant Center → Configurações → Fontes de dados → Adicionar produtos de um arquivo → Busca programada → Adicionar informações de autenticação** (o endereço `https://<site>/loja/feed/google.xml`) | Administrador, no servidor; o proprietário cadastra a fonte | Escrito e desligado ("aguardando chave") |
| 10 | Mercado Livre | `MERCADOLIVRE_APP_ID`, `MERCADOLIVRE_CLIENT_SECRET`, `MERCADOLIVRE_REDIRECT_URI`, `MERCADOLIVRE_WEBHOOK_PATH` | Criar aplicativo no portal de desenvolvedores do Mercado Livre. O endereço de retorno deve ser **idêntico** ao cadastrado. O token do vendedor dura **6 horas** e é renovado com o refresh token | Proprietário (conta vendedor) | A criar |
| 11 | Shopee | `SHOPEE_ENVIRONMENT`, `SHOPEE_PARTNER_ID`, `SHOPEE_PARTNER_KEY`, `SHOPEE_REDIRECT_URI` | Cadastro como parceiro na Shopee Open Platform; cada loja autoriza o app e gera `shop_id` + tokens | Proprietário | A criar; aprovação de parceiro depende da Shopee |
| 12 | TikTok Shop | `TIKTOKSHOP_APP_KEY`, `TIKTOKSHOP_APP_SECRET`, `TIKTOKSHOP_SERVICE_ID`, `TIKTOKSHOP_REDIRECT_URI` | App no TikTok Shop Partner Center; cada loja autoriza e gera token + `shop_cipher` | Proprietário | A criar; detalhes a confirmar na documentação oficial do Partner Center |
| 13 | Monitoramento | `SENTRY_DSN` | Serviço de monitoramento de erros (opcional) | A decidir | Opcional |
| 14 | IA pela API da Claude (04/12/2026, ADR-031) | `ANTHROPIC_API_KEY` | A chave da API da Anthropic: **Claude Console (platform.claude.com) → Settings → API keys → Create key**, numa conta da organização com crédito e com os termos comerciais da Anthropic aceitos (eles regem o uso dos dados enviados pela API). Colada pelo Dono na central (Integrações); só o worker da IA a lê. O site não recebe | Proprietário | Escrito e desligado ("aguardando chave") |

**Sem credencial por decisão do projeto:** Rein (só CSV), PayJoy e Aiva (lançamento manual), maquininhas PicPay POS e PagSeguro (conciliação por comprovante/extrato).

---

## 3. Tokens que ficam no banco (não no `.env`)

| Plataforma | O que é guardado por loja/conta | Validade (conforme documentação) |
|---|---|---|
| Mercado Livre | `user_id`, access token, refresh token | Access token de 6 h; o refresh token muda a cada renovação e precisa ser salvo de novo |
| Shopee | `shop_id`, access token, refresh token | Tokens de curta duração com renovação periódica |
| TikTok Shop | `shop_cipher`, access token, refresh token | Com data de expiração informada na resposta |
| Nogle | Token temporário do login | Pedido de novo quando expira (guardado só em memória/cache) |
| PicPay | Token de acesso do OAuth (o da cobrança online: 5 minutos) | Pedido de novo quando expira (só na memória do worker) |

Tabela prevista: `integration_accounts` (plataforma, loja/conta, status, tokens criptografados, validade, último erro) + `integration_events` (registro de cada chamada e aviso recebido, sem dados sensíveis em claro).

---

### Conferência e processamento das filas configuradas na Central

O worker do WhatsApp, o de medição e o de marketplaces consultam no Vault apenas os nomes de seus canais. Para cada nome ausente no cofre, leem o ambiente oficial. Se a consulta falhar de forma inesperada, a rodada para antes de consumir a fila. Vínculo por loja, consentimento e verificações de contrato continuam aplicáveis.

Com `--conferir`, o executável avalia a configuração e termina antes de consumir qualquer fila. Quando um canal usa o Vault, a execução exige `--processar=CANAL` para aquele canal. Os nomes aceitos são `whatsapp`, `google`, `meta`, `mercado_livre`, `shopee` e `tiktok_shop` nos respectivos workers. Um canal configurado exclusivamente pelo ambiente conserva o comportamento de sua chamada anterior. Para apenas conferir, use sempre `--conferir`. Agendamento ou envio depende de autorização específica.

Uma fila com configuração válida vinda da Central que aguarda liberação escreve `FILA_PAUSADA_CENTRAL` no stderr, com o nome do canal e o motivo. A pausa é intencional e preserva a saída 0. A conferência explícita e os canais fora da seleção não emitem esse alerta. Uma falha inesperada do cofre interrompe a rodada destes três workers com saída 1. Ora Connect e pagamentos mantêm o comportamento definido no ADR-026, com aviso e leitura do ambiente caso o cofre fique indisponível.

## 4. Ordem de ativação sugerida (alinhada ao plano de 6 meses)

| Mês | Credenciais necessárias |
|---|---|
| 1 | Aplicação, Supabase, e-mail, notificação no celular |
| 2 | PicPay e PagBank (link de pagamento) |
| 3 | Nogle; fiscal (se o provedor estiver pronto); WhatsApp oficial (para OS e nota) |
| 4 | Fiscal em produção |
| 5 | Mercado Livre |
| 6 | TikTok Shop, Meta Ads |
| Depois | Shopee |

Recomendação: **iniciar já** os cadastros que dependem de aprovação externa e demoram — verificação da empresa na Meta (WhatsApp e Ads), cadastro de parceiro na Shopee e app no TikTok Shop Partner Center — mesmo que a integração venha depois.

---

## 5. O que a Meta entrega e o que vem do próprio sistema

| Informação | Fonte |
|---|---|
| Gasto, alcance, cliques, leads e custo por lead das campanhas | **Meta Ads (Marketing API)** |
| Qual anúncio originou a conversa no WhatsApp | **WhatsApp oficial** (dados de origem do anúncio na mensagem) |
| Vendas por vendedor, meta do mês, quem bateu ou não, incentivos | **Banco da própria Ora** (PDV, turnos, metas e regras de comissão) |
| Retorno da campanha (gasto × vendas geradas) | **Cruzamento na Ora**: campanha → conversa → cliente → venda → vendedor |

Ou seja: as métricas de vendedor e metas **não dependem de credencial externa** — nascem dos lançamentos no sistema. A Meta só acrescenta o lado da campanha.

---

## 6. Fontes consultadas (06/11/2026)

INTEG-MG (lidas em 03/12/2026): a API de conversões da Meta (https://developers.facebook.com/docs/marketing-api/conversions-api/using-the-api e os parâmetros em .../conversions-api/parameters), o catálogo da Meta (https://developers.facebook.com/docs/marketing-api/catalog/reference e o feed programado em .../catalog/guides/scheduled-feeds), o Measurement Protocol do GA4 (https://developers.google.com/analytics/devguides/collection/protocol/ga4/sending-events e a referência em .../protocol/ga4/reference) e a especificação dos produtos do Merchant Center (https://support.google.com/merchants/answer/7052112, o RSS em .../answer/160589 e a busca programada em .../answer/14991445).


- Nogle: https://docs.nogle.tech/
- Mercado Livre — autenticação e autorização: https://developers.mercadolivre.com.br/pt-br/autenticacao-e-autorizacao
- PicPay — Link de Pagamento, autenticação: https://developers-business.picpay.com/payment-link/en/docs/authentication
- PagBank — token de autenticação: https://developer.pagbank.com.br/docs/token-de-autenticacao
- Shopee Open Platform v2 (assinatura e tokens, via SDKs da comunidade; confirmar no portal oficial): https://open.shopee.com/developer-guide
- TikTok Shop (app key/secret, shop cipher, via SDKs da comunidade; confirmar no Partner Center): https://partner.tiktokshop.com/doc
- WhatsApp Cloud API (IDs, token de Usuário do Sistema, segredo do app, token de verificação): documentação Meta for Developers
