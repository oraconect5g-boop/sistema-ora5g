#!/usr/bin/env python3
"""História de cada módulo na main (só leitura): primeiro e último commit, correções,
reverts, arquivos removidos, migrations e funções SQL redefinidas/removidas.
Uso: python3 -I modulos.py <repo> <saida.json>
"""
import json, re, subprocess, sys
from collections import defaultdict

REPO, SAIDA = sys.argv[1:3]
MAIN = "56a17da6453817e7dade376b572eb4908f19bac5"
A, L = "apps/plataforma/src/app/", "apps/plataforma/src/lib/"
W, D, M = "apps/worker/src/", "packages/dominio/src/", "packages/banco/supabase/migrations/"
MOD = {
    "Organização": [A + "lojas", L + "lojas", r"org|empresa|unidade|escolher-loja"],
    "Funcionários": [A + "equipe", L + "equipe", r"vincul|convite|funcionari"],
    "Login": [A + "entrar", A + "auth", A + "sair", A + "conta", W + "identidade", r"login|2fa|mfa|sessao|senha"],
    "Permissões": [L + "acesso", r"permiss|papel|papeis|autorizacao"],
    "Página inicial": [A + "inicio", A + "operacao", L + "inicio", L + "operacao"],
    "Catálogo": [A + "catalogo", A + "produtos", L + "catalogo", L + "importacao", r"catalogo|produto|preco"],
    "Estoque": [A + "estoque", L + "estoque", r"estoque|inventario|entrada"],
    "IMEI e ICCID": [D + "identificadores", r"imei|iccid|serializ"],
    "Transferências": [A + "transferencias", L + "transferencias", r"transferenc|remessa"],
    "PDV": [A + "vender", A + "vendas", L + "vendas", D + "venda", D + "desconto", A + "aprovacoes", r"venda|pdv|desconto|aprovac"],
    "Pagamentos": [A + "pagamentos", L + "pagamentos", W + "pagamentos", W + "executar-pagamentos", W + "executar-picpay", D + "pagamento", r"pagament|asaas|picpay|pix|cartao|maquininh|mercado_pago"],
    "Caixa": [A + "caixa", L + "caixa", r"caixa|troco|sangria"],
    "Ora Connect": [A + "connect", L + "connect", W + "connect", W + "executar-connect", D + "nogle", D + "quitacao", r"connect|nogle|recarga|ativacao|portabil"],
    "Financeiras": [r"financeira|payjoy|aiva|repasse"],
    "Financeiro": [A + "financeiro", A + "contas-a-pagar", A + "resultado", A + "previsao", L + "financeiro", L + "contas-a-pagar", L + "contas-bancarias", L + "extratos", L + "resultado", L + "previsao", L + "margem", r"financeir|conciliac|extrato|recebiv|contas_a|ofx"],
    "CRM": [A + "clientes", A + "crm", A + "atendimento", L + "clientes", L + "crm", L + "atendimento", r"cliente|crm|lead|oportunidad"],
    "Fiscal": [A + "notas", L + "notas", D + "fiscal", r"nota|nfe|fiscal|cnpj"],
    "Metas": [A + "metas", L + "metas", r"meta_|metas"],
    "Bônus": [L + "bonus", r"bonus|comissa"],
    "Assistência": [A + "assistencia", L + "assistencia", r"assistencia|ordens_servico|_os_|garantia"],
    "Site": [A + "page.tsx", A + "layout.tsx", A + "global.css", "apps/plataforma/public", r"vitrine|site|v6"],
    "Loja online": [A + "loja", L + "loja", A + "reservas-do-site", r"loja_|reserva"],
    "WhatsApp": [L + "whatsapp", W + "whatsapp", W + "executar-whatsapp", r"whatsapp"],
    "Marketplaces": [L + "marketplaces", W + "marketplaces", W + "executar-marketplaces", D + "marketplaces", r"marketplace|mercado_livre|shopee|tiktok"],
    "Marketing": [L + "anuncios", L + "canais", W + "medicao", W + "meta", W + "executar-medicao", W + "google", r"campanha|anuncio|medicao|utm|origem"],
    "Inteligência artificial": [A + "ia", L + "ia", W + "ia", W + "executar-ia", r"_ia_|_ia\.|ia_|sugest"],
    "Central de integrações": [A + "integracoes", L + "integracoes", W + "integracoes", W + "executar-integracoes", D + "integracoes", r"integrac|chave"],
    "Crédito": [r"credito|crediario|boleto|parcela"],
    "MDM": [r"mdm|apple_business|supervis"],
}


def git(*a):
    return subprocess.run(["git", "-C", REPO, *a], capture_output=True, text=True).stdout


def pertence(path, regras):
    for r in regras:
        if "/" in r or r.endswith(".tsx"):
            if path.startswith(r):
                return True
        elif path.startswith(M) and re.search(r, path.rsplit("/", 1)[-1]):
            return True
    return False


log = git("log", "--reverse", "--no-merges", "--name-status", "--format=@@%H%x1f%ad%x1f%s", "--date=format:%Y-%m-%d %H:%M", MAIN)
commits = []
for bloco in log.split("@@")[1:]:
    cab, *arqs = bloco.strip("\n").split("\n")
    sha, data, assunto = cab.split("\x1f")
    st = [a.split("\t") for a in arqs if a.strip()]
    commits.append((sha, data, assunto, st))

res = {}
for mod, regras in MOD.items():
    cs = [c for c in commits if any(pertence(p[-1], regras) for p in c[3])]
    if not cs:
        res[mod] = {"commits": 0}
        continue
    fixes = [c for c in cs if re.match(r"(fix|corrig|correç)", c[2], re.I) or "fix(" in c[2]]
    reverts = [c for c in cs if re.search(r"revert|desfaz|volta atrás|regress", c[2], re.I)]
    removidos = sorted({p[-1] for c in cs for p in c[3] if p[0] == "D" and pertence(p[-1], regras)})
    migs = sorted({p[-1].rsplit("/", 1)[-1] for c in cs for p in c[3] if p[-1].startswith(M) and p[0] in "AR" and pertence(p[-1], regras)})
    res[mod] = {
        "commits": len(cs), "primeiro": cs[0][:3], "ultimo": cs[-1][:3],
        "correcoes": len(fixes), "exemplos_correcoes": [c[:3] for c in fixes[-6:]],
        "reverts_ou_regressoes_no_texto": [c[:3] for c in reverts],
        "arquivos_removidos": removidos[:40], "n_arquivos_removidos": len(removidos),
        "migrations": len(migs), "primeira_migration": migs[0] if migs else "", "ultima_migration": migs[-1] if migs else "",
    }

# funções SQL: quantas vezes cada uma foi (re)definida e quais foram removidas
defs, drops = defaultdict(list), defaultdict(list)
for f in sorted(git("ls-tree", "--name-only", MAIN, M).split()):
    sql = git("show", f"{MAIN}:{f}").lower()
    nome = f.rsplit("/", 1)[-1]
    for m in re.finditer(r"create\s+(?:or\s+replace\s+)?function\s+([a-z_]+\.)?([a-z0-9_]+)\s*\(", sql):
        defs[(m.group(1) or "public.") + m.group(2)].append(nome)
    for m in re.finditer(r"drop\s+function\s+(?:if\s+exists\s+)?([a-z_]+\.)?([a-z0-9_]+)", sql):
        drops[(m.group(1) or "public.") + m.group(2)].append(nome)
redefs = {k: v for k, v in defs.items() if len(v) > 1}
removidas = {k: v for k, v in drops.items() if k not in defs or max(defs[k]) < max(v)}
res["_funcoes_sql"] = {
    "definidas": len(defs), "redefinidas_mais_de_uma_vez": len(redefs),
    "top_redefinidas": sorted(((k, len(v)) for k, v in redefs.items()), key=lambda x: -x[1])[:40],
    "removidas_sem_recriar": sorted(removidas),
}
res["_total_commits_sem_merge"] = len(commits)
res["_reverts_globais"] = [c[:3] for c in commits if re.search(r"^revert|revert \"", c[2], re.I)]
json.dump(res, open(SAIDA, "w"), ensure_ascii=False, indent=1)
for k, v in res.items():
    if not k.startswith("_"):
        print(f"{k:24} {v.get('commits'):4} commits  fix {v.get('correcoes', 0):3}  rem {v.get('n_arquivos_removidos', 0):3}  mig {v.get('migrations', 0):3}  {v.get('primeiro', ['', ''])[1]} → {v.get('ultimo', ['', ''])[1]}")
print(res["_funcoes_sql"]["definidas"], "funções;", res["_funcoes_sql"]["redefinidas_mais_de_uma_vez"], "redefinidas; removidas:", len(res["_funcoes_sql"]["removidas_sem_recriar"]))
print("reverts:", res["_reverts_globais"])
