# Bloqueios e dependências do fechamento (04/12/2026, 14h10)

O que o código sozinho não resolve. O REIN continua o sistema oficial do caixa até a confirmação do proprietário. Nada abaixo foi feito por conta própria.

| # | Item | Depende de | O que destrava | Situação |
|---:|---|---|---|---|
| 1 | Liberar a migration só de leitura do lote ORG-ELEG e publicar o lote | autorização do proprietário | A tela Lojas deixa de dizer "não vende" nas 11 lojas que o banco libera | **Resolvido.** Liberado pelo proprietário; na `main` às 14:40:06, a migration aplicada às 14:40:51 e no ar desde 15:05:41 (`6008e45`; ronda 12 e pós-deploy 17 sem falha, zero erro do servidor; sem prova com login) |
| 2 | Razão social e raiz real da empresa e o CNPJ de cada filial | proprietário e contador | A nota fiscal pelas lojas comerciais (a venda já é liberada pela referência comercial) | Plano preparado, sem executar (`DIAGNOSTICO_CNPJ_E_LOJAS.md`, seção 7) |
| 3 | Nome, e-mail e papel de cada funcionário da Santa Cândida | proprietário | O login da equipe na loja | Nenhum funcionário vinculado nas 11 lojas |
| 4 | E-mail do sistema: a caixa `nao-responda@ora5g.com.br`, o SMTP próprio e o Site URL no painel do Supabase | proprietário (cPanel e painel do Supabase) | A entrega do convite e da recuperação de senha a quem não é da equipe do projeto | Pendente no repositório (`docs/PENDENCIAS_DO_PROPRIETARIO.md`, A2); não verificável daqui |
| 5 | Estoque atual da Santa Cândida: arquivo novo da Rein ou contagem na loja | proprietário | Teste com produto de verdade: o estoque do sistema é de 10/11 | Ferramentas prontas (carga com prévia e volta; inventário) |
| 6 | Código de barras de 217 das 227 variações de acessório com saldo | dados (tela do catálogo ou arquivo) | Achar o produto lendo a etiqueta (pelo nome e pelo SKU já acha) | Sem mudança de código |
| 7 | Maquininhas da Santa Cândida: provedor e identificador de cada uma | proprietário | O cartão na maquininha registrado no balcão | Nenhuma maquininha cadastrada nas 11 lojas |
| 8 | O caixa aberto na Santa Cândida comercial desde 02/12, 11h33 | proprietário | Decidir se fecha. Ele tem só o fundo de troco e nenhuma venda. Não impede a equipe: o caixa é por pessoa (`DIAGNOSTICO_PDV_E_PAGAMENTOS.md`, seção 3) | Não fechado nem alterado |
| 9 | 6 recargas da Ora Connect esperando a operadora, todas por link ainda não pago: 3 na Água Verde (29/11), 2 na Santa Cândida comercial (02 e 03/12) e 1 na Santa Cândida (teste) (04/12, 13h40) | proprietário e Nogle | Decidir o que fazer com os links antigos; da Nogle, quanto tempo o link vale. Hoje a gerência não tem como encerrar a recarga não paga: isso pede uma migration, com autorização (`DIAGNOSTICO_ORA_CONNECT.md`, seção 5) | Nada reenviado nem cancelado; o worker segue reconsultando (só leitura) |
| 10 | Telefone, endereço e horário das lojas | proprietário | O cadastro completo das lojas (não impede a venda) | Só 3 lojas têm endereço e horário; nenhuma tem telefone |

## O que segue sem depender de ninguém

- Os setores 05 a 09 do roteiro (PDV, pagamentos, caixa, Ora Connect e a integração), com provas em banco descartável e dados fictícios.
- Os documentos que faltam desta pasta.
