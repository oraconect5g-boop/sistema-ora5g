#!/usr/bin/env python3
"""Compara cada ref (branch remota, PR, branch local) com a main, só leitura.

Uso: python3 -I versoes.py <repo_espelho> <repo_operacional> <saida.csv>
Para cada SHA distinto: commits fora da main, equivalência de patch (git cherry),
arquivos com conteúdo exclusivo, conflito previsto (git merge-tree, sem tocar em nada),
migrations exclusivas e árvore (para agrupar versões com o mesmo código).
"""
import csv, subprocess, sys

ESP, OPE, SAIDA = sys.argv[1:4]
MAIN = "56a17da6453817e7dade376b572eb4908f19bac5"
MIG = "packages/banco/supabase/migrations/"


def git(repo, *a, ok=(0,)):
    p = subprocess.run(["git", "-C", repo, *a], capture_output=True, text=True)
    if p.returncode not in ok:
        return None
    return p.stdout


def refs(repo, pattern, origem):
    out = git(repo, "for-each-ref", pattern, "--format=%(objectname) %(refname)") or ""
    for l in out.splitlines():
        sha, ref = l.split(" ", 1)
        yield sha, ref, origem


todas = list(refs(ESP, "refs/heads", "github_branch")) + list(refs(ESP, "refs/pull", "github_pr"))
todas = [r for r in todas if not r[1].endswith("/merge")]
todas += list(refs(OPE, "refs/heads", "local_branch"))

por_sha = {}
for sha, ref, origem in todas:
    por_sha.setdefault(sha, []).append((origem, ref))

campos = ["sha", "refs", "origens", "data", "assunto", "arvore", "ancestral_da_main", "merge_base",
          "commits_fora", "patches_unicos", "patches_equivalentes", "arquivos_exclusivos",
          "arquivos_exclusivos_codigo", "migrations_exclusivas", "conflito_merge_tree", "arquivos_em_conflito",
          "classe"]
linhas = []
for sha, rs in por_sha.items():
    repo = OPE if all(o == "local_branch" for o, _ in rs) else ESP
    if git(repo, "cat-file", "-e", sha) is None:
        repo = OPE if repo == ESP else ESP
    info = (git(repo, "log", "-1", "--format=%ad%x1f%s%x1f%T", "--date=format:%Y-%m-%d %H:%M", sha) or "\x1f\x1f").strip().split("\x1f")
    anc = git(repo, "merge-base", "--is-ancestor", sha, MAIN, ok=(0, 1))
    ancestral = subprocess.run(["git", "-C", repo, "merge-base", "--is-ancestor", sha, MAIN]).returncode == 0
    mb = (git(repo, "merge-base", MAIN, sha) or "").strip()
    row = dict(sha=sha, refs=" ".join(r for _, r in rs), origens=" ".join(sorted({o for o, _ in rs})),
               data=info[0], assunto=info[1][:140], arvore=info[2][:12], ancestral_da_main=ancestral,
               merge_base=mb[:12])
    if ancestral:
        row.update(commits_fora=0, patches_unicos=0, patches_equivalentes=0, arquivos_exclusivos="",
                   arquivos_exclusivos_codigo=0, migrations_exclusivas="", conflito_merge_tree="", arquivos_em_conflito="",
                   classe="Já incorporada (ancestral da main)")
        linhas.append(row)
        continue
    fora = int((git(repo, "rev-list", "--count", "--no-merges", f"{MAIN}..{sha}") or "0").strip())
    cherry = (git(repo, "cherry", MAIN, sha) or "").splitlines()
    unicos = [l[2:] for l in cherry if l.startswith("+")]
    equiv = sum(1 for l in cherry if l.startswith("-"))
    # arquivos que o ramo mudou desde a base e que hoje diferem da main
    mudados = set((git(repo, "diff", "--name-only", mb, sha) or "").split())
    diferem = set((git(repo, "diff", "--name-only", MAIN, sha) or "").split())
    exclusivos = sorted(mudados & diferem)
    # arquivo apagado no ramo mas presente na main também conta; arquivo só da main não
    codigo = [f for f in exclusivos if not f.startswith("docs/") and not f.endswith(".md")]
    mig_main = set((git(repo, "ls-tree", "--name-only", MAIN, MIG) or "").split())
    mig_ramo = set((git(repo, "ls-tree", "--name-only", sha, MIG) or "").split())
    mig_exc = sorted(m.rsplit("/", 1)[-1] for m in mig_ramo - mig_main)
    mt = subprocess.run(["git", "-C", repo, "merge-tree", "--write-tree", "--name-only", "--no-messages", MAIN, sha],
                        capture_output=True, text=True)
    conflito = mt.returncode == 1
    conf_arqs = mt.stdout.splitlines()[1:] if conflito else []
    if not exclusivos:
        classe = "Já incorporada (conteúdo igual ao da main)" if fora else "Já incorporada"
    elif not codigo:
        classe = "Documentação exclusiva"
    elif conflito:
        classe = "Código exclusivo com conflito"
    else:
        classe = "Código exclusivo sem conflito textual"
    row.update(commits_fora=fora, patches_unicos=len(unicos), patches_equivalentes=equiv,
               arquivos_exclusivos=" ".join(exclusivos[:60]) + (" …" if len(exclusivos) > 60 else ""),
               arquivos_exclusivos_codigo=len(codigo), migrations_exclusivas=" ".join(mig_exc),
               conflito_merge_tree=conflito, arquivos_em_conflito=" ".join(conf_arqs[:30]), classe=classe)
    linhas.append(row)

with open(SAIDA, "w", newline="", encoding="utf-8") as f:
    w = csv.DictWriter(f, fieldnames=campos)
    w.writeheader()
    for r in sorted(linhas, key=lambda r: r["data"], reverse=True):
        w.writerow(r)
print(len(todas), "refs;", len(linhas), "SHAs distintos")
from collections import Counter
print(Counter(r["classe"] for r in linhas))
