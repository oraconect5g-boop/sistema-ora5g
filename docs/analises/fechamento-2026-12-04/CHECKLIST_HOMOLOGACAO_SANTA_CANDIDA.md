# Checklist para liberar os testes controlados na Santa Cândida (04/12/2026)

Os 21 critérios da seção 22 do roteiro de 04/12, um por linha, com a prova e o que falta. "No CI" quer dizer um teste que
roda a cada lote no servidor, contra um banco em memória com todas as migrations. "No ar" quer dizer uma prova feita no site
servido, com as contas e as lojas de teste. As provas no ar com login são de 19 a 24/11, em versões anteriores: repeti-las
na versão servida pede login no domínio, que fica com o proprietário (o roteiro de cada prova está em `docs/aceite/`).

**Resultado: a Santa Cândida comercial ainda não está apta.** Faltam os funcionários (4), uma decisão sobre o estoque (7),
uma decisão sobre o caixa aberto desde 02/12 (8) e a homologação da Ora Connect com a Nogle (16). A Santa Cândida (teste)
está apta para os testes do balcão com produtos fictícios.

| # | Critério | Situação | Prova | O que falta, e de quem |
|---:|---|---|---|---|
| 1 | A versão correta está publicada | comprovado sem login | Publicados em 04/12: `6008e45` (ORG-ELEG, às 15:05) e `275d340` (a tela do caixa e os fluxos, às 16:16), cada um com o SHA conferido, a ronda e o pós-deploy sem falha. A versão servida é a que `/saude/versao` responde | A conferência com login, pelo [roteiro por tela](ROTEIRO_POR_TELA_COM_LOGIN.md) (proprietário) |
| 2 | O banco é compatível | comprovado | 172 migrations no banco, a última `20261204170000`, igual à `main` (`COMPARACAO_GITHUB_SUPABASE_SERVIDOR.md`; conferido só lendo em 04/12, 14:40:51) | — |
| 3 | A elegibilidade comercial está correta | comprovado no banco | 13 de 15 lojas liberadas, as 11 comerciais entre elas. A Santa Cândida vende pela referência à matriz. DEFEITOS e Assistência (teste) não vendem. Fluxo K da matriz | A tela Lojas nova está no ar desde 15:05 (falta a prova com login). A nota espera o CNPJ de cada filial (proprietário) |
| 4 | Os funcionários possuem acesso individual | **bloqueado** | As 11 lojas comerciais não têm nenhum funcionário vinculado (`DIAGNOSTICO_FUNCIONARIOS_E_PERMISSOES.md`, seção 4). O convite pela tela Equipe funciona: 5 convites de 18 a 21/11 terminaram vinculados | Proprietário: nome, e-mail e papel de cada funcionário. O e-mail próprio do sistema (SMTP) segue pendente |
| 5 | As permissões respeitam loja e perfil | comprovado | No CI: cada função contra 13 tipos de atacante (`autorizacao-funcoes.test.ts`). No ar: J2-b (19/11) | Repetir com os funcionários reais depois do item 4 |
| 6 | O vendedor consegue abrir o PDV | comprovado na loja de teste | No ar: J1-b (19/11), J3-a a J3-c (21/11). No CI: `app/vender/vender.test.ts` | Na loja comercial, depende do item 4 |
| 7 | O estoque local está disponível | parcial | 227 acessórios, 8 aparelhos e 1 chip com saldo, sem divergência no banco (`DIAGNOSTICO_ESTOQUE_LOCAL.md`, seção 3). Mas o saldo é a foto do arquivo da Rein de 10/11. Só 10 das 227 variações de acessório têm código de barras, e os 10 aparelhos não passaram pela conferência do IMEI | Proprietário: arquivo novo da Rein, contagem na loja, ou testar na loja de teste. Os códigos de barras são trabalho de dados |
| 8 | O caixa funciona corretamente | parcial | No CI: os testes do caixa (abrir, movimentar, fechar, conferir por outra pessoa). No ar: J3-a (21/11). A tela nova mostra a hora de abertura e os outros caixas abertos da loja para quem confere (publicada em 04/12 às 16:16; vista no CI, não com login no site) | Proprietário: o que fazer com o caixa da Santa Cândida aberto desde 02/12 pela conta de dono (fundo de R$ 100,00, sem movimento). Nada foi fechado ou mudado |
| 9 | A venda em dinheiro funciona | comprovado na loja de teste | No ar: J1-b (19/11), J3-c (21/11). No CI: `regressao-j3b.test.ts`, `vendas.test.ts` | Repetir na versão servida (proprietário, roteiro J1-b) |
| 10 | O pagamento misto funciona | comprovado, com registro manual | No ar: J3-b (21/11, três rodadas). No CI: `regressao-j3b.test.ts` | O Pix e o cartão eletrônicos esperam as chaves da Asaas e da PicPay. Até lá, a maquininha é registrada à mão |
| 11 | O desconto e a aprovação funcionam | comprovado | No ar: J3-b (21/11). No CI: `regressao-j3b.test.ts`, `venda-regra-de-preco.test.ts` | — |
| 12 | O comprovante é gerado corretamente | comprovado | No ar: J1-b e J3-b. No CI: `app/vendas/vendas.test.ts`, `comprovante-rodadas.test.ts` | — |
| 13 | O estoque é baixado uma única vez | comprovado | No CI: `regressao-j3b.test.ts` ("uma vez só") e as conferências de integridade. No banco servido: nenhuma divergência na rede em 04/12, 14:20 | — |
| 14 | Os pagamentos são registrados corretamente | comprovado, com registro manual | No CI: `regressao-j3b.test.ts`, `recebiveis.test.ts`. No ar: J3-b e J3-f (conciliação com extrato fictício, 21/11) | O mesmo do item 10 |
| 15 | A produção é atribuída ao funcionário | comprovado | No CI: o painel do dono por vendedor (`regressao-j3b.test.ts`), `metas.test.ts`. No ar: J3-e (21/11) | — |
| 16 | A Ora Connect permite os fluxos autorizados | **bloqueado para operação real** | As telas foram lidas no ar (25/11). As 62 funções da Nogle estão no `DIAGNOSTICO_ORA_CONNECT.md`: 16 com chamada de verdade, nenhuma homologada. Nenhuma ativação real | Nogle: chip ou linha de teste e as respostas pendentes. Proprietário: o sim para a primeira ativação real |
| 17 | As operações pendentes são identificadas | parcial | As 6 recargas sem pagamento aparecem pendentes e o worker reconsulta. Os caixas abertos aparecem para quem confere na tela do caixa (publicada em 04/12 às 16:16) e estão listados no diagnóstico | Achado: a gerência não tem como encerrar uma recarga não paga (pede migration, com autorização) |
| 18 | Nenhuma cobrança ou ativação é duplicada | comprovado no CI | A chave de idempotência em cada função que grava; um resultado desconhecido não se reenvia sozinho (`connect_resolver` só com a decisão de uma pessoa). Nenhuma cobrança real foi confirmada | Prova real depende do item 16 |
| 19 | As falhas são apresentadas corretamente | comprovado | No ar: `sem-rede-com-login-real.spec.ts` (24/11) e a ronda de cada publicação, com zero erro do servidor. No CI: as telas com falha do serviço | — |
| 20 | O sistema impede operações não autorizadas | comprovado | O mesmo do item 5, mais a recusa direta no banco (RLS e funções com permissão) | — |
| 21 | Existe um procedimento seguro de reversão e contingência | comprovado para o código; o REIN segue oficial | `PLANO_DE_REVERSAO.md`. Cada publicação guarda a versão anterior para voltar. O REIN continua como sistema oficial de caixa | A transição definitiva só com a confirmação expressa do proprietário |

## O caminho mais curto

1. O proprietário confere as telas com login pelo [roteiro por tela](ROTEIRO_POR_TELA_COM_LOGIN.md). O ORG-ELEG e a tela do caixa foram publicados em 04/12.
2. O proprietário manda nome, e-mail e papel de quem vai testar, e decide o caixa aberto e o estoque.
3. Os convites saem pela tela Equipe. Cada funcionário entra, escolhe a loja e abre o próprio caixa.
4. O primeiro dia: conferir o IMEI dos 10 aparelhos e vender com o REIN ao lado, que segue oficial.
