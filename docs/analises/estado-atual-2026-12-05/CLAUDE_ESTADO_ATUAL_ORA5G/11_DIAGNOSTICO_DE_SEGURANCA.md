# 11 — Diagnóstico de segurança e qualidade

- **SHA:** `56a17da` · **Ambiente:** homologação + `ora5g-dev` · **Data:** 05/12/2026
- **Fontes:** o banco (contagens, `has_function_privilege`, `pg_policies`), `get_advisors(security)` do Supabase (`17_EVIDENCIAS/supabase-advisors-seguranca-05dez.txt`), as migrations e o código de 56a17da, `docs/operacao/BACKUP_E_RESTAURACAO.md`, o crontab, os diagnósticos de 04/12 (setor 04).
- **Método:** só leitura. Nenhum teste destrutivo, nenhuma chamada como anon ao banco compartilhado, nenhum login.

Legenda: **C** = comprovado nesta rodada; **P** = potencial (o desenho permite, não observei acontecer).

## 1. Quadro

| Área | Mecanismo | Situação | Achados |
|---|---|---|---|
| Isolamento org/loja | `organizacao_id` em toda tabela; `unidade_atual()` por sessão; `tem_permissao(código, unidade)` em toda função de escrita | **bom** | 1 organização só hoje: o isolamento entre organizações nunca foi exercido com 2 reais (P) |
| RLS | ligada em 122/122 de `public`; 117 políticas; `privado` sem política (acesso só por função) | **bom** | 5 tabelas de `public` com RLS e sem política: `assinatura_cobrancas`, `assinaturas`, `loja_devolucao_unidades`, `pedido_compra_itens`, `pedidos_compra` — fechadas para leitura direta (intencional; C) |
| Permissões | 5 papéis, 57 permissões; teste com o atacante "semPermissao" (inventário de autorização) | **bom** | 0 funcionários nas 11 lojas comerciais: as permissões nunca rodaram com pessoas reais das lojas (C) |
| Autorização das RPCs | 394 de 429 funções SECURITY DEFINER, todas com `search_path`; 326 executáveis por `authenticated`; cada uma confere a permissão | **bom com ressalva** | o advisor aponta 291 definer executáveis por authenticated (WARN): esperado no desenho, mas é a superfície inteira; uma função nova sem `tem_permissao` vira brecha. O CI tem o teste de autorização, que é a defesa (C) |
| Funções abertas ao anon | 22 (vitrine, reserva, pedido, pagamento e arrependimento do site, medição, feeds, 4 receptores de aviso, `avisos_a_enviar`/`avisos_resultado`, `erros_do_servidor_relatar`, `saude_do_banco`) | **aceitável** | as de fila exigem `p_segredo`; os receptores exigem `p_token` (e o WhatsApp, `p_assinatura`); a reserva/pedido têm limite (2 ativas por WhatsApp, 20/h por loja) (C). **P:** com muitos números de WhatsApp, alguém segura até 20 reservas/h/loja por 24 h — bloqueio de estoque por abuso; sem captcha nem limite por IP no servidor |
| Sessões | cookie do Supabase renovado no `proxy.ts`; 2FA TOTP por política (`politica_segundo_fator_ora`); pausa reversível do 2FA (#122) no ar; confirmação recente para ações sensíveis | **bom** | o `/sair` encerra **todas** as sessões da conta (memória do servidor) — afeta quem usa a mesma conta em dois aparelhos (C) |
| Senhas | Supabase Auth | **ajustar** | **proteção contra senha vazada desligada** (advisor WARN `auth_leaked_password_protection`) (C) |
| Auditoria | trigger `auditar_mudanca` em vendas, pagamentos, caixas, aprovações, etc.; `auditoria` com 13.543 linhas; exportação em `/auditoria/exportar` | **bom** | a trilha é do banco compartilhado: ações de teste e reais na mesma tabela (C) |
| Idempotência | chave por operação + trava advisory + OR004; `chave_idempotencia` nos livros | **bom** | provado em `vendas.test.ts`, `regressao-j3b.test.ts` |
| Concorrência | `for update` em ordem de id; índices únicos parciais (um caixa aberto, uma recarga em curso por linha, uma ativação por chip, um IMEI) | **bom** | — |
| Integridade financeira | livro de caixa só inserção (`so_insercao`, sem truncate); soma ≥ total; troco só do dinheiro; estorno com comprovante | **bom** | estados sem prazo: `estorno_pendente`, caixa aberto há 23 dias (C) |
| Integridade do estoque | livro imutável (`livro_imutavel`); saldo por trigger; DEFEITOS e depósito não vendem; loja inativa não movimenta | **bom** | estoque atual = corte da Rein de 10/11 (C); o chip vive em dois estoques (C) |
| Segredos | chave secreta só nos 10 executores do worker; chaves de integração cifradas em `privado.integracoes_chaves`; `npm run segredos` no CI; `.env` fora do Git | **bom** | o repositório é **público** (checkpoint): nenhum CNPJ, nome ou dado de cliente pode ir para documentos (C). O `.env.local` do checkout principal tem `DATABASE_URL` vazio |
| Privacidade (LGPD) | documento/telefone mascarados em `public`; completo em `privado.cliente_dados`; `cliente_revelar` com motivo e trilha; ficha grava acesso no GET; consentimentos; relatório do titular; medição só com consentimento | **bom** | cópias do nome/contato em 5 tabelas sem `cliente_id` em 2 delas: o pedido de exclusão do titular não alcança tudo automaticamente (C) |
| Backups | Supabase (plano do projeto) + `docs/operacao/BACKUP_E_RESTAURACAO.md` | **não verificado** | não conferi o plano nem o PITR pelo painel; nenhuma restauração foi ensaiada que eu tenha achado registro (P) |
| Restauração | reversões das migrations em `supabase/reversao/`; publicação reversível (pastas por versão + symlink) | **bom para código**; **fraco para dados** | não há cópia de dados separada do banco compartilhado (P) |
| Workers | cron do servidor, `flock` por worker, chave só no processo; ligados só com o "sim" do dono | **bom** | sem alerta externo quando um worker para ou uma fila envelhece (P) |
| Observabilidade | `/saude/versao`, `/saude/erros`, `/operacao`, `alertas_das_filas` (pg_cron) | **médio** | os alertas ficam dentro do sistema; ninguém é avisado fora dele (P) |
| Contingência | REIN segue oficial; `garantir-no-ar.sh` a cada 5 min; `.htaccess` / Apache do cPanel (403 de 03/12 resolvido pelo root) | **médio** | ponto único: um servidor, um banco, sem produção separada (C) |

## 2. Riscos comprovados (ordem de gravidade)

1. **Banco único para teste e loja comercial.** `ora5g-dev` guarda as lojas de teste e as 11 comerciais; as provas que gravam afetam o mesmo banco que a operação real usará. Qualquer teste destrutivo é proibido aqui, o que limita a homologação.
2. **Recargas sem fim** (6) e **caixas abertos** (4): estados que o sistema não fecha.
3. **Proteção contra senha vazada desligada** no Supabase Auth.
4. **Repositório público** com documentação operacional extensa: risco de exposição de processo, rotas e nomes de funções (não de segredos).
5. **Disco a 90%** no servidor; 241 pastas de versões e ~400 cópias do CI.

## 3. Riscos potenciais

1. Abuso das reservas públicas (sem captcha/limite por IP).
2. Função nova SECURITY DEFINER sem checagem de permissão (mitigado pelo teste de autorização no CI).
3. Exclusão de titular (LGPD) incompleta pelas cópias sem `cliente_id`.
4. Ausência de alerta externo para fila parada, worker parado ou domínio fora.
5. Restauração de dados nunca ensaiada.

## 4. Não verificado nesta rodada

Plano de backup no painel, PITR, retenção de logs, configuração SMTP, headers HTTP de segurança do Apache, CSP, rate limit do Supabase Auth, MFA dos donos no GitHub/Supabase/cPanel.
