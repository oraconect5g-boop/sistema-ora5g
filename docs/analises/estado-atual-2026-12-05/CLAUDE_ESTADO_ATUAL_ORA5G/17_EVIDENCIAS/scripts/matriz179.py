#!/usr/bin/env python3
"""Matriz dos 179 e das 15 jornadas, só leitura. Fontes: backlog.json, status-requisitos.json e jornadas.json em 56a17da;
auditoria.json (04/12) e lotes-04dez.json (camada dos lotes 3-5); referências no código por grep do ID."""
import csv, json, os, re, collections

R = os.path.expanduser('~/homologacao/versoes/56a17da-e8652c6b364a')
OUT = os.path.expanduser('~/relatorios/CLAUDE_ESTADO_ATUAL_ORA5G')
SHA = '56a17da'
CAB = f'# fonte: backlog.json + docs/alinhamento/status-requisitos.json (atualizado_em 2026-12-04) + docs/aceite/jornadas.json em {SHA}; ~/relatorios/AUDITORIA-04DEZ/auditoria.json; ~/relatorios/RELATORIO-179-03DEZ/lotes-04dez.json; grep do ID no código de {SHA}. Gerado em 05/12/2026 por matriz179.py. Classificação = a do repositório (não alterada).'

backlog = json.load(open(f'{R}/backlog.json'))['items']
status = json.load(open(f'{R}/docs/alinhamento/status-requisitos.json'))['requisitos']
aud = {a['id']: a for a in json.load(open(os.path.expanduser('~/relatorios/AUDITORIA-04DEZ/auditoria.json')))}
lotes = json.load(open(os.path.expanduser('~/relatorios/RELATORIO-179-03DEZ/lotes-04dez.json')))
jor = json.load(open(f'{R}/docs/aceite/jornadas.json'))
exec_status = json.load(open(f'{R}/docs/alinhamento/execucao-integral-status.json'))

# código: arquivos que citam o ID (com ou sem ORA-)
fontes = {}
for base in ('apps', 'packages'):
    for d, _, fs in os.walk(f'{R}/{base}'):
        if 'node_modules' in d or '/.next' in d:
            continue
        for f in fs:
            if f.endswith(('.ts', '.tsx', '.sql')):
                p = os.path.relpath(f'{d}/{f}', R)
                fontes[p] = open(f'{R}/{p}', encoding='utf-8', errors='replace').read()
refs = collections.defaultdict(set)
re_id = re.compile(r'\b(?:ORA-)?([A-Z]{2,8})-(\d{3})\b')
ids = {i['id'] for i in backlog}
for p, t in fontes.items():
    for d, n in re_id.findall(t):
        k = f'ORA-{d}-{n}'
        if k in ids:
            refs[k].add(p)

# lotes → requisitos e jornadas (execucao-integral-status.json)
lote_reqs = collections.defaultdict(set); lote_info = {}
for lid, l in exec_status['aceites'].items():
    for r in l.get('requisitos') or []:
        lote_reqs[r if r.startswith('ORA-') else 'ORA-' + r].add(lid)
    lote_info[lid] = l
lote_jor = jor['lotes']
req_jor = collections.defaultdict(set)
for r, ls in lote_reqs.items():
    for l in ls:
        for j in lote_jor.get(l, []):
            req_jor[r].add(j)

def existe(p):
    return os.path.exists(f'{R}/{p.strip()}')

linhas = []
for it in backlog:
    i = it['id']; s = status.get(i, {}); a = aud.get(i.replace('ORA-', ''), aud.get(i, {}))
    l = lotes.get(i.replace('ORA-', ''), {})
    ev = [e.strip() for e in (s.get('evidencia') or '').split(';') if e.strip()]
    ev_ok = sum(1 for e in ev if existe(e.split(' ')[0].split('(')[0]))
    arquivos = sorted(refs.get(i, []))
    telas = sorted({re.sub(r'^apps/plataforma/src/app', '', os.path.dirname(p)) or '/' for p in arquivos if p.startswith('apps/plataforma/src/app/') and '.test.' not in p})
    testes = [p for p in arquivos if '.test.' in p or '.spec.' in p]
    migs = [os.path.basename(p) for p in arquivos if p.endswith('.sql')]
    worker = [p for p in arquivos if p.startswith('apps/worker') and '.test.' not in p]
    prs = sorted(set(re.findall(r'#(\d{2,3})\b', (s.get('nota') or '') + ' ' + (a.get('prova') or '') + ' ' + (l.get('prova') or ''))), key=int)
    noar = l.get('noar') or a.get('noar') or ''
    jornadas = sorted(req_jor.get(i, set()) | set(re.findall(r'J\d{2}', a.get('jornada', '') or '')))
    estado = s.get('status', 'nao_iniciado')
    g = l.get('g') or a.get('g') or ''
    lac = []
    if estado in ('testado', 'parcial') and not testes and not ev:
        lac.append('sem teste referenciado')
    if ev and ev_ok < len(ev):
        lac.append(f'{len(ev) - ev_ok} evidência(s) citada(s) não existe(m) no caminho')
    if estado != 'nao_iniciado' and not arquivos:
        lac.append('ID não citado no código (rastreio só pela nota)')
    if g in ('semprova', '') and estado in ('testado',):
        lac.append('testado sem prova no domínio')
    linhas.append([
        i, it['domain'], it['priority'], it['stage'], it['requirement'], it['acceptance'], estado,
        g, a.get('principal', l.get('principal', '')), ';'.join(jornadas),
        len(arquivos), ';'.join(telas[:8]), len(testes), ';'.join(testes[:6]), ';'.join(migs[:6]), ';'.join(worker[:4]),
        ';'.join('#' + p for p in prs), noar, f'{ev_ok}/{len(ev)}',
        ';'.join(f"{x}:{lote_info[x].get('resposta')}" for x in sorted(lote_reqs.get(i, [])) if lote_info[x].get('resposta')) or f"sem resposta ({len(lote_reqs.get(i, []))} lotes pedidos)",
        (l.get('falta') or a.get('falta') or '').replace('\n', ' ')[:400],
        (l.get('menor') or a.get('menor') or '').replace('\n', ' ')[:400],
        (a.get('resp') or l.get('resp') or '')[:200],
        '; '.join(lac),
        (s.get('nota') or '').replace('\n', ' ')[:700],
    ])

cols = ['id', 'dominio', 'prioridade', 'etapa', 'requisito', 'criterio_de_aceite', 'status_repositorio_56a17da', 'prova_no_dominio_04dez(g)', 'bloqueio_principal_04dez',
        'jornadas', 'arquivos_que_citam_o_id', 'telas', 'testes_que_citam', 'exemplos_de_testes', 'migrations_que_citam', 'worker', 'prs_citados', 'commit_no_ar_registrado',
        'evidencias_existentes/citadas', 'aceite_do_proprietario', 'falta', 'proxima_acao_minima', 'responsaveis', 'lacunas_detectadas_nesta_auditoria', 'nota_do_repositorio']
with open(f'{OUT}/08_MATRIZ_DOS_179_REQUISITOS.csv', 'w', newline='', encoding='utf-8') as fh:
    fh.write(CAB + '\n')
    w = csv.writer(fh); w.writerow(cols); w.writerows(linhas)

# resumo
c = collections.Counter(l[6] for l in linhas)
cg = collections.Counter(l[7] for l in linhas)
cp = collections.Counter(l[8] for l in linhas)
lac = collections.Counter(x.strip() for l in linhas for x in l[23].split(';') if x.strip())
sem_codigo = [l[0] for l in linhas if l[10] == 0]
print('status', c); print('prova', cg); print('bloqueio', cp); print('lacunas', lac); print('sem citação no código', len(sem_codigo))

# jornadas
jl = []
for jid, jv in jor['jornadas'].items():
    ls = [k for k, v in lote_jor.items() if jid in v]
    rq = sorted({r for l_ in ls for r in lote_reqs.get(l_, [])} | {l[0] for l in linhas if jid in l[9].split(';')})
    est = collections.Counter(status.get(r, {}).get('status', 'nao_iniciado') for r in rq)
    aceitos = [l_ for l_ in ls if str((lote_info.get(l_) or {}).get('resposta') or (lote_info.get(l_) or {}).get('aceite') or '').lower().startswith('aceit')]
    noar = sorted({(lote_info.get(l_) or {}).get('commit') or '' for l_ in ls} - {''})
    blq = collections.Counter(l[8] for l in linhas if l[0] in rq)
    jl.append([jid, jv['nome'], jv['caminho'], len(ls), ';'.join(ls), len(rq), est.get('testado', 0), est.get('parcial', 0), est.get('bloqueado', 0), est.get('nao_iniciado', 0), est.get('respeitado', 0),
               len(aceitos), ';'.join(f'{k}:{v}' for k, v in blq.most_common()), ';'.join(rq)])
with open(f'{OUT}/09_MATRIZ_DAS_15_JORNADAS.csv', 'w', newline='', encoding='utf-8') as fh:
    fh.write(CAB + '\n# aceitos = lotes da jornada com resposta "aceito" registrada em execucao-integral-status.json; o docs/aceite/JORNADAS.md de 56a17da mostra 1 aceito em 127 roteiros (J15)\n')
    w = csv.writer(fh)
    w.writerow(['jornada', 'nome', 'caminho', 'lotes', 'lista_de_lotes', 'requisitos', 'testados', 'parciais', 'bloqueados', 'nao_iniciados', 'respeitados', 'lotes_aceitos', 'bloqueio_principal_dos_requisitos(04/12)', 'requisitos_ids'])
    w.writerows(jl)
for r in jl:
    print(r[0], r[1], 'lotes', r[3], 'req', r[5], 'T/P/B/N', r[6], r[7], r[8], r[9], 'aceitos', r[11])
json.dump({'status': c, 'prova': cg, 'bloqueio': cp, 'lacunas': lac, 'sem_citacao_no_codigo': sem_codigo}, open(f'{OUT}/17_EVIDENCIAS/matriz179-resumo.json', 'w'), ensure_ascii=False, indent=1)
