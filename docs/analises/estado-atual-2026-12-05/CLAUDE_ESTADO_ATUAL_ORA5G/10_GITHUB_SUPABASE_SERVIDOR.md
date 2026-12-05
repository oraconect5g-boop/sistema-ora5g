# 10 — GitHub, Supabase e servidor (estado exato em 05/12/2026)

- **SHA de referência:** `56a17da6453817e7dade376b572eb4908f19bac5` (main = versão servida)
- **Ambiente:** homologação no Ora Dev (`ora5g.com.br`), banco Supabase `ora5g-dev` (`qgnbeuugklzzcevdzrvg`, sa-east-1, Postgres 17.11)
- **Data da coleta:** 05/12/2026, 09:55–10:15 (Brasília)
- **Fontes:** `git ls-remote` e o clone `~/sistema-ora5g`; o conector do GitHub; o conector do Supabase (só SELECT); `https://ora5g.com.br/saude/versao`; o crontab do usuário `dev`; `~/planos/fechamento-04dez/CHECKPOINT.md`; `~/relatorios/provas/LOTE-PILOTO-05DEZ/`

Nada foi gravado, reiniciado, integrado ou publicado. Nenhum valor de variável de ambiente foi lido para a tela: só os nomes.

## 1. Código e publicação

| Item | Valor | Evidência |
|---|---|---|
| `main` no GitHub | `56a17da` (04/12 17:29:48 -03, "Fechamento de 04/12: o caixa no ar nos documentos, o PR #148 e o roteiro por tela") | `git ls-remote origin refs/heads/main` |
| Versão servida | `56a17da`, build `2026-12-04T21:37:07.876Z` (18:37 BRT), ambiente `homologacao` | `curl https://ora5g.com.br/saude/versao` às ~10:10 |
| Pasta servida | `~/homologacao/plataforma → versoes/56a17da-e8652c6b364a` (configuração `e8652c6b364a`) | `ls -la ~/homologacao` |
| `registro/publicacoes` | `4833be4` (04/12 19:22): a publicação de 56a17da está registrada | `git ls-remote` |
| Domínio | `/loja` 200 em 1,3 s; `/inicio` 307 para o login (sem sessão) | `curl` |
| main = servida = registrada | **Sim.** Não há versão servida sem registro nem main à frente da servida. | — |

### O que existe fora da main agora

| Onde | O quê | Situação |
|---|---|---|
| `origin/fix/pdv-busca-celular-05dez` (`71a211b`) | busca do PDV a 360 px (defeito 1 do piloto) | no GitHub, **sem PR** |
| `origin/fix/connect-nascimento-05dez` (`057c8d5`, + `bcaa2b0` local) | nascimento do titular com CPF no assistente do Connect (defeito 2) | no GitHub sem o teste e2e `bcaa2b0`; **sem PR** |
| `~/ci/lote-piloto-05dez` (`9746a1e`) | junção dos dois sobre 56a17da, liberada pelo proprietário ("publicar depois da revisão do Codex") | **13 passos do CI rodando** em outra sessão (passo 06-lint às 10:02); não tocado |
| 11 commits só locais | 6 "ensaio local, não enviar" (03/12), 3 do NF-e B2 (28/11), wip J1-a (19/11), wip CONTAS-a (18/11) | ver `17_EVIDENCIAS/commits-locais-fora-das-remotas.txt` |
| 26 branches remotas com commits fora da main | 58 em `registro/publicacoes` (esperado), 14 de documentação do Codex, 5 do dependabot, `fix/varredor-travas-01dez` (2), `test/j03-privacidade-csv` (1), `feat/vitrine-v6-home-loja` (1), 2 do Bob | `17_EVIDENCIAS/branches-com-commits-fora-da-main.txt` |
| Worktrees | 274 (`git worktree list`): 241 versões publicadas em `~/homologacao/versoes`, ~32 em `~/ci`, `~/ora5g-connect` | nenhuma com alteração não commitada (`17_EVIDENCIAS/worktrees-com-alteracoes.txt` vazio) |
| Checkout principal `~/sistema-ora5g` | na branch antiga `fix/residuos-codex-2026-11-07` (`5775f60`), limpo | não é a main: quem abre a pasta vê código de 07/11 |

## 2. PRs

20 abertos (2 rascunhos de código, 14 de documentação do Codex, 4 do dependabot) e 37 integrados de 26/11 a 04/12. Detalhe por PR em `07_AUDITORIA_DE_PRS_E_BRANCHES.csv`. Nenhum PR aberto tem migration.

## 3. CI e build

- **CI no GitHub ("Verificações" + "Supabase Preview"):** verde em `56a17da` (Supabase Preview 18:16:52, Verificações 18:36:22 de 04/12; `~/relatorios/provas/ASAAS-148-04DEZ/verificacoes-56a17da.txt`).
- **CI local de 13 passos** (cópia do CI no servidor, antes de cada merge): OK em `e9b3b73` e `56a17da` (04/12 17:12–17:43). Em curso agora em `9746a1e`.
- **Vercel:** fora por decisão do proprietário até o Node 26 (os e-mails de falha são dos builds espelho). Não é alvo.
- **Build servido:** Next 16.4.6 (`next-server` pid 2576760, no ar há ~15 h).

## 4. Versões das tecnologias (de `package.json` em 56a17da e do servidor)

Node 22.23.4 (engines `>=22.12 <23`), npm 10.9.9, Next 16.4.6, React 19.3.1, TypeScript 6.0.3, Tailwind 4.3.5, Zod 4.6.7, @supabase/supabase-js 2.119.0, @supabase/ssr 0.12.7, Vitest 5.1.0, Playwright 1.65.1, PGlite 0.5.16 (testes do banco), embedded-postgres 17.10, Supabase CLI 3.1.0, @anthropic-ai/sdk 1.17.0 (worker de IA), three 0.186.1 (vitrine V6). Postgres do Supabase: 17.11.0.018.

## 5. Migrations

| Medida | Valor |
|---|---|
| Arquivos em `packages/banco/supabase/migrations` (56a17da) | 172 |
| `supabase_migrations.schema_migrations` no ora5g-dev | 172 |
| Só no repositório / só no banco | nenhuma / nenhuma |
| Última | `20261204170000_lojas_cadastro_comercial` (aplicada 04/12 14:40:51) |
| Reversões versionadas | `packages/banco/supabase/reversao/` |

**Conteúdo**: o checkpoint de 04/12 conferiu o md5 de cada uma contra `aplicadas-dev.json`; esta rodada conferiu nomes e versões, não o md5.

## 6. Banco (contagens de 05/12, ~09:58)

`public`: 122 tabelas, 429 funções (394 SECURITY DEFINER, todas com `search_path`), 202 triggers, 117 políticas, 400 FKs, 144 UNIQUE. `privado`: 54 tabelas (segredos, filas de envio, dados pessoais completos, IA, WhatsApp, marketplaces). RLS ligada em todas as tabelas de `public`. Detalhe em `17_EVIDENCIAS/supabase-leitura-05dez.md`.

## 7. Workers, filas e jobs

### Previstos × em execução

| Worker (`apps/worker/src/executar-*.ts`) | Script no servidor | No crontab | Situação |
|---|---|---|---|
| `executar-avisos` (push no celular) | `worker-avisos.sh` | a cada minuto | **rodando** (desde 17/11) |
| `executar-identidade` (convites e bloqueios no login) | `worker-identidade.sh` | a cada minuto | **rodando** (desde 18/11) |
| `executar-connect` (envio e reconsulta) | `worker-connect.sh` | a cada minuto | **rodando**; as 6 recargas seguem reconsultadas |
| `executar-connect --estoque` | idem | `*/30 7-21` e 22h | **rodando** (só leitura) |
| `executar-connect --transferencias` | idem | a cada minuto | **rodando** |
| `executar-connect --listas` | idem | 6h | **rodando** |
| `executar-connect --consultas` | idem | a cada minuto | **rodando** (processo visto às 10:00) |
| `executar-connect --acoes` | idem | a cada minuto | **rodando** (0 ações pedidas) |
| `executar-pagamentos` (Asaas: Pix/cartão no caixa, site, assinatura) | `worker-pagamentos.sh` | **não** | desligado: sem chaves da Asaas |
| `executar-picpay` | `worker-picpay.sh` | **não** | desligado: sem contrato/chave |
| `executar-whatsapp` | `worker-whatsapp.sh` | **não** | desligado: sem conta da Meta |
| `executar-integracoes` (central) | — (sem script) | não | desligado |
| `executar-marketplaces` | — | não | desligado |
| `executar-medicao` (Meta/Google) | — | não | desligado |
| `executar-ia` | — | não | desligado |
| `executar-devolucoes` (estorno do site) | — | não | desligado |

Mais o `garantir-no-ar.sh` (a cada 5 min e no boot), que mantém a plataforma em `127.0.0.1:3100`.

### pg_cron no banco (3, ativos, 0 falhas em 7 dias)
`ora5g-reservas-vencidas` (*/5), `ora5g-alertas-das-filas` (*/10), `ora5g-limpeza-dos-registros` (6h30 UTC), todos por `privado.rodar_rotina()`.

## 8. Serviços externos

| Serviço | Configurado no ambiente (nome da variável presente) | Ligado | Observação |
|---|---|---|---|
| Supabase (auth + banco + storage) | `NEXT_PUBLIC_SUPABASE_*`, `SUPABASE_SECRET_KEY` | sim | a chave secreta só nos workers (10 arquivos `executar-*`), nunca na plataforma |
| Nogle (Ora Connect) | `NOGLE_API_BASE_URL`, `NOGLE_ACCESS_KEY`, `NOGLE_AUTH_KEY_TYPE`, `NOGLE_OPERACOES_HABILITADAS`, `NOGLE_ACOES`, `NOGLE_TRANSFERENCIAS`, `NOGLE_GET_COM_CORPO`, `CONNECT_UFS` | sim | 62 funções no catálogo oficial; chamadas reais: token, estoque, histórico, poucas consultas, 1 transferência eSIM e 6 recargas |
| Web Push | `WEB_PUSH_*` | sim | — |
| Asaas | chave na central de integrações (banco, `privado.integracoes_chaves`), não no `.env` | **não** | Pix e cartão do caixa, pagamento do site e assinatura prontos e desligados |
| PicPay online | — | não | PAY-013 (maquininha) sem API |
| WhatsApp Cloud API | — | não | ADR-029 |
| Marketplaces (ML, Shopee, TikTok) | — | não | ADR-028 |
| Meta/Google (medição e feeds) | — | não | os feeds públicos existem (`/loja/feed/*`) |
| Claude API (IA) | — | não | ADR-031 |
| E-mail transacional (SMTP próprio) | não verificável daqui | ? | pendência A2 do proprietário |

## 9. Erros observados

- **Nenhum erro 5xx** nas rondas de 04/12 (`/saude/erros` 0); nenhuma falha de pg_cron em 7 dias.
- **6 recargas** "aguardando_operadora" desde 29/11–04/12, links não pagos, sem como encerrar (seção 11 do `05`).
- **4 caixas abertos** há 3 a 23 dias (12/11, 21/11, 26/11, 02/12), um deles na Santa Cândida comercial.
- **Proteção contra senha vazada** do Supabase Auth desligada (advisor WARN).
- **Disco do servidor** em 90% (52 GB livres de 503 GB); `/tmp` 27% de 3,9 GB. As 241 pastas de versões publicadas e as ~400 cópias em `~/ci` são o grosso (o `du` foi interrompido para não disputar a máquina com o CI).

## 10. O que não consegui acessar

- **Base Operacional Ora 5G v1.1**: não há arquivo com esse nome. O mais próximo é `~/planos/BASE_DO_BOB_2026-12-01.md` (a "Base do Bob", 01/12) e os arquivos 01–04 de `~/planos/fechamento-04dez/`. Tratei estes como a base; se a v1.1 existe em outro lugar, não a li.
- **"Planejamentos de crédito e MDM"**: não existem como documentos próprios. Só as linhas PLAN-06 (boleto/crédito) e PLAN-07 (MDM) do kit de 02/12 (`~/entrada/kit-execucao-02dez/.../10-FRENTES-PLANEJADAS-EXECUCAO.md`) e a D-013. Os arquivos 13 e 14 deste pacote partem do zero, sem inventar contrato.
- **Logs do Supabase** (edge/postgres) desta manhã: não consultados.
- **Conteúdo do `.env` de produção**: não existe produção; nem foi procurado.
- **Diagnóstico do Bob**: não recebido aqui; este pacote foi feito sem ele, para comparação independente.
