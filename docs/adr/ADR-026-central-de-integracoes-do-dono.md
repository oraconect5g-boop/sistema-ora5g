# ADR-026 — A central de integrações do Dono: a chave colada na tela vai ao cofre do banco e nunca volta

- **Data:** 03/12/2026 · **Situação:** proposta, à espera da revisão do Codex e do aceite (lote INTEG-CENTRAL; no ar desde 04/12/2026 às 07:32 no `b9f370e` (lote 3), com a migration aplicada no `ora5g-dev` às 07:08; o worker da conferência fora do crontab até o sim do proprietário) · **Requisitos:** ORA-QUAL-004, ORA-QUAL-002, ORA-QUAL-003, ORA-ORG-004, ORA-ORG-005 e a parte da senha recente do ORA-ORG-006; dá o lugar das credenciais de ORA-CONNECT-004, ORA-PAY-013, ORA-PAY-014, ORA-FISC-004, ORA-WHATS-001, ORA-MKTPL-001 e ORA-META-001.
- **Pedido do proprietário (03/12):** uma tela só do Dono, com um cartão por integração (a situação, o que falta, a documentação oficial e o campo para colar cada chave). A chave colada vai ao cofre e nunca volta ao navegador.
- **Contrato:** nenhum provedor é chamado. O cofre é o Supabase Vault (https://supabase.com/docs/guides/database/vault, lida em 03/12/2026), conferido no `ora5g-dev` em 03/12 só com leitura: a extensão `supabase_vault` 0.3.1 instalada; `postgres` e `service_role` leem `vault.decrypted_secrets` e executam `vault.create_secret` e `vault.update_secret`; `anon` e `authenticated` não têm acesso nenhum ao esquema `vault`.

## Contexto

Até aqui, as chaves das integrações ficam no `.env.local` do worker, gravadas no servidor pelo `definir-chave.sh` (sem chat, sem pipe). Só quem tem SSH grava. O proprietário quer colar as chaves ele mesmo, pela tela, sem que o site passe a guardar ou ler segredo.

O ADR-002 dá as regras que não mudam: a chave secreta do Supabase só no worker e nas migrations, nunca numa requisição de usuário (§2.5); escrita crítica só por funções do banco, com a auditoria na mesma transação; ações sensíveis com a senha recente (§2.6). A matriz do ADR-002 punha "Integrações e credenciais" com o administrador (`integracoes.gerir`), não com o dono.

## Decisões

1. **Permissão nova e estreita, só do Dono: `integracoes.chaves`** (colar e trocar as chaves). É uma emenda à matriz do ADR-002, pedida pelo proprietário: o administrador continua com `integracoes.gerir` (as funções da Ora Connect) e não cola nem vê chave; o Dono passa a colar chaves, sem ler nenhuma. O §2.5 não muda: a tela chama a função do banco como a pessoa logada, e a chave secreta continua só no worker. Por isso a emenda não enfraquece o ADR-002: nenhum papel ganha leitura de segredo, e quem grava passa pela senha recente e pela auditoria.
2. **O cofre é o Supabase Vault.** `public.integracoes_gravar_chave(nome, valor)` (`security definer`, `search_path` vazio):
   - pede a senha digitada nos últimos 30 minutos (OR033, `privado.exigir_autenticacao_recente`, antes de tudo) e confere `integracoes.chaves` na loja da sessão;
   - confere o nome (o formato do `.env.example`, menos a infraestrutura: `NEXT_PUBLIC_`, `SUPABASE_`, `DATABASE_`, `ORA_`, `APP_`, `CRON_`, `NODE_`, `VERCEL_`, `WEB_PUSH_`, `LOJA_ONLINE_`, `PG`) e o valor (sem espaço nas pontas, numa linha, até 8.192 caracteres);
   - grava no cofre com o nome `ora.integracoes.<organização>.<NOME>` (cria, ou troca o mesmo segredo, sob trava por organização e nome) e devolve só o nome, os 4 últimos caracteres (só quando o valor tem 8 ou mais) e quando.

   A tabela `privado.integracoes_chaves` liga a organização e o nome ao segredo, com quem gravou e quando (RLS sem política e sem grant: só as funções a tocam).
3. **O valor nunca volta.** Nenhuma função que o site executa devolve o valor. `public.integracoes_central()` (só o Dono) devolve os nomes, os finais, quem colou e quando, e o último relato do worker. A auditoria (`integracoes.chave_gravada` e `integracoes.chave_trocada`) grava o nome, sem o valor e sem o final. O valor passa pelo site uma vez, no corpo do POST do formulário (campo de senha); não vai ao endereço, ao log nem à tela. Depois da confirmação da senha, a pessoa cola de novo: o valor não fica guardado enquanto ela confirma.
4. **Por organização.** As chaves são da organização da loja da sessão; o worker lê as da organização dele (`ORA_ORGANIZACAO_ID`). O Dono de outra organização não vê nem troca as chaves desta.
5. **O worker lê com `ler(nome)`.** `public.integracoes_cofre_ler(organização, nomes)` e `public.integracoes_relatar(organização, relato)` só executam com a chave secreta (`service_role`). O leitor do worker (`apps/worker/src/integracoes/leitor.ts`) usa o cofre primeiro e, sem valor nele, o ambiente (`process.env`), nome a nome.
   - Sem a migration (PGRST202), sem a organização ou sem a chave secreta: só o ambiente, como antes.
   - **Cofre fora do ar, demora (prazo de 10 s) ou resposta fora da forma: os workers em uso (a Ora Connect e os pagamentos) avisam no log, sem segredo, e seguem com o ambiente.** Pedido da sessão principal (03/12, 21:05): a Nogle roda a cada minuto no domínio e não pode parar por causa do cofre novo.
   - Os controles da Nogle (`NOGLE_OPERACOES_HABILITADAS`, `NOGLE_GET_COM_CORPO`, `NOGLE_CONSULTA_PAGAMENTO`) não são chaves: ficam só no ambiente.
6. **A situação de cada integração.** O worker da conferência (`apps/worker/src/executar-integracoes.ts`, ou `npm run integracoes` na pasta do worker) abre o cofre e confere cada integração com o leitor: a regra `estaLigada(ler)` de cada uma ou, sem regra, todos os nomes obrigatórios presentes. Ele relata ao banco só os nomes com valor, se liga e o código do erro (`formato` ou `nao_liga`), nunca valor. A tela junta o relato às chaves do cofre:
   - **aguardando chave:** falta um nome obrigatório;
   - **com erro:** o worker conferiu depois da última chave colada e disse que não liga;
   - **ligada:** nada falta, sem erro na última conferência.

   **Ainda não agendado:** o agendamento pede o sim do proprietário, e este lote não muda o `deploy/`. Enquanto isso, a tela avisa que as chaves que já estão no servidor só aparecem depois da primeira conferência.
7. **As chamadas que nascem no site** (por exemplo, a cobrança da PicPay no caixa). O site nunca recebe a chave do provedor nem a chave secreta. O caminho é o do PAY-014a (ADR-025):
   - o site pede por uma função do banco, que confere a permissão e grava o pedido numa fila;
   - o worker, a cada minuto e conferindo a fila a cada poucos segundos, lê a credencial com `ler(nome)`, chama o provedor e grava o resultado;
   - o site lê o resultado.

   Descartados: uma função que devolvesse a chave ao site, e a chamada ao provedor de dentro do banco (`pg_net`), que tiraria a resposta da transação e do tratamento de erro do worker.
8. **A lista.** Os cartões vêm da `docs/integracoes/MATRIZ_DAS_APIS.json`, copiada em `@ora5g/dominio/integracoes` (o teste confere a cópia com a matriz e com o `.env.example`). Ficam fora o Supabase, o Web Push, o e-mail e o monitoramento (infraestrutura), e a tela diz por quê. Os `descricao.ts` das integrações escritas à parte (`{ id, nome, variaveis, documentacao }` e `estaLigada(ler)`) entram na junção, em dois lugares, e o mesmo id da matriz substitui o cartão dela:
   - na tela, em `DESCRICOES_DA_JUNCAO` (`apps/plataforma/src/lib/integracoes/central.ts`);
   - no worker, em `INTEGRACOES_DA_JUNCAO` (`apps/worker/src/integracoes/registro.ts`), com a regra.

## Consequências

1. O Dono cola as chaves sem SSH. O `definir-chave.sh` continua valendo: o ambiente do worker é o plano B, nome a nome.
2. O site nunca lê uma chave; quem lê é o worker, com a chave secreta.
3. Quem tem a chave secreta do Supabase lê o cofre, como já lia o ambiente do worker: o risco não muda.
4. A chave não se apaga pela tela, só se troca. Apagar fica para um lote seguinte, se o proprietário pedir.
5. Nos testes, o cofre é simulado no PGlite (`packages/banco/src/supabase-simulado.sql`): as mesmas funções e os mesmos grants do Vault, com base64 no lugar da criptografia. O inventário de autorização passa a 246 funções.
6. **Reverter:** a reversão (`packages/banco/supabase/reversao/20261203203349_central_de_integracoes.sql`) apaga do cofre só os segredos da central e tira as funções, as tabelas e a permissão; a auditoria fica. Sem a migration, o worker volta a ler só o ambiente, e a central some do menu do Dono.

## Detalhes do Vault que pesaram na decisão

- Os papéis não têm `update` em `vault.secrets`: a troca é sempre por `vault.update_secret`, dentro da função.
- O nome do segredo é único no cofre inteiro: por isso o prefixo `ora.integracoes.<organização>.`.

## Adendo de 15/12/2026: o tipo da chave da Nogle numa escolha fechada (ORA-CONNECT-004)

O pedido do proprietário (15/12): um valor errado colado no campo do tipo da chave da Nogle (`NOGLE_AUTH_KEY_TYPE`) parou o
worker da Ora Connect, porque o cofre vale mais que o ambiente do worker. O cartão da Nogle troca o campo livre por uma escolha
fechada e passa a mostrar, sem segredo, se a Nogle está funcionando.

1. **A escolha fechada:** marca (a da Ora, já marcada), franquia e pdv, num formulário próprio do cartão ("Escolher o tipo da chave", ou "Trocar" quando já há um); o formulário de colar fica com as outras três variáveis. Franquia e pdv ficam sempre na lista, com o aviso de que pedem a chave secundária; gravado um dos dois, o aviso da volta (em amarelo) repete que sem ela a Ora Connect para. O tipo gravado não volta à tela (curto demais para mostrar o final): a escolha abre sempre em marca. Na volta da confirmação da senha, o aviso pede para conferir o tipo e gravar de novo (não há o que colar).
2. **A central confere antes de gravar:** fora de `marca`, `franquia` e `pdv`, exatos e em minúsculas, volta com a mensagem e não vai ao banco. A regra (`ehTipoDaChaveDaNogle`, em `@ora5g/dominio/integracoes`) é a mesma do worker. A função `public.integracoes_gravar_chave` e o banco não mudam: quem chamar a função direto (só o Dono, com senha recente) ainda grava texto livre.
3. **A Nogle funcionando:** o cartão lê a última linha de `public.connect_leituras_nogle` (a leitura do estoque, a cada 30 minutos, das 7h às 22h) da rede da loja do turno, a mesma da central (a RLS deixa quem é dono de duas redes ler as duas), com a sessão do Dono, e diz "Nogle respondendo", "Leitura do estoque atrasada" ou "Sem leitura do estoque", com o link para a /connect/chips. A leitura prova o login e a lista dos PDVs, não as ativações nem as recargas. Se a consulta falhar, a central abre do mesmo jeito. Uma chave da Nogle gravada depois da última leitura (o tipo, a chave de acesso, a secundária ou o endereço) só se prova na leitura seguinte: até 15 minutos depois da hora dela, o cartão diz "Esperando a próxima leitura", com as horas, e não "respondendo" nem "confira o tipo"; passada ela sem leitura nova, "atrasada". Fora do horário, a regra (`situacaoDaLeitura`, a mesma da /connect/chips) só aceita a leitura das 22h; antes valia qualquer uma de até 10 horas.
4. **O log do worker:** o tipo preenchido fora da lista aparece como "NOGLE_AUTH_KEY_TYPE fora da lista (marca, franquia, pdv)", sem o valor, e a chave secundária só é pedida para franquia ou pdv. O worker continua desligado nesse caso, saindo sem erro.
5. **O que o código não conserta:** o valor errado que já está no cofre. Publicada a mudança, o Dono grava "marca" uma vez no cartão, e a Ora Connect usa na rodada seguinte; o cartão confirma na próxima leitura do estoque. **Reverter:** voltar o commit; nada muda no banco.
