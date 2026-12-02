# Roteiro de aceite: lote ONLINE-j (a home e a loja com a vitrine V6)

- **Quem pediu:** o proprietário, em 02/12/2026 (ORA-SITE-V6-1733). Ele pediu a home e a loja pública de ora5g.com.br com a vitrine V6 que testou, feitas pelo Claude Code. A base é o pacote `Ora-5G-Vitrine-V6-Integracao.zip`, com SHA-256 `db288b425b34d9ef9f37c4f62d8b4e52549bc6290b09b9389d521010af09b83a`.
- **Quem faz o aceite:** o proprietário, pelo celular e pelo computador, em uns 5 minutos. Só leitura: nada é gravado, comprado ou enviado.
- **O que o lote entrega:** a home (`/`) e o topo da loja (`/loja`) com a V6:
  - o globo 3D, com 60 pontos azuis por todo o Brasil;
  - a entrada e a rolagem dos aparelhos e dos chips;
  - os botões de boleto, análise de crédito, ativação e portabilidade, que levam ao WhatsApp oficial do atendimento;
  - os cartões de modelos que deslizam.

  O site não ativa serviço, não coleta CPF e não promete aprovação, estoque nem preço.

  Embaixo do topo da loja fica o catálogo de verdade, como antes. São 60 produtos por página, cada um com o "Disponível" ou o "Sem estoque". O carrinho, a reserva e o pedido não mudaram. A busca, a categoria e as outras páginas abrem direto no catálogo.

  O item ORA-ONLINE-001 **segue parcial**.
- **Onde está:** na branch `feat/site-v6-02dez`, que saiu da `main` em `7cb7343`. O lote não tem migration nem muda o banco, o CRM, o PDV ou as rotas internas.
- **Resposta:** "aceito" ou "não aceito". No "não aceito", diga em que passo e o que aconteceu.

## O que muda em relação à V6 que você testou

1. **As fotos dos aparelhos** não têm mais o retângulo preto atrás. As fotos da V6 têm fundo preto, e agora ele se mistura ao fundo da página. No topo da loja, a palavra grande "Loja" aparece por trás do celular.
2. **"Ver ilustração 3D" abre a ilustração.** Na V6 ele não abria, porque o código procurava o modelo por um nome errado.
3. **O topo no celular** ficou mais compacto. "Ora 5G", "Entrar", "Comprar" e "Menu" cabem numa linha só, até 320 px de largura. "Comprar" leva quem compra à loja, e "Entrar" leva a equipe à entrada do sistema.
4. **Três textos mudaram:**
   - "Nenhum serviço é ativado automaticamente" termina com "pelo site", no lugar de "nesta prévia".
   - O rodapé diz "Globo ilustrativo, com imagens da NASA", no lugar de "Prévia de design".
   - O rodapé ganhou o link "Ver demonstração (dados fictícios)", que já existia na home de antes e só aparece com a demonstração ligada. Em ora5g.com.br ela segue desligada, então o link não aparece.

## Os passos (só leitura; nada é gravado)

No celular:

1. Abra `ora5g.com.br`. O globo aparece com os pontos azuis acendendo pelo Brasil. Arraste o globo para o lado (ele gira) e role a página até o fim: os aparelhos e os chips entram com a rolagem, e todo o texto aparece.
2. Toque em **Menu**: o menu abre por cima da página. Toque em **Fechar**.
3. Toque em **Comprar**. A loja abre com "Troque de celular." no topo. Deslize os cartões de modelos para o lado.
4. Toque em **Explorar catálogo**. A página desce até o catálogo, que mostra "Mostrando 1–60 de ... produtos" e o "Sem estoque" de sempre.
5. Volte ao topo da loja e toque em **Pedir análise de crédito**. Abre o WhatsApp do atendimento: confira que é o número oficial e feche **sem enviar nada**.

No computador:

6. Abra `ora5g.com.br`, arraste o globo com o mouse e role até os aparelhos. Clique em **Ver ilustração 3D**: a ilustração aparece no lugar da foto. **Voltar para a foto** volta.
7. Responda **"aceito"** ou **"não aceito"**.

## O que você não vê (provado pelo Claude Code)

- **Os testes sem navegador** (`src/componentes/vitrine/vitrine.test.ts` e `src/app/loja/loja.test.ts`) conferem:
  - para onde leva cada botão:
    - "Entrar" leva a `/entrar` e "Comprar", a `/loja`;
    - boleto, análise, ativação e portabilidade levam ao atendimento;
    - os modelos levam à loja;
    - não há nenhum outro endereço externo além das páginas dos fabricantes;
  - que cada página tem um título só;
  - que nenhum texto promete estoque, preço, aprovação ou ativação;
  - que os 60 pontos ficam dentro do Brasil;
  - que o link da demonstração só aparece com ela ligada;
  - que a busca, a categoria e a página 2 da loja abrem direto no catálogo.
- **No navegador**, com a build de produção no servidor de desenvolvimento, lendo o catálogo de verdade sem gravar nada. Nas larguras de 360 e 320 px e no computador:
  - nenhuma página rola para o lado, não há erro e nenhum pedido grava (só leituras);
  - **o teclado:** o primeiro Tab é "Pular para o conteúdo". O menu do celular abre, prende o foco e fecha com Esc, devolvendo o foco ao botão;
  - **com movimento reduzido**, nada se mexe e nada fica escondido: o globo fica parado;
  - **sem WebGL**, o globo parado aparece no lugar do 3D;
  - **sem JavaScript**, todo o conteúdo aparece;
  - **na loja:** os 60 produtos aparecem com os 60 "Sem estoque" e "Mostrando 1–60 de 634 produtos", e os cartões de modelos deslizam.
- **A demonstração** é conferida pelo `e2e/inicializacao.spec.ts` (DEMO-a), que não mudou. Com a demonstração ligada, a home tem "Ver demonstração". Com `ORA_DEMO_DESLIGADA=1`, como em ora5g.com.br, a home não tem o link e `/demo` dá 404.
- **O tamanho:**
  - o CSS comprimido da home tem 24,8 KB e o do topo da loja, 24,6 KB (medidos na build do CI). Os dois passaram do limite comum de 20 KB, e o limite das duas telas subiu para 26 KB, com o motivo escrito em `docs/operacao/orcamento-de-desempenho.json`;
  - as outras telas seguem com 20 KB;
  - o 3D (three.js) só é baixado com WebGL e sem movimento reduzido.

## Para desfazer

O lote não tem migration nem dados.

- **Na hora:** publique de novo a versão anterior com `bash deploy/homologacao/publicar.sh 7cb7343`. A home e a loja de antes voltam ao ar.
- **De vez:** reverta o merge com `git revert -m 1 <merge>` pelo fluxo de sempre (PR, CI e revisão) e publique.

## O que ainda falta

- O aceite do proprietário (este roteiro) e a revisão do Codex no PR.
- **As licenças**, que precisam do sim do proprietário para uso no site:
  - as fotos de produto da Apple e da Xiaomi, usadas como estão no pacote V6;
  - as texturas da NASA, creditadas no rodapé.

  A fonte Archivo (licença OFL), o three.js e o Lenis (licença MIT) são livres.
- O ORA-ONLINE-001 segue parcial: o pagamento pelo site e a entrega seguem nas decisões já registradas.
