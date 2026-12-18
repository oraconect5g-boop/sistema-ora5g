# Reserva no site na loja mais perto, ou entrega — desenho (15/12/2026)

**Requisito:** ORA-ONLINE-004, o frete, o CEP, a retirada na loja e a entrega com rastreio ("parcial" em
`docs/alinhamento/status-requisitos.json`). Toca também:

- ORA-ONLINE-006, a reserva sem vender duas vezes a mesma unidade ("parcial");
- ORA-ONLINE-008, a venda para outros estados ("bloqueado": frete e regras fiscais);
- a decisão pendente D-025, de onde sai o estoque do online (`docs/10_DECISOES_PENDENTES.md:31`);
- a pendência P10: o CNPJ da nota, a origem do estoque e a transportadora (`docs/PENDENCIAS_DO_PROPRIETARIO.md:119`).

**Situação:** só desenho, nada implementado. É o pedido do dono na tarefa 6e da versão única de 15/12, e a
implementação espera o sim dele.

**Onde ficam os arquivos:**

- as migrations ficam em `packages/banco/supabase/migrations/` e são citadas pelo nome do arquivo;
- `app/` e `lib/` ficam em `apps/plataforma/src/`.

As linhas foram conferidas no commit `c51c758f`.

## 1. O pedido

No site, o cliente:

1. vê o produto;
2. vê a loja mais próxima que tem o produto;
3. pede a reserva, para retirar, ou a entrega.

Isso usa o estoque de cada loja e os endereços das lojas.

## 2. O que já existe (conferido no código)

### O estoque por loja já está na página do produto

- **A página** `app/loja/[produto]/page.tsx` é montada a cada visita (`force-dynamic`, `:14`) e lê `loja_produto`
  (`:26`).
- **`loja_produto`** (`20261124205119_endereco_da_loja_no_site.sql:71-111`) devolve, para cada variação, **as lojas com
  nome, cidade, endereço, preço e disponibilidade** (`:98-105`). A ordem é: primeiro as que têm estoque, depois pelo
  nome (`:103`).
- **As lojas que entram** vêm de `privado.ofertas_da_vitrine` (`20261124220512_vitrine_mais_rapida.sql:46-55`), que
  chama `privado.ofertas_dos_produtos` (`20261202103000_elegibilidade_comercial_por_regiao.sql:63-86`): só loja física,
  ativa e com o cadastro comercial completo (`:78-79`; `privado.unidade_com_cadastro_comercial`, `:26`), só produto que
  o dono marcou para o site (`:80`) e só com o preço do balcão (`:85`).
- **A disponibilidade** é o saldo menos as reservas que ainda valem (`:71-73`). A tela mostra "Disponível", "Últimas
  unidades" (até 2) ou "Sem estoque" (`20261124205119_endereco_da_loja_no_site.sql:102`).

### O endereço das lojas

- `privado.endereco_da_loja` (`20261124205119_endereco_da_loja_no_site.sql:14-27`) monta o endereço a partir da
  configuração vigente da loja.
- A configuração é `public.unidade_configuracoes` (`20261111132503_lojas_cadastro_e_configuracao.sql:40-59`): telefone,
  CEP, rua, número, complemento, bairro e horários. Quem grava é `loja_definir_configuracao` (`:378`), só para quem
  gere as lojas da rede (`:397`).
- A cidade e a UF ficam na própria loja (`unidades.cidade` e `unidades.uf`, `20261107140352_fundacao_acesso.sql:86-87`).
- **Não há coordenadas** (latitude e longitude) em nenhuma tabela.
- **As regiões** (`20261115000433_regioes.sql:4`) agrupam as lojas, por exemplo "Curitiba Norte", e não dão acesso a
  nada (`:10`).

### A reserva para retirar

- **Na tela** (`app/loja/[produto]/DetalheDaLoja.tsx`):
  - "Como comprar" (`:57-62`): reservar tudo de uma vez por 24 horas, até 3 unidades da mesma loja, pagar e retirar
    na loja;
  - a lista das lojas de cada variação (`:64-91`), com o selo da disponibilidade e o botão "Pôr no carrinho" (`:79-84`);
  - sem estoque em loja nenhuma: "Volte em breve ou fale com a loja mais perto de você." (`:61`).
- **O carrinho** fica num cookie do aparelho, sem dado pessoal: até 3 unidades de uma loja só
  (`lib/loja/carrinho.ts:1-3` e `:7`).
- **O pedido** é `loja_pedir` (`20261118031404_pedido_do_site.sql:212`): reserva tudo ou nada, por 24 horas (`:245`),
  de 1 a 3 itens (`:250`). Cada unidade vira uma reserva de estoque igual à do balcão (ADR-009 e ADR-023), escolhida
  por `privado.reservar_unidade_do_site` (`:104-143`), que pula a unidade que outro pedido está segurando (`:123`).
- **A loja atende** no balcão (`loja_pedido_atender`, `20261124213514_pedido_pago_no_balcao.sql:39`).
- **O pagamento pelo site** já existe: o Pix da Asaas pelo link de pagamento (lote PAY-014a, ADR-025;
  `app/loja/carrinho/PagamentoDoPedido.tsx`).
- A página antiga de reserva avulsa continua para os links antigos (`app/loja/[produto]/reservar/page.tsx:15-16`).

### A entrega não existe

- O pedido do site só tem as situações `reservado`, `atendido` e `cancelado` (`20261118031404_pedido_do_site.sql:35`).
- Não há frete, endereço do cliente, prazo de entrega nem rastreio.
- A Nogle tem a consulta `validar_cep` (`packages/dominio/src/nogle.ts:1090-1092`), mas só no Connect. O D-056
  (`docs/10_DECISOES_PENDENTES.md:62`) limita a Nogle às consultas do Connect.

### KPA: só a ideia

O "ONLINE-004" da branch paralela (commit `d71842f1`, em `sistema/kpa` e `sistema/fechamento-correcoes-2026-12-11`,
fora da `main`; migration `20261208120003_rastreio_do_pedido_online`) só alarga as situações do pedido com
`em_preparacao`, `saiu_para_entrega` e `entregue`. Não há função que leve o pedido a esses estados, nem quem pode
fazer isso. Serve só de ideia para a fase 3.

## 3. Como funcionaria, em três fases

### Fase 1: a loja mais perto, pela cidade (pequena, sem banco)

1. **Na página do produto**, acima das lojas, entra "Onde você está?": uma lista com as cidades onde a rede tem loja.
   As cidades vêm das próprias lojas que `loja_produto` já devolve. Não precisa de consulta de CEP.
2. **A escolha fica num cookie** do aparelho, como o carrinho, sem dado pessoal. Dá para trocar a qualquer hora.
3. **A ordem das lojas** em cada variação passa a ser:
   1. as da cidade escolhida, com estoque;
   2. as outras, com estoque;
   3. as sem estoque.

   Dentro de cada grupo, a ordem de hoje. A página já é montada no servidor a cada visita, então a ordem é feita lá,
   sobre a lista curta que já veio do banco (uma linha por loja). O navegador não faz conta nenhuma.
4. **A primeira loja da cidade com estoque** ganha o selo "Mais perto de você".
5. **Sem estoque na cidade**, a página diz "Na sua cidade está sem estoque; estas lojas têm".
6. **O resto não muda:** o carrinho, as 24 horas, até 3 unidades de uma loja e a retirada no balcão.

Se o dono preferir, a escolha pode ser pela **região** (`20261115000433_regioes.sql`), que já agrupa as lojas por
parte da cidade. Os nomes das regiões passariam a aparecer no site.

### Fase 2: a distância de verdade (média, com banco)

1. **As coordenadas de cada loja** entram na configuração da loja, preenchidas por quem gere as lojas, no cadastro
   que já existe (`loja_definir_configuracao`).
2. **`loja_produto`** devolve as coordenadas da loja junto com o endereço. O endereço da loja já é público.
3. **O cliente** toca em "Usar minha localização". O navegador pede a permissão, a posição é usada só para ordenar as
   lojas naquela página e **não é guardada** nem mandada para fora.
4. **Sem permissão**, vale a cidade da fase 1.

**Não usar consulta de CEP de parceiro sem contrato verificado.** A Nogle fica fora (D-056). Um serviço de CEP só
entra depois de o dono escolher e de o contrato ser lido; nenhum foi lido nesta rodada.

### Fase 3: a entrega (grande; só com as regras do dono)

A entrega depende de decisões que ainda não existem:

- de onde sai o estoque e com qual CNPJ sai a nota (P10, D-025);
- quem entrega, em que área, por quanto e quem paga (P10);
- a venda para outro estado está bloqueada (ORA-ONLINE-008).

Quando o dono decidir, o desenho é:

1. **No carrinho**, "Retirar na loja" ou "Receber em casa", só para os endereços dentro da área de entrega da loja.
2. **O pedido de entrega** guarda o endereço do cliente (dado pessoal, só para a entrega), o frete e o prazo.
3. **O pagamento é antes**, pelo link da Asaas que já existe (PAY-014a). A entrega com pagamento na porta fica de
   fora até o dono decidir.
4. **As situações da entrega:** em preparação, saiu para entrega e entregue (a ideia do KPA), cada uma mudada por uma
   função com permissão e auditoria.
5. **O cliente acompanha** pelo código do pedido, como hoje (`/loja/pedido`).
6. **A nota** segue a decisão fiscal da entrega; não sai nada sem ela.

## 4. Tabelas e funções novas

### Fase 1

Nada no banco. Muda só a página do produto (`app/loja/[produto]/page.tsx` e `DetalheDaLoja.tsx`) e um módulo pequeno
de regra em `lib/loja/` (a ordem das lojas e o cookie da cidade).

### Fase 2

Uma migration nova:

- versão depois de `20261214200000`, com a reversão de mesmo nome em `packages/banco/supabase/reversao/`;
- `public.unidade_configuracoes` ganha `latitude` e `longitude` (números com limite de faixa, as duas vazias ou as duas
  preenchidas). A tabela já tem RLS e histórico por `vigente_desde`;
- `loja_definir_configuracao` aceita os dois campos, com a mesma permissão de hoje;
- `loja_produto` devolve as coordenadas de cada loja;
- a mesma assinatura nas duas funções: a contagem de 303 em `packages/banco/src/autorizacao-funcoes.test.ts:1713` não
  muda; `lib/supabase/tipos-banco.ts` ganha as duas colunas.

### Fase 3

Uma migration própria, só depois das decisões. Por exemplo:

- `loja_pedidos` ganha o modo (`retirada` ou `entrega`) e as situações da entrega;
- uma tabela `loja_pedidos_entrega`, com o endereço e o frete, RLS ligado e acesso só por funções;
- as funções para a loja mudar a situação da entrega, com permissão, motivo e auditoria;
- os CASOS e a contagem em `autorizacao-funcoes.test.ts`, os tipos e a auditoria em `lib/auditoria/regras.ts`.

## 5. Telas

- **Fase 1, na página do produto:**
  - "Onde você está?" com a lista das cidades, acima das variações;
  - o selo "Mais perto de você" na primeira loja da cidade com estoque;
  - a 360 px, a lista das cidades ocupa a largura toda, com altura de toque de 44 px; as lojas continuam em lista,
    como hoje.
- **Fase 2:** o botão "Usar minha localização" ao lado da lista das cidades; no cadastro da loja, os campos das
  coordenadas.
- **Fase 3:** no carrinho, a escolha entre retirar e receber, o endereço e o frete; em `/loja/pedido`, a situação da
  entrega; em `/reservas-do-site`, os botões da loja para cada passo da entrega.

## 6. Testes

- **Fase 1** (`app/loja/loja.test.ts` e um teste novo em `lib/loja/`):
  - a cidade escolhida põe as lojas dela, com estoque, no topo;
  - sem estoque na cidade, as outras lojas com estoque vêm primeiro;
  - a loja sem estoque continua no fim e sem o botão;
  - cookie estranho é ignorado, como o do carrinho;
  - nada muda no carrinho (`app/loja/carrinho/carrinho.test.ts` continua passando).
- **Fase 2:** no banco (`packages/banco/src/loja-online-vitrine.test.ts`), `loja_produto` devolve as coordenadas e só
  quem gere as lojas grava; a reversão em `packages/banco/src/migrations.test.ts`.
- **Fase 3:** os testes do banco das situações da entrega, de quem pode mudá-las e da concorrência, como em
  `packages/banco/src/loja-online-concorrencia.test.ts`.

## 7. Parceiros e chaves

- **Fases 1 e 2:** nenhum parceiro e nenhuma chave.
- **Consulta de CEP:** só com um serviço escolhido pelo dono e o contrato lido. A Nogle não (D-056).
- **Fase 3:** a transportadora ou o aplicativo de entrega que o dono escolher (P10), com contrato verificado antes de
  escrever código. O pagamento usa a Asaas, que já está integrada.

## 8. Riscos

- **LGPD:**
  - a localização do aparelho só com a permissão do cliente, usada na hora e nunca guardada;
  - o endereço de entrega é dado pessoal: guardado só para a entrega, com o prazo de guarda do D-048, pendente.
- **Desempenho:** a vitrine já está perto do limite de tempo das metas no celular (D-047,
  `docs/10_DECISOES_PENDENTES.md:53`). A fase 1 não faz leitura nova no banco: só reordena a lista que já vem.
- **Contrato:** consultar CEP por API sem contrato verificado fere a regra de não inventar contrato.
- **A entrega** envolve frete, nota fiscal, a responsabilidade pelo aparelho no caminho e a devolução (ORA-ONLINE-005).
  Com ela, o tamanho vira grande.
- **A reserva** continua a mesma do balcão: não há venda dupla da mesma unidade (ORA-ONLINE-006).

## 9. Perguntas ao dono

1. "Mais perto" é pela cidade, pela região (por exemplo "Curitiba Norte") ou pela distância no mapa?
2. A reserva continua de até 3 unidades de uma loja, por 24 horas, como hoje?
3. Entrega:
   - quem entrega (motoboy próprio, aplicativo, Correios ou transportadora)?
   - em que área e em quanto tempo?
   - quanto custa o frete e quem paga?
   - com qual CNPJ sai a nota, e de qual loja sai o aparelho (P10)?
4. Na entrega, o cliente paga antes pelo site (Asaas) ou na hora de receber?
5. Para a consulta de CEP, há um serviço que o dono já usa e quer contratar?
