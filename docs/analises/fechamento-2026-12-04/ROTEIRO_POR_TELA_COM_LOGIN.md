# Roteiro de conferência por tela, com login (04/12/2026)

- **Quem faz:** o proprietário, com a conta de dono e, no balcão, com as contas de teste Vendedor (teste) e Gerente (teste).
- **Onde:** em `ora5g.com.br`, de preferência pelo celular.
- **Por que este roteiro existe:** cada publicação de 04/12 foi conferida no domínio só sem login: o SHA em
  `/saude/versao`, a ronda de 12 páginas, o pós-deploy de 17 verificações e zero erro do servidor. As telas atrás do
  login passaram nos testes do CI, contra um banco em memória com todas as migrations, mas não foram vistas no site. Entrar
  no domínio fica com o proprietário. Até ele conferir, essas publicações contam como "publicadas, sem validação com login".
- **Resposta:** por tela, "confere" ou "não confere", com o que apareceu.
- **Regras:** quando a tela grava, só na loja **Santa Cândida (teste)** e com os produtos de teste. O REIN continua como o
  sistema oficial de caixa. Nada de colar chave, cobrar, ativar, recarregar ou mexer no caixa e no estoque das lojas
  comerciais durante a conferência.

## As telas, na ordem do roteiro de 04/12

| # | Tela (caminho no menu) | Conta | O que conferir | Grava? |
|---:|---|---|---|---|
| 1 | Administração → Lojas da rede | dono | As 11 lojas comerciais aparecem liberadas para vender pela referência comercial, sem "falta o CNPJ". DEFEITOS e Assistência (teste) não vendem. A nota fiscal de cada filial continua esperando o CNPJ dela | Não |
| 2 | Estoque e catálogo → Estoque e conferência | Gerente (teste), na Santa Cândida (teste) | O saldo da loja de teste e a busca pelo código. Sem ajuste | Não |
| 3 | Administração → Equipe e acessos | dono | Os convites e os vínculos. As lojas comerciais seguem sem funcionário: os convites saem daqui quando o proprietário mandar nome, e-mail e papel de cada um | Só se convidar |
| 4 | Operação → Caixa | Vendedor (teste) e Gerente (teste) | **Novo em 04/12:** o caixa diz desde quando está aberto. Para quem confere (o gerente), a lista dos outros caixas abertos da loja: quem abriu, desde quando e o fundo, sem botão. O caixa aberto desde 02/12 na Santa Cândida comercial não é para mexer: a decisão é do proprietário | Não, só abrir a tela |
| 5 | Operação → Vender | Vendedor (teste), na Santa Cândida (teste) | A venda em dinheiro do roteiro [J1-b](../../aceite/J1-b.md): a capa de proteção, o pagamento, o comprovante e o estoque com uma capa a menos | Sim, na loja de teste |
| 6 | Operação → Vender, com desconto e pagamento misto | Vendedor (teste) e Gerente (teste) | O roteiro [J3-b](../../aceite/J3-b.md): o desconto aprovado pelo gerente e o pagamento em dinheiro, Pix e cartão, registrados à mão | Sim, na loja de teste |
| 7 | Operação → Vendas → a venda do passo 6 → cancelar | Gerente (teste) | O fluxo G da matriz: quem cancela precisa do próprio caixa aberto, com dinheiro para devolver; o dinheiro sai desse caixa; o Pix e o cartão ficam "estorno pendente" até alguém confirmar o estorno na maquininha ou no banco; o item volta ao estoque | Sim, na loja de teste |
| 8 | Operação → Ora Connect | dono | Só olhar. As 6 recargas por link não pago aparecem pendentes. Não reenviar, não cancelar e não ativar nada: as recargas esperam a resposta da Nogle e a decisão do proprietário | Não |
| 9 | Administração → Central de integrações | dono | Um cartão por integração (12), cada um com a situação: aguardando chave, ligada ou com erro. No cartão da Asaas, se o lote do PR #148 estiver no ar: "Cadastrar chave de API do Asaas" e, à parte, "Ambiente e e-mail de avisos" (nota de 14/12/2026: na versão que tira o Ambiente, o cartão mostra só "Cadastrar chave de API do Asaas"; o e-mail de avisos aparece enquanto falta ou com o cartão em erro). Não colar chave enquanto não decidir ligar | Só se gravar uma chave |
| 10 | Gestão → Entregas do projeto | dono | Os lotes de 04/12 e o que espera o aceite do proprietário | Não |

## Go/no-go técnico do piloto

- **Santa Cândida (teste): GO** para os testes do balcão com produtos fictícios. As telas 1 a 7 acima são o roteiro.
- **Santa Cândida comercial: NO-GO** até quatro decisões do proprietário: os funcionários (nome, e-mail e papel), o
  estoque (arquivo novo da Rein, contagem na loja ou teste só na loja de teste), o caixa aberto desde 02/12 e a
  homologação da Ora Connect com a Nogle. Os 21 critérios estão em
  [CHECKLIST_HOMOLOGACAO_SANTA_CANDIDA.md](CHECKLIST_HOMOLOGACAO_SANTA_CANDIDA.md).
- **Limites que continuam:** o Pix e o cartão eletrônicos esperam as chaves da Asaas e da PicPay; a maquininha é
  registrada à mão. A nota fiscal de cada filial espera o CNPJ dela. Nenhuma operação real da Nogle foi homologada.
