# ADR-028 — Os marketplaces pela API: a conta do vendedor, a reserva antes do anúncio e os pedidos pela fila

- **Data:** 03/12/2026 · **Situação:** proposta (lote MKTPL-b; no ar desde 04/12/2026 às 07:32 no `b9f370e` (lote 3), com a migration aplicada no `ora5g-dev` às 07:08; desligado até as chaves; revisão do Codex e aceite do proprietário pendentes; o worker dos marketplaces fora do crontab até o sim do proprietário) · **Requisitos:** ORA-MKTPL-001, ORA-MKTPL-002, ORA-MKTPL-005 e ORA-MKTPL-007
- **Pedido do proprietário (03/12):** escrever as integrações do Mercado Livre, da Shopee e do TikTok Shop pela documentação oficial, desligadas até as chaves.
- **Contrato:** só a documentação oficial, lida em 03/12/2026 e citada com o endereço no cabeçalho de cada adaptador (`apps/worker/src/marketplaces/<canal>/adaptador.ts`). O que a leitura não mostrou não foi suposto: a operação fica desligada e diz o motivo.
- **Sobre:** o ADR-018 (os pedidos por arquivo) continua valendo; este é o caminho pela API, ao lado dele.

## Decisões

1. **Um adaptador por canal, com a mesma interface** (`apps/worker/src/marketplaces/adaptadores.ts`): autorizar e renovar, ler o pedido, consultar os pedidos por período e sincronizar o anúncio. Cada operação é ligada (`true`) ou diz por que não está. Cada canal exporta `descricao.ts` (`{ id, nome, variaveis, documentacao }` e `estaLigada(ler)`) no worker e no site; as variáveis são lidas num lugar só, por `ler(nome)` (hoje o ambiente; depois da junção, o cofre da central). Sem as variáveis o canal fica desligado, diz "aguardando chave" com os nomes do que falta e não chama nada.
2. **A conexão da conta (OAuth):** o dono aperta Conectar (`POST /api/marketplaces/<canal>/conectar`, da mesma origem). O site cria o `state` (32 bytes aleatórios) e, no Mercado Livre, o par do PKCE S256; o banco guarda só a impressão (SHA-256) do `state` e o verificador, por 15 minutos e para essa pessoa. A volta (`GET /api/marketplaces/<canal>/retorno`) entrega o código ao banco, que confere o `state`. **Só o worker troca o código pelos tokens**, e os tokens ficam no banco **cifrados** (AES-256-GCM com `APP_ENCRYPTION_KEY`, que só o worker tem; o dado associado amarra o token ao canal, à conta e ao tipo). O site nunca vê token.
3. **A renovação:** o worker renova o token que vence em menos de 30 minutos. O refresh token do Mercado Livre é de uso único: a rotina roda com trava única, e o novo token é gravado antes de qualquer outra chamada. A renovação recusada marca a conta "conectar de novo" e os avisos dela esperam.
4. **O mesmo IMEI nunca é vendido duas vezes:** ligar um anúncio do canal a um produto de uma loja **reserva as unidades antes** de o worker mandar a quantidade ao canal; a quantidade no canal nunca passa do que está reservado no anúncio. O pedido pago liga as unidades reservadas ao pedido (a saída do estoque segue o fluxo da loja); o cancelado devolve as unidades ao anúncio. Encerrar zera no canal antes de devolver as unidades à loja. A sincronização confere a versão do anúncio: a mudança feita no meio da chamada é enviada de novo.
5. **Os avisos (webhooks) entram por uma rota pública que só confere e põe na fila** (`/api/webhooks/mercadolivre` e `/api/webhooks/tiktokshop`), fora do login e **sem a chave secreta do Supabase**: a função pública `marketplace_aviso_receber` aceita o aviso só com o token da fila, derivado do segredo do canal (HMAC-SHA256 com um rótulo fixo); o banco guarda só a impressão dele. No TikTok Shop, a assinatura do cabeçalho `Authorization` (HMAC-SHA256 do App Key seguido do corpo cru, com o App Secret) é conferida em tempo constante; a recusada é 401. **O Mercado Livre não assina o aviso:** o site confere o `application_id` do nosso app e a forma da documentação, e o worker lê o pedido de novo no canal com o token do vendedor (o aviso nunca vale sozinho).
6. **Idempotência por (canal, conta, pedido externo, evento):** o pedido e cada evento dele (pago, cancelado, devolvido, a data do repasse) entram uma vez só, por mais que o canal avise. **O id externo nunca substitui o interno:** o pedido do canal ganha o id nosso, e o do canal fica ao lado.
7. **A consulta periódica** completa o que o aviso não trouxe: por conta, desde o último ponto lido menos 10 minutos (no máximo 7 dias para trás). A falha que pode passar sozinha não avança o ponto lido.
8. **As tarifas e o repasse:** no Mercado Livre, a tarifa da venda por unidade (`sale_fee`) e a data da liberação do dinheiro (`money_release_date`) do pedido; o bruto, as tarifas e o líquido ficam separados (o recebimento é conciliado à parte).

## O que está ligado em cada canal

- **Mercado Livre:** a conexão com PKCE, a renovação, os avisos de `orders_v2`, a leitura e a consulta dos pedidos, a tarifa e a data do repasse, o preço e a quantidade do anúncio ligado (`PUT /items/{id}`; da variação, só a quantidade). **Fora, com o motivo no adaptador:** criar o anúncio pela API (o anúncio é criado no painel do canal e ligado aqui pelo código MLB…), o preço da variação e as devoluções pela API de reclamações (a devolução entra pela situação do pedido). O formato da data do filtro da consulta é o primeiro ponto a conferir na homologação.
- **TikTok Shop:** a conexão, a troca e a renovação dos tokens, as lojas autorizadas (`shop_cipher`), a assinatura das chamadas e os avisos assinados na fila. **Bloqueado, com o motivo:** os pedidos (os campos de valor não apareceram na leitura), o preço e o estoque, as finanças, as devoluções e a ligação do `shop_id` do aviso à conta (o vendedor é o `open_id`). Os avisos esperam na fila, sem perder nada.
- **Shopee:** bloqueada por inteiro. A documentação oficial (`open.shopee.com`) não abriu para leitura em 03/12/2026; guias de terceiros não contam como contrato. O adaptador tem a mesma interface e diz "aguardando contrato" em cada operação.

## Onde o proprietário pega cada variável (nunca pelo chat)

| Canal | Variáveis | Onde |
|---|---|---|
| Worker | `NEXT_PUBLIC_SUPABASE_URL`, `SUPABASE_SECRET_KEY`, `APP_ENCRYPTION_KEY` | As duas primeiras já existem no worker; a terceira é gerada no servidor (`openssl rand -base64 32`), com o sim do proprietário |
| Mercado Livre | `MERCADOLIVRE_APP_ID`, `MERCADOLIVRE_CLIENT_SECRET`, `MERCADOLIVRE_REDIRECT_URI` | O app no painel de desenvolvedores (developers.mercadolivre.com.br), com a conta vendedora: o Redirect URI idêntico a `https://ora5g.com.br/api/marketplaces/mercadolivre/retorno`, as notificações em `https://ora5g.com.br/api/webhooks/mercadolivre` com o tópico `orders_v2`, e o `offline_access` (para o refresh token) |
| TikTok Shop | `TIKTOKSHOP_APP_KEY`, `TIKTOKSHOP_APP_SECRET`, `TIKTOKSHOP_SERVICE_ID`, `TIKTOKSHOP_REDIRECT_URI` | O app no Partner Center (partner.tiktokshop.com): o Redirect URL `https://ora5g.com.br/api/marketplaces/tiktokshop/retorno` e o webhook `https://ora5g.com.br/api/webhooks/tiktokshop` |
| Shopee | `SHOPEE_ENVIRONMENT`, `SHOPEE_PARTNER_ID`, `SHOPEE_PARTNER_KEY`, `SHOPEE_REDIRECT_URI` | O cadastro de parceiro na Shopee Open Platform (open.shopee.com); mesmo com elas, a Shopee espera o contrato conferido |

Na plataforma, os nomes de Mercado Livre e TikTok Shop acima pertencem ao ambiente privado do servidor web. A abertura do OAuth e a verificação dos avisos usam esse ambiente. O retorno do OAuth usa a sessão do Dono e o pedido de conexão registrado para ele. A plataforma não recebe a chave administrativa do Supabase nem lê o Vault. Configuração presente na plataforma habilita a conexão, mas não comprova que o worker tenha credenciais ou esteja processando pedidos.

O worker lê as credenciais da organização no Vault e usa o ambiente para os campos ausentes. Ao cadastrar ou rotacionar as credenciais de um canal, o operador responsável atualiza os dois consumidores pelos canais privados correspondentes. A leitura de conferência e a liberação do processamento estão descritas no [guia de variáveis](../integracoes/VARIAVEIS_DE_AMBIENTE.md).

`MERCADOLIVRE_WEBHOOK_PATH` não é mais lida: os caminhos são fixos no código (`caminhoDoAviso` e `caminhoDoRetorno`, em `@ora5g/dominio/marketplaces`).

## Consequências

1. O dono conecta a conta, liga cada anúncio a um produto e a uma loja, e os pedidos pagos entram sozinhos, sem planilha, com o IMEI reservado antes de ir ao canal.
2. Nenhum token do vendedor fica legível no banco, no site, no log ou no Git. Trocar a `APP_ENCRYPTION_KEY` pede conectar as contas de novo (o worker marca a conta).
3. **Desligado até:** as variáveis gravadas no servidor (nunca pelo chat), a migration aplicada pela integração e o worker agendado (`npm run marketplaces -w @ora5g/worker`, com trava única) com o sim do proprietário.
4. **Reverter:** a reversão da migration tira as tabelas e as funções novas; o worker e o site sem a migration dizem "aguardando chave" ou recusam o aviso com 503, e o canal manda de novo.
