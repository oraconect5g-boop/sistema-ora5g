# Setor 08: Ora Connect (04/12/2026)

Recorte: 04/12/2026, das 14h25 às 14h50 (Brasília). Fontes: o código de `6008e45`, os testes do repositório, a [referência da Nogle](../../integracoes/NOGLE_API_REFERENCIA.md) e uma leitura do banco da homologação (só contagens e situações: nenhum número de linha, nome ou documento). Nesta rodada, nenhuma chamada foi feita à Nogle, nenhuma operação foi reenviada ou cancelada e nada foi gravado.

## 1. As telas e o caminho até a Nogle

As telas só gravam pedidos no banco. Quem fala com a Nogle é o worker do servidor (`apps/worker/src/connect/`), com a chave que só ele lê; as regras de cada pedido e de cada resposta estão em `packages/dominio/src/nogle.ts`.

| Tela | O que faz | No banco | No worker | Testes da tela |
|---|---|---|---|---|
| `/connect` | As operações: registrar a ativação, a recarga e a portabilidade; cancelar antes do envio; a gerência resolve o resultado desconhecido; ligar cada operação | `connect_registrar`, `connect_cancelar`, `connect_resolver`, `connect_habilitar`, `connect_cadastro_da_nogle` | envio (`enviarPendentes`) e reconsulta (`consultarPendentes`) | `abas.test.ts`, `pagamento-a-nogle.test.ts` |
| `/connect/ativar` | O assistente da ativação: plano, chip físico ou eSIM, ICCID, cliente, DDD, pagamento, resumo | o mesmo `connect_registrar` | o mesmo envio | `ativar/assistente.test.ts`, `busca-do-cadastro.test.ts` |
| `/connect/recarga` e `/connect/portabilidade` | As abas da recarga e da portabilidade | o mesmo `connect_registrar` | o mesmo envio | `abas.test.ts` |
| `/connect/chips` | O estoque de chips da Nogle por loja, as divergências e a transferência (só o dono) | `connect_transferir_chips`, `connect_cancelar_transferencia`, `connect_chips_divergentes`, `connect_ligar_pdv` | a leitura do estoque e o envio das transferências | `chips/chips.test.ts` |
| `/connect/carteira` | O saldo, o extrato e as recargas programadas | `connect_consultar` | as consultas | `carteira/carteira.test.ts` |
| `/connect/linha` e `/connect/linha/[id]` | As consultas que só leem: a linha, o chip, o cliente, o consumo | `connect_consultar` | as consultas | `linha/linha.test.ts` |
| `/connect/acoes-na-nogle` | O que muda algo na Nogle (bloqueio, recarga automática, apelido, recarga programada, SMS da portabilidade, cliente, compra, PDV), só o dono e os gerentes, com motivo | `connect_pedir_acao`, `connect_cancelar_acao` | `enviarAcoes` | `acoes-na-nogle/acoes.test.ts` |
| `/connect/conciliacao` | A conferência com os relatórios oficiais de ativações e de recargas | as tabelas da conciliação | `--conciliar` | `conciliacao/conciliacao.test.ts` |
| `/connect/relatorio` | A produção por loja e por vendedor | leitura das operações | — | `relatorio/relatorio.test.ts` |
| `/connect/integracao` | O que está ligado e as referências | leitura | — | `abas.test.ts` |

Os testes do banco ficam em `packages/banco/src/connect*.test.ts` (9 arquivos); os do worker, em `apps/worker/src/connect/*.test.ts`, inclusive um ponta a ponta contra um servidor local com os exemplos oficiais da Nogle.

## 2. As 62 funções da Nogle, uma a uma

As 62 funções da coleção oficial estão no código e têm teste simulado: a rota, ou o tipo da ação que a monta, aparece num teste. Todas estão na versão servida (`eefda4c`). **Nenhuma está homologada de ponta a ponta:** não houve ativação nem portabilidade de verdade, e nenhuma das 6 recargas de verdade foi paga. A única mudança feita de verdade na Nogle foi a transferência de 1 eSIM em 25/11, com o sim do proprietário. Nenhuma função está bloqueada no código; a homologação depende da Nogle (seção 6).

"Chamada de verdade" vem do banco da homologação (as leituras do estoque, as operações, as consultas) e da referência da Nogle (a transferência de 25/11).

| Grupo | Função | Rota | Efeito | Teste simulado | Chamada de verdade | Na Ora |
|---|---|---|---|---|---|---|
| Token | Autenticação | `POST /auth/token` | entra | sim | sim: em cada leitura, desde 24/11 | entrada do worker |
| Geral | Listar DDDs | `GET /ddds` | lê | sim | não | consulta |
| Geral | Listar Planos | `GET /planos` | lê | sim | não | consulta |
| Geral | Listar Planos Campanhas | `GET /planosCampanhas` | lê | sim | sim: 1 consulta em 25/11, respondida como não encontrada | consulta |
| Geral | Listar Estados | `GET /estados` | lê | sim | não | consulta |
| Geral | Listar Cidades | `GET /cidades/UF` | lê | sim | não | consulta |
| Geral | Logística | `GET /logistica` | lê | sim | não | consulta |
| Cliente | Criar | `POST /cliente/criar` | muda | sim | não | ação do dono e dos gerentes; nenhuma pedida |
| Cliente | Atualizar | `PUT /cliente/atualizar` | muda | sim | não | ação do dono e dos gerentes; nenhuma pedida |
| Cliente | Consultar | `GET /cliente/buscar` | lê | sim | sim: 1 relatório do cliente em 26/11 | consulta |
| Cliente | Linhas do Cliente | `GET /cliente/linhas` | lê | sim | sim: 1 relatório do cliente em 26/11 | consulta |
| Cliente | Listar | `GET /cliente/listar` | lê | sim | não | consulta |
| Linha | Detalhes da linha | `GET /linhas/detalhes` | lê | sim | não | consulta |
| Linha | Consultar Saldo | `GET /linhas/saldo` | lê | sim | não | consulta |
| Linha | Histórico de Recargas | `GET /linhas/historico` | lê | sim | sim: as reconsultas das 6 recargas e 1 consulta | consulta |
| Linha | Validar Existência | `GET /linhas/verificaExistencia` | lê | sim | não | consulta |
| Linha | Consultar pelo ICCID | `GET /linhas/numeroPeloIccid` | lê | sim | não | consulta |
| Linha | Validar Titularidade | `GET /linhas/validaTitularidade` | lê | sim | sim: 1 consulta em 25/11 | consulta |
| Linha | Listar Todas | `GET /linhas/listar` | lê | sim | não | consulta |
| Linha | Estoque Virgem | `GET /linhas/estoque` | lê | sim | sim: 298 leituras desde 24/11, nenhuma com PDV faltando | consulta |
| Linha | Recargas Solicitadas | `GET /linhas/cobrancasGeradas` | lê | sim | não | consulta |
| Linha | Atualizar Apelido Linha | `POST /linhas/atualizar` | muda | sim | não | ação do dono e dos gerentes; nenhuma pedida |
| Histórico de consumo | Dados | `GET /linhas/consumo/dados` | lê | sim | não | consulta |
| Histórico de consumo | Voz | `GET /linhas/consumo/voz` | lê | sim | não | consulta |
| Histórico de consumo | SMS | `GET /linhas/consumo/sms` | lê | sim | não | consulta |
| Ativação | Ativação | `POST /ativacao/solicitar` | muda | sim | não | operação, ligada no banco desde 25/11 |
| Ativação | Detalhar Ativação | `GET /ativacao/detalhar` | lê | sim | não | consulta |
| Ativação | Verifica Plano Pago | `GET /ativacao/verificaPlanoPago` | lê | sim | não | consulta |
| Ativação | Validar ICCID | `POST /ativacao/validaIccid` | lê | sim | não | consulta |
| Recarga | Solicitar Recarga | `POST /recarga/solicitar` | muda | sim | sim: 6 pedidos por link (29/11 a 04/12), nenhum pago | operação, ligada no banco desde 25/11 |
| Recarga | Bloqueio / Desbloqueio | `POST /recarga/alterarStatusRecargaAutomatica` | muda | sim | não | ação do dono e dos gerentes; nenhuma pedida |
| Recarga | Saldo - Programar | `POST /recarga/saldo/adicionar` | muda | sim | não | ação do dono e dos gerentes; nenhuma pedida |
| Portabilidade | Solicitar Portabilidade | `POST /portabilidade/solicitar` | muda | sim | não | operação, ligada no banco desde 25/11 |
| Portabilidade | Consultar Status | `GET /portabilidade/status` | lê | sim | não | consulta |
| Portabilidade | Operadoras Disponíveis | `GET /portabilidade/operadorasDisponiveis` | lê | sim | não | consulta |
| Portabilidade | Reenviar SMS | `POST /portabilidade/reenviarsms` | muda | sim | não | ação do dono e dos gerentes; nenhuma pedida |
| Compra | Cadastrar Compra | `POST /compra/solicitar` | muda | sim | não | ação do dono e dos gerentes; nenhuma pedida |
| Compra | Rastreio | `POST /compra/rastrear` | lê | sim | não | consulta |
| Atendimento | Bloqueio | `POST /atendimento/bloqueio` | muda | sim | não | ação do dono e dos gerentes; nenhuma pedida |
| Atendimento | Desbloqueio | `POST /atendimento/desbloqueio` | muda | sim | não | ação do dono e dos gerentes; nenhuma pedida |
| Relatórios | Portabilidades | `GET /portabilidade/listar` | lê | sim | sim: 2 consultas em 25/11 | consulta |
| Relatórios | Ativações | `GET /relatorios/ativacoes` | lê | sim | não | consulta |
| Relatórios | Recargas | `GET /relatorios/recargas` | lê | sim | não | consulta |
| Relatórios | Transações | `GET /relatorios/transacoes` | lê | sim | não | consulta |
| FAQ | Categorias | `GET /faq/categorias` | lê | sim | sim: 5 consultas em 25/11 | consulta |
| FAQ | Perguntas e Respostas | `GET /faq/categoria/X` | lê | sim | não | consulta |
| Validações | CEP | `POST /validar/cep` | lê | sim | não | consulta |
| Validações | CPF | `POST /validar/cpf` | lê | sim | não | consulta |
| Validações | CNPJ | `POST /validar/cnpj` | lê | sim | não | consulta |
| Pagamento | Pagamento | `POST /pagamento` | lê | sim | não | consulta |
| Saldo | Consulta de saldo | `GET /saldo/saldo` | lê | sim | sim: 6 consultas em 25/11 | consulta |
| Saldo | Extrato | `GET /saldo/extrato` | lê | sim | sim: 2 consultas em 25/11 | consulta |
| Saldo | Recargas Programadas | `GET /saldo/programado` | lê | sim | sim: 2 consultas em 25/11 | consulta |
| PDV | Criar | `POST /pdv/cadastrar` | muda | sim | não | ação do dono e dos gerentes; nenhuma pedida |
| PDV | Novo usuário | `POST /pdv/usuario` | muda | sim | não | ação do dono e dos gerentes; nenhuma pedida |
| PDV | Inativar | `DELETE /pdv/inativar` | muda | sim | não | ação do dono e dos gerentes; nenhuma pedida |
| PDV | Atualizar | `PUT /pdv/atualizar` | muda | sim | não | ação do dono e dos gerentes; nenhuma pedida |
| PDV | Buscar Estoque | `GET /pdv/estoque` | lê | sim | sim: 298 leituras desde 24/11, nenhuma com PDV faltando | consulta |
| PDV | Listar | `GET /pdv/listar` | lê | sim | sim: 298 leituras desde 24/11, nenhuma com PDV faltando | consulta |
| PDV | Transferir chip físico - unidade | `POST /pdv/transferir-chip-fisico-unidade` | muda | sim | não | transferência, só o dono |
| PDV | Transferir chip físico - lote | `POST /pdv/transferir-chip-fisico-lote` | muda | sim | não | transferência, só o dono |
| PDV | Transferir chip eSIM | `POST /pdv/transferir-chip-esim` | muda | sim | sim: 1 vez, em 25/11, com o sim do proprietário | transferência, só o dono |

Fora da coleção oficial: a consulta do pagamento pelo uuid (`/consultaPagamento`), prometida pela Nogle e ainda sem liberação.

## 3. As recargas paradas em "aguardando operadora"

São 6, todas pagas pelo link da Nogle (o cliente paga o Pix gerado pela Nogle), todas pedidas por uma conta com o papel de dono. Em todas, a Nogle respondeu ao pedido (HTTP 200, com o identificador da recarga e o link), e o link não foi pago.

| Nº | Loja | Pedida | Enviada | Valor | Reconsultas | Última reconsulta | Próxima |
|---:|---|---|---|---:|---:|---|---|
| 1 | Água Verde | 29/11 14h04 | 29/11 14h05 | R$ 49,90 | 31 | 04/12 09h12 | 04/12 15h12 |
| 2 | Água Verde | 29/11 14h07 | 29/11 14h08 | R$ 54,90 | 31 | 04/12 09h14 | 04/12 15h14 |
| 3 | Água Verde | 29/11 14h13 | 29/11 14h14 | R$ 49,90 | 31 | 04/12 09h19 | 04/12 15h19 |
| 4 | Santa Cândida | 02/12 11h32 | 02/12 11h33 | R$ 54,90 | 20 | 04/12 12h30 | 04/12 18h30 |
| 5 | Santa Cândida | 03/12 16h21 | 03/12 16h22 | R$ 54,90 | 15 | 04/12 11h14 | 04/12 17h14 |
| 6 | Santa Cândida (teste) | 04/12 13h40 | 04/12 13h41 | R$ 54,90 | 7 | 04/12 14h25 | 04/12 15h25 |

**As duas da Santa Cândida (nº 4 e 5), item a item:**

- **Origem:** a tela da Ora Connect, na loja Santa Cândida, por uma conta com o papel de dono; nenhuma está ligada a uma venda do balcão (pelo link, quem cobra é a Nogle).
- **Data e horário:** nº 4 pedida em 02/12 às 11h32; nº 5, em 03/12 às 16h21.
- **Última tentativa:** o envio foi um só, no minuto seguinte ao pedido; desde então, só reconsultas (a última: 04/12 às 12h30 e às 11h14).
- **Última resposta válida:** a do envio, HTTP 200 da Nogle, com o identificador da recarga e o link; cada reconsulta lê o histórico de recargas da linha e responde "Recarga ainda não aparece no histórico da linha."
- **Pagamento:** não confirmado.
- **Operação:** aguardando a operadora.
- **Identificador externo:** gravado nas duas (não é mostrado aqui).
- **Por que continua na fila:** o link não foi pago, e a recarga não aparece na linha.
- **Reconsulta segura:** sim, e já acontece sozinha: é uma leitura, com espera crescente (2 minutos, 10 minutos, 1 hora e, depois da 12ª, 6 horas). Nada é reenviado: a regra do ADR-005 não repete o envio.

O caixa aberto na Santa Cândida comercial (setor 07) foi aberto em 02/12 às 11h33, no mesmo minuto do envio da recarga nº 4.

## 4. Os três cenários do pagamento da Nogle

| Cenário | Como é na Ora | Prova |
|---|---|---|
| A. O cliente paga no balcão e a loja paga a Nogle | A forma "SALDO": a recarga ou a ativação entram como serviço na venda do balcão; a operação só é aceita com a venda concluída, e o item da venda vale uma operação só | `connect.test.ts` ("SALDO exige a venda concluída do serviço; o item vale uma vez; recarga em curso bloqueia outra na mesma linha") |
| B. O cliente paga o Pix gerado pela Nogle | A forma "LINK": a tela mostra o QR do link; a operação só se confirma quando a recarga aparece na linha (ou, com a liberação da Nogle, pelo pagamento do uuid) | `connect-lote2.test.ts` ("LINK com o serviço pago é aceito…; o mesmo serviço não vale outra operação"); `pagamento-a-nogle.test.ts`; as 6 recargas reais da seção 3 |
| C. A loja usa a carteira da Nogle | É o mesmo "SALDO" do cenário A: a Nogle debita a carteira da Ora | as consultas da carteira (seção 2); o saldo de hoje não foi lido |

As garantias do roteiro e onde estão provadas:

- **o cliente não paga duas vezes e o mesmo serviço não paga duas operações:** o item da venda vale uma operação (`connect.test.ts`, `connect-lote2.test.ts`);
- **o plano vendido é o pedido:** os planos da Nogle viram a recarga e a ativação do caixa pelo valor de face, e o plano que sai da lista é desativado (`connect-planos-e-chips.test.ts`);
- **nada se declara concluído antes da confirmação:** a resposta do envio deixa a operação aguardando; a confirmação vem da evidência do próprio uuid ou do histórico, e o histórico ambíguo vai para a gerência (`connect.test.ts`, `connect-lote2.test.ts`). O pagamento confirmado, sozinho, não conclui a ativação (migration `20261128203100_ativacao_paga_e_linha_ativa`);
- **o resultado desconhecido não é reenviado:** a gerência decide, e não quem pediu (`connect.test.ts`);
- **o cancelamento:** só antes do envio; a venda não é cancelada com a operação viva (`connect.test.ts`);
- **o QR inteiro e legível:** a correção do QR recortado (PR #139) está no ar desde 03/12;
- **a carteira e os relatórios conciliáveis:** a conciliação com os relatórios oficiais (`connect-conciliacao.test.ts`); o extrato da carteira ainda não entra nela (seção 6).

## 5. O que foi achado

1. **A recarga por link não pago não tem fim.** Ela fica em "aguardando operadora" para sempre, reconsultada a cada 6 horas, e a gerência não consegue encerrá-la: a resolução à mão (`connect_resolver`) só aceita o resultado desconhecido e o erro da operadora, e o cancelamento (`connect_cancelar`) só vale antes do envio. Para dar um fim, é preciso saber da Nogle quanto tempo o link vale e o que acontece com a recarga não paga; depois, uma migration (com autorização) que deixe a gerência encerrar a recarga não paga, com motivo. Até lá, as 6 seguem como estão.
2. **A recarga nº 6 é de hoje:** pedida às 13h40 na loja de teste por uma conta com o papel de dono, e enviada à Nogle de verdade. Não foi feita por esta rodada.

## 6. O que falta

- **Da Nogle:** uma linha e um chip de teste autorizados, para homologar a ativação, a recarga e a portabilidade de ponta a ponta; as respostas às perguntas 6, 7, 11 e 12; o nome do uuid e a liberação da `/consultaPagamento`; quanto tempo o link de pagamento vale.
- **Do proprietário:** o que fazer com as 6 recargas por link não pago (seção 5) e a autorização de cada operação de verdade na homologação.
- **No código, à espera da primeira resposta real:** o extrato da carteira na conciliação.
- **Comissões:** a Nogle respondeu que não há na API; a fonte oficial ainda precisa ser indicada (D-016).

## 7. Não conferido nesta rodada

- Nenhuma chamada nova à Nogle: o saldo da carteira de hoje e o estoque da Nogle além da leitura automática não foram lidos.
- As telas da Ora Connect não foram abertas no site (ficam fora da ronda sem efeitos).
- Os testes reais (`apps/plataforma/e2e/connect-*-real.spec.ts`) rodaram em 25/11, não de novo hoje.
