#!/usr/bin/env python3
"""Auditoria dos PRs e branches, só leitura (git local + lista do GitHub de 05/12)."""
import csv, os, re, subprocess
G = os.path.expanduser('~/sistema-ora5g')
OUT = os.path.expanduser('~/relatorios/CLAUDE_ESTADO_ATUAL_ORA5G')
MAIN = '56a17da6453817e7dade376b572eb4908f19bac5'

def git(*a, cwd=G):
    r = subprocess.run(['git', *a], cwd=cwd, capture_output=True, text=True)
    return r.stdout.strip() if r.returncode == 0 else None

# (número, título, estado, head, branch, data, autor) — do conector do GitHub em 05/12/2026 ~10h
PRS = [
 (145,'chore(deps): bump correcoes-e-menores (10 updates)','aberto','58a164e0','dependabot/npm_and_yarn/correcoes-e-menores-9c247a212d','2026-12-03','dependabot'),
 (140,'PLAN-01 / J09: adaptar a home e a abertura da loja à V6','aberto(rascunho)','fbf64b45','feat/vitrine-v6-home-loja','2026-12-02','proprietário/Codex'),
 (138,'J03: versionar provas da privacidade da prévia CSV','aberto(rascunho)','56baf532','test/j03-privacidade-csv','2026-12-02','proprietário/Codex'),
 (109,'docs: avanço de 25/11, bloqueios operacionais e risco no cancelamento Asaas','aberto','14ec8eea','docs/auditoria-avanco-20261125','2026-11-26','Codex'),
 (108,'docs: revisão visual, defeito na fila de transferências e plano de estabilização','aberto','1abc932c','docs/revisao-visual-fluxos-20261124','2026-11-24','Codex'),
 (107,'chore(deps): eslint 9→10','aberto','c64a91a0','dependabot/npm_and_yarn/eslint-10.15.0','2026-11-23','dependabot'),
 (105,'docs: diagnóstico integral de 21/11 e bugs de importação e conciliação','aberto','b8196788','docs/auditoria-integral-20261121','2026-11-22','Codex'),
 (104,'docs: auditoria integral de 17/11 e reanálise de 18/11','aberto','b5ab7b84','docs/auditoria-planejamento-20261117','2026-11-18','Codex'),
 (100,'docs: diagnóstico Ora, 179 requisitos e prompt para loja/canais/publicação','aberto','e3110608','docs/diagnostico-integral-supabase-20261116','2026-11-16','Codex'),
 (97,'docs: revisão dos 179 requisitos e publicação por etapa no domínio','aberto','a7ff0f5e','docs/verificacao-prompt86-20261114','2026-11-15','Codex'),
 (93,'chore(deps): typescript 6→7','aberto','3ce15b18','dependabot/npm_and_yarn/typescript-7.0.2','2026-11-14','dependabot'),
 (92,'chore(deps): @types/node 22→26','aberto','94324a22','dependabot/npm_and_yarn/types/node-26.6.6','2026-11-14','dependabot'),
 (86,'docs: prompt para corrigir os bugs e concluir os 179 a partir do L9b','aberto','568ad2da','docs/prompt-conclusao-total-20261114','2026-11-14','Codex'),
 (85,'docs: relatório dos 179, bugs e configurações para o Claude','aberto','c4a07c58','docs/planejamento-bugs-config-20261113','2026-11-14','Codex'),
 (81,'docs: auditoria dos 147 diretórios, versão real e três bugs reproduzidos','aberto','fe2b8bb9','docs/auditoria-diretorios-real-20261112','2026-11-13','Codex'),
 (77,'docs: nome e WhatsApp no cadastro rápido, e-mail opcional e envio de nota','aberto','6b71bb0a','docs/clientes-nota-whatsapp-20261112','2026-11-12','Codex'),
 (68,'docs: revisão dos lotes do Claude com defeitos reproduzidos e plano × realidade','aberto','df4eba7d','docs/revisao-integral-claude-20261111','2026-11-11','Codex'),
 (67,'docs: prompt de execução integral dos 179 requisitos e 18 domínios','aberto','d8c1bc6c','docs/execucao-integral-20261110','2026-11-10','Codex'),
 (66,'docs: prompt para financeiro real e conclusão do planejamento','aberto','9216f924','docs/prompt-financeiro-real-20261110','2026-11-10','Codex'),
 (33,'Revisão Nogle e merges: 11 lojas, transferências e perguntas da API','aberto','290f1111','docs/revisao-web-nogle-2026-11-08','2026-11-08','Codex'),
 (148,'Central: uma chave de API do Asaas por ambiente','integrado','65b36427','fix/central-asaas-uma-chave','2026-12-04','Codex+Claude'),
 (147,'ONLINE-003 · registrar a migration aplicada e a regra de uma venda por pedido','integrado','f5a523d6','claude/project-thread-5dirk9','2026-12-03','Claude (web)'),
 (146,'POS-016 · encerrar a câmera ao fechar o leitor','integrado','ca7342db','fix/ora-leitor-camera-encerrar','2026-12-03','Codex'),
 (144,'Matriz de APIs · decisões de pagamento e emissão fiscal','integrado','c21cbdd9','docs/matriz-integracoes-fiscal-asaas','2026-12-03','Codex'),
 (143,'ORG-002 · cobrir seleção da loja conforme vínculo','integrado','b5b3621c','test/org-002-selecao-loja-vinculo','2026-12-03','Codex'),
 (142,'INV-007 · preservar quantidades ao tirar item da remessa','integrado','fd3ecba6','fix/inv-007-preservar-quantidades-remessa','2026-12-03','Codex'),
 (141,'ONLINE-j: integrar a vitrine Ora 5G V6','integrado','8d95c241','feat/site-v6-02dez','2026-12-03','Claude'),
 (139,'Connect: QR do Pix da Nogle sem recorte (CONNECT-l)','integrado','65928247','fix/qr-sem-recorte-02dez','2026-12-03','Claude'),
 (137,'REV-018: alinhar registro Git às migrações aplicadas','integrado','24182d94','chore/alinhar-historico-supabase-02dez','2026-12-02','Codex'),
 (136,'J03 / INV-009: prévia de recebimento da compra por CSV','integrado','f710e378','fix/j03-previa-compra-csv-02dez','2026-12-02','Codex'),
 (135,'J13: distinguir recebimento pelo técnico de retorno à loja','integrado','0d1b317b','fix/j13-aviso-tecnico-02dez','2026-12-02','Codex'),
 (134,'FIN-006: conferir saldo do OFX sem importar','integrado','25f5f4e1','fix/fin-006-conferencia-ofx-01dez','2026-12-02','Claude'),
 (133,'J09: separar identidade comercial regional do cadastro fiscal','integrado','28cbd338','fix/j09-cnpj-raiz-opt-in-02dez','2026-12-03','Codex'),
 (132,'Ora Connect: exibir o QR da recarga sem precisar cancelar','integrado','4855a38d','fix/connect-recarga-qr-01dez','2026-12-02','Claude/Codex'),
 (131,'Transferências: buscar produto pelo leitor na nova remessa','integrado','e75c8176','fix/trf-busca-leitor-01dez','2026-12-02','Claude'),
 (130,'D-017: referência de R$ 100 no fechamento de caixa','integrado','8b385214','fix/d017-contagem-do-fechamento-01dez','2026-12-02','Claude'),
 (129,'ONLINE-003: uma venda por pedido nos relatórios de campanha','integrado','bc93140f','fix/online-003-reservas-por-venda-01dez','2026-12-03','Codex'),
 (128,'PERF-005: preservar o período em Metas e Extrato','integrado','b1cef3d4','fix/perf-005-calendario-metas-01dez','2026-12-01','Codex'),
 (127,'FIN-001: divergências por área na conta do período','integrado','ff6c581e','codex/fin-001-divergencias-01dez','2026-12-01','Codex'),
 (126,'OS-006: entregas × cobranças no relatório de Assistência','integrado','f8c37d4e','codex/os-006-entregues-01dez','2026-12-01','Codex'),
 (125,'Ora Connect: aviso quando o cancelamento não é confirmado','integrado','05d18327','fix/ora-recarga-aviso-cancelamento','2026-11-30','Codex'),
 (124,'Quatro correções operacionais do lote 01','integrado','90f078e8','fix/ora-lote-a-30nov','2026-11-30','Codex'),
 (123,'chore(deps): correcoes-e-menores (7 updates)','fechado_sem_merge','8f882c8b','dependabot/npm_and_yarn/correcoes-e-menores-e428d11a58','2026-12-03','dependabot'),
 (122,'ORG-007: pausa reversível do 2FA','integrado','9461ab6a','org-007-pausa-reversivel-2fa','2026-12-03','Codex'),
 (121,'NFE55: Dados para emitir pela fila sem destinatário','integrado','8ac09bd3','bob/nfe55-fila-sem-cliente','2026-11-28','Bob'),
 (120,'PAY-014: pedidos pagos ativos na fila de retirada','integrado','60548a84','bob/pay014-fila-dia4','2026-12-02','Bob'),
 (119,'NF-e 55: conferência interna dos dados para emitir','integrado','b5ebac77','bob/nfe55-a-only','2026-11-28','Bob'),
 (118,'Teste: valores do Mercado Pago sem analisar UUIDs','integrado','97f424a7','bob/test-mercado-pago-relatorios','2026-12-02','Bob'),
 (117,'PDV móvel: atalho Ativar/Portar sem perder a venda','integrado','5977c48d','bob/atalho-ora-connect-pdv','2026-11-27','Bob'),
 (116,'NF-e 55: fluxo interno e cadastro na tela de venda','integrado','1e805120','feat/nfe-55-fluxo-interno','2026-12-03','Codex'),
 (115,'Recebíveis: reconhecer Mercado Pago na leitura do site','integrado','28a5d6b1','fix/recebiveis-mercado-pago','2026-11-27','Codex'),
 (114,'PDV: simplificar venda, caixa e estoque (lote B)','integrado','d4c2fdd3','pdv/balcao-simplificado','2026-11-27','Codex'),
 (113,'Ora Connect e Asaas: corrigir consulta e fluxos em homologação','integrado','6598f38b','fix/AUD-f-connect-e-asaas','2026-12-03','Claude'),
 (112,'PDV: maquininha, bandeira e juros do cartão manual','integrado','ed6d8b58','pdv/maquininhas-manuais','2026-11-27','Codex'),
 (111,'Financeiro: saldo em aberto nos repasses parciais','integrado','763ca0f9','bob/repasse-parcial','2026-11-26','Bob'),
 (110,'Estoque: entrada com IMEI 1 e IMEI 2','integrado','02a86e56','bob/entrada-imei-duplo','2026-11-26','Bob'),
]
SEM_PR = [
 ('fix/pdv-busca-celular-05dez', '71a211b9', 'POS (busca do PDV a 360 px) — piloto SC', os.path.expanduser('~/ci/pdv-busca-05dez')),
 ('fix/connect-nascimento-05dez', 'bcaa2b05', 'CONNECT (nascimento do titular CPF) — piloto SC', os.path.expanduser('~/ci/connect-nasc-05dez')),
 ('(local) junção do lote do piloto', '9746a1e', 'junção 71a211b+057c8d5 sobre 56a17da; 13 passos em curso às 10:02', os.path.expanduser('~/ci/lote-piloto-05dez')),
 ('fix/varredor-travas-01dez', '75395fa0', 'ronda/varredor com travas (2 commits fora da main)', G),
 ('feat/loja-v6-03dez', '7f78fd89', 'loja V6 (ONLINE-k) — conferir se já está na main', G),
 ('v6-fotos-fe2c719 (local)', 'fe2c719c', 'V6 com fotos (substituída pela ilustração própria 6650bb3)', G),
 ('composto-1740-sobre-8aec4d7 (local)', '0d21d07f', 'ensaio local "não enviar" do lote do banco (#113→#129→#133→#116)', G),
 ('cnpj-unidade-base (local)', '4252628b', 'ensaio local "não enviar" ONLINE-k sobre 0d21d07', G),
 ('feat/nfe55-b2-cadastro-fiscal (local)', 'a7d84a78', 'NF-e 55 B2 (3 commits locais de 28/11)', G),
 ('feat/J1-a-login-real (local)', '37c57140', 'wip J1-a prova #11 (1 commit local de 19/11)', G),
 ('feat/CONTAS-a-contas-bancarias (local)', '96566d37', 'wip CONTAS-a (1 commit local de 18/11)', G),
 ('origin/integ/* (6 branches de 03–04/12)', '-', 'junções do lote 3–4 (central, meta-google, picpay, marketplaces, whatsapp, devolução, ia)', G),
 ('origin/docs/* (14 branches)', '-', 'relatórios do Codex sem merge (PRs de documentação abertos)', G),
]

def classif(n, estado, na_main, so_docs, deps):
    if estado == 'integrado':
        return ('Já integrado' if na_main else 'Integrado por outro caminho (squash/rebase)'), 'Nenhuma; reteste com login pelo dono'
    if estado == 'fechado_sem_merge':
        return 'Obsoleto', 'Nenhuma (substituído pelo #145)'
    if deps:
        return 'Dependência', 'Revisar compatibilidade (Next 16/Node 22) antes; não juntar na frente do piloto'
    if so_docs:
        return 'Documentação', 'Fechar ou integrar só o índice; o conteúdo já foi lido em docs/alinhamento/LEITURA_*'
    if n == 140:
        return 'Substituído', 'Fechar: a V6 entrou pelo #141 (8aec4d7); conferir se sobrou algo de fbf64b4'
    if n == 138:
        return 'Necessita revisão', 'Prova só de teste (1 arquivo); integrar se o Codex/dono quiserem a prova versionada'
    return 'Necessita revisão', ''

rows = []
for n, tit, est, head, br, data, aut in PRS:
    full = git('rev-parse', '--verify', '-q', head + '^{commit}')
    if not full:
        rows.append([n, tit, est, aut, data, br, head, '', '', '', '', '', 'objeto não está no clone local', '', '', '', '', ''])
        continue
    na_main = subprocess.run(['git', 'merge-base', '--is-ancestor', full, MAIN], cwd=G).returncode == 0
    mb = git('merge-base', full, MAIN)
    arqs = (git('diff', '--name-only', mb, full) or '').splitlines()
    dif_main = [a for a in arqs if subprocess.run(['git', 'diff', '--quiet', full, MAIN, '--', a], cwd=G).returncode != 0]
    so_docs = all(a.startswith('docs/') or a.endswith('.md') for a in arqs) and arqs
    deps = all(a.endswith('package.json') or a.endswith('package-lock.json') for a in arqs) and arqs
    migs = [a for a in arqs if '/migrations/' in a]
    testes = [a for a in arqs if '.test.' in a or '.spec.' in a]
    reqs = sorted(set(re.findall(r'\b([A-Z]{2,7}-\d{3}[a-z]?)\b', tit)))
    cl, acao = classif(n, est, na_main, so_docs, deps)
    if est == 'integrado' and not na_main:
        cl = 'Já integrado (conteúdo)' if not dif_main else 'Parcialmente reaproveitado'
    publicado = 'sim (main = servida 56a17da)' if est == 'integrado' else 'não'
    rows.append([n, tit, est, aut, data, br, head, mb[:8] if mb else '', len(arqs), len(dif_main), ';'.join(migs), len(testes),
                 'sim' if na_main else 'não', ';'.join(reqs), publicado, cl, acao,
                 ';'.join(sorted({a.split('/')[0] + '/' + (a.split('/')[1] if '/' in a else '') for a in arqs}))[:200]])
for br, head, desc, cwd in SEM_PR:
    ok = head != '-' and git('rev-parse', '--verify', '-q', head + '^{commit}', cwd=cwd)
    na_main = ok and subprocess.run(['git', 'merge-base', '--is-ancestor', ok, MAIN], cwd=cwd).returncode == 0
    fora = git('rev-list', '--count', f'{MAIN}..{ok}', cwd=cwd) if ok else ''
    cl = 'Correção apta (aguarda PR e revisão)' if '05dez' in br else ('Bloqueado (ensaio local, não enviar)' if 'não enviar' in desc else 'Necessita revisão')
    if 'docs/*' in br: cl = 'Documentação'
    if 'integ/*' in br: cl = 'Já integrado (junção dos lotes 3–4)'
    if 'v6-fotos' in br: cl = 'Substituído'
    if 'loja-v6' in br: cl = 'Já integrado' if na_main else 'Necessita revisão'
    rows.append(['sem PR', desc, 'branch', '', '', br, head, '', '', '', '', '', 'sim' if na_main else 'não', '', 'não', cl,
                 f'commits fora da main: {fora}' if fora else '', ''])
with open(f'{OUT}/07_AUDITORIA_DE_PRS_E_BRANCHES.csv', 'w', newline='', encoding='utf-8') as fh:
    fh.write('# fonte: GitHub (list_pull_requests, 05/12/2026 ~10h), git local em ~/sistema-ora5g e clones ~/ci/*05dez; main = servida = 56a17da. Diffs completos: `git diff <base>..<head>` no clone (não copiados aqui; ver 17_EVIDENCIAS/diffs-prs-abertos/).\n')
    w = csv.writer(fh)
    w.writerow(['pr', 'titulo', 'estado', 'autor', 'data', 'branch', 'head', 'base_merge', 'arquivos_alterados', 'arquivos_ainda_diferentes_da_main', 'migrations', 'arquivos_de_teste',
                'head_ancestral_da_main', 'requisitos_no_titulo', 'publicado', 'classificacao', 'proxima_acao', 'areas'])
    w.writerows(rows)
import collections
print(collections.Counter(r[15] for r in rows))
for r in rows:
    if r[2] == 'integrado' and r[12] != 'sim': print('integrado fora da ancestralidade:', r[0], r[9])
