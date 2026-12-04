# Setor 02: CNPJ, cadastro das lojas e liberação para vender (04/12/2026)

Recorte: 04/12/2026, das 13h35 às 14h00 (Brasília). Fontes:
- o banco `ora5g-dev`, só leitura: totais e sim/não, sem nenhum número de CNPJ;
- o log do Postgres das últimas 24 horas;
- o código da `main` `6038c7f`.

No domínio nenhuma tela foi aberta com login.

## 1. O impedimento relatado

| Quando | O que aconteceu |
|---|---|
| 03/12, 16h | O log do Postgres registra 2 vendas recusadas com OR038 e a mensagem antiga: "falta o CNPJ da filial no cadastro da loja". |
| 03/12, 20h11 | No lote do banco foi aplicada a migration `20261202103000`, a da referência comercial. |
| 03/12, 20h12 | Foram gravados o documento comercial da Butiatuvinha e a referência das outras 10 lojas para ela. |
| De lá até 04/12, 13h50 | Nenhuma recusa OR038 no log (janela de 24 h). Nenhuma venda nas 11 lojas comerciais, e nenhuma tentativa chegou ao banco. |

**Conclusão.** O bloqueio no banco acabou às 20h12 de 03/12. Ficaram errados dois pontos de tela:

1. A tela **Lojas** mostrava "não vende: falta o CNPJ" e "Falta cadastrar: CNPJ" nas 11 lojas, que o banco libera.
2. A mensagem do OR038 na venda falava só do CNPJ da filial.

## 2. A regra efetiva no banco

| Peça | O que faz |
|---|---|
| `privado.unidade_com_cadastro_comercial(loja)` | Libera a loja que tem uma destas três coisas: CNPJ próprio; documento comercial próprio (`privado.referencias_comerciais`, que nenhum papel do app lê); ou referência explícita para uma loja física ativa, de empresa ativa, que tenha CNPJ ou documento. Não segue cadeia. |
| Gatilhos `vendas_loja_liberada` e `reservas_loja_liberada` (`privado.loja_liberada_para_vender`) | Recusam com OR038 a venda e a reserva de balcão ou do site em loja física não liberada, por qualquer caminho. |
| `privado.ofertas_dos_produtos` | A loja online só oferece estoque de loja física liberada, pela mesma função. |
| `privado.validar_unidade` | O CNPJ da loja precisa ter a raiz da empresa. A emissora precisa ter CNPJ. |
| Emissão da nota (`notas_registrar_emissao`) | Usa o CNPJ da loja ou o da emissora. **A referência comercial não emite nota.** |

## 3. Ficha por loja (04/12, 13h45)

Todas as lojas são da mesma empresa, que está ativa e tem a raiz de CNPJ de teste. Nenhuma loja tem região. "Vende" é a resposta da regra do banco. "Saldo" é o número de variantes com quantidade maior que a reservada. "Vínculos" conta só os vínculos da própria loja; o dono e o administrador veem a rede toda.

| Loja | CNPJ próprio | Documento comercial | Referência | Vende | Endereço | Telefone | Horário | Saldo | Vínculos | Caixas abertos | Maquininhas | PDV Nogle | Vendas |
|---|---|---|---|---|---|---|---|---:|---:|---:|---:|---:|---:|
| Santa Cândida | não | não | Butiatuvinha | sim | não | não | não | 236 | 0 | 1 | 0 | 1 | 0 |
| Água Verde | não | não | Butiatuvinha | sim | sim | não | 7 dias | 239 | 0 | 0 | 0 | 1 | 0 |
| Almirante Tamandaré | não | não | Butiatuvinha | sim | sim | não | 7 dias | 214 | 0 | 0 | 0 | 1 | 0 |
| Balneário | não | não | Butiatuvinha | sim | não | não | não | 297 | 0 | 0 | 0 | 1 | 0 |
| Butiatuvinha | não | **sim** | — | sim | sim | não | 7 dias | 213 | 0 | 0 | 0 | 1 | 0 |
| Colombo | não | não | Butiatuvinha | sim | não | não | não | 364 | 0 | 0 | 0 | 1 | 0 |
| Colônia | não | não | Butiatuvinha | sim | não | não | não | 268 | 0 | 0 | 0 | 1 | 0 |
| Dubai | não | não | Butiatuvinha | sim | não | não | não | 219 | 0 | 0 | 0 | 1 | 0 |
| Muffato Santa | não | não | Butiatuvinha | sim | não | não | não | 248 | 0 | 0 | 0 | 1 | 0 |
| Santa Felicidade | não | não | Butiatuvinha | sim | não | não | não | 239 | 0 | 0 | 0 | 1 | 0 |
| Ventania | não | não | Butiatuvinha | sim | não | não | não | 205 | 0 | 0 | 0 | 1 | 0 |
| Santa Cândida (teste) | sim, raiz de teste | não | — | sim | não | não | não | 5 | 2 | 2 | 1 | 0 | 22 |
| Loja teste 2 | sim, raiz de teste | não | — | sim | não | não | não | 5 | 1 | 1 | 0 | 0 | 0 |
| Assistência (teste) | não | não | — | não (não é loja física; regra própria) | não | não | não | 0 | 0 | 0 | 0 | 0 | 0 |
| DEFEITOS | não | não | — | **não** (local de exceção) | não | não | não | 32 | 0 | 0 | 0 | 0 | 0 |

Na Santa Cândida comercial, todas as 236 variantes com saldo têm preço de balcão: 8 aparelhos, 227 acessórios e 1 de outro tipo. A loja online pode oferecer as 13 lojas físicas liberadas; DEFEITOS e a assistência nunca. Cada uma das 11 lojas comerciais tem um PDV da Nogle ligado.

## 4. Divergências encontradas

1. **Tela Lojas** (`apps/plataforma/src/lib/lojas/regras.ts`). As funções `porQueNaoVende`, `vendeNaLoja` e `lacunasDaLoja` olhavam só o CNPJ próprio. A causa: a leitura `lojas_da_rede`, de 11/11, não diz se a loja vende, e o documento comercial é privado. Por isso a tela não tinha como saber.
2. **Mensagem do OR038 na venda** (`apps/plataforma/src/lib/vendas/regras.ts`): falava só do CNPJ da filial.
3. **Não há tela para gravar a referência comercial.** Ela foi gravada no banco, por função autorizada, em 03/12. Mudar a referência pede o mesmo caminho e a autorização do proprietário.
4. **Cadastro operacional incompleto.** Nenhuma loja tem telefone. Endereço e horário só estão preenchidos em Água Verde, Almirante Tamandaré e Butiatuvinha. Nenhuma loja tem região. Isso não impede a venda.

## 5. A correção (lote ORG-ELEG, branch `org-eleg-04dez`)

- **Migration `20261204170000_lojas_cadastro_comercial.sql`.** Cria a leitura `public.lojas_cadastro_comercial()`: só leitura, `SECURITY DEFINER`, e só para quem gere a rede (a mesma trava da `lojas_da_rede`). Para cada loja, devolve:
  - se tem CNPJ próprio;
  - se tem documento comercial próprio;
  - a loja da referência;
  - se o banco libera a loja, calculado pela **mesma função** do OR038.

  O número do documento nunca sai.
- **Tela Lojas.**
  - O selo "não vende" aparece só onde o banco recusa, com o motivo: "falta o CNPJ ou a referência comercial" ou "a referência comercial não vale".
  - O subtítulo separa o que libera a venda ("vende pela referência comercial: Butiatuvinha", "vende pelo documento comercial próprio") do que falta para a nota ("sem CNPJ da filial (cadastro fiscal pendente)").
  - Num banco sem a função (migration ainda não aplicada), a tela volta à regra do CNPJ próprio. Qualquer outra falha da leitura mostra a falha, nunca "vende".
- **Mensagem do OR038 na venda**: passa a citar a referência comercial ativa.
- **Reversão**: `drop function public.lojas_cadastro_comercial();` e a reversão do commit. A tela volta à regra antiga, e nenhum dado muda.

## 6. Critérios de aceite (6.5)

| Critério | Prova |
|---|---|
| Loja comercial liberada não mostra bloqueio por falta de CNPJ próprio | `apps/plataforma/src/app/lojas/lojas.test.ts` (ORG-ELEG) e `packages/banco/src/lojas.test.ts` (ORG-ELEG) |
| Loja realmente não liberada continua bloqueada | `packages/banco/src/lojas.test.ts`: a loja sem nada e a referência inativa dão OR038, e a leitura concorda. Também `lojas-cadastro-operacional.test.ts`: OR038 por todos os caminhos |
| Referência inválida ou inativa não libera | `packages/banco/src/lojas.test.ts` (referência para loja inativa com documento) e `loja-online-pedido.test.ts` (referência sem documento, sem cadeia) |
| Referência de outra organização não vale | `loja-online-pedido.test.ts`: a chave estrangeira recusa (23503) |
| Estoque, caixa e permissões continuam por loja | A referência só entra na função que decide a venda: não muda estoque, caixa nem vínculo, e a leitura nova só lê. A prova por cenário fica nas etapas 3 e 4 |
| A nota depende da identidade fiscal autorizada | `loja-online-pedido.test.ts` (o cadastro fiscal é o mesmo antes e depois da referência). **Novo (fluxo K do roteiro):** `nfe-modelo-55-ponta-a-ponta.test.ts`, "fluxo K": a loja liberada pela referência abre a venda, reserva e baixa a capa, a nota é pedida e aprovada, e a emissão é recusada com o documento da referência e com o CNPJ de outra loja; o pedido fica aprovado, sem chave, na fila. Sem a referência, a venda nova dá OR038 e o pedido segue esperando. A tela "Dados para emitir" diz "não cadastrado (cadastre em Lojas antes de emitir)" (`emitir.test.ts`). As 11 lojas não têm CNPJ nem emissora, então a nota não sai por elas |
| DEFEITOS não funciona como loja | `regras.test.ts` (o tipo manda, diga o que disser o cadastro) e `lojas-cadastro-operacional.test.ts` |
| Ninguém fora da gestão lê a liberação | `packages/banco/src/autorizacao-funcoes.test.ts`: a função nova contra os 13 tipos de atacante. Também `lojas.test.ts`: vendedor e gerente leem vazio, e a outra rede só lê a dela |

## 7. Regularização da empresa (6.4): preparada, não executada

**Fatos (04/12):**
- há 1 empresa na organização, ativa, com a raiz de CNPJ de teste;
- só `unidades` e `contas_bancarias` apontam para a empresa, e não há nenhuma conta bancária cadastrada;
- 2 lojas têm CNPJ, as duas de teste, com a raiz de teste e nenhuma fora dela;
- há 1 documento comercial, o da Butiatuvinha;
- as 11 lojas comerciais não têm nenhuma venda nem pedido de nota;
- os 3 pedidos de nota existentes são da Santa Cândida (teste), e nenhum tem chave de acesso.

**Caminho proposto (A):**
1. Cadastrar a empresa real como uma **segunda empresa da mesma organização**, com a razão social e a raiz real informadas pelo proprietário e pelo contador.
2. Mudar o `empresa_id` só das 11 lojas comerciais para ela. As lojas de teste ficam na empresa de teste.
3. Gravar o CNPJ de cada filial **só quando o número real chegar**. O `validar_unidade` confere a raiz.

Por que é seguro: as 11 lojas não têm venda nem nota, então nenhum histórico muda de identidade. A referência comercial pode continuar até o CNPJ de cada filial chegar.

**Reversão:** devolver o `empresa_id` das 11 lojas para a empresa de teste e apagar a empresa nova enquanto nada mais apontar para ela. Antes, o script conta as vendas e notas das 11 lojas e para se houver alguma.

**Caminho descartado (B):** trocar a raiz da empresa atual. As duas lojas de teste ficariam com CNPJ fora da raiz, e o `validar_unidade` só confere na gravação, então o dado ficaria inconsistente sem aviso.

**Executar pede:** os dados reais da empresa e de cada filial, a autorização específica e a migration ou o script com a prova de reversão. Nada disso foi feito. Nenhum CNPJ foi inventado ou copiado.

## 8. O que depende do proprietário

1. A razão social e a raiz real da empresa, e o CNPJ real de cada filial (com o contador).
2. Os funcionários da Santa Cândida: nome, e-mail e papel de cada um, para os convites (setor 04). Hoje nenhuma das 11 lojas tem vínculo próprio.
3. As maquininhas da Santa Cândida: provedor e identificador de cada uma (setores 05 e 06). Hoje nenhuma das 11 lojas tem maquininha cadastrada.
4. O caixa aberto na Santa Cândida comercial desde 02/12, às 11h33, por uma conta de dono, com 1 movimento. Não foi fechado nem alterado (setor 07).
5. Telefone, endereço e horário das lojas.
