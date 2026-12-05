#!/usr/bin/env python3
"""Inventário técnico só de leitura da árvore 56a17da. Escreve CSVs e JSON no pacote."""
import csv, json, os, re, sys, collections

R = os.path.expanduser('~/homologacao/versoes/56a17da-e8652c6b364a')
OUT = os.path.expanduser('~/relatorios/CLAUDE_ESTADO_ATUAL_ORA5G')
SHA = '56a17da6453817e7dade376b572eb4908f19bac5'
CAB = f'# fonte: árvore {SHA[:7]} (main = versão servida em 05/12/2026), ambiente homologação ora5g.com.br + Supabase ora5g-dev; gerado por inventario.py em 05/12/2026'

backlog = json.load(open(f'{R}/backlog.json'))['items']
DOMINIOS = sorted({i['domain'] for i in backlog})
RE_REQ = re.compile(r'\b(?:ORA-)?(' + '|'.join(DOMINIOS) + r')-(\d{3})\b')
IDS = {i['id'] for i in backlog}

def reqs(txt):
    s = {f'ORA-{d}-{n}' for d, n in RE_REQ.findall(txt)}
    return sorted(s & IDS)

def ler(p):
    try:
        return open(p, encoding='utf-8', errors='replace').read()
    except Exception:
        return ''

# ---------------- migrations ----------------
MIG = f'{R}/packages/banco/supabase/migrations'
migs = sorted(os.listdir(MIG))
tabelas, funcoes, triggers, politicas, rls, grants, crons = {}, {}, [], [], set(), collections.defaultdict(set), []
re_tab = re.compile(r'create\s+table\s+(?:if\s+not\s+exists\s+)?(?:(\w+)\.)?"?(\w+)"?\s*\(', re.I)
re_fn = re.compile(r'create\s+(?:or\s+replace\s+)?function\s+(?:(\w+)\.)?"?(\w+)"?\s*\(', re.I)
re_trg = re.compile(r'create\s+(?:or\s+replace\s+)?(?:constraint\s+)?trigger\s+"?(\w+)"?\s+(.*?)\s+on\s+(?:(\w+)\.)?"?(\w+)"?(.*?)execute\s+(?:function|procedure)\s+(?:(\w+)\.)?(\w+)', re.I | re.S)
re_pol = re.compile(r'create\s+policy\s+"?([^"\n]+?)"?\s+on\s+(?:(\w+)\.)?"?(\w+)"?\s*(?:as\s+\w+\s+)?(?:for\s+(\w+))?\s*(?:to\s+([\w, ]+?))?\s*(?:using|with|;)', re.I)
re_rls = re.compile(r'alter\s+table\s+(?:only\s+)?(?:(\w+)\.)?"?(\w+)"?\s+enable\s+row\s+level\s+security', re.I)
re_grant = re.compile(r'grant\s+execute\s+on\s+function\s+(?:(\w+)\.)?(\w+)\s*\([^;]*?\)\s+to\s+([\w, ]+)', re.I)
re_revoke = re.compile(r'revoke\s+(?:all|execute)[^;]*?on\s+function\s+(?:(\w+)\.)?(\w+)\s*\([^;]*?\)\s+from\s+([\w, ]+)', re.I)
re_cron = re.compile(r"cron\.schedule\(\s*'([^']+)'\s*,\s*'([^']+)'", re.I)
re_escreve = re.compile(r'\b(?:insert\s+into|update|delete\s+from)\s+(?:(public|privado)\.)?"?([a-z_][a-z0-9_]*)"?', re.I)
re_le = re.compile(r'\b(?:from|join)\s+(?:(public|privado)\.)?"?([a-z_][a-z0-9_]*)"?', re.I)

for m in migs:
    t = ler(f'{MIG}/{m}')
    low = t
    for s, n in re_tab.findall(low):
        tabelas.setdefault((s or 'public').lower() + '.' + n.lower(), {'criada_em': m, 'alterada_em': set()})
    for mm in re.finditer(r'alter\s+table\s+(?:only\s+)?(?:if\s+exists\s+)?(?:(\w+)\.)?"?(\w+)"?', low, re.I):
        k = (mm.group(1) or 'public').lower() + '.' + mm.group(2).lower()
        if k in tabelas:
            tabelas[k]['alterada_em'].add(m)
    fns = list(re_fn.finditer(low))
    for i, f in enumerate(fns):
        fim = fns[i + 1].start() if i + 1 < len(fns) else len(low)
        corpo = low[f.start():fim]
        # o corpo vai até o fim do delimitador $$
        md = re.search(r'\$(\w*)\$(.*?)\$\1\$', corpo, re.S)
        texto = md.group(2) if md else corpo[:4000]
        cab = corpo[: (md.start() if md else 400)] + (corpo[md.end(): md.end() + 400] if md else '')
        nome = f.group(2).lower(); esq = (f.group(1) or 'public').lower()
        escreve = sorted({(a or 'public').lower() + '.' + b.lower() for a, b in re_escreve.findall(texto) if b.lower() not in ('set', 'of', 'returning')})
        le = sorted({(a or 'public').lower() + '.' + b.lower() for a, b in re_le.findall(texto)})
        k = esq + '.' + nome
        ant = funcoes.get(k)
        funcoes[k] = {
            'criada_em': ant['criada_em'] if ant else m, 'ultima_definicao': m,
            'security_definer': bool(re.search(r'security\s+definer', cab, re.I)),
            'volatilidade': ('stable' if re.search(r'\bstable\b', cab, re.I) else 'immutable' if re.search(r'\bimmutable\b', cab, re.I) else 'volatile'),
            'trigger': bool(re.search(r'returns\s+trigger', cab, re.I)),
            'escreve': escreve, 'le': le,
            'checa_permissao': bool(re.search(r'tem_permissao|exigir_permissao|pode_\w+\(|permissao', texto, re.I)),
            'idempotencia': bool(re.search(r'chave|idempot', texto, re.I)),
            'reqs': reqs(corpo),
        }
    for g in re_grant.finditer(low):
        for r_ in g.group(3).replace(' ', '').split(','):
            grants[(g.group(1) or 'public').lower() + '.' + g.group(2).lower()].add(r_.lower())
    for g in re_revoke.finditer(low):
        for r_ in g.group(3).replace(' ', '').split(','):
            grants[(g.group(1) or 'public').lower() + '.' + g.group(2).lower()].discard(r_.lower())
    for tr in re_trg.finditer(low):
        triggers.append({'nome': tr.group(1), 'tabela': (tr.group(3) or 'public') + '.' + tr.group(4), 'funcao': (tr.group(6) or 'public') + '.' + tr.group(7), 'migration': m})
    for p in re_pol.finditer(low):
        politicas.append({'nome': p.group(1).strip(), 'tabela': (p.group(2) or 'public') + '.' + p.group(3), 'cmd': (p.group(4) or 'all'), 'papeis': (p.group(5) or '').strip(), 'migration': m})
    for s, n in re_rls.findall(low):
        rls.add((s or 'public').lower() + '.' + n.lower())
    for c in re_cron.findall(low):
        crons.append({'nome': c[0], 'agenda': c[1], 'migration': m})

# ---------------- código ----------------
fontes = []
for base in ('apps/plataforma/src', 'apps/worker/src', 'packages/dominio/src', 'packages/banco/src', 'packages/config/src', 'packages/config/scripts', 'apps/plataforma/e2e', 'scripts', 'deploy'):
    for d, _, fs in os.walk(f'{R}/{base}'):
        if 'node_modules' in d:
            continue
        for f in fs:
            if f.endswith(('.ts', '.tsx', '.mjs', '.sh', '.js')):
                fontes.append(os.path.relpath(f'{d}/{f}', R))
fontes.sort()
re_rpc = re.compile(r'\.rpc\(\s*["\'`](\w+)["\'`]')
re_from = re.compile(r'\.from\(\s*["\'`](\w+)["\'`]\s*\)')
re_schema = re.compile(r'\.schema\(\s*["\'`](\w+)["\'`]\s*\)')
chamadores = collections.defaultdict(set); acesso_direto = collections.defaultdict(set)
codigo = {}
for f in fontes:
    t = ler(f'{R}/{f}'); codigo[f] = t
    for n in re_rpc.findall(t):
        chamadores[n.lower()].add(f)
    for n in re_from.findall(t):
        if n not in ('fotos', 'documentos', 'anexos') or 'storage' not in t:
            acesso_direto[n.lower()].add(f)

def modulo_de(f):
    p = f.split('/')
    if f.startswith('apps/plataforma/src/app/'):
        return 'demo' if p[4] == 'demo' else ('api/' + p[5] if p[4] == 'api' and len(p) > 6 else p[4].replace('.tsx', '').replace('.ts', ''))
    if f.startswith('apps/plataforma/src/lib/') or f.startswith('apps/plataforma/src/integracoes/'):
        return p[4].replace('.ts', '') if len(p) > 5 else 'lib'
    if f.startswith('apps/plataforma/src/componentes/'):
        return 'componentes' + ('/' + p[4] if len(p) > 5 else '')
    if f.startswith('apps/worker/src/'):
        return 'worker/' + (p[3].replace('.ts', '') if len(p) > 3 else '')
    if f.startswith('packages/'):
        return p[1]
    return p[0]

def rota(f):
    r = '/' + '/'.join(f.split('/')[4:-1])
    return r if r != '/' else '/'

def eh_teste(f):
    return '.test.' in f or '.spec.' in f or f.startswith('apps/plataforma/e2e')

def situacao(f, t):
    if '/demo' in f or 'src/demo/' in f:
        return 'demonstracao'
    if eh_teste(f):
        return 'teste'
    if re.search(r'DESLIGAD|desligad|_HABILITAD|habilitad[ao]\s*[=!]==?\s*false|ORA_DEMO_DESLIGADA', t) and ('worker' in f or 'integracoes' in f or 'pagamentos' in f):
        return 'operacional_com_chave_de_ligar'
    return 'operacional'

linhas = []
def add(tipo, nome, local, modulo, finalidade, deps, rq, sit, evid):
    linhas.append([tipo, nome, local, modulo, finalidade, deps, ';'.join(rq), sit, evid])

def primeira_linha_comentario(t):
    m = re.search(r'^\s*(?://|\*|/\*\*?)\s*(.{12,180})$', t, re.M)
    return m.group(1).strip().replace('"', "'") if m else ''

testes_por_dir = collections.Counter(os.path.dirname(f) for f in fontes if eh_teste(f))
for f in fontes:
    t = codigo[f]
    rpcs = sorted(set(n.lower() for n in re_rpc.findall(t)))
    tabs = sorted(set(n.lower() for n in re_from.findall(t)))
    deps = ' '.join(['rpc:' + x for x in rpcs[:25]] + ['tabela:' + x for x in tabs[:10]])
    rq = reqs(t)
    mod = modulo_de(f)
    sit = situacao(f, t)
    ev = f'{f}@{SHA[:7]}' + (f'; testes no diretório: {testes_por_dir[os.path.dirname(f)]}' if testes_por_dir[os.path.dirname(f)] and not eh_teste(f) else '')
    base = os.path.basename(f)
    if f.startswith('apps/plataforma/src/app/') and base == 'page.tsx':
        add('pagina', rota(f), f, mod, primeira_linha_comentario(t), deps, rq, sit, ev)
    elif base == 'route.ts' and '/app/' in f:
        mets = ','.join(re.findall(r'export\s+(?:async\s+)?function\s+(GET|POST|PUT|PATCH|DELETE)', t)) or ','.join(re.findall(r'export\s+const\s+(GET|POST)', t))
        add('rota_http', f'{mets} {rota(f)}', f, mod, primeira_linha_comentario(t), deps, rq, sit, ev)
    elif re.search(r'^\s*["\']use server["\']', t, re.M):
        exps = re.findall(r'export\s+async\s+function\s+(\w+)', t)
        add('server_actions', ','.join(exps) or base, f, mod, primeira_linha_comentario(t), deps, rq, sit, ev)
    elif base == 'layout.tsx':
        add('layout', rota(f), f, mod, primeira_linha_comentario(t), deps, rq, sit, ev)
    elif eh_teste(f):
        n = len(re.findall(r'\b(?:it|test)\s*\(', t))
        add('teste', base, f, mod, f'{n} casos', deps, rq, 'teste', f)
    elif f.startswith('deploy/'):
        add('script_publicacao', base, f, 'deploy', primeira_linha_comentario(t), '', rq, 'operacional', ev)
    elif f.startswith('scripts/') or 'config/scripts' in f:
        add('script', base, f, 'scripts', primeira_linha_comentario(t), deps, rq, 'operacional', ev)
    elif f.startswith('apps/worker/src/executar-'):
        add('worker', base.replace('.ts', ''), f, mod, primeira_linha_comentario(t), deps, rq, sit, ev)
    elif f.startswith('apps/worker/src/'):
        add('worker_modulo', base, f, mod, primeira_linha_comentario(t), deps, rq, sit, ev)
    elif f.endswith('.tsx'):
        add('componente', base.replace('.tsx', ''), f, mod, primeira_linha_comentario(t), deps, rq, sit, ev)
    elif '/integracoes/' in f:
        add('adaptador_externo', base, f, mod, primeira_linha_comentario(t), deps, rq, sit, ev)
    elif f.startswith('packages/dominio'):
        add('funcao_de_dominio', base, f, 'dominio', primeira_linha_comentario(t), deps, rq, sit, ev)
    else:
        add('modulo_ts', base, f, mod, primeira_linha_comentario(t), deps, rq, sit, ev)

def mod_tabela(n):
    n = n.split('.')[-1]
    for pre, m in (('connect', 'connect'), ('caixa', 'caixa'), ('venda', 'vendas'), ('loja_', 'loja_online'), ('estoque', 'estoque'), ('inventario', 'estoque'), ('transferencia', 'transferencias'),
                   ('notas', 'fiscal'), ('fiscal', 'fiscal'), ('os_', 'assistencia'), ('ordens', 'assistencia'), ('bonus', 'metas'), ('metas', 'metas'), ('whatsapp', 'whatsapp'), ('marketplace', 'marketplaces'),
                   ('anuncio', 'anuncios'), ('ia_', 'ia'), ('cliente', 'clientes'), ('oportunidade', 'crm'), ('atividade', 'crm'), ('conta', 'financeiro'), ('extrato', 'financeiro'), ('maquininha', 'pagamentos'),
                   ('picpay', 'pagamentos'), ('pagamento', 'pagamentos'), ('assinatura', 'pagamentos'), ('estorno', 'pagamentos'), ('repasse', 'financeiro'), ('cobranca', 'financeiro'), ('prazos', 'financeiro'),
                   ('produto', 'catalogo'), ('variante', 'catalogo'), ('preco', 'catalogo'), ('foto', 'catalogo'), ('categoria', 'catalogo'), ('marca', 'catalogo'), ('custo', 'catalogo'), ('importac', 'catalogo'),
                   ('fornecedor', 'compras'), ('pedido', 'compras'), ('entrada', 'estoque'), ('itens_serial', 'estoque'), ('unidade', 'org'), ('empresa', 'org'), ('organiza', 'org'), ('regio', 'org'),
                   ('vinculo', 'acesso'), ('pape', 'acesso'), ('permiss', 'acesso'), ('perfis', 'acesso'), ('convite', 'acesso'), ('contexto', 'acesso'), ('auditoria', 'auditoria'), ('aprovac', 'vendas'),
                   ('terminais', 'pagamentos'), ('vales', 'vendas'), ('avisos', 'avisos'), ('rotina', 'rotinas'), ('erros', 'saude'), ('integracoes', 'integracoes'), ('segredo', 'integracoes')):
        if n.startswith(pre):
            return m
    return 'outros'

escritoras = collections.defaultdict(set); leitoras = collections.defaultdict(set)
for k, v in funcoes.items():
    for t_ in v['escreve']:
        if t_ in tabelas: escritoras[t_].add(k)
    for t_ in v['le']:
        if t_ in tabelas: leitoras[t_].add(k)
for k, v in sorted(tabelas.items()):
    pols = [p for p in politicas if p['tabela'].lower() == k]
    add('tabela', k, f"packages/banco/supabase/migrations/{v['criada_em']}", mod_tabela(k),
        f"RLS={'sim' if k in rls else 'nao'}; políticas no repo={len(pols)}; alterada em {len(v['alterada_em'])} migrations",
        f"escrita por {len(escritoras[k])} funções; lida por {len(leitoras[k])}; acesso direto no código: {','.join(sorted(acesso_direto.get(k.split('.')[-1], [])))[:300]}",
        [], 'operacional', v['criada_em'])
for k, v in sorted(funcoes.items()):
    cs = sorted(chamadores.get(k.split('.')[-1], []))
    sit = 'trigger' if v['trigger'] else ('chamada_pelo_codigo' if cs else 'sem_chamador_no_codigo_ts')
    add('funcao_sql', k, f"packages/banco/supabase/migrations/{v['ultima_definicao']}", mod_tabela(k.split('.')[-1].split('_')[0] + '_'),
        f"definer={v['security_definer']}; {v['volatilidade']}; grants={','.join(sorted(grants.get(k, []))) or '-'}; checa_permissao={v['checa_permissao']}; idempotencia={v['idempotencia']}",
        f"escreve:{','.join(v['escreve'])[:250]} | chamadores:{','.join(cs)[:300]}", v['reqs'], sit, f"criada {v['criada_em']}; última {v['ultima_definicao']}")
for tr in triggers:
    add('trigger', tr['nome'], f"packages/banco/supabase/migrations/{tr['migration']}", mod_tabela(tr['tabela'].split('.')[-1]), f"em {tr['tabela']}", f"funcao:{tr['funcao']}", [], 'operacional', tr['migration'])
for p in politicas:
    add('politica_rls', p['nome'], f"packages/banco/supabase/migrations/{p['migration']}", mod_tabela(p['tabela'].split('.')[-1]), f"{p['cmd']} em {p['tabela']} para {p['papeis'] or 'public'}", '', [], 'operacional', p['migration'])
for c in crons:
    add('job_pg_cron', c['nome'], f"packages/banco/supabase/migrations/{c['migration']}", 'rotinas', f"agenda {c['agenda']}", '', [], 'operacional', c['migration'])
for m in migs:
    add('migration', m, f'packages/banco/supabase/migrations/{m}', 'banco', '', '', reqs(ler(f'{MIG}/{m}')), 'aplicada_no_ora5g-dev', 'schema_migrations 172=172 (05/12)')

with open(f'{OUT}/02_INVENTARIO_TECNICO.csv', 'w', newline='', encoding='utf-8') as fh:
    fh.write(CAB + '\n')
    w = csv.writer(fh)
    w.writerow(['tipo', 'nome', 'local', 'modulo', 'finalidade_ou_detalhe', 'dependencias', 'requisitos', 'situacao', 'evidencia'])
    w.writerows(linhas)

# ---------------- mapa de APIs/RPC/workers ----------------
mapa = []
todas_rpcs = set(chamadores) | {k.split('.')[-1] for k in funcoes if not funcoes[k]['trigger']}
for n in sorted(todas_rpcs):
    k = next((x for x in (f'public.{n}', f'privado.{n}') if x in funcoes), None)
    v = funcoes.get(k, {})
    cs = sorted(chamadores.get(n, []))
    camadas = sorted({('worker' if c.startswith('apps/worker') else 'teste' if eh_teste(c) else 'server_action' if re.search(r'^\s*["\']use server["\']', codigo[c], re.M) else 'rota_http' if c.endswith('route.ts') else 'pagina' if c.endswith('page.tsx') else 'lib') for c in cs})
    mapa.append(['rpc', n, k or 'NAO_DEFINIDA_NAS_MIGRATIONS', ';'.join(camadas), ';'.join(c for c in cs if not eh_teste(c))[:600], len([c for c in cs if eh_teste(c)]),
                 v.get('security_definer', ''), ','.join(sorted(grants.get(k, []))) if k else '', ','.join(v.get('escreve', []))[:300], v.get('volatilidade', ''), v.get('checa_permissao', ''), v.get('idempotencia', ''), ';'.join(v.get('reqs', []))])
for f in fontes:
    if f.endswith('route.ts') and '/app/' in f:
        t = codigo[f]
        mets = ','.join(re.findall(r'export\s+(?:async\s+)?function\s+(GET|POST|PUT|PATCH|DELETE)', t))
        mapa.append(['rota_http', f'{mets} {rota(f)}', f, 'rota_http', ','.join(sorted(set(re_rpc.findall(t)))), '', '', '', '', '', bool(re.search(r'assinatura|token|segredo|hmac|timingSafe', t, re.I)), '', ';'.join(reqs(t))])
    if f.startswith('apps/worker/src/executar-'):
        t = codigo[f]
        sub = set()
        for imp in re.findall(r'from\s+["\']\./([\w/-]+)["\']', t):
            for cand in (f'apps/worker/src/{imp}.ts', f'apps/worker/src/{imp}/index.ts'):
                if cand in codigo: sub |= set(re_rpc.findall(codigo[cand]))
            d = f'apps/worker/src/{imp.split("/")[0]}'
            for c in codigo:
                if c.startswith(d + '/') and not eh_teste(c): sub |= set(re_rpc.findall(codigo[c]))
        mapa.append(['worker', os.path.basename(f), f, 'worker', ','.join(sorted(set(re_rpc.findall(t)) | sub))[:800], '', '', '', '', '', '', '', ';'.join(reqs(t))])
for f in sorted(os.listdir(f'{R}/deploy/homologacao')):
    if f.startswith('worker-'):
        t = ler(f'{R}/deploy/homologacao/{f}')
        mapa.append(['worker_script', f, f'deploy/homologacao/{f}', 'cron do servidor', re.sub(r'\s+', ' ', ' '.join(re.findall(r'executar-\w+\.ts[^\n]*', t)))[:300], '', '', '', '', '', '', '', ''])
cat = ler(f'{R}/apps/plataforma/src/integracoes/nogle/catalogo.ts')
for m_ in re.finditer(r'"grupo":\s*"([^"]+)",\s*"nome":\s*"([^"]+)",\s*"metodo":\s*"(\w+)",\s*"caminho":\s*"([^"]+)".*?"aba":\s*"(\w+)",\s*"quem":\s*"(\w+)",\s*"efeito":\s*"(\w+)"', cat, re.S):
    mapa.append(['nogle_endpoint', f'{m_.group(3)} {m_.group(4)}', 'apps/plataforma/src/integracoes/nogle/catalogo.ts', f'{m_.group(1)} / {m_.group(2)}', f'aba={m_.group(5)} quem={m_.group(6)}', '', '', '', m_.group(7), '', '', '', ''])
with open(f'{OUT}/04_MAPA_DE_APIS_RPC_WORKERS.csv', 'w', newline='', encoding='utf-8') as fh:
    fh.write(CAB + '\n')
    w = csv.writer(fh)
    w.writerow(['tipo', 'nome', 'definicao_ou_local', 'camadas_chamadoras', 'chamadores_ou_rpcs', 'testes_que_chamam', 'security_definer', 'grants', 'escreve_ou_efeito', 'volatilidade', 'checa_permissao_ou_assinatura', 'usa_chave_idempotencia', 'requisitos'])
    w.writerows(mapa)

# ---------------- dependências cruzadas (módulo x módulo pelas funções) ----------------
dep = collections.Counter()
exemplos = collections.defaultdict(set)
for k, v in funcoes.items():
    if v['trigger']:
        continue
    origem = None
    cs = [c for c in chamadores.get(k.split('.')[-1], []) if not eh_teste(c)]
    if cs:
        origem = modulo_de(cs[0])
    if not origem:
        continue
    for t_ in v['escreve']:
        if t_ in tabelas:
            dm = mod_tabela(t_)
            if dm != 'auditoria':
                dep[(origem, dm, 'escreve')] += 1; exemplos[(origem, dm, 'escreve')].add(k.split('.')[-1])
    for t_ in v['le']:
        if t_ in tabelas:
            dm = mod_tabela(t_)
            dep[(origem, dm, 'le')] += 1; exemplos[(origem, dm, 'le')].add(k.split('.')[-1])
for tr in triggers:
    o = mod_tabela(tr['tabela'].split('.')[-1]); fk = tr['funcao'].lower()
    for t_ in funcoes.get(fk, {}).get('escreve', []):
        if t_ in tabelas and mod_tabela(t_) != o:
            dep[(o + ' (trigger)', mod_tabela(t_), 'escreve')] += 1; exemplos[(o + ' (trigger)', mod_tabela(t_), 'escreve')].add(tr['nome'])
with open(f'{OUT}/06_MATRIZ_DE_DEPENDENCIAS_CRUZADAS.csv', 'w', newline='', encoding='utf-8') as fh:
    fh.write(CAB + '\n# leitura: o módulo da tela/worker que chama a função (origem) depende das tabelas do módulo destino; contagem = pares função×tabela\n')
    w = csv.writer(fh)
    w.writerow(['modulo_origem', 'modulo_destino', 'tipo', 'pares_funcao_tabela', 'cruza_modulo', 'exemplos_de_funcoes'])
    for (o, d, tp), n in sorted(dep.items(), key=lambda x: (-x[1])):
        w.writerow([o, d, tp, n, 'sim' if o.split(' ')[0] != d else 'nao', ','.join(sorted(exemplos[(o, d, tp)])[:12])])

resumo = {
    'sha': SHA, 'migrations': len(migs), 'tabelas_nas_migrations': len(tabelas), 'funcoes_nas_migrations': len(funcoes),
    'funcoes_trigger': sum(1 for v in funcoes.values() if v['trigger']), 'triggers': len(triggers), 'politicas': len(politicas), 'crons': len(crons),
    'rpcs_chamadas_no_codigo': len(chamadores), 'rpcs_chamadas_sem_definicao': sorted(n for n in chamadores if f'public.{n}' not in funcoes and f'privado.{n}' not in funcoes),
    'funcoes_sem_chamador': sorted(k for k, v in funcoes.items() if not v['trigger'] and not chamadores.get(k.split('.')[-1])),
    'contagem_tipos': collections.Counter(l[0] for l in linhas), 'arquivos_fonte': len(fontes),
    'paginas_demo': sum(1 for l in linhas if l[0] == 'pagina' and l[7] == 'demonstracao'),
    'tabelas_acesso_direto_no_codigo': {k: sorted(v) for k, v in acesso_direto.items()},
}
json.dump(resumo, open(f'{OUT}/17_EVIDENCIAS/inventario-resumo.json', 'w'), ensure_ascii=False, indent=1, default=list)
print(json.dumps({k: (v if not isinstance(v, (list, dict)) or len(v) < 40 else f'{len(v)} itens') for k, v in resumo.items()}, ensure_ascii=False, indent=1, default=list))
