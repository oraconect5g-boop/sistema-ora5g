# Roteiro de aceite: lote ONLINE-k (a loja online inteira com a cara da V6)

- **Quem pediu:** o proprietário, em 03/12/2026, com as correções que o Arnaldo achou no site (8aec4d7):
  - os 60 produtos da primeira página do catálogo aparecem com "Sem estoque";
  - a V6 mudou a home e o topo da loja, mas o produto, o carrinho e o pedido ficaram com a cara antiga.
- **Quem faz o aceite:** o proprietário, pelo celular e pelo computador, em uns 5 minutos. Só leitura: nada é gravado, reservado ou enviado.
- **Onde está:** na branch `feat/loja-v6-03dez`, que saiu da `main` em `8aec4d7`. Sem migration, sem mudança no banco, nas ações do servidor, no cookie do carrinho, nas regras da reserva ou nas rotas internas.
- **Resposta:** "aceito" ou "não aceito". No "não aceito", diga em que passo e o que aconteceu.

## O que muda

1. **O catálogo da loja tem o desenho do "Explore o catálogo." da V6.**
   - A busca, as categorias em botões (no celular, deslizam para o lado) e a contagem continuam iguais. As páginas de 60 em 60 também.
   - Cada cartão mostra a foto (ou o ícone da categoria), a marca e a categoria, o nome e "Ver detalhes".
   - O cartão **não mostra preço nem "Sem estoque"**. Ele diz "Disponível" só quando o banco confirma estoque numa loja que vende pelo site.
   - O preço e o estoque de cada loja continuam na página do produto, como antes. A nota embaixo da grade diz isso.
2. **A loja inteira ficou com a cara da V6:** o produto, o carrinho, a reserva, o pedido e "Meu pedido".
   - Isso inclui o preto quente, o texto claro, o azul da marca e a letra Archivo.
   - O topo da loja tem a marca à esquerda e "Carrinho" e "Meu pedido" à direita. O rodapé mostra "Como comprar", "Seu pedido", os avisos de preço e imagem e a palavra grande "Ora 5G".
   - Só mudam as cores e a letra. Os botões, os campos, os textos e o fluxo são os mesmos.
3. **O pedido reservado aparece na tela depois de "Reservar o pedido por 24 horas".**
   - Antes, desde o ONLINE-d (18/11), o pedido ficava reservado no banco, mas a tela mostrava "O carrinho está vazio" no lugar do código. Nenhum teste enviava o pedido pelo carrinho.
   - O defeito foi achado na prova deste lote. A correção é só de tela: o formulário fica montado quando o carrinho esvazia e mostra o pedido com o código.

**Não mudam:**
- o globo, as animações no celular e no computador, o menu e os botões da V6 na home e no topo da loja;
- os cartões de modelos.

O site continua sem anunciar crédito nem cobertura, e só mostra preço e estoque que vêm do banco.

## Por que todos aparecem sem estoque no domínio

É dado, não tela. A vitrine só oferece lojas com CNPJ no cadastro (`privado.ofertas_da_vitrine`), e nenhuma loja física tem CNPJ ainda (D-054: o CNPJ entra depois do estoque novo).

Com este lote, o catálogo para de repetir "Sem estoque" em todos os cartões, mas não inventa disponibilidade: sem estoque confirmado, o cartão não diz nada sobre estoque.

O vínculo das lojas e o estoque por unidade dependem do cadastro e dos testes do Codex (#133). Ficam fora deste lote.

## Os passos (só leitura; não reserve no domínio)

No celular:

1. Abra `ora5g.com.br/loja`. O topo da V6 aparece como antes ("Troque de celular."). Role até "Explore o catálogo.": a busca, as categorias e "Mostrando 1–60 de ... produtos".
   - Os cartões não têm preço nem "Sem estoque".
   - A página não rola para o lado.
2. Busque "fone" e toque numa categoria. O título vira "Resultados para "fone"" e a categoria fica marcada.
3. Abra um produto. Ele aparece com o fundo escuro, as fotos, as variações e, em cada loja, o preço e a disponibilidade, como antes.
4. Toque em **Carrinho** e depois em **Meu pedido**: as duas telas estão com o fundo escuro e os mesmos campos.

No computador:

5. Abra `ora5g.com.br/loja`, role até o catálogo e escolha uma categoria. A grade mostra 4 produtos por linha.
6. Responda **"aceito"** ou **"não aceito"**.

**Não toque em "Reservar o pedido" no domínio:** isso grava uma reserva de verdade. A reserva até a confirmação foi provada fora do site, com produto, loja e banco fictícios (abaixo).

## O que você não vê (provado pelo Claude Code)

- **Os testes sem navegador** (`src/app/loja`: 6 arquivos, 38 testes) conferem que:
  - o cartão não tem "R$" nem "Sem estoque" e tem "Disponível" só no produto com estoque;
  - a busca e a categoria continuam no catálogo, com "Tudo" ou a categoria marcada;
  - o topo diz quantos itens o carrinho tem, e o rodapé continua com "Como comprar", o pedido, o carrinho e o aviso dos preços;
  - o formulário do pedido tem a mesma chave no carrinho com e sem itens (é o que mantém o pedido reservado na tela).
- **A loja do catálogo até a confirmação**, numa cópia descartável, sem rede, com a build de produção e um banco fictício em memória:
  - no celular (360 px) e no computador (1366 px), seis passos: a loja, a busca e a categoria, o produto, "Pôr no carrinho", o pedido com nome e WhatsApp fictícios até a tela do pedido reservado com o código, e "Meu pedido" com o mesmo código;
  - nenhuma tela rola para o lado e não houve erro na página;
  - só as ações da loja foram enviadas (6, todas da própria loja). O banco fictício terminou com 2 pedidos, 2 reservas e 0 vendas;
  - o contraste foi conferido com o axe. A única falha é a palavra grande "Ora 5G" do rodapé, que é decorativa e escondida do leitor de tela, como na home da V6.
- **O tamanho:** o CSS comprimido do topo da loja tem 25,4 KB (limite de 26 KB) e o da home, 24,8 KB. As outras telas da loja têm 17,3 KB (limite de 20 KB).

## Para desfazer

O lote não tem migration nem dados.

- **Na hora:** publique de novo a versão anterior, `8aec4d7`, pelo fluxo do Ora Dev. A loja de antes volta ao ar.
- **De vez:** reverta o merge com `git revert -m 1 <merge>` pelo fluxo de sempre (PR, CI e revisão) e publique.

## O que ainda falta

- O aceite do proprietário (este roteiro) e a revisão do Codex no PR.
- Ordenar o catálogo pelos disponíveis primeiro exige mudar a consulta da vitrine no banco. Fica fora deste lote, que é só de tela.
- As lojas de teste ("Loja de teste 2", "Santa Cândida (teste)") aparecem na página pública do produto. Isso é cadastro, fora deste lote, e só muda com a decisão do proprietário.
- O ORA-ONLINE-001 segue parcial.
