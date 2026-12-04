# Fila prioritária atualizada (04/12/2026, 15h)

Na ordem pedida pelo proprietário. Cada item diz onde está, o próximo passo e de quem ele depende. Os detalhes estão nos
diagnósticos desta pasta.

| # | Frente | Onde está | Próximo passo | Depende de |
|---:|---|---|---|---|
| 1 | CNPJ e cadastro das lojas | As 11 lojas vendem pela referência comercial desde 03/12. A tela Lojas passa a dizer o mesmo que o banco (ORG-ELEG, na `main`, publicação em curso). A nota espera o CNPJ de cada filial | Mandar a razão social, a raiz e o CNPJ de cada filial; a regularização da empresa está preparada, sem executar (`DIAGNOSTICO_CNPJ_E_LOJAS.md`, seção 7). Telefone, endereço e horário das lojas | proprietário e contador |
| 2 | Estoque local | A carga, a prévia, a volta e o inventário funcionam. O saldo da Santa Cândida é a foto de 10/11 | Escolher: arquivo novo da Rein, contagem na loja, ou testar na loja de teste. Cadastrar os códigos de barras de 217 acessórios | proprietário (decisão); dados |
| 3 | Funcionários e permissões | O convite pela tela Equipe funciona. Nenhum funcionário nas 11 lojas | Nome, e-mail e papel de cada um. O e-mail próprio do sistema (SMTP) | proprietário |
| 4 | Balcão e PDV no celular | Testado no CI e provado no ar de 19 a 21/11, na loja de teste | Repetir as provas no ar na versão servida (pede login no domínio). Botão de mudar a quantidade no carrinho (pede migration e autorização) | proprietário |
| 5 | Pagamentos mistos | Dinheiro, Pix e cartão registrados à mão funcionam; o cancelamento com as três formas está testado (fluxo G) | Chaves da Asaas e da PicPay; o cadastro das maquininhas de cada loja | proprietário e provedores |
| 6 | Caixa | A tela nova (hora de abertura e os outros caixas abertos para quem confere) passou nos 13 passos | Liberar a publicação dos setores 07 e 08. Decidir o caixa da Santa Cândida aberto desde 02/12. A regra do fechamento do dia (D-017) segue parcial | proprietário |
| 7 | Ora Connect | 62 funções da Nogle no inventário, 16 com chamada de verdade, nenhuma homologada. 6 recargas por link não pago sem fim | Chip ou linha de teste e as respostas da Nogle; decidir as 6 recargas; uma migration para encerrar a recarga não paga, com autorização | Nogle e proprietário |
| 8 | Integração completa | A matriz dos fluxos A a K e o checklist dos 21 critérios | A Santa Cândida comercial fica apta quando os itens 2, 3, 6 e 7 se resolverem | os itens acima |

## Ordem do que roda sem esperar ninguém

1. Publicar o ORG-ELEG (liberado) e conferir no domínio.
2. Com a liberação, o merge e a publicação dos setores 07 e 08 e deste lote de testes e documentos.
3. Registrar a migration `20261204170000` na lista das aplicadas (`aplicadas-dev.json`), num lote seguinte.
