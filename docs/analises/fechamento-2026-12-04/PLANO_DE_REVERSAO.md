# Plano de reversão e contingência do fechamento de 04/12/2026

O que este fechamento muda, como voltar cada parte e o que a loja faz se o Ora falhar no teste. Nada aqui apaga dado,
histórico ou versão antiga.

## 1. O REIN segue oficial

O REIN continua como o sistema oficial de caixa até a confirmação expressa do proprietário. Durante o teste controlado, o
Ora roda ao lado dele. Se o Ora falhar, a loja segue vendendo no REIN, sem esperar conserto. Nenhuma parte deste fechamento
desliga, substitui ou lê o REIN.

## 2. O código publicado

`deploy/homologacao/publicar.sh` monta cada versão numa pasta própria e só troca o link quando a nova responde em `/saude`
com o próprio commit. Se não responder, ele volta sozinho para a anterior. As pastas antigas não são apagadas sem pergunta.

Para voltar a uma versão anterior à mão:

1. Escolher o commit (o registro das publicações tem a lista; o que está no ar é sempre o que `/saude/versao` responde).
2. Rodar o `publicar.sh` com esse commit, fora dos minutos do vigia, e conferir `/saude/versao`, a ronda sem efeitos e o
   pós-deploy, como em qualquer publicação.

| Lote | Commit | O que muda no site | Voltar |
|---|---|---|---|
| ORG-ELEG | `6008e45` | A tela Lojas lê a liberação para vender pela regra do banco. A mensagem OR038 e os números de Entregas | Publicar `eefda4c` |
| Setores 07 e 08 e fluxos | `275d340` | A tela do caixa mostra a hora de abertura e, para quem confere, os outros caixas abertos da loja. O resto é teste e documento | Publicar `6008e45` |
| PR #148 | o lote do PR #148 | O cartão da Asaas na central: a chave de API num campo, o ambiente e o e-mail dos avisos à parte. Sem migration | Publicar `275d340`; no código, reverter o merge, sem SQL |

## 3. O banco

As migrations só andam para frente e não se reaplicam. Este fechamento aplicou uma:

| Migration | O que faz | Reversão |
|---|---|---|
| `20261204170000_lojas_cadastro_comercial.sql` | Cria a função só de leitura `public.lojas_cadastro_comercial()` | Uma migration nova com `drop function public.lojas_cadastro_comercial();`, depois de voltar o código (a tela antiga não usa a função). Nenhum dado muda |

Uma reversão de banco também pede autorização específica. Antes dela, volta-se o código, para a tela não chamar uma função
que deixou de existir.

## 4. Os dados

Este fechamento não gravou dado comercial. Ficaram como estavam:

- o caixa aberto na Santa Cândida desde 02/12 (a decisão é do proprietário);
- as 6 recargas da Ora Connect sem pagamento (nada reenviado nem cancelado);
- o estoque, o cadastro das lojas e os vínculos da equipe.

As provas que gravam rodaram só em bancos de teste em memória, desfeitos no fim de cada teste.

## 5. As integrações

As que dependem de chave (Asaas, PicPay e a IA) seguem desligadas. A Nogle só faz o que já estava liberado antes deste
fechamento. Ligar ou desligar uma integração é trocar a configuração do servidor, com o sim do proprietário.

## 6. Se o teste na loja der errado

1. A loja segue no REIN.
2. Anotar a hora, a tela e o que apareceu. O erro do servidor fica registrado sem dado do cliente (`/saude/erros` dá só a
   contagem).
3. Não refazer uma operação de resultado desconhecido (cobrança, recarga, ativação) antes de conferir o estado real.
4. Se a versão nova for a causa, voltar o código (seção 2). Se for o banco, a reversão da seção 3, com autorização.
