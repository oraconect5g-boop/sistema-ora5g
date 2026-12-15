# Assistência técnica simples: a visão do técnico — desenho (15/12/2026)

**Requisito:** ORA-OS-002, a custódia do aparelho, da loja ao técnico e de volta ("parcial" em
`docs/alinhamento/status-requisitos.json`). Toca também:

- ORA-OS-005, os avisos ao cliente ("parcial");
- a pendência P5, que pergunta se o técnico terá login próprio (`docs/PENDENCIAS_DO_PROPRIETARIO.md:117`).

**Situação:** só desenho, nada implementado. É o pedido do dono na tarefa 6d da versão única de 15/12, e a
implementação espera o sim dele.

**Onde ficam os arquivos:**

- as migrations ficam em `packages/banco/supabase/migrations/` e são citadas pelo nome do arquivo;
- `app/` e `lib/` ficam em `apps/plataforma/src/`.

As linhas foram conferidas no commit `c51c758f`.

## 1. O pedido

O técnico vê só:

- os aparelhos na loja;
- os aparelhos com ele;
- os entregues;
- os não entregues.

## 2. O que já existe (conferido no código)

### A ordem de serviço

A tabela é `public.ordens_servico` (`20261114162103_ordem_de_servico.sql:47-81`). Duas colunas dizem onde o aparelho
está:

- **`local`** (`:64`): `loja`, `a_caminho_do_tecnico`, `com_tecnico`, `a_caminho_da_loja` ou `com_cliente`. Os nomes na
  tela estão em `lib/assistencia/regras.ts:15-17` ("Na loja", "A caminho do técnico", "Com o técnico", "Voltando para a
  loja", "Com o cliente").
- **`situacao`**: `aberta`, `devolvida` ou `cancelada` (`:65`), e `entregue` desde o L12c
  (`20261114202336_entrega_da_os.sql:49-51`). Na tela (`lib/assistencia/regras.ts:21-22`):
  - "entregue" é a saída normal: o conserto foi feito e cobrado no PDV;
  - "devolvida" é a saída sem cobrança;
  - a cancelada só existe antes de o aparelho sair da loja (`20261114202336_entrega_da_os.sql:661-663`).
- **As regras:** a OS aberta nunca está com o cliente, e a encerrada sempre está (`20261114162103_ordem_de_servico.sql:77-79`).
  Fora da loja, a OS sempre tem a assistência (`:80`).
- **O andamento do conserto** fica à parte, em `servico` (`20261114162305_orcamento_da_os.sql:24`; os nomes em
  `lib/assistencia/regras.ts:48-51`).

### Quando o técnico passa a ver a OS

- **A assistência** (`assistencia_id`) só é gravada quando a loja manda o aparelho ao técnico, no passo
  `enviar_ao_tecnico` de `os_custodia` (`20261114202336_entrega_da_os.sql:668`). Depois disso ela fica na OS, mesmo
  quando o aparelho volta e é entregue.
- **A regra de leitura** (`20261114162103_ordem_de_servico.sql:141-144`) deixa ver a OS:
  - quem abre OS na loja (`os.abrir`);
  - quem gere (`os.gerir`);
  - o técnico, quando a assistência da OS é uma unidade dele com `os.orcar`.
- **Resultado:** o técnico vê a OS desde que ela sai da loja até depois de entregue. **A OS que ainda está na loja,
  antes de ser mandada, ele não vê.**

### O papel do técnico

- O papel `tecnico` (`20261107140352_fundacao_acesso.sql:491`) só entra numa unidade do tipo assistência (`:226`) e tem
  `unidade.entrar` e `os.orcar` (`:571-572`).
- O que ele faz na OS:
  - registra "recebi" e "devolvi" (`os_custodia`, `20261114202336_entrega_da_os.sql:582` e `:604-613`);
  - faz o orçamento e conclui o conserto (ORA-OS-003).
- **Sem login do técnico (P5),** a gerência registra os passos em nome dele, dizendo como ele confirmou (`:655-656`).
  É assim hoje (prova J3-e).
- O menu do técnico é Início, Assistência e Catálogo (`lib/acesso/menu.test.ts:107-109`; o item está em
  `lib/acesso/menu.ts:59`).

### A tela `/assistencia`

A mesma tela serve a loja, a gerência e o técnico (`app/assistencia/page.tsx`):

- as permissões são lidas em `:31-33`;
- os quatro números do topo (`:56-63`): "Na loja", "Prontas para entregar", "Com o técnico" e "Atrasadas";
- o filtro das visões (`:67`), de `lib/assistencia/consulta.ts:14`:
  - "Abertas";
  - "Na loja";
  - "Prontas para entregar";
  - "Com o técnico" (a caminho dele, com ele ou voltando, `:17`);
  - "Encerradas" (todas as não abertas, inclusive as canceladas, `:36`).
- A lista (`listarOrdens`, `lib/assistencia/consulta.ts:34-53`) e os números (`contarOrdens`, `:56-64`) leem a tabela
  pela regra de leitura de quem está na tela. **Para o técnico, já saem só as OS que foram para ele.**
- A lista mostra o nome do cliente (`app/assistencia/page.tsx:87`), e a OS mostra o nome e o WhatsApp mascarado
  (`app/assistencia/[id]/page.tsx:96`).

### KPA: não reaproveitar

O "OS-002" da branch paralela (commit `6b6b5c3e`, em `sistema/kpa` e `sistema/fechamento-correcoes-2026-12-11`, fora da
`main`; migration `20261213140001_os_tracking_e_alertas`) não serve:

- troca as situações da OS e tira `entregue`, que as OS cobradas já usam;
- quebra a regra "aberta = fora do cliente" (`20261114162103_ordem_de_servico.sql:77-79`);
- reescreve `os_custodia` sem as regras do L12c;
- grava em `privado.avisos` colunas que não existem (`parametros` e `data`) e uma permissão que a regra dos avisos não
  aceita (`os.ver`);
- agenda um cron a cada 10 minutos para uma rotina que `privado.rodar_rotina` não conhece.

Nenhum commit do KPA mexe no acesso do técnico.

## 3. Como funcionaria

### 3.1 As quatro abas do técnico (pequeno, sem banco)

Quando quem está na tela é **só técnico** (tem `os.orcar` e não tem `os.abrir` nem `os.gerir`), a `/assistencia`
mostra quatro abas no lugar das cinco visões. Quase tudo já existe:

| Aba | O que mostra | Filtro | De onde vem |
|---|---|---|---|
| Não entregues (a primeira) | tudo o que passou por ele e o cliente ainda não levou | `situacao = 'aberta'` | a visão "Abertas" de hoje |
| Comigo | o que está com ele ou a caminho dele (espera o "recebi") | aberta, `local` em `a_caminho_do_tecnico` ou `com_tecnico` | visão nova `comigo` |
| Na loja | o que ele já devolveu e está na loja, esperando o cliente | aberta, `local = 'loja'` | a visão "Na loja" de hoje |
| Entregues | o que já saiu para o cliente | `situacao` em `entregue` ou `devolvida` | visão nova `entregues` |

- **Os números do topo**, para o técnico: "Comigo", "Na loja" e "Atrasadas". O "Prontas para entregar" é da loja.
- **Nada muda para a loja e a gerência:** as cinco visões e os quatro números continuam iguais.
- **A regra de leitura é a de hoje:** o técnico só vê as OS que foram para ele.

### 3.2 A fila das lojas (opcional, com banco)

Se o dono quiser que o técnico veja também os aparelhos **que ainda estão nas lojas, esperando ir para ele**, a aba
"Na loja" ganha uma segunda parte: "Esperando envio".

- **Não alargar a regra de leitura da tabela.** Ela daria ao técnico o nome e o contato do cliente antes de receber
  o aparelho.
- **Uma leitura nova, só com o necessário:** a função `os_esperando_envio()` devolve o número da OS, a loja, o
  aparelho, o defeito, o prazo e quando foi aberta. Ela **não devolve o nome nem o contato do cliente**.
- **Qual assistência:** hoje a loja escolhe a assistência no envio, quando a rede tem mais de uma ativa
  (`20261114202336_entrega_da_os.sql:640-654`; com uma só, ela vai sozinha). Com uma só, a fila é dela. Com mais de uma, a fila não sabe para quem
  vai: é a pergunta 5.

### 3.3 Sem login do técnico (P5)

Enquanto o técnico não tiver login, a gerência continua registrando os passos em nome dele. A visão simples também pode
servir à gerência, como um filtro "Visão do técnico", se o dono quiser.

Dar login ao técnico é **mudança de acesso**: uma pessoa aprova, e o cadastro segue a tela de equipe que já existe. O
papel `tecnico` já está pronto no banco.

## 4. Tabelas e funções novas

### Parte 3.1 (as abas)

Nenhuma tabela e nenhuma função nova; nada no banco. Muda só a tela:

- `VISOES` em `lib/assistencia/consulta.ts:14` ganha `comigo` e `entregues`, e `listarOrdens` (`:34-53`) ganha os dois
  filtros;
- `contarOrdens` (`:56-64`) ganha a contagem "Comigo";
- `app/assistencia/page.tsx` escolhe as abas e os números pelo papel (`:31-33`).

### Parte 3.2 (a fila das lojas, opcional)

Uma migration nova:

- versão depois de `20261214200000`, com a reversão de mesmo nome em `packages/banco/supabase/reversao/`;
- **`public.os_esperando_envio()`**: leitura (`stable`), SECURITY DEFINER, `set search_path = ''`, `revoke` de
  `public` e `anon` e `grant` a `authenticated`;
  - quem pode: quem tem `os.orcar` na unidade do turno, que é uma assistência; os outros recebem 42501;
  - o que devolve: as OS abertas, com `local = 'loja'` e sem assistência, das lojas da mesma rede; sem dado do cliente;
  - não grava nada ao abrir.

Fora do banco:

- `lib/supabase/tipos-banco.ts`, à mão;
- os CASOS de recusa em `packages/banco/src/autorizacao-funcoes.test.ts`; a contagem de `:1713` vai de 303 para 304.

## 5. Telas

- **`/assistencia` do técnico:**
  - as quatro abas com a contagem, no `FiltroSegmentado` de hoje;
  - cada OS mostra o número, o aparelho, o final do IMEI, a loja e há quanto tempo está no lugar;
  - a 360 px, cada OS é um cartão, como hoje; as abas quebram em duas linhas.
- **Na aba "Na loja", com a parte 3.2:** o bloco "Esperando envio", com a loja e o aparelho, sem o cliente.
- **Nada muda na OS** (`/assistencia/[id]`): os botões "Recebi" e "Devolvi" continuam onde estão.

## 6. Testes

- **Tela** (`app/assistencia/assistencia.test.ts`, no padrão de `:142-160`):
  - o técnico vê as quatro abas, e cada aba pede ao banco o filtro certo;
  - a loja e a gerência continuam com as cinco visões e os quatro números;
  - a falha do banco nunca vira lista vazia nem zero (a regra de hoje, `lib/assistencia/consulta.ts:1-2`).
- **Menu:** `lib/acesso/menu.test.ts:107-109` continua igual.
- **Parte 3.2, no banco** (`packages/banco/src/ordem-de-servico.test.ts`):
  - o técnico vê as OS das lojas da rede que ainda não saíram, sem o nome e o contato do cliente;
  - a OS já mandada sai da fila;
  - o vendedor e o gerente recebem 42501; outra rede não aparece;
  - os CASOS e a contagem em `autorizacao-funcoes.test.ts`; a reversão em `migrations.test.ts`.

## 7. Parceiros e chaves

Nenhum parceiro e nenhuma chave.

## 8. Riscos

- **LGPD:**
  - o técnico já vê o nome e o WhatsApp mascarado do cliente das OS que foram para ele;
  - a parte 3.2 não alarga isso: a fila das lojas vai sem o cliente.
- **Acesso:** o login do técnico (P5) é mudança de acesso e precisa de uma pessoa aprovando.
- **Não quebrar a loja:** as abas novas valem só para quem é só técnico. Um teste confere que a loja e a gerência
  continuam iguais.
- **Nomes que confundem:** "Na loja" para o técnico (o que voltou) não é o mesmo "Na loja" da loja (tudo o que está
  lá). O rótulo do técnico pode ser "Voltou para a loja", se o dono preferir.

## 9. Perguntas ao dono

1. P5: o técnico terá login próprio, ou a gerência continua registrando por ele?
2. "Na loja" é:
   - o que o técnico já devolveu e espera o cliente na loja (sem banco);
   - ou também o que ainda está nas lojas, esperando ir para ele (com a parte 3.2)?
3. "Entregues" é o que saiu para o cliente (entregue ou devolvida), ou o que o técnico devolveu para a loja?
4. O técnico continua vendo o nome e o WhatsApp mascarado do cliente nas OS que estão com ele?
5. Com mais de uma assistência na rede, cada técnico vê a fila de todas as lojas ou de algumas?
