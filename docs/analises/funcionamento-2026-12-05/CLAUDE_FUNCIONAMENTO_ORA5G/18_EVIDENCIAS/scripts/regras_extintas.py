"""Mensagens de recusa (raise exception '...') que já existiram em alguma definição de função e NÃO estão em nenhuma
definição vigente (a última de cada função). É a lista das regras que o banco deixou de aplicar, para triagem manual.
Uso: python3 -I regras_extintas.py <pasta_migrations> <saida.tsv>"""
import re,sys,os
pasta,saida=sys.argv[1],sys.argv[2]
RX=re.compile(r'create\s+(?:or\s+replace\s+)?function\s+([a-z_."]+)\s*\((.*?)\$(\w*)\$(.*?)\$\3\$',re.S|re.I)
MSG=re.compile(r"raise\s+exception\s+'((?:[^']|'')*)'",re.I)
hist={}
for f in sorted(os.listdir(pasta)):
    t=re.sub(r'--[^\n]*','',open(os.path.join(pasta,f)).read())
    for m in RX.finditer(t):
        hist.setdefault(m.group(1).replace('"','').split('.')[-1],[]).append((f,m.group(4)))
vig=set()
for n,ds in hist.items(): vig|={x.lower() for x in MSG.findall(ds[-1][1])}
chave=lambda s:re.sub(r'[^a-zà-ú ]','',s.lower())[:38]
vigc={chave(v) for v in vig}
out=open(saida,'w'); out.write('funcao\tmensagem_da_regra\tultima_migration_com_ela\tprimeira_migration_sem_ela\tmesma_frase_em_outra_funcao_vigente\n'); n=0;s=0
for nome,ds in sorted(hist.items()):
    atual={x.lower() for x in MSG.findall(ds[-1][1])}
    vistos=set()
    for i,(f,c) in enumerate(ds[:-1]):
        for msg in MSG.findall(c):
            m=msg.lower()
            if m in atual or m in vistos: continue
            vistos.add(m)
            ult=[g for g,cc in ds if m in {x.lower() for x in MSG.findall(cc)}][-1]
            prox=next((g for g,cc in ds if g>ult),'')
            parecida='sim (texto igual ou quase)' if (m in vig or chave(m) in vigc) else 'não'
            n+=1; s+= parecida=='não'
            out.write(f'{nome}\t{msg[:150]}\t{ult[:14]}\t{prox[:14]}\t{parecida}\n')
print('mensagens que saíram da função',n,'· sem frase igual em nenhuma função vigente',s)
