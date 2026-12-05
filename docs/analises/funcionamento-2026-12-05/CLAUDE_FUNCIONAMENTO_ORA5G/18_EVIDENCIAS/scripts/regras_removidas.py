"""Para cada função SQL redefinida, compara cada definição com a anterior e lista as linhas de REGRA que saíram
(raise, if/when, exists, permissão, insert/update/delete, perform, status/estado) e não voltaram em outro lugar da
definição nova. Uso: python3 -I regras_removidas.py <pasta_migrations> <saida.tsv>"""
import re,sys,os
pasta,saida=sys.argv[1],sys.argv[2]
RX=re.compile(r'create\s+(?:or\s+replace\s+)?function\s+([a-z_."]+)\s*\((.*?)\$(\w*)\$(.*?)\$\3\$',re.S|re.I)
REGRA=re.compile(r'\b(raise|if|elsif|when|exists|tem_permissao|permissao|pode_|exige|insert\s+into|update\s|delete\s+from|perform|for\s+update|advisory|status|estado|situacao)\b',re.I)
defs={}
for f in sorted(os.listdir(pasta)):
    t=open(os.path.join(pasta,f)).read()
    t=re.sub(r'--[^\n]*','',t)
    for m in RX.finditer(t):
        nome=m.group(1).replace('"','').split('.')[-1]
        defs.setdefault(nome,[]).append((f,m.group(4)))
norm=lambda l:re.sub(r'\s+',' ',l.strip().lower()).rstrip(';')
out=open(saida,'w'); out.write('funcao\tdefinicao_anterior\tdefinicao_nova\tlinhas_de_regra_removidas\tamostra\n')
tot=0
for nome,ds in sorted(defs.items()):
    for (fa,ca),(fb,cb) in zip(ds,ds[1:]):
        nb={norm(l) for l in cb.splitlines()}
        corpo_b=norm(cb.replace('\n',' '))
        rem=[norm(l) for l in ca.splitlines() if REGRA.search(l) and norm(l) and norm(l) not in nb and norm(l) not in corpo_b]
        if rem:
            tot+=1
            out.write(f'{nome}\t{fa}\t{fb}\t{len(rem)}\t{" || ".join(r[:110] for r in rem[:6])}\n')
print('funcoes',len(defs),'redefinidas',sum(len(d)>1 for d in defs.values()),'transicoes_com_regra_removida',tot)
