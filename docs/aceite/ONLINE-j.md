# Roteiro de aceite: lote ONLINE-j (a home e a loja com a vitrine V6)

- **Quem pediu:** o proprietário, em 02/12/2026 (ORA-SITE-V6-1733). Ele pediu a home e a loja pública de ora5g.com.br com a vitrine V6 que testou, feitas pelo Claude Code. A base é o pacote `Ora-5G-Vitrine-V6-Integracao.zip`, com SHA-256 `db288b425b34d9ef9f37c4f62d8b4e52549bc6290b09b9389d521010af09b83a`.
- **Quem faz o aceite:** o proprietário, pelo celular e pelo computador, em uns 5 minutos. Só leitura: nada é gravado, comprado ou enviado.
- **O que o lote entrega:** a home (`/`) e o topo da loja (`/loja`) com a V6:
  - o globo 3D, com 60 pontos azuis por todo o Brasil;
  - a entrada e a rolagem dos aparelhos, em ilustração 3D própria, e dos chips;
  - os botões de boleto, análise de crédito, ativação e portabilidade, que levam ao WhatsApp oficial do atendimento;
  - os cartões de modelos que deslizam.

  O site não ativa serviço, não coleta CPF e não promete aprovação, estoque nem preço.

  Embaixo do topo da loja fica o catálogo de verdade, como antes. São 60 produtos por página, cada um com o "Disponível" ou o "Sem estoque". O carrinho, a reserva e o pedido não mudaram. A busca, a categoria e as outras páginas abrem direto no catálogo.

  O item ORA-ONLINE-001 **segue parcial**.
- **Onde está:** na branch `feat/site-v6-02dez`, que saiu da `main` em `7cb7343`. O lote não tem migration nem muda o banco, o CRM, o PDV ou as rotas internas.
- **Resposta:** "aceito" ou "não aceito". No "não aceito", diga em que passo e o que aconteceu.

## O que muda em relação à V6 que você testou

1. **As fotos dos aparelhos saíram** (ORA-V6-0054, 03/12). Eram imagens de divulgação da Apple e da Xiaomi, sem licença para o site.
   - No lugar delas fica a ilustração 3D que já estava na V6, desenhada no código, sem foto, textura nem logo. Ela aparece sozinha onde estava a foto e gira com a mão.
   - Sem WebGL, com movimento reduzido ou sem JavaScript, aparece a mesma ilustração, parada. Ela também aparece no topo da loja e nos cartões de modelos.
   - Embaixo de cada uma está escrito "Ilustração, não é foto do aparelho."
   - O botão "Ver ilustração 3D" saiu, porque sem foto não há o que alternar. A correção que fez o 3D abrir continua: na V6 o código procurava o modelo por um nome errado.
2. **O globo** ficou sem a textura de cor e sem o relevo. A textura era dita "Blue Marble da NASA", mas sem a fonte exata, e o relevo não tinha origem. A superfície agora é desenhada no código: grafite quente, com a grade de latitude e longitude a cada 15°. A luz, a rolagem, o giro com a mão e os 60 pontos não mudaram. O globo parado é o mesmo desenho, em imagem.
   - **J09 (28/12): a textura e o relevo voltaram ao globo ao vivo**, agora com a origem comprovada (ver Créditos). São os quatro arquivos do Norte original, iguais byte a byte aos de `9f87cf41`; nenhum foi baixado nem refeito. O globo parado e o fallback sem WebGL, com movimento reduzido ou com falha de uma textura foram regenerados com o mesmo shader e as texturas locais, na pose lat −15°, lon −53°. Os 60 pontos continuam no SVG sobreposto.
3. **O topo no celular** ficou mais compacto. "Ora 5G", "Entrar", "Comprar" e "Menu" cabem numa linha só, até 320 px de largura. "Comprar" leva quem compra à loja, e "Entrar" leva a equipe à entrada do sistema.
4. **Os textos que mudaram:**
   - "Nenhum serviço é ativado automaticamente" termina com "pelo site", no lugar de "nesta prévia".
   - Nenhum texto cita modelo nem ficha técnica; os modelos e as condições vêm do catálogo e do atendimento (ORA-V6-0054). Por isso:
     - o título "iPhone 18 Pro Max" virou "Escolha seu iPhone." e o "POCO F9 Ultra" virou "Compare e escolha.";
     - a palavra grande "POCO" virou "Celular";
     - "Modelo em destaque, sem indicação de estoque" virou "A imagem é uma ilustração, sem indicação de modelo nem de estoque";
     - nos cartões de modelos, "Ilustração" entra no lugar do nome do modelo, e a nota embaixo diz "Ilustrações, não fotos dos aparelhos";
     - no topo da loja, o link diz "iPhone no boleto".
   - O rodapé diz "Globo e aparelhos em ilustração própria", no lugar de "Prévia de design".
   - O rodapé ganhou o link "Ver demonstração (dados fictícios)", que já existia na home de antes e só aparece com a demonstração ligada. Em ora5g.com.br ela segue desligada, então o link não aparece.

## Os passos (só leitura; nada é gravado)

No celular:

1. Abra `ora5g.com.br`. O globo aparece com os pontos azuis acendendo pelo Brasil. Arraste o globo para o lado (ele gira) e role a página até o fim: os aparelhos e os chips entram com a rolagem, e todo o texto aparece.
2. Toque em **Menu**: o menu abre por cima da página. Toque em **Fechar**.
3. Toque em **Comprar**. A loja abre com "Troque de celular." no topo. Deslize os cartões de modelos para o lado.
4. Toque em **Explorar catálogo**. A página desce até o catálogo, que mostra "Mostrando 1–60 de ... produtos" e o "Sem estoque" de sempre.
5. Volte ao topo da loja e toque em **Pedir análise de crédito**. Abre o WhatsApp do atendimento: confira que é o número oficial e feche **sem enviar nada**.

No computador:

6. Abra `ora5g.com.br`, arraste o globo com o mouse e role até os aparelhos. A ilustração 3D aparece e balança sozinha; arraste-a com o mouse para girar. Embaixo dela está escrito "Ilustração, não é foto do aparelho."
7. Responda **"aceito"** ou **"não aceito"**.

## O que você não vê (provado pelo Claude Code)

- **Os testes sem navegador** (`src/componentes/vitrine/vitrine.test.ts` e `src/app/loja/loja.test.ts`) conferem:
  - para onde leva cada botão:
    - "Entrar" leva a `/entrar` e "Comprar", a `/loja`;
    - boleto, análise, ativação e portabilidade levam ao atendimento;
    - os modelos levam à loja;
    - não há nenhum endereço externo além do atendimento;
  - que as imagens dos aparelhos são só a ilustração própria e que cada arquivo existe. Também conferem que cada figura diz que é ilustração, que nenhum texto cita modelo nem ficha técnica e que o CSS só aponta para o globo parado;
  - que cada página tem um título só;
  - que nenhum texto promete estoque, preço, aprovação ou ativação;
  - que os 60 pontos ficam dentro do Brasil;
  - que o link da demonstração só aparece com ela ligada;
  - que a busca, a categoria e a página 2 da loja abrem direto no catálogo.
- **No navegador**, com a build de produção no servidor de desenvolvimento, lendo o catálogo de verdade sem gravar nada. Nas larguras de 360 e 320 px e no computador:
  - nenhuma página rola para o lado, não há erro e nenhum pedido grava (só leituras);
  - **o teclado:** o primeiro Tab é "Pular para o conteúdo". O menu do celular abre e fecha com Esc, devolvendo o foco ao botão. Aberto, o Tab e o Shift+Tab andam só pelo topo e pelo menu, sem passar pelo "Pular para o conteúdo". Esse vazamento foi achado na revisão do Codex, corrigido em 03/12 e é conferido pelo `e2e/vitrine-menu-foco.spec.ts`;
  - **com movimento reduzido**, nada se mexe e nada fica escondido: o globo fica parado;
  - **sem WebGL**, o globo parado aparece no lugar do 3D;
  - **sem JavaScript**, todo o conteúdo aparece;
  - **na loja:** os 60 produtos aparecem com os 60 "Sem estoque" e "Mostrando 1–60 de 634 produtos", e os cartões de modelos deslizam.
- **A demonstração** é conferida pelo `e2e/inicializacao.spec.ts` (DEMO-a), que não mudou. Com a demonstração ligada, a home tem "Ver demonstração". Com `ORA_DEMO_DESLIGADA=1`, como em ora5g.com.br, a home não tem o link e `/demo` dá 404.
- **O tamanho:**
  - o CSS comprimido da home tem 24,6 KB e o do topo da loja, 24,4 KB (build local de 03/12, depois da troca das fotos; eram 24,8 e 24,6 KB na build do CI de 02/12). Os dois passaram do limite comum de 20 KB, e o limite das duas telas subiu para 26 KB, com o motivo escrito em `docs/operacao/orcamento-de-desempenho.json`;
  - as outras telas seguem com 20 KB;
  - o 3D (three.js) só é baixado com WebGL e sem movimento reduzido;
  - sem as texturas, o globo deixou de baixar 1,6 MB no computador (a cor e o relevo de 4096 px) e 434 KB no celular (os de 2048 px).
  - J09: com as texturas de volta, o globo ao vivo baixa um só par, depois da página: 433.834 B (2048 px, no celular e no aparelho com até 4 núcleos) ou 1.630.704 B (4096 px, no resto), nunca os dois. Sem WebGL ou com movimento reduzido, não baixa nenhum.

## Para desfazer

O lote não tem migration nem dados.

- **Na hora:** publique de novo a versão anterior com `bash deploy/homologacao/publicar.sh 7cb7343`. A home e a loja de antes voltam ao ar.
- **De vez:** reverta o merge com `git revert -m 1 <merge>` pelo fluxo de sempre (PR, CI e revisão) e publique.
- **Só a troca das fotos (ORA-V6-0054):** ela é um commit próprio por cima de `fe2c719`, que segue no histórico da branch; o servidor guarda também o branch local `v6-fotos-fe2c719`. Para voltar às fotos, reverta esse commit, mas só com a licença das fotos e das texturas em mãos.

## Créditos e licenças (ORA-V6-0054)

| O quê | De onde vem | Licença |
|---|---|---|
| O globo parado (`texturas/globo-parado.webp`) | Renderizado pelo mesmo shader e texturas abaixo, sem pontos (SVG sobreposto), com `node scripts/gerar-ilustracoes-da-vitrine.mjs --somente-globo`; 1024×1024, 51.056 B, SHA-256 `49aa4621adb65d634c822389d23d6e319fcf669228fe84e6567f4abc36fa3494`. | Mesmos créditos NASA Earth Observatory e GEBCO/BODC das texturas. |
| A cor do globo ao vivo (`texturas/terra-cor-{2048,4096}.webp`, J09) | Adaptada do Blue Marble Next Generation, julho de 2004, de Reto Stöckli, NASA Earth Observatory, com a máscara de água tirada do GEBCO 2008 (Jesse Allen, GEBCO/BODC) (receita `texturas.py`/`LEIA.md` do Norte original) | NASA: uso livre com crédito, sem sugerir endosso da NASA ([science.nasa.gov/earth/faq](https://science.nasa.gov/earth/faq/)). GEBCO: os termos da linha de baixo. |
| O relevo do globo ao vivo (`texturas/terra-relevo-{2048,4096}.webp`, J09) | Adaptado do GEBCO 2008, imagem de Jesse Allen, GEBCO/BODC (mesma receita) | Termos de uso do GEBCO ([gebco.net, terms of use](https://www.gebco.net/data-products/gridded-bathymetry/terms-of-use)): uso e adaptação, também comercial, com crédito; não serve para navegação e não sugere endosso. |
| O desenho do globo ao vivo (luz, pontos, relevo no shader) | `movimento/globo.ts` | Própria |
| Os aparelhos, em 3D e parados (`aparelhos/ilustracao-*.webp`) | Desenhados no código, em `movimento/aparelhos-3d.ts`, com geometria e cor, sem textura nem logo. As imagens paradas saem do mesmo script. | Própria |
| Os chips da Ora Connect | O CSS da V6 | Própria (o desenho da V6 é do proprietário) |
| O desenho, o texto e a rolagem da V6 | O pacote do proprietário | Do proprietário (ORA-SITE-V6-1733) |
| A fonte Archivo | Google Fonts, servida pelo próprio site (`next/font`) | SIL Open Font License 1.1, Copyright 2020 The Archivo Project Authors |
| three.js 0.186.1 | npm | MIT, Copyright © 2010-2026 three.js authors |
| Lenis 1.3.26 | npm | MIT, Copyright (c) 2024 darkroom.engineering |

**Saíram por não terem origem ou licença comprovada:**
- as fotos de divulgação do iPhone (Apple) e do POCO (Xiaomi);
- a textura de cor do globo, dita "Blue Marble da NASA", sem o produto nem o endereço da NASA. O pacote não traz a fonte e os arquivos não têm metadados;
- o relevo, um mapa de normais sem origem;
- o globo parado antigo, que era feito com a mesma textura.

Em J09 (28/12) a cor e o relevo voltaram, os mesmos arquivos byte a byte, porque a origem foi comprovada (a receita do Norte original e as licenças da NASA e do GEBCO, na tabela acima). O globo parado antigo não voltou: o fallback foi regenerado a partir das fontes locais comprovadas e do shader restaurado.

## O que ainda falta

- O aceite do proprietário (este roteiro) e a revisão do Codex no PR.
- O ORA-ONLINE-001 segue parcial: o pagamento pelo site e a entrega seguem nas decisões já registradas.
