# Encomendas: o que o cliente queria e a loja não tinha — desenho (15/12/2026)

**Requisito:** ORA-CRM-005, as atividades, os lembretes e o acompanhamento ("testado" em
`docs/alinhamento/status-requisitos.json`). A nota dele diz o que falta: os avisos ativos, pelo celular ou pelo
WhatsApp. A encomenda toma o lugar da agenda desse requisito. Toca também:

- ORA-WHATS-006, os modelos e as mensagens proativas de acordo com a Meta ("parcial");
- ORA-INV-005, a reserva com prazo ("testado").

**Situação:** só desenho, nada implementado. É o pedido do dono na tarefa 6b da versão única de 15/12, e a
implementação espera o sim dele.

**Onde ficam os arquivos:**

- as migrations ficam em `packages/banco/supabase/migrations/` e são citadas pelo nome do arquivo;
- `app/` e `lib/` ficam em `apps/plataforma/src/`.

As linhas foram conferidas no commit `c51c758f`.

## 1. O pedido

O cliente pede um produto que a loja não tem, e a loja registra o pedido. Quando o item entra no estoque:

- o pedido fica montado;
- o cliente recebe uma mensagem automática no WhatsApp, com um modelo aprovado pela Meta.

Pelo pedido do dono, as encomendas substituem a agenda de hoje.

## 2. O que já existe (conferido no código)

- **A encomenda é um conceito novo.** A palavra "encomenda" não aparece no código, nas migrations nem nos documentos.
- **A agenda** (ORA-CRM-005) guarda as ligações, as mensagens, as visitas e as tarefas abertas da loja do turno:
  - a tela é `app/crm/agenda/page.tsx`, e a leitura é `crm_agenda` (`20261111193816_crm_funil_e_agenda.sql:635`);
  - as tabelas são `atividades` (`20261111193816_crm_funil_e_agenda.sql:89`) e `oportunidades` (`:32`), e as
    permissões `crm.*` ficam em `:21-25`;
  - no menu, o item está em `lib/acesso/menu.ts:47` e entra na lista de prioridade em `:102-104`;
  - os testes `lib/acesso/menu.test.ts:18`, `:124` e `:132` esperam o item "agenda".
- **A reserva de estoque:**
  - a tabela é `estoque_reservas` (`20261108150620_catalogo_estoque.sql:249-267`);
  - hoje ela aceita as origens `pdv`, `online`, `transferencia` e `marketplace`
    (`20261203204217_marketplaces_pela_api.sql:40-42`);
  - `reservar_estoque` (`20261109190240_integridade_vendas_lote2.sql:735`) só aceita `pdv` ou `online` (`:765`), por
    1 a 120 minutos (`:768-769`);
  - a reserva vencida sai pela rotina `reservas_vencidas`, a cada 5 minutos (`privado.expirar_reservas`;
    `docs/adr/ADR-011-rotinas-agendadas-no-banco.md`).
- **O pedido do site:**
  - quem cria o pedido é `loja_pedir` (`20261118031404_pedido_do_site.sql:212`), com prazo de 24 horas (`:245`) e
    de 1 a 3 itens (`:250`);
  - a tabela é `loja_pedidos` (`20261118031404_pedido_do_site.sql:25-53`), com as situações `reservado`, `atendido`
    e `cancelado`;
  - a unidade é reservada por `privado.reservar_unidade_do_site` (`20261118031404_pedido_do_site.sql:104-143`): ela
    escolhe o aparelho livre mais antigo, sem esperar trava (`:123`), ou segura o saldo. A origem `online` está
    escrita dentro dela (`:137`);
  - a loja atende no PDV por `loja_pedido_atender`, na versão de `20261124213514_pedido_pago_no_balcao.sql:39`.
- **A entrada de estoque:**
  - os tipos de movimento estão em `20261214200000_locacao_base.sql:51-62`;
  - os que entram são `entrada_compra`, `entrada_importacao`, `transferencia_entrada`, `devolucao`,
    `consumo_os_estorno` e `locacao_retorno`;
  - `privado.validar_movimento` (`20261214200000_locacao_base.sql:69`) acabou de ser redefinida pela locação;
  - no livro de movimentos, o gatilho `estoque_movimentos_validar` confere o movimento
    (`20261108150620_catalogo_estoque.sql:343`), `estoque_movimentos_sem_alteracao` impede mudar o que foi escrito
    (`:357`) e `estoque_movimentos_saldo` atualiza o saldo (`:380`).
- **Os modelos do WhatsApp:**
  - a tabela é `privado.whatsapp_modelos` (`20261203203331_whatsapp_caixa_de_entrada.sql:179-198`);
  - as finalidades possíveis são `pedido`, `nota` e `pos_venda` (`:192`), com um modelo por rede e finalidade
    (`:198`);
  - o dono escolhe a finalidade só de modelo de utilidade aprovado (`atendimento_modelo_finalidade`, `:1348`), que
    também só aceita `pedido`, `nota` e `pos_venda` (`:1369`); os rótulos estão em `lib/atendimento/regras.ts:11`;
  - a caixa oferece ao atendente só os modelos `pedido` e `pos_venda` (`atendimento_caixa`, `:711-715`);
  - na fila, qualquer finalidade menos `nota` passa (`:558-560`), e toda finalidade que não é `pos_venda` pede o
    consentimento `servico` (`:567`).
- **Hoje toda mensagem sai de uma pessoa:**
  - `atendimento_iniciar` (`20261203203331_whatsapp_caixa_de_entrada.sql:1026`) pede alguém com `crm.atender`;
  - a nota pelo WhatsApp guarda quem pediu (`whatsapp_envios.pedido_por` é obrigatório,
    `20261114150135_whatsapp_envio_da_nota.sql:44`; `nota_enviar_whatsapp`,
    `20261203203331_whatsapp_caixa_de_entrada.sql:1878`);
  - a mensagem guarda o autor (`whatsapp_mensagens.autor_id`, que já aceita vazio, `:216`).
- **Os ganchos automáticos do worker do WhatsApp** existem e estão desligados
  (`apps/worker/src/whatsapp/ganchos.ts:7-17`): a sugestão da IA, o pós-venda automático e a recuperação do
  carrinho.
  - O worker roda a caixa, a nota e os ganchos (`apps/worker/src/executar-whatsapp.ts:41-45`).
  - Ele está fora do crontab até o sim do dono (`docs/adr/ADR-029-whatsapp-oficial-e-caixa-de-entrada.md:3`).
- **Os avisos no celular da equipe:**
  - a tabela é `privado.avisos` (`20261117190556_avisos_no_celular.sql:41-60`), e quem enfileira é
    `privado.enfileirar_aviso` (`:116-131`);
  - os tipos aceitos são `desconto`, `nota`, `saida_caixa`, `teste` e `alerta`
    (`20261117221322_alertas_das_filas.sql:25`), e a regra de cada tipo está em `:30-35`: fora `teste` e `alerta`,
    o aviso pede a loja, a permissão e quem pediu;
  - as permissões aceitas foram recriadas por último em `20261124121856_aviso_do_erro_do_servidor.sql:25-27`, que
    acrescentou `unidades.gerir`.
- **No site**, o produto sem estoque diz "Volte em breve ou fale com a loja mais perto de você."
  (`app/loja/[produto]/DetalheDaLoja.tsx:61`).

**A branch paralela** (commit `d71842f1`, em `sistema/kpa` e `sistema/fechamento-correcoes-2026-12-11`, fora da
`main`; migration `20261208120001_notificacoes_eventos_negocio`) traz avisos por gatilho. Ela mostra o que não fazer:

- recria a regra dos tipos de aviso sem `alerta`;
- usa permissões que a regra não aceita;
- passa o id do pedido no lugar de quem pediu, que é uma pessoa: todo pedido do site falharia;
- aponta para uma página `/os` que não existe.

Não há nada a reaproveitar dela.

## 3. Como funcionaria

### 3.1 Abrir

O botão "Encomendar" fica na ficha do cliente e no Vender, quando o produto procurado está sem saldo na loja. A
encomenda leva:

- a variação do catálogo (produto, cor e capacidade);
- a loja de retirada, que é a do turno;
- o prazo;
- uma observação curta.

Outras regras:

- **O cliente** precisa ter cadastro com WhatsApp.
- **O consentimento:** a tela mostra se ele autorizou os avisos (`servico`). Sem essa autorização, a encomenda abre
  do mesmo jeito, e o aviso sai por telefone.
- **Produto fora do catálogo** fica só na observação e não é casado sozinho com o estoque (pergunta 3).

### 3.2 Chegou: três jeitos, do menor para o maior

- **A. Sem rotina nova (recomendado para começar).**
  1. A tela "Encomendas" calcula, só lendo e sem gravar, quais encomendas abertas já têm saldo na loja, e mostra
     "Chegou".
  2. O vendedor toca em "Separar e avisar".
  3. O banco reserva a unidade para a encomenda.
  4. Com o WhatsApp ligado e o consentimento, o modelo "aviso da encomenda" sai pelo caminho de hoje
     (`atendimento_iniciar`), em nome de quem tocou. Isso cabe na ADR-029 como está (decisão 3, "um cliente de cada
     vez", a partir da ficha) e nos limites de hoje.
- **B. Automático, pelo banco.**
  - Uma rotina nova, `encomendas_chegadas`, entra no agendador do banco (`privado.rodar_rotina`, ADR-011) e separa
    as encomendas a cada poucos minutos.
  - Uma rotina nova pede o sim separado do dono.
- **C. Automático, na entrada do estoque. Não recomendado.**
  - Um gatilho em `estoque_movimentos` separaria a encomenda na mesma transação da entrada.
  - Se a reserva falhasse, a entrada do estoque falharia junto, ou o gatilho teria de engolir o erro.
  - O gatilho seguraria a trava do saldo durante a entrada.
  - Ele mexeria no coração do estoque logo depois da mudança da locação em `validar_movimento`.

### 3.3 A mensagem automática

No jeito B, o aviso ao cliente sai pelo worker do WhatsApp, por um gancho novo, `aviso_da_encomenda`:

- ele nasce desligado, como os de `ganchos.ts`;
- usa o modelo da finalidade `encomenda`.

Seria **a primeira mensagem que o sistema manda sem uma pessoa**. Para isso, é preciso:

- **um adendo à ADR-029** (decisão 3) dizendo que:
  - o aviso da encomenda é um modelo de utilidade, para um cliente só;
  - o cliente pediu a encomenda e consentiu em `servico`;
  - vale o limite de hoje por cliente (2 em 24 horas, `20261203203331_whatsapp_caixa_de_entrada.sql:587`);
  - o limite por atendente (`:591`) não se aplica, porque não há atendente;
- **uma variante da fila para o worker**, sem `auth.uid()`, com o autor vazio;
- **uma resposta incerta da Meta nunca reenviada**: fica "desconhecida", como a nota;
- **o worker do WhatsApp no crontab**, com o sim do dono.

### 3.4 O pedido montado

- A encomenda separada fica com a reserva.
- No balcão, "Atender" abre a venda no PDV com a unidade reservada, como a reserva do site.
- A reserva vence no prazo que o dono decidir. Vencida, a encomenda volta a "aberta" ou encerra como "não
  retirada" (pergunta 5).

### 3.5 A agenda

O item "Agenda" do menu (`lib/acesso/menu.ts:47`) dá lugar a "Encomendas":

- as atividades da agenda continuam no banco e na página da oportunidade, no funil;
- nada se apaga;
- trazer a agenda de volta é só mudar o menu.

## 4. Tabelas e funções novas

Tudo numa migration nova:

- com versão depois de `20261214200000`;
- com a reversão de mesmo nome em `packages/banco/supabase/reversao/`;
- com SECURITY DEFINER, `set search_path = ''` e `revoke`/`grant` explícitos.

### Tabela `public.encomendas`

- **Colunas:**
  - `id`, e `numero`, que é o comprovante do cliente;
  - `organizacao_id`, `unidade_id` (a loja de retirada), `cliente_id`, `variante_id`, e `quantidade` (1);
  - `observacao`, de até 200 caracteres;
  - `situacao`: `aberta`, `separada`, `avisada`, `atendida`, `cancelada` ou `vencida`;
  - `reserva_id`, a reserva de estoque quando separada, e `venda_id`, quando atendida;
  - `prazo`;
  - `aberta_por`, `aberta_em`, `separada_em`, `avisada_em`, `encerrada_em` e `motivo_encerramento`;
  - `chave`, para não repetir: única por rede.
- **RLS ligado:**
  - a leitura é pela loja, com `crm.atender` na loja da encomenda; a política segue a das OS
    (`20261114162103_ordem_de_servico.sql:141-144`);
  - a gerência da rede vê todas;
  - a escrita é só pelas funções.
- **Os índices** ficam nas chaves estrangeiras, como pede o teste de higiene
  (`packages/banco/src/higiene-do-esquema.test.ts:19`).
- **A trilha** vai para a auditoria pelo gatilho de sempre (`privado.auditar_mudanca()`, como em
  `20261214200000_locacao_base.sql:159`), e o assunto novo vai para `ASSUNTOS` (`lib/auditoria/regras.ts:6`).

### Funções

| Função | O que faz | Quem pode |
|---|---|---|
| `encomenda_abrir(p_cliente, p_variante, p_observacao, p_prazo, p_chave)` | abre; a mesma chave devolve a mesma encomenda | `crm.atender` na loja do turno |
| `encomendas(p_filtro)` | lista da loja (leitura, `stable`), com "tem saldo agora" e o modelo aprovado da finalidade `encomenda`, se houver, para o "Separar e avisar" chamar `atendimento_iniciar` | `crm.atender`; a gerência da rede vê todas |
| `encomenda_separar(p_encomenda, p_chave)` | reserva uma unidade com a regra de `privado.reservar_unidade_do_site`, na origem nova `encomenda`; sem saldo, OR001 | `crm.atender` na loja da encomenda |
| `encomenda_cancelar(p_encomenda, p_motivo)` | encerra e libera a reserva (`privado.encerrar_reserva`, `20261108195850_integridade_estoque.sql:337`) | `crm.atender`; com motivo |
| `encomenda_atender(p_encomenda, p_chave)` | abre a venda no PDV com a unidade reservada, como `loja_reserva_atender` (`20261118031404_pedido_do_site.sql:574`) | quem vende na loja (`venda.registrar`) |
| `privado.encomendas_chegadas()` e uma função do worker | só no jeito B: separar sozinho e entregar ao worker as separadas ainda não avisadas | rotina do banco e `service_role` |

### Mudanças no que já existe

- **A origem `encomenda` em `estoque_reservas`:** o check é recriado a partir de
  `20261203204217_marketplaces_pela_api.sql:40-42`, mantendo as quatro origens de hoje. O prazo da encomenda não usa
  o limite de 120 minutos do balcão, porque é outra função.
- **`privado.reservar_unidade_do_site` ganha a origem como parâmetro** (com `online` de padrão, para o site não mudar),
  ou a encomenda ganha uma função irmã com a mesma regra. Hoje a origem `online` está escrita dentro dela
  (`20261118031404_pedido_do_site.sql:137`).
- **A finalidade `encomenda` em `whatsapp_modelos`:**
  - o check é recriado a partir de `20261203203331_whatsapp_caixa_de_entrada.sql:192`, mantendo `pedido`, `nota` e
    `pos_venda`;
  - `atendimento_modelo_finalidade` passa a aceitar `encomenda` (a lista de `:1369`), mantendo a regra dos modelos
    de `:1381`;
  - o rótulo "Aviso da encomenda" entra em `lib/atendimento/regras.ts:11`;
  - a fila não muda: `:558-560` já aceita a finalidade nova, e `:567` já pede o consentimento `servico` para tudo que
    não é pós-venda;
  - a lista de modelos da caixa (`:711-715`) não muda: o modelo da encomenda vem pela função `encomendas`.
- **O aviso no celular da equipe,** só se o dono quiser (pergunta 7):
  - o tipo `encomenda` entra em `avisos_tipo_check` e na regra de cada tipo, partindo de
    `20261117221322_alertas_das_filas.sql:25-35` e mantendo `alerta`;
  - `crm.atender` entra na lista de permissões, partindo da versão de
    `20261124121856_aviso_do_erro_do_servidor.sql:25-27` e mantendo `unidades.gerir`;
  - no jeito B não há quem pediu: o tipo novo entra na regra como o `alerta` (sem `solicitante_id`), ou o aviso leva
    quem abriu a encomenda.

### Fora do banco

- `lib/supabase/tipos-banco.ts`, à mão.
- Os CASOS de recusa em `packages/banco/src/autorizacao-funcoes.test.ts`. São 5 funções expostas, então a contagem de
  `:1713` vai de 303 para 308.
- A auditoria em `lib/auditoria/regras.ts`.
- O menu.

## 5. Telas

- **`/encomendas`**, no lugar de "Agenda" no menu:
  - as abas são Abertas (com o selo "Chegou" quando há saldo), Separadas, Avisadas e Encerradas;
  - cada linha tem o número, o cliente (nome e telefone mascarado), o produto, a loja e o prazo;
  - os botões são "Separar e avisar", "Atender no PDV" e "Cancelar";
  - a 360 px, cada encomenda é um cartão; no computador, a lista é uma tabela.
- **A ficha do cliente** ganha o cartão "Encomendas", com as abertas e o botão "Encomendar".
- **O Vender**, quando o produto não tem saldo na loja, mostra o atalho "Encomendar para o cliente".
- **Os ajustes do WhatsApp** (`/atendimento/ajustes`) ganham a finalidade "Aviso da encomenda" na escolha dos modelos.

## 6. Testes

- **Banco** (PGlite, num arquivo novo `packages/banco/src/encomendas.test.ts`):
  - abrir, e repetir a chave devolve a mesma encomenda;
  - separar só com saldo e só na loja da encomenda;
  - com duas encomendas e uma unidade, só a mais antiga separa;
  - cancelar libera a reserva;
  - a reserva vencida devolve a encomenda;
  - o vendedor de outra loja não vê nem mexe;
  - dois separando ao mesmo tempo, como os testes `*-concorrencia.test.ts`.
- **Os testes que mudam:**
  - `autorizacao-funcoes.test.ts`, com os CASOS e a contagem;
  - `higiene-do-esquema.test.ts`, com os índices e o comentário;
  - `migrations.test.ts`, com a reversão;
  - `lib/acesso/menu.test.ts:18`, `:124` e `:132`, com o item novo no lugar da agenda.
- **Worker:**
  - o gancho novo nasce desligado, e `rodarGanchos` devolve 0;
  - ligado, só manda com o consentimento e o modelo aprovado;
  - a resposta incerta não reenvia.
- **Tela:** `app/encomendas/encomendas.test.ts`, no padrão dos testes que simulam o banco, como
  `app/atendimento/atendimento.test.ts`.

## 7. Parceiros e chaves

- **Meta:**
  - o modelo "aviso da encomenda" é escrito pelo dono e aprovado pela Meta, na categoria de utilidade, na conta do
    WhatsApp da rede;
  - o worker sincroniza o modelo (`whatsapp_worker_modelos`, `20261203203331_whatsapp_caixa_de_entrada.sql:1524`), e o
    dono escolhe a finalidade;
  - são precisas as seis chaves (`apps/worker/src/whatsapp/configuracao.ts:10-13`) e o número ligado;
  - sem isso, a encomenda funciona do mesmo jeito, e o aviso é por telefone.
- **Nenhum parceiro novo.** Nada de inventar o texto do modelo nem regras da Meta.

## 8. Riscos

- **O estoque preso:**
  - a reserva da encomenda tira a unidade do balcão e do site;
  - o prazo deve ser curto, e o vencimento sai pela rotina que já roda.
- **A disputa pela mesma unidade:** duas encomendas, ou uma encomenda e o balcão. A reserva usa as travas de hoje
  (`for update skip locked` em `privado.reservar_unidade_do_site`).
- **A mensagem sem pessoa** precisa do adendo à ADR-029, do consentimento `servico` e do sim do crontab.
- **LGPD:**
  - a encomenda guarda o que o cliente quer e o contato dele, com a finalidade `servico`;
  - quanto tempo isso fica guardado é do D-048, pendente.
- **O custo:**
  - a Meta pode cobrar o modelo de utilidade pela tabela dela;
  - não estimamos o valor (nada de inventar preço).
- **Tirar a agenda do menu:** quem usa as atividades perde o atalho.
- **O gatilho na entrada do estoque (jeito C)** mexe no coração do estoque e não é recomendado.

## 9. Perguntas ao dono

1. Depois que o item chega, a encomenda segura a unidade por quanto tempo? Pede sinal? Se pedir, por qual meio?
2. Vale só o estoque da loja da encomenda, ou também o de outra loja, com transferência?
3. Pode encomendar produto fora do catálogo (só texto, sem aviso automático)?
4. Como sai o aviso:
   - com um toque ("Separar e avisar", jeito A);
   - ou sozinho (jeito B), com o adendo à ADR-029, o worker no crontab e o sim da rotina?
5. Se o cliente não retirar no prazo, a encomenda volta a esperar ou encerra como "não retirada"?
6. "Substitui a agenda":
   - a agenda só sai do menu, e as atividades continuam no funil;
   - ou some de vez?
7. Quem recebe o aviso no celular quando a encomenda chega: quem abriu, a gerência da loja ou ninguém?
8. Quantas encomendas abertas cada cliente pode ter?
