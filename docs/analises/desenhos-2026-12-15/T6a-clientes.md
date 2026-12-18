# Clientes: mensagem, verificar, desconto do recorrente, contatos e exportar — desenho (15/12/2026)

**Requisito:** ORA-CRM-007, os registros de consentimento e a preferência de comunicação ("parcial" em
`docs/alinhamento/status-requisitos.json`). Toca também:

- ORA-CRM-010, os segmentos ("testado");
- ORA-FIN-009, as exportações ("testado");
- ORA-WHATS-006, as mensagens por modelo ("parcial").

**Situação:** só desenho, nada implementado. Este é o pedido do dono na tarefa 6a da versão única de 15/12. Cada
parte espera o sim dele.

**Onde ficam os arquivos:**

- as migrations ficam em `packages/banco/supabase/migrations/` e são citadas pelo nome do arquivo;
- `app/` e `lib/` ficam em `apps/plataforma/src/`.

As linhas foram conferidas no commit `c51c758f`.

## 1. O pedido

O dono pediu, na página de clientes:

- enviar mensagem;
- verificar o cliente;
- dar desconto ao cliente recorrente;
- ter a lista de contatos;
- exportar a lista;
- chamar o cliente no WhatsApp.

São seis partes. Quase tudo já tem base no sistema:

| Parte | O que já existe | O que falta | Banco |
|---|---|---|---|
| Mandar mensagem | o modelo aprovado, mandado da ficha pela tela Conversas | só um rótulo mais claro na ficha | nada |
| Chamar no WhatsApp | mostrar o telefone com registro; o link do WhatsApp da assistência | o botão na ficha | nada |
| Verificar | a conferência do CPF no cadastro; a consulta da Nogle no Connect | saber o que o dono quer dizer | depende |
| Desconto do recorrente | o segmento "recorrente"; o teto de desconto por categoria | o selo no Vender; um teto próprio, se o dono quiser | nada, ou 1 migration |
| Lista de contatos | os 30 últimos cadastros e os totais por segmento, só para o dono | a lista paginada, com filtros | 1 função de leitura |
| Exportar | a permissão já existe; o roteiro do relatório do titular | a função e a rota | 1 função |

## 2. O que já existe (conferido no código)

### Busca e lista

- **A busca é exata**, por CPF/CNPJ ou telefone (`app/clientes/page.tsx:18-66`).
  - Só o dono (`cliente.exportar`) vê os 30 últimos cadastros (`app/clientes/page.tsx:34-36`) e o botão Segmentos
    (`app/clientes/page.tsx:45`).
  - O botão Duplicados (`app/clientes/page.tsx:46`) pede `cliente.mesclar`.
  - O dono também busca por código e por nome (`app/clientes/BuscaDeCliente.tsx:12-13` e `:27`).
- **A permissão** `cliente.exportar` já está no catálogo com o nome "Exportar lista de clientes"
  (`20261107140352_fundacao_acesso.sql:518`).
  - O dono recebe todas as permissões, menos quatro (`20261107140352_fundacao_acesso.sql:526-528`).
  - Nenhum outro papel tem `cliente.exportar`.
- **A tabela `clientes`:**
  - só quem tem `cliente.exportar` a lê direto (política `clientes_ler`,
    `20261111191909_clientes_compartilhados.sql:145-146`);
  - os outros usam a busca e a ficha, que registram cada consulta;
  - os dados que identificam a pessoa ficam fora da API, em `privado.cliente_dados`
    (`20261111191909_clientes_compartilhados.sql:76`);
  - a tabela pública só guarda o resumo e a máscara.

### Ficha (`app/clientes/[id]/page.tsx`)

- `:74` lê `crm.atender`, e `:75-76` lê `cliente.exportar`, porque o relatório do titular é do dono.
- `:105-117` mostra o segmento, com a explicação.
- `:121-123` mostra o aviso "Falta o WhatsApp deste cliente".
- `:126-133` é o cartão Dados:
  - cada dado protegido só aparece com "mostrar" (`app/clientes/Revelar.tsx:9-17`);
  - o banco registra quem viu (`cliente_revelar`, `20261111191909_clientes_compartilhados.sql:395-424`);
  - a função pede `cliente.buscar` (`:408`) e registra a ação `cliente.revelado` (`:423`);
  - o limite é de 30 consultas em 10 minutos por pessoa (`:417`).
- `:135-137` leva ao relatório do titular, só do dono.
- `:164-185` é o cartão "Contato e consentimento":
  - o botão **"Conversas do WhatsApp"** já leva a `/atendimento?cliente=` (`:165`);
  - o formulário do consentimento fica em `:175-183`.

### Consentimento

O consentimento é registrado **por canal** (WhatsApp, SMS, e-mail, ligação) e **por finalidade**:

- ofertas;
- pós-venda;
- `servico` ("Avisos do pedido e da nota"), desde 03/12.

Onde fica no banco:

- a tabela é `cliente_consentimentos` (`20261111191909_clientes_compartilhados.sql:113-129`);
- quem grava é `cliente_consentir` (`20261203203331_whatsapp_caixa_de_entrada.sql:54`); a finalidade nova entrou em
  `20261203203331_whatsapp_caixa_de_entrada.sql:49-52`;
- quem confere é `privado.cliente_pode_contatar` (`20261111191909_clientes_compartilhados.sql:246-258`).

### Mandar mensagem: já existe, desligada até as chaves da Meta

- **A tela.** Em `/atendimento?cliente=`, o cartão do cliente mostra:
  - os consentimentos;
  - "Começar uma conversa (um modelo aprovado, só para este cliente)" (`app/atendimento/page.tsx:104-133`, com o
    formulário em `:119`).
- **O caminho.** O formulário chama `iniciarConversa` (`app/atendimento/acoes.ts:63-76`), que chama
  `atendimento_iniciar` (`20261203203331_whatsapp_caixa_de_entrada.sql:1026-1106`).
- **O que o banco exige** (`privado.whatsapp_modelo_na_fila`, `20261203203331_whatsapp_caixa_de_entrada.sql:539`):
  - só modelo de utilidade aprovado pela Meta (`:559`);
  - o consentimento da finalidade (`:567`): o pós-venda pede o de pós-venda, e os outros modelos pedem o de `servico`;
  - no máximo 2 modelos por cliente em 24 horas (`:587`) e 30 por atendente por hora (`:591`);
  - sem o número ligado, recusa com OR074 (`:1064`).
- **O que a ADR-029 deixa de fora:**
  - os modelos de marketing (decisão 1, `docs/adr/ADR-029-whatsapp-oficial-e-caixa-de-entrada.md:9`);
  - o envio para lista (decisão 3, `docs/adr/ADR-029-whatsapp-oficial-e-caixa-de-entrada.md:11`).

  Por isso **nenhum modelo usa hoje o consentimento de "ofertas"**.

### Chamar no WhatsApp: o clique para conversar

A assistência já faz isso:

- `os_contato_whatsapp` (`20261114202336_entrega_da_os.sql:679`) devolve o telefone e registra
  `os.contato_whatsapp` na auditoria;
- a tela monta o link com `linkDoWhatsApp` (`lib/assistencia/regras.ts:287-292`), em `app/assistencia/acoes.ts:84`.

### Verificar

- **O CPF é conferido no cadastro.** A conferência está na versão de `cliente_salvar` de
  `20261114145608_clientes_nome_e_whatsapp.sql:17`, na linha `:96`; `privado.cpf_valido` fica em
  `20261109123402_ora_connect_operacoes.sql:42`. Só os dígitos são conferidos.
- **A consulta `validar_cpf` da Nogle existe no Connect**, para o dono e os gerentes:
  - a função: `connect_consultar`; a versão de hoje está em `20261128203200_cadastro_da_nogle_pelo_documento.sql:34`,
    e o tipo `validar_cpf` pede `connect.gerir` na loja (`:71-74`). O que a Nogle devolve está descrito no cabeçalho de
    `20261125180630_outras_consultas_da_nogle.sql:18`;
  - a tela: `app/connect/linha/page.tsx:147`;
  - a chamada: `lib/connect/consultas.ts:303`;
  - a leitura da resposta: `packages/dominio/src/nogle.ts:1093-1097`.

  O uso da Nogle segue o D-056 e o D-061 (`docs/10_DECISOES_PENDENTES.md:62` e `:67`).

### Segmento e desconto

- **"Recorrente"** é quem fez 2 compras ou mais em 12 meses, com a última até 180 dias atrás:
  - a regra: `lib/clientes/regras.ts:209-216` e `privado.cliente_segmento`
    (`20261111195120_clientes_mesclagem_e_segmentos.sql:269-283`);
  - a ficha mostra o segmento por `cliente_ficha` (`20261111195120_clientes_mesclagem_e_segmentos.sql:334`), que
    registra a consulta (`:352`);
  - `clientes_segmentos` (`20261111195120_clientes_mesclagem_e_segmentos.sql:299-330`) dá só os totais de cada
    segmento, para o dono, na tela `app/clientes/segmentos/page.tsx:20-24`.
- **O desconto:**
  - cada categoria tem `desconto_teto_pb` e `margem_minima_pb` (`20261108150620_catalogo_estoque.sql:76-79`);
  - quando estão vazios, o vendedor não dá desconto sem aprovação;
  - quem decide o que precisa de aprovação são `privado.maximo_sem_aprovacao`
    (`20261108233546_vendas_pagamentos_e_caixa.sql:535`) e `aplicar_desconto` (`:677-708`);
  - a mesma regra está em `packages/dominio/src/desconto.ts`;
  - pela P14 (`docs/PENDENCIAS_DO_PROPRIETARIO.md:106`), até o dono decidir, todo desconto pede aprovação.

### Exportar

Não há exportação da lista de clientes. Há três modelos para seguir:

- **o relatório do titular** (`cliente_dados_do_titular`, `20261115193611_relatorio_do_titular.sql:26`):
  - pede a senha digitada há pouco (`:42`);
  - só funciona com `cliente.exportar` (`:43`);
  - pede um motivo (`:44`);
  - tem o limite de 30 em 10 minutos (`:60`);
  - registra na auditoria (`:75`);
- **os arquivos:**
  - `celulaCsv` (`lib/csv.ts:8`) já protege a planilha contra fórmula escondida no texto;
  - a resposta em CSV ou XLSX é `respostaDaPlanilha` (`lib/xlsx-servidor.ts:14`);
  - a exportação do financeiro (`app/financeiro/exportar/route.ts`) é um GET que só lê;
- **as rotas POST que já existem**, como `app/notas/[id]/documentos/route.ts:27`, que recusa o pedido de outra origem
  (`:29`).

### A branch paralela (KPA)

Os commits `6b6b5c3e` e `d71842f1` estão em `sistema/kpa` e `sistema/fechamento-correcoes-2026-12-11`, fora da `main`.
O "CRM-007" deles repete o consentimento que `cliente_consentimentos` já faz. Não há nada a reaproveitar.

## 3. O que cada parte reaproveita

### 3.1 Mandar mensagem (pequeno, sem banco)

O caminho inteiro já existe:

1. na ficha, o botão "Conversas do WhatsApp" (`app/clientes/[id]/page.tsx:165`);
2. o cartão "Começar uma conversa", com o modelo aprovado;
3. o consentimento e os limites ficam no banco.

A proposta é só deixar o nome mais claro na ficha: "Mandar mensagem (WhatsApp oficial)". O botão aparece só para
quem atende (`crm.atender`) e mostra "o WhatsApp oficial ainda não está ligado" enquanto faltam as chaves.

**Mandar oferta não entra.** Exigiria um modelo de marketing e o consentimento de "ofertas", e a ADR-029 (decisão 1)
tira o marketing. Mandar oferta só com uma decisão nova do dono, um adendo à ADR e um modelo aprovado pela Meta.

### 3.2 Chamar no WhatsApp (pequeno, sem banco)

1. Na ficha, ao lado do WhatsApp (`app/clientes/[id]/page.tsx:129`), entra o botão "Chamar no WhatsApp".
2. O botão chama `cliente_revelar(cliente, 'telefone')`. A função já confere a permissão, registra quem viu e
   respeita o limite de 30 consultas em 10 minutos.
3. Com o telefone, a tela abre o link `linkDoWhatsApp(telefone, "")` no aparelho da loja.

Assim:

- o telefone não vai para o endereço da página nem fica guardado no aparelho, como no `Revelar` de hoje;
- a auditoria mostra "Mostrou um dado protegido de um cliente" (`lib/auditoria/regras.ts:54`).

Se o dono quiser ver na auditoria "Chamou no WhatsApp", em separado, isso pede uma função parecida com
`os_contato_whatsapp`: uma migration e uma ação nova em `ESPECIAIS` (`lib/auditoria/regras.ts:40`).

**A diferença entre as duas partes:**

- "Mandar mensagem" usa o WhatsApp oficial da rede, com modelo e consentimento.
- "Chamar" abre o WhatsApp do aparelho, sem modelo.

Hoje a assistência chama sem conferir o consentimento. Qual regra vale na ficha é a pergunta 2 da seção 9.

### 3.3 Verificar (depende do dono)

Há três jeitos de verificar, e nenhum entra sem o dono escolher:

1. **CPF na Nogle.** Usa a consulta `validar_cpf` que já existe no Connect.
   - A resposta traz o titular, o nascimento e a idade.
   - É um uso novo da Nogle, fora do Connect: pede uma decisão nova, ao lado do D-056 e do D-061.
   - É também um dado pessoal a mais.
2. **WhatsApp confirmado.** O cliente já mandou mensagem do número do cadastro para o WhatsApp da rede, numa conversa
   ligada a ele.
   - O sistema já guarda isso: as conversas e os contatos ficam no esquema privado.
   - A ficha mostraria "WhatsApp confirmado em dd/mm"; para isso, `cliente_ficha` precisa ser redefinida numa
     migration.
   - Sem as chaves da Meta, não aparece nada.
   - Não usa modelo de autenticação, que a ADR-029 tira.
3. **Conferido no balcão.** O vendedor marca que conferiu o documento com foto.
   - São duas colunas novas: quem conferiu e quando.
   - Fica na auditoria.

### 3.4 Desconto do recorrente

- **Opção A (sem banco, a mínima):** o selo "Recorrente" aparece no Vender quando a venda tem cliente. O vendedor dá
  o desconto pelo caminho de hoje, e o que passa do teto pede aprovação.

  Para o Vender ler o segmento sem gravar nada ao abrir, há dois jeitos:
  - uma leitura pequena e nova, `venda_cliente_segmento(venda)`: devolve só o código do segmento do cliente da venda,
    para quem registra a venda (`venda.registrar`), sem dado pessoal; ela pede uma migration;
  - ou reaproveitar `cliente_ficha`, que já registra a consulta a cada vez.
- **Opção B (só se o dono quiser):**
  - um teto a mais para o segmento recorrente, por categoria ou para a rede inteira;
  - ele soma ao teto da categoria dentro de `privado.maximo_sem_aprovacao`, sem passar da margem mínima;
  - a mesma conta muda em `packages/dominio/src/desconto.ts`;
  - é uma migration nova, com reversão;
  - a categoria sem política continua sem desconto sem aprovação (P14).

### 3.5 Lista de contatos (média)

- **A função nova** `clientes_contatos(segmento, canal, finalidade, página)`:
  - é uma leitura (`stable`) que não grava nada;
  - é só do dono (`privado.cliente_contexto('cliente.exportar')`);
  - devolve 50 por página: código, nome, telefone mascarado, segmento e se o cliente aceita aquele canal e aquela
    finalidade (por `privado.cliente_pode_contatar`).

  Ela não alarga o acesso: hoje o dono já lê a tabela direto.
- **A tela:** a `/clientes` do dono troca os 30 últimos pela lista com filtros. A busca exata continua para todos.

### 3.6 Exportar (média)

- **A função nova** `clientes_exportar(filtro, motivo)` segue o roteiro do relatório do titular:
  - pede a senha digitada há pouco, só com `cliente.exportar`, e pede um motivo;
  - leva só os clientes ativos que consentiram na finalidade e no canal escolhidos (`privado.cliente_pode_contatar`);
  - grava uma linha na auditoria (`cliente.exportacao`), com o filtro e a quantidade, sem dado pessoal;
  - o limite é o mesmo do relatório do titular, até o dono dizer outro.
- **As colunas:**
  - por padrão: código, nome, telefone mascarado, cidade e segmento;
  - o telefone inteiro e o e-mail só se o dono decidir (pergunta 3).
- **A rota:** `app/clientes/exportar/route.ts` só com POST.
  - Assim o arquivo e o registro não nascem ao abrir uma página.
  - Um GET que grava seria "rota que grava ao abrir", e a regra do repositório proíbe.
  - O arquivo sai pelo `celulaCsv` ou pela `respostaDaPlanilha`.

## 4. Tabelas e funções novas

Nenhuma tabela nova. As funções, cada uma só depois do sim de sua parte:

| Função | Tipo | Quem pode | Parte |
|---|---|---|---|
| `clientes_contatos(p_segmento, p_canal, p_finalidade, p_pagina)` | leitura (`stable`), SECURITY DEFINER | só o dono (`cliente.exportar`) | lista |
| `clientes_exportar(p_filtro jsonb, p_motivo text)` | grava a auditoria, SECURITY DEFINER | só o dono, com a senha recente | exportar |
| `venda_cliente_segmento(p_venda)` | leitura (`stable`) | quem registra a venda na loja | desconto A (opcional) |
| `privado.maximo_sem_aprovacao` (redefinida) | interna | — | desconto B (opcional) |

Regras de toda migration desta parte:

- **A migration:**
  - versão depois de `20261214200000`;
  - a reversão com o mesmo nome em `packages/banco/supabase/reversao/`;
  - `set search_path = ''`, com `revoke` e `grant` explícitos.
- **O que muda fora do banco:**
  - `lib/supabase/tipos-banco.ts`, à mão;
  - os CASOS de recusa em `packages/banco/src/autorizacao-funcoes.test.ts`, onde a contagem de funções expostas, hoje
    303 (`:1713`), sobe uma por função nova;
  - a ação `cliente.exportacao` em `ESPECIAIS` (`lib/auditoria/regras.ts:40`).

## 5. Telas

- **Ficha:**
  - "Mandar mensagem (WhatsApp oficial)" no cartão Contato;
  - "Chamar no WhatsApp" ao lado do telefone;
  - a 360 px, os dois botões ficam um embaixo do outro, com altura de toque de 44 px.
- **Clientes (o dono):** os filtros de segmento, canal e finalidade, a lista paginada e "Exportar".
  - "Exportar" abre a confirmação, com o motivo, a senha (quando pedida) e a quantidade que vai sair.
  - No computador, a lista é uma tabela; no celular, cartões.
- **Vender:** o selo "Recorrente" ao lado do nome do cliente da venda (opção A).

## 6. Testes

- **Banco** (PGlite, em `packages/banco/src/clientes.test.ts` ou num arquivo novo):
  - só o dono lista e exporta; o gerente e o vendedor recebem 42501;
  - a lista não traz dado aberto;
  - a exportação traz só quem consentiu na finalidade e no canal escolhidos;
  - o inativo e o mesclado ficam de fora;
  - sem a senha recente ou sem o motivo, a exportação é recusada;
  - cada exportação grava uma linha na auditoria, com a quantidade e sem dado pessoal.
- **Autorização:** os CASOS e a contagem em `autorizacao-funcoes.test.ts`.
- **Reversão:** a migration e a reversão no `packages/banco/src/migrations.test.ts`.
- **Plataforma** (`app/clientes/clientes.test.ts`):
  - a rota de exportar só aceita POST e recusa quem não é o dono;
  - o botão "Chamar" só aparece com o telefone e com `crm.atender`;
  - a falha do banco nunca vira lista vazia.
- **Desconto (opção B):** os testes de hoje (`packages/dominio/src/desconto.test.ts` e
  `desconto-propriedades.test.ts`), mais o caso do recorrente; no banco, o caso do `aplicar_desconto`.

## 7. Parceiros e chaves

- **Mandar mensagem:**
  - as seis chaves do WhatsApp da Meta e o número ligado (ADR-029, decisão 7);
  - um modelo de utilidade aprovado pela Meta com a finalidade escolhida pelo dono.
- **Verificar pela Nogle:** a chave que o Connect já usa, com uma decisão nova do dono.
- **As outras partes:** nenhum parceiro.

## 8. Riscos

- **LGPD:**
  - exportar dados pessoais é o ponto mais sensível;
  - a exportação fica com o dono, a senha recente, o motivo, o consentimento da finalidade e o registro;
  - a retenção e o descarte do arquivo exportado são da LGPD com o jurídico (D-048, pendente);
  - o arquivo sai do sistema, e o que acontece com ele depois fica fora do controle do sistema.
- **WhatsApp:** a mensagem e a confirmação pelo WhatsApp ficam desligadas até as chaves.
- **Desconto:**
  - a opção B mexe no PDV e na margem;
  - a regra tem de valer na conclusão da venda, não só na hora do desconto: senão alguém dá o desconto e troca o
    cliente da venda depois;
  - vincular um cliente recorrente à venda de outra pessoa fica na auditoria (`venda_vincular_cliente` pede motivo).
- **Custo:** a verificação pela Nogle pode ter custo por consulta; não está no contrato lido. Nada de inventar preço.

## 9. Perguntas ao dono

1. "Verificar" é o quê?
   - conferir o CPF na Nogle;
   - mostrar "WhatsApp confirmado";
   - ou marcar no balcão que o documento foi conferido.
2. "Chamar no WhatsApp" pede o consentimento do cliente, ou basta registrar quem chamou, como a assistência faz hoje?
3. Exportar:
   - quais campos? O telefone inteiro?
   - só quem consentiu em quê: ofertas, pós-venda ou avisos?
   - só o dono, com a senha?
   - quantas exportações por dia?
4. O desconto do recorrente é só o selo, para o vendedor decidir dentro do teto de hoje (A), ou um teto próprio (B)?
   - Se for B: de quanto, em quais categorias e com qual regra de "recorrente"? A de hoje é 2 compras em 12 meses, com
     a última até 180 dias.
5. A lista de contatos é só do dono, ou o gerente vê a da loja dele? Hoje só o dono lista.
6. Mandar oferta pelo WhatsApp: fica fora (é a decisão 1 da ADR-029), ou o dono quer abrir o marketing com
   consentimento?
