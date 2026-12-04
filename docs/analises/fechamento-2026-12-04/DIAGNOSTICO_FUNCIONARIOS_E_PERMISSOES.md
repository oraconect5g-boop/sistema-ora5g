# Setor 04: funcionários, acesso e permissões (04/12/2026)

Recorte: 04/12/2026, das 14h00 às 14h10 (Brasília). Fontes:
- o banco `ora5g-dev`, só leitura: totais, sem nome nem e-mail;
- o código da `main` `6038c7f`;
- os testes do repositório.

Nenhum funcionário foi criado, nenhum convite enviado e nenhuma permissão mudou.

## 1. Do convite ao turno

| Passo | Onde | Prova |
|---|---|---|
| Convite (nome, e-mail, papel e lojas) | tela Equipe → `public.convites` | `packages/banco/src/acesso-equipe.test.ts` |
| Identidade no Supabase Auth e e-mail do convite | `worker-identidade.sh` (no crontab, a cada minuto) → `auth.admin.inviteUserByEmail`, com volta para `/auth/confirmar` | `apps/worker/src/identidade.test.ts` |
| Vínculo com a rede e a loja, com o papel | `identidade_concluir_convite` | `acesso-equipe.test.ts` ("e-mail diferente do convite é recusado; a falha fica registrada e o gestor manda de novo") |
| Senha, primeiro acesso e recuperação | `/auth/confirmar`, `/entrar`, "esqueci minha senha" | `apps/plataforma/e2e/acesso-real.spec.ts` ("recuperar a senha existe e não revela nada sem configuração") |
| Escolha da loja e turno | `/escolher-loja` → `public.selecionar_unidade`, `public.contexto_sessao` | `sessao-molde-e-pdv.test.ts` ("a venda aberta numa loja não aparece no turno da pessoa em outra loja") |
| Bloqueio e fim do vínculo | tela Equipe → o worker aplica o bloqueio no Auth | `sessao-molde-e-pdv-concorrencia.test.ts`, num PostgreSQL 17 de verdade: o bloqueio feito em outra conexão vale no pedido seguinte e na transação já aberta; a sessão encerrada vale no pedido seguinte |
| Auditoria | cada mudança de vínculo e de convite | `acesso-equipe.test.ts` |

## 2. Papéis e permissões no banco (04/12)

Há 5 papéis e 57 permissões. Nenhum outro papel está cadastrado.

| Papel | Escopo | Permissões |
|---|---|---:|
| Dono | rede | 53 |
| Gerente | loja | 37 |
| Vendedor | loja | 16 |
| Administrador | rede | 11 |
| Técnico | loja | 2 |

**O vendedor tem:** entrar na loja do vínculo, abrir o próprio caixa, registrar venda, ver as próprias vendas e as próprias metas, dar desconto (acima do limite vai para aprovação), pedir nota, buscar, cadastrar e atender cliente, consultar e conferir o estoque da loja, pedir ajuste de estoque, abrir OS, operar a Ora Connect e pedir sugestão à IA.

**O vendedor não tem:** ver as vendas da loja ou da rede, custo e margem, resultado e previsão, contas a pagar, conciliação, ranking, gestão de usuários, de lojas, do catálogo, das chaves e das integrações, aprovação de desconto ou de nota, cancelamento de venda, ajuste, recebimento ou transferência de estoque.

Isso cobre as listas 8.3 do roteiro. Um ponto é escolha de desenho, já testado: o vendedor vê **quantas** unidades há nas outras lojas, sem IMEI e sem custo (`catalogo-estoque.test.ts`, "vendedor vê quantas unidades há nas outras lojas, sem IMEI"), para pedir uma transferência. Se o proprietário quiser esconder essa quantidade, é uma decisão dele.

## 3. A segurança por trás da tela (8.4)

| Tentativa | Prova |
|---|---|
| Abrir pela URL a tela de outro papel | `apps/plataforma/e2e/acesso-por-papel-real.spec.ts` (J2-b): o aviso e nenhum dado |
| A venda de outra pessoa ou de outra loja pela URL | o mesmo arquivo: não abre |
| Trocar o identificador da loja no endereço | o mesmo arquivo: o que o gerente vê não muda |
| Chamar as funções do banco direto | `packages/banco/src/autorizacao-funcoes.test.ts`: todas as funções que a sessão logada pode chamar, contra 13 tipos de atacante: sem login, sem sessão, sessão encerrada, fora do turno, conta bloqueada, vínculo encerrado, sem vínculo, técnico, outra rede, outra loja, outro vendedor e quem não tem a permissão |
| Operar depois do fim do vínculo ou com a sessão antiga depois do bloqueio | `sessao-molde-e-pdv-concorrencia.test.ts` e `autorizacao-funcoes.test.ts` |
| Aumentar as próprias permissões | `acesso-equipe.test.ts`: ninguém tira o próprio vínculo; o administrador não tira o dono |
| Aprovar o próprio pedido | `vendas.test.ts`: ninguém aprova o próprio desconto, nem o dono |
| Gerente de uma loja, vínculo em duas lojas e dono | `acesso.test.ts` ("vendedor em duas lojas vê só as duas; dono vê todas as da organização"), `bonus.test.ts` e `financeiro-painel.test.ts` (o gerente só vê a própria loja). A regra é por vínculo e vale para qualquer papel; não há teste com um gerente de duas lojas |

## 4. Situação real (04/12)

- Há 6 contas no Auth, todas com e-mail confirmado e nenhuma bloqueada. Uma tem segundo fator verificado.
- Vínculos ativos: 2 de dono, 1 de administrador, 2 de gerente e 1 de vendedor. São as contas de teste e a do proprietário.
- Os 5 convites feitos entre 18 e 21/11 terminaram vinculados, sem erro.
- **As 11 lojas comerciais não têm nenhum funcionário vinculado.**

## 5. O que falta para os funcionários entrarem

1. **Os dados de cada funcionário da Santa Cândida:** nome, e-mail e papel (vendedor ou gerente). Com eles, o convite sai pela tela Equipe, sem mudar código.
2. **O e-mail do sistema.** O repositório dá como pendentes a caixa `nao-responda@ora5g.com.br`, o SMTP próprio no painel do Supabase e o Site URL (`docs/PENDENCIAS_DO_PROPRIETARIO.md`, item A2 e passos 5.1 a 5.3). Daqui não dá para conferir: o painel pede a conta do proprietário. O envio padrão do Supabase serve para teste e tem limite baixo de e-mails por hora. Se o convite falhar, a tela Equipe mostra o erro e o gestor manda de novo.

## 6. Não conferido nesta rodada

- O SMTP e os modelos de e-mail no painel do Supabase.
- O login de uma pessoa nova de ponta a ponta: pede um funcionário de verdade, ou uma conta de teste nova com o sim do proprietário.
