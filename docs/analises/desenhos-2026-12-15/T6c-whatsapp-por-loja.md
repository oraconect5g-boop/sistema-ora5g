# WhatsApp por loja, com o dono vendo todas — desenho (15/12/2026)

**Requisito:** ORA-WHATS-002, a caixa de entrada com vários atendentes e a atribuição à loja e ao vendedor ("parcial"
em `docs/alinhamento/status-requisitos.json`). Toca também a decisão pendente D-021, que pergunta quais números entram
na API oficial (`docs/10_DECISOES_PENDENTES.md:27`).

**Situação:** só desenho, nada implementado. É o pedido do dono na tarefa 6c da versão única de 15/12, e a
implementação espera o sim dele.

**Onde ficam os arquivos:**

- as migrations ficam em `packages/banco/supabase/migrations/` e são citadas pelo nome do arquivo;
- `app/` e `lib/` ficam em `apps/plataforma/src/`.

As linhas foram conferidas no commit `c51c758f`. A migration da caixa de entrada,
`20261203203331_whatsapp_caixa_de_entrada.sql`, aparece abaixo só como "a caixa".

## 1. O pedido

- Cada loja com as suas conversas do WhatsApp.
- O dono vê todas.

## 2. O que já existe (conferido no código)

O WhatsApp oficial está escrito e **desligado até as seis chaves da Meta** (ADR-029, decisão 7). A pendência F1
(`docs/PENDENCIAS_DO_PROPRIETARIO.md:32`) é a verificação da empresa na Meta, o número e o modelo.

### Cada conversa já tem loja

- **A conversa** (`privado.whatsapp_conversas`, a caixa `:149-169`) guarda a loja (`unidade_id`) e quem atende
  (`atendente_id`). Cada contato tem **uma conversa aberta por vez** (`:170`).
- **Quando o cliente escreve**, o worker aplica o aviso da Meta (`whatsapp_worker_aviso_aplicar`, `:1606`):
  - acha a rede pelo número que recebeu (`:1649`);
  - abre a conversa na loja que `privado.whatsapp_rotear` escolhe (`:1682`).
- **A regra da loja** (`privado.whatsapp_rotear`, `:402-417`), nesta ordem:
  1. a loja da última conversa do contato;
  2. a loja da última compra do cliente;
  3. a loja padrão da rede (`whatsapp_configuracoes.unidade_padrao_id`, `:113`);
  4. sem loja, para a gerência da rede escolher.
- **A gerência muda a loja** com motivo (`atendimento_transferir`, `:923`), e a mudança fica na história.

### Um número só para a rede

- `privado.whatsapp_numeros` (`:97-106`) tem um índice único por rede (`:107`): **um número por rede**.
- O dono liga o número em Conversas do WhatsApp, Ajustes (`atendimento_ajustar`, `:1294-1300`). A função recusa um
  segundo número na mesma rede (`:1300`).
- O worker lê um único `WHATSAPP_PHONE_NUMBER_ID` (`apps/worker/src/whatsapp/configuracao.ts:49`) e manda tudo por
  ele (`apps/worker/src/whatsapp/meta.ts:251`).
- A fila de saída é lida pelo número (`whatsapp_worker_saidas`, `:1744`), que leva à rede (`:1752`).

### Quem vê o quê, hoje

A lista da caixa é `atendimento_caixa` (`:670`). Ela vale **para a loja do turno**:

- **quem atende** (`crm.atender`) vê as conversas sem dono e as suas, na loja do turno;
- **a gerência da loja** (`crm.gerir` na loja, `:695`) vê todas as da loja do turno;
- **a gerência da rede**, que na prática é o dono (`crm.gerir` com vínculo na rede inteira, `:696`, por
  `privado.organizacoes_com_permissao`, `20261107151305_correcoes_revisao_codex.sql:12-23`), vê também as sem loja.

A trava está em `:755-757`: a conversa entra na lista se é da loja do turno ou se não tem loja. Os filtros
(`:691`) são `padrao`, `minhas`, `sem_dono`, `loja`, `sem_loja`, `encerradas` e `cliente`. As contagens
(`:716-729`) seguem a mesma trava.

Abrir uma conversa passa por `privado.whatsapp_conversa_de_quem_chama` (`:483-507`), com a mesma regra (`:498-504`).
Todas as ações da conversa usam essa função: ler (`atendimento_conversa`, `:784`), atribuir (`:873`), transferir
(`:937`), responder (`:979`), mandar modelo (`:1013`), começar (`:1092`), etiquetar (`:1121`), encerrar (`:1159`) e
ligar ao cliente (`:1189`).

**Resultado:** cada loja já tem as suas conversas. O dono vê a loja em que entrou e as sem loja. **Para ver outra
loja, ele troca de loja** (`/escolher-loja`).

### Na tela

- O menu "Conversas" está em `lib/acesso/menu.ts:49`, para quem tem `crm.atender`.
- Os filtros da tela estão em `lib/atendimento/regras.ts:5-7`. A tela mostra "Da loja" só para a gerência e "Sem loja"
  só para a rede (`app/atendimento/page.tsx:73-74`).
- Cada linha da lista mostra o selo "Sem loja" quando falta a loja (`app/atendimento/page.tsx:40`). O nome da loja já
  vem do banco em cada linha (a caixa `:738`), mas a tela não o mostra.
- A lista vazia diz "As conversas chegam pelo WhatsApp oficial da rede e aparecem na loja do turno."
  (`app/atendimento/page.tsx:143`).

### KPA

As branches paralelas (`sistema/kpa` e `sistema/fechamento-correcoes-2026-12-11`) não têm nada na caixa de entrada além
do que já está na `main`. Não há nada a reaproveitar.

## 3. Duas formas de atender o pedido

### Opção A: um número da rede e o filtro "Todas as lojas" (recomendada)

Como já funciona, cada conversa cai numa loja. O que falta é o dono ver todas sem trocar de loja.

1. **Na lista**, o dono ganha o filtro **"Todas as lojas"**: as conversas abertas de todas as lojas da rede, com o
   nome da loja em cada linha.
2. **Ao abrir** uma conversa de outra loja, o dono age como a gerência daquela loja: lê, passa para alguém, transfere,
   responde. A conversa continua na loja dela.
3. **No filtro do cliente** (`/atendimento?cliente=`), o dono vê as conversas desse cliente em todas as lojas.
4. **A gerência da loja e quem atende não mudam:** continuam só na loja do turno.

**Não é poder novo.** O dono já faz tudo isso hoje trocando de loja, porque o vínculo dele vale na rede inteira. A
opção A só tira a troca. Por isso:

- a decisão 6 da ADR-029 ("o Dono, também as sem loja") passa a dizer "o Dono, todas as lojas", num adendo;
- dá para voltar atrás: a reversão devolve as duas funções às versões da caixa.

### Opção B: um número por loja (grande; só se o dono quiser números diferentes)

Cada loja teria o seu número de WhatsApp. A mensagem que chega no número da loja X cai na loja X, e o dono vê todas
pela opção A. Precisa de:

- **`privado.whatsapp_numeros` ganhar a loja** (`unidade_id`). O índice único por rede (`:107`) vira um por loja.
- **`atendimento_ajustar` ligar o número a uma loja**, recusando a loja que já tem número (hoje recusa o segundo da
  rede, `:1300`).
- **A conversa nova cair na loja do número** que recebeu (`:1682`). O número sem loja segue a regra de hoje
  (`whatsapp_rotear`).
- **A conversa ficar presa ao número.** Hoje o contato tem uma conversa aberta só (`:170`): o cliente que escreve para
  duas lojas cairia na mesma conversa. A conversa ganha o número, e o índice passa a ser por contato e número.
- **A saída sair pelo número da conversa.** `whatsapp_worker_saidas` (`:1744`) e o envio do worker
  (`apps/worker/src/whatsapp/meta.ts:251`) passam a separar por número.
- **O worker ler vários números**, no lugar de um só `WHATSAPP_PHONE_NUMBER_ID`
  (`apps/worker/src/whatsapp/configuracao.ts:49`).
- **Cada número registrado na conta da Meta.** Se os modelos aprovados valem para todos os números da mesma conta, ou
  se cada número pede os seus, tem de ser conferido na documentação oficial da Meta antes; não foi lido nesta
  rodada, e nada aqui inventa essa regra.

A reversão da opção B recusa voltar quando já houver mais de um número ligado.

## 4. Tabelas e funções novas

### Opção A

Nenhuma tabela nova e nenhuma função nova. Uma migration nova:

- com versão depois de `20261214200000` e a reversão de mesmo nome em `packages/banco/supabase/reversao/`;
- redefine **`public.atendimento_caixa(p_filtro text, p_cliente uuid)`**, a partir da caixa `:670-770`:
  - aceita o filtro `rede` só quando `v_rede` é verdadeiro; para os outros, "Filtro inválido" (22023), como hoje;
  - a trava de `:755-757` ganha `or (v_rede and v_filtro in ('rede', 'cliente'))`;
  - as contagens (`:716-729`) ganham `rede`, a soma das abertas de todas as lojas;
  - continua `stable` e SECURITY DEFINER, com `set search_path = ''`;
- redefine **`privado.whatsapp_conversa_de_quem_chama(p_conversa uuid)`**, a partir da caixa `:483-507`: a conversa de
  qualquer loja da rede passa para quem tem `crm.gerir` na rede inteira.

O que fica igual:

- a assinatura das duas funções. A contagem de funções expostas (303, `packages/banco/src/autorizacao-funcoes.test.ts:1713`)
  não muda, e `lib/supabase/tipos-banco.ts` também não;
- quem pode: `crm.atender` na loja do turno para entrar na caixa; a visão da rede só para `crm.gerir` com vínculo na
  rede inteira;
- as ações (atribuir, transferir) já conferem a permissão na loja da conversa, não na do turno (`:875` e `:938`).

### Opção B

Tudo da opção A, e mais:

- `privado.whatsapp_numeros.unidade_id`, com a chave estrangeira para a loja e o índice que o teste de higiene pede
  (`packages/banco/src/higiene-do-esquema.test.ts:19`);
- `privado.whatsapp_conversas.numero_id` (o número da conversa) e o índice de uma aberta por contato e número;
- redefinir `atendimento_ajustar`, `atendimento_ajustes`, `whatsapp_worker_aviso_aplicar`, `whatsapp_worker_saidas`,
  `atendimento_iniciar` (escolher o número da loja do turno) e `nota_enviar_whatsapp` (`:1878`);
- a configuração do worker com vários números.

## 5. Telas

### Opção A

- **`/atendimento`:**
  - o filtro "Todas as lojas" entra em `FILTROS` (`lib/atendimento/regras.ts:5-7`) e aparece só quando `caixa.rede`
    (`app/atendimento/page.tsx:73-74`), com a contagem;
  - em "Todas as lojas", cada linha mostra o selo com o nome da loja, ao lado dos selos de hoje
    (`app/atendimento/page.tsx:33-41`);
  - a 360 px, os filtros já quebram em linhas; o selo da loja entra na mesma faixa dos outros selos.
- **`/atendimento/[id]`:** a conversa de outra loja mostra no topo "Loja: nome", para o dono saber onde ela está.
- Nada muda para a gerência da loja e para quem atende.

### Opção B

- **`/atendimento/ajustes`:** a lista dos números registrados, cada um com a sua loja, e "Ligar a esta loja".

## 6. Testes

### Opção A

- **Banco** (`packages/banco/src/whatsapp-caixa.test.ts`):
  - o dono, entrando na loja 1, vê no filtro `rede` as conversas da loja 2, com o nome da loja, e abre uma delas;
  - o gerente da loja 1 recebe "Filtro inválido" no `rede` e "Conversa não encontrada" ao abrir a da loja 2;
  - o vendedor continua vendo só as sem dono e as suas, na loja do turno;
  - outra rede: nada, nem para o dono;
  - o teste de hoje "outra loja e outra rede, nada" (`:197`) é conferido: ele continua valendo para o gerente e o
    vendedor, e ganha o caso do dono.
- **Reversão:** `packages/banco/src/migrations.test.ts`.
- **Autorização:** a contagem de `autorizacao-funcoes.test.ts:1713` fica em 303; os CASOS da caixa continuam.
- **Tela** (`app/atendimento/atendimento.test.ts`):
  - o filtro "Todas as lojas" aparece só com `rede` (o caso de hoje em `:153`);
  - o selo da loja aparece só nesse filtro.

### Opção B

- Testes do worker com dois números configurados (`apps/worker/src/whatsapp/configuracao.test.ts` e `caixa.test.ts`).
- Banco: a mensagem que chega no número da loja 2 cai na loja 2; a resposta sai pelo mesmo número; o mesmo cliente com
  duas lojas tem duas conversas.

## 7. Parceiros e chaves

- **Opção A:** nenhuma chave nova. As seis chaves da Meta e o número ligado, como já pede a ADR-029 (decisão 7). Sem
  elas, a caixa fica vazia, e o filtro novo também.
- **Opção B:** um número da Meta por loja, cada um registrado e verificado na conta da empresa (pendência F1). As regras
  da Meta para vários números na mesma conta precisam ser lidas na documentação oficial antes de escrever o código.

## 8. Riscos

- **LGPD:** na opção A, o dono vê as conversas de clientes de todas as lojas numa tela só. Ele já vê trocando de loja;
  a leitura não grava nada, como hoje (as leituras são `stable`, ADR-029, decisão 6). A guarda das mensagens segue
  `whatsapp_configuracoes.retencao_dias` (a caixa `:119`) e o D-048, pendente.
- **Desempenho:** a lista tem o limite de 100 linhas (a caixa `:768`). Com 11 lojas, "Todas as lojas" pode passar disso;
  a tela diz "mostrando as 100 mais recentes".
- **Opção B:**
  - cada número custa registro, verificação e, talvez, modelos próprios na Meta;
  - a conversa presa ao número mexe no coração da caixa e no worker; o tamanho vira G;
  - o cliente que escreve para duas lojas vira duas conversas, e a loja pode responder sem saber da outra.
- **Sem as chaves, nada disso funciona:** o WhatsApp oficial está desligado.

## 9. Perguntas ao dono

1. "WhatsApp por loja" quer dizer:
   - um número da Ora só, com as conversas separadas por loja (já é assim) e o dono vendo todas (opção A);
   - ou um número de telefone para cada loja (opção B)?
2. Na conversa de outra loja, o dono responde direto ou só acompanha?
3. Além do dono, alguém mais vê todas as lojas? Por exemplo, um gerente de várias lojas.
4. A conversa que chega fora do horário da loja vai para onde: fica na loja, vai para a loja padrão ou para uma loja
   de plantão?
5. Na opção B, quais lojas teriam número próprio, e as outras ficam com o número da rede? (D-021)
