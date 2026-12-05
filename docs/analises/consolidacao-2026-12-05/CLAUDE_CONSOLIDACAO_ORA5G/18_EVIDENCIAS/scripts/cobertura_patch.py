#!/usr/bin/env python3
"""Quanto das linhas acrescentadas por um patch já existe na main (mesmo arquivo). Só leitura.
Uso: python3 -I cobertura_patch.py <repo> <patch>..."""
import subprocess, sys
repo = sys.argv[1]
for p in sys.argv[2:]:
    arq, add, tem, falta = None, 0, 0, []
    cache = {}
    for l in open(p, encoding="utf-8", errors="replace"):
        if l.startswith("+++ b/"):
            arq = l[6:].strip()
            if arq not in cache:
                r = subprocess.run(["git", "-C", repo, "show", f"56a17da:{arq}"], capture_output=True, text=True)
                cache[arq] = r.stdout if r.returncode == 0 else None
        elif l.startswith("+") and not l.startswith("+++") and arq:
            s = l[1:].strip()
            if len(s) < 16:
                continue
            add += 1
            if cache[arq] and s in cache[arq]:
                tem += 1
            else:
                falta.append(f"{arq}: {s[:110]}")
    print(f"=== {p.split('/')[-1]}: {tem}/{add} linhas já na main ({100*tem//max(add,1)}%)")
    for f in falta[:6]:
        print("   falta:", f)
