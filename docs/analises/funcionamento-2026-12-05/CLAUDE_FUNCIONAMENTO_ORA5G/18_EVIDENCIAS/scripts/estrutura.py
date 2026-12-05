"""Mapa do sistema a partir da main (56a17da): telas, rotas de API, funções do banco e workers, cruzado com o uso
real medido no banco (chamadas-por-funcao.txt). Uso: python3 -I estrutura.py <raiz_da_main> <pasta_de_saida>"""
import os,re,sys,csv,json
raiz,saida=sys.argv[1],sys.argv[2]
ev=os.path.join(saida,'18_EVIDENCIAS')
SRC=os.path.join(raiz,'apps/plataforma/src'); APP=os.path.join(SRC,'app'); WRK=os.path.join(raiz,'apps/worker/src')
MIG=os.path.join(raiz,'packages/banco/supabase/migrations')
CAB='# SHA 56a17da (main = versão servida) · ambiente: Ora Dev + Supabase ora5g-dev (só leitura) · data 05/12/2026 · fonte: '
uso={}
for tok in open(os.path.join(ev,'chamadas-por-funcao.txt')).read().split():
    p=tok.split(':')
    if len(p)==4 and p[1].isdigit(): uso[p[0]]=(int(p[1]),int(p[2]),int(p[3]))
RPC=re.compile(r'\brpc\(\s*["\']([a-z0-9_]+)["\']'); FROM=re.compile(r'\.from\(\s*["\']([a-z0-9_]+)["\']')
IMP=re.compile(r'(?:import|export)[^;]*?from\s*["\']([^"\']+)["\']|import\(\s*["\']([^"\']+)["\']\)')
def ler(p):
    try: return open(p,encoding='utf-8').read()
    except Exception: return ''
def resolver(base,alvo):
    if alvo.startswith('@/'): c=os.path.join(SRC,alvo[2:])
    elif alvo.startswith('.'): c=os.path.normpath(os.path.join(os.path.dirname(base),alvo))
    else: return None
    for s in ('','.ts','.tsx','/index.ts','/index.tsx'):
        if os.path.isfile(c+s): return c+s
    return None
cache={}
def fecho(arq,prof=2):
    if (arq,prof) in cache: return cache[(arq,prof)]
    vistos={arq}; fila=[(arq,0)]
    while fila:
        a,n=fila.pop()
        if n>=prof: continue
        for m in IMP.finditer(ler(a)):
            r=resolver(a,m.group(1) or m.group(2))
            if r and r not in vistos and '.test.' not in r: vistos.add(r); fila.append((r,n+1))
    cache[(arq,prof)]=vistos; return vistos
def rpcs_de(arqs):
    r=set(); t=set()
    for a in arqs:
        x=ler(a); r|=set(RPC.findall(x)); t|=set(FROM.findall(x))
    return r,t
# menu
menu={}
for m in re.finditer(r'(\w+):\s*\{[^{}]*?titulo:\s*"([^"]+)"[^{}]*?caminho:\s*"([^"]+)"[^{}]*?grupo:\s*"([^"]+)"',ler(os.path.join(SRC,'lib/acesso/menu.ts')),re.S):
    menu[m.group(3)]=(m.group(2),m.group(4))
# funções do banco: última definição, nº de definições
RX=re.compile(r'create\s+(?:or\s+replace\s+)?function\s+([a-z_."]+)\s*\(',re.I)
fdef={}
for f in sorted(os.listdir(MIG)):
    for m in RX.finditer(re.sub(r'--[^\n]*','',ler(os.path.join(MIG,f)))):
        nome=m.group(1).replace('"','')
        esq,_,n=nome.rpartition('.'); esq=esq or 'public'
        d=fdef.setdefault((esq,n),{'prim':f,'ult':f,'n':0}); d['ult']=f; d['n']+=1
# quem chama cada rpc
quem={}
def marca(r,onde): quem.setdefault(r,set()).add(onde)
telas=[]
for d,_,fs in os.walk(APP):
    rel=d[len(APP):] or '/'
    for f in fs:
        p=os.path.join(d,f)
        if f=='page.tsx':
            arqs=fecho(p); r,t=rpcs_de(arqs)
            # ações do diretório (formularios chamam acoes.ts mesmo sem import direto na page)
            for g in os.listdir(d):
                if g.endswith(('.ts','.tsx')) and '.test.' not in g: 
                    a2=fecho(os.path.join(d,g)); r2,t2=rpcs_de(a2); r|=r2; t|=t2
            for x in r: marca(x,'tela '+rel)
            testes=[g for g in os.listdir(d) if '.test.' in g]
            telas.append((rel,p[len(raiz)+1:],r,t,testes))
        elif f=='route.ts':
            arqs=fecho(p); r,t=rpcs_de(arqs)
            for x in r: marca(x,'api '+rel)
workers={}
for f in sorted(os.listdir(WRK)):
    if f.startswith('executar-') and f.endswith('.ts'):
        arqs=fecho(os.path.join(WRK,f),6)
        # as funções do banco de cada worker ficam em blocos "export function bancoX" do supabase.ts: só conta os blocos que ele importa
        sup=os.path.join(WRK,'supabase.ts'); txt=ler(sup); blocos=dict((m.group(1),m.group(2)) for m in re.finditer(r'export function (\w+)\((.*?)(?=\nexport |\Z)',txt,re.S))
        usados=set(re.findall(r'\b(banco\w+|clienteAdministrativo)\b',ler(os.path.join(WRK,f))))
        r,t=rpcs_de([a for a in arqs if a!=sup])
        for b in usados:
            r|=set(RPC.findall(blocos.get(b,''))); t|=set(FROM.findall(blocos.get(b,'')))
        hosts=set()
        for a in arqs:
            if os.path.dirname(a)!=WRK or a.endswith(f): hosts|=set(re.findall(r'https://([a-zA-Z0-9.-]+)',ler(a)))
        workers[f]=(r,t,{h for h in hosts if 'invalid' not in h and 'exemplo' not in h},len(arqs))
        for x in r: marca(x,'worker '+f)
COMUNS={'molde_da_sessao','tem_permissao','situacao_da_sessao','selecionar_unidade','pendencias_da_loja','unidade_atual','erros_do_servidor_situacao','rotinas_situacao','saude_do_banco'}  # da sessão e do menu: toda tela chama
# chamadas com o nome montado (rpc(cond ? "a" : "b"), listas de nomes): vale o nome entre aspas em qualquer arquivo que não seja teste nem o arquivo de tipos
QUOT=re.compile(r'["\']([a-z][a-z0-9_]{4,})["\']')
for base,rot in ((SRC,'site'),(WRK,'worker')):
    for d,_,fs in os.walk(base):
        for f in fs:
            if f.endswith(('.ts','.tsx')) and '.test.' not in f and f!='tipos-banco.ts':
                p2=os.path.join(d,f)
                for n in set(QUOT.findall(ler(p2))):
                    if ('public',n) in fdef and n not in quem: quem.setdefault(n,set()).add(f'{rot} (nome citado em {os.path.relpath(p2,base)})')
def soma(rs):
    rs=[x for x in rs if x not in COMUNS]
    c=sum(uso[x][0] for x in rs if x in uso); 
    return c, sum(1 for x in rs if x in uso), len(rs)
AREA=lambda rel: rel.strip('/').split('/')[0] or 'home'
with open(os.path.join(saida,'01_MAPA_DAS_TELAS.csv'),'w',newline='') as h:
    h.write(CAB+'apps/plataforma/src/app (page.tsx), lib/acesso/menu.ts, pg_stat_statements desde 07/11\n')
    w=csv.writer(h); w.writerow(['rota','area','arquivo','no_menu','grupo_do_menu','funcoes_proprias_da_tela','funcoes_ja_chamadas_no_banco','chamadas_no_banco_desde_0711','funcoes_nunca_chamadas','tabelas_lidas_direto','testes_na_pasta','funcao_mais_lenta_media_ms'])
    for rel,p,r,t,ts in sorted(telas):
        c,ja,tot=soma(r); nunca=sorted(x for x in r if x not in uso and x not in COMUNS)
        lent=max(((uso[x][1],x) for x in r if x in uso and x not in COMUNS),default=(0,''))
        mn=menu.get(rel,('',''))
        w.writerow([rel,AREA(rel),p,'sim' if rel in menu else 'não',mn[1],tot,ja,c,' '.join(nunca),' '.join(sorted(t)),len(ts),f'{lent[1]} {lent[0]}' if lent[1] else ''])
with open(os.path.join(saida,'02_MAPA_DAS_APIS.csv'),'w',newline='') as h:
    h.write(CAB+'apps/plataforma/src/app (route.ts)\n')
    w=csv.writer(h); w.writerow(['rota','arquivo','metodos','funcoes_do_banco_usadas','chamadas_no_banco_desde_0711','funcoes_nunca_chamadas','quem_chama_de_fora'])
    for d,_,fs in sorted(os.walk(APP)):
        if 'route.ts' in fs:
            p=os.path.join(d,'route.ts'); rel=d[len(APP):]; x=ler(p)
            met=sorted(set(re.findall(r'export\s+(?:async\s+)?(?:function|const)\s+(GET|POST|PUT|PATCH|DELETE|HEAD)',x)))
            r,t=rpcs_de(fecho(p)); c,ja,tot=soma(r)
            fora='parceiro (webhook)' if '/webhooks/' in rel or rel in ('/api/pagamentos/asaas','/api/pagamentos/picpay','/api/whatsapp/aviso') else ('feed público' if '/feed/' in rel else ('monitor' if rel.startswith('/saude') else 'tela do sistema'))
            w.writerow([rel,p[len(raiz)+1:],' '.join(met),tot,c,' '.join(sorted(x for x in r if x not in uso)),fora])
with open(os.path.join(saida,'03_MAPA_DAS_FUNCOES_DO_BANCO.csv'),'w',newline='') as h:
    h.write(CAB+'packages/banco/supabase/migrations (172), pg_stat_statements desde 07/11, chamadas .rpc() do site e do worker\n')
    w=csv.writer(h); w.writerow(['esquema','funcao','primeira_migration','ultima_migration','definicoes','chamada_por','chamadas_no_banco_desde_0711','media_ms','max_ms','situacao'])
    for (esq,n),d in sorted(fdef.items()):
        q=sorted(quem.get(n,[])); u=uso.get(n)
        if esq!='public': sit='interna (chamada por outras funções)'
        elif u and q: sit='em uso' if u[0]>=5 else 'usada poucas vezes (teste)'
        elif u and not q: sit='órfã: já foi chamada, hoje sem chamador'
        elif q: sit='ligada a tela/worker, nunca chamada no banco'
        else: sit='órfã: sem chamador no site nem no worker'
        w.writerow([esq,n,d['prim'][:14],d['ult'][:14],d['n'],' | '.join(q)[:300],u[0] if u else 0,u[1] if u else '',u[2] if u else '',sit])
json.dump({k:{'rpcs':sorted(v[0]),'tabelas':sorted(v[1]),'hosts':sorted(v[2]),'arquivos':v[3],'rpcs_ja_chamadas':sorted(x for x in v[0] if x in uso),'chamadas':sum(uso[x][0] for x in v[0] if x in uso)} for k,v in workers.items()},open(os.path.join(ev,'workers-estrutura.json'),'w'),ensure_ascii=False,indent=1)
pub=[k for k in fdef if k[0]=='public']
print('telas',len(telas),'no menu',sum(1 for t in telas if t[0] in menu),'funcoes',len(fdef),'public',len(pub),'public chamadas',sum(1 for k in pub if k[1] in uso),'rpcs chamadas pelo código',len(quem))
print('rpc no código sem função na main:',sorted(x for x in quem if ('public',x) not in fdef)[:20])
print('uso sem função:',sorted(x for x in uso if ('public',x) not in fdef))
for k,v in workers.items(): print(k,len(v[0]),'rpcs;',sum(1 for x in v[0] if x in uso),'já chamadas;',sorted(v[2])[:6])
