#!/usr/bin/env python3
"""Gera os CSVs 01, 03, 04, 05, 06, 08, 09, 10 e 12 do pacote CLAUDE_CONSOLIDACAO_ORA5G (só leitura).
Uso: python3 -I gerar_csvs.py   (caminhos fixos abaixo; nada fora do pacote é escrito)
"""
import csv, json, os, re, subprocess
from collections import Counter, defaultdict

PAC = "/home/dev/relatorios/CLAUDE_CONSOLIDACAO_ORA5G"
EV = PAC + "/18_EVIDENCIAS"
REPO = "/home/dev/sistema-ora5g"
ANT = "/home/dev/relatorios/CLAUDE_ESTADO_ATUAL_ORA5G"
MAIN = "56a17da6453817e7dade376b572eb4908f19bac5"
CAB = "# SHA 56a17da (main = servida = registrada 4833be4) · ambiente: Ora Dev + Supabase ora5g-dev · data 05/12/2026 · "


def git(*a):
    return subprocess.run(["git", "-C", REPO, *a], capture_output=True, text=True).stdout


def escrever(nome, fonte, campos, linhas):
    with open(f"{PAC}/{nome}", "w", newline="", encoding="utf-8") as f:
        f.write(CAB + "fonte: " + fonte + "\n")
        w = csv.DictWriter(f, fieldnames=campos, extrasaction="ignore")
        w.writeheader()
        for l in linhas:
            w.writerow(l)
    print(nome, len(linhas))


# ---------- dados de base ----------
brutas = list(csv.DictReader(open(f"{EV}/versoes-brutas.csv", encoding="utf-8")))
prs = [l.rstrip("\n").split("\t") for l in open(f"{EV}/prs-github-05dez.tsv", encoding="utf-8") if not l.startswith(("#", "numero"))]
pr_por_head = {p[5]: p for p in prs}
builds = sorted(os.listdir("/home/dev/homologacao/versoes"))
build_por_commit = defaultdict(list)
for b in builds:
    build_por_commit[b.split("-")[0]].append(b)
wt = open(f"{EV}/worktrees-porcelain.txt").read()
wt_por_sha = defaultdict(list)
for bloco in wt.strip().split("\n\n"):
    d = dict(l.split(" ", 1) for l in bloco.splitlines() if " " in l)
    if "HEAD" in d:
        wt_por_sha[d["HEAD"]].append(d["worktree"])

# avaliação manual (com evidência em 00/05/06) dos 21 SHAs com conteúdo fora da main
AVAL = {
    "71a211b9": ("Recuperável integralmente", "fix/pdv-busca-celular-05dez; no lote 9746a1e (13 passos OK 10:17); falta o PR", "commit 71a211b"),
    "bcaa2b01": ("Recuperável integralmente", "fix/connect-nascimento-05dez (057c8d5 + bcaa2b0); no lote 9746a1e; falta o PR", "commits 057c8d5 + bcaa2b0"),
    "75395fa0": ("Recuperável integralmente", "fix/varredor-travas-01dez: ferramenta de ronda, não é produto; sem PR desde 01/12", "commit 75395fa (scripts)"),
    "56baf532": ("Recuperável integralmente", "PR #138 rascunho: só teste da prévia CSV (J03); sem conflito", "1 arquivo de teste"),
    "fbf64b45": ("Substituída", "PR #140 rascunho: a V6 entrou pelo #141 (8aec4d7) e pelo ONLINE-k (e405247); conflita em page.tsx e VitrineDaLoja.tsx", "nenhuma"),
    "37c57140": ("Substituída", "wip local de 19/11; a main tem 41b8b07a com a mesma prova (login-real.spec.ts) evoluída", "nenhuma"),
    "96566d37": ("Substituída", "wip local de 18/11 23:59; a main tem 20261118201911_contas_bancarias e a tela mais completa", "nenhuma"),
    "a7d84a78": ("Substituída", "NF-e B2 local de 28/11 (tabela privado.nfe55_b2_operacoes); a main fez o B2 de outro jeito em 20261202190500 e 20261202221500 (as mesmas 2 RPCs). Incompatível com o banco: as funções já existem e a tabela não", "nenhuma"),
    "0d21d07f": ("Substituída", "ensaio local 'não enviar' de 03/12; as 4 migrations são idênticas às 20261128203100–203400 da main; o teste está em d33836fc", "nenhuma"),
    "4252628b": ("Substituída", "ensaio local 'não enviar' de 03/12 (ONLINE-k sobre árvore composta); ONLINE-k está na main (e405247)", "nenhuma"),
    "b5ebac77": ("Já incorporada", "PR #119 integrado em 28/11; a main evoluiu o mesmo código depois (todas as frases conferidas na main)", "nenhuma"),
    "8ac09bd3": ("Já incorporada", "PR #121 integrado em 28/11; a main evoluiu notas/page.tsx (registrarEmissao e a chave de 44 dígitos estão lá)", "nenhuma"),
    "290f1111": ("Obsoleta", "PR #33 de documentação de 08–09/11 (Codex); mexe em AGENTS.md/CLAUDE.md antigos", "nenhuma"),
    "58a164e0": ("Recuperável mediante adaptação", "PR #145 dependabot aberto (10 atualizações menores); sem conflito textual; precisa dos 13 passos", "package.json + lock"),
    "c64a91a0": ("Conflitante", "PR #107 eslint 10 (versão maior) aberto; precisa revisar regras do lint", "package.json + lock"),
    "3ce15b18": ("Conflitante", "PR #93 TypeScript 7 (versão maior) aberto; risco de quebra de tipos", "package.json + lock"),
    "94324a22": ("Conflitante", "PR #92 @types/node 26 com o servidor em Node 22.23.4: tipos de outra versão", "package.json + lock"),
    "04dce338": ("Obsoleta", "PR #94 dependabot fechado sem merge", "nenhuma"),
    "35f82103": ("Obsoleta", "PR #91 dependabot fechado sem merge", "nenhuma"),
    "8f882c8b": ("Obsoleta", "PR #123 dependabot fechado sem merge", "nenhuma"),
    "f1edf712": ("Obsoleta", "PR #106 dependabot fechado sem merge", "nenhuma"),
}


def pr_de(refs):
    m = re.findall(r"refs/pull/(\d+)/head", refs)
    return " ".join("#" + x for x in m)


# ---------- 01 inventário de versões ----------
inv = []
for b in brutas:
    s8 = b["sha"][:8]
    classe = b["classe"]
    aval = AVAL.get(s8)
    pub = ""
    for k, v in build_por_commit.items():
        if b["sha"].startswith(k):
            pub = "build em ~/homologacao/versoes/" + ";".join(v)
    if b["sha"] == MAIN:
        pub = "NO AR desde 04/12 18:37 (registrado 4833be4)"
    branches = " ".join(r.replace("refs/heads/", "") for r in b["refs"].split() if r.startswith("refs/heads/"))
    origem = b["origens"]
    inv.append({
        "tipo": "ref Git (" + origem + ")", "identificador": branches or pr_de(b["refs"]), "sha": b["sha"], "data": b["data"],
        "pr": pr_de(b["refs"]), "merge_base_com_main": b["merge_base"], "objetivo_ultimo_commit": b["assunto"],
        "commits_fora_da_main": b["commits_fora"], "patches_unicos": b["patches_unicos"], "patches_equivalentes_na_main": b["patches_equivalentes"],
        "arquivos_exclusivos": b["arquivos_exclusivos"], "migrations_exclusivas": b["migrations_exclusivas"],
        "conflito_com_main": b["conflito_merge_tree"], "situacao_publicacao": pub or ("ancestral da main" if b["ancestral_da_main"] == "True" else "nunca publicada"),
        "compat_banco": "compatível (código já na main)" if b["ancestral_da_main"] == "True" else ("migration fora do banco: " + b["migrations_exclusivas"] if b["migrations_exclusivas"] else "sem migration própria"),
        "localizacao_servidor": " ".join(wt_por_sha.get(b["sha"], [])[:3]),
        "arvore": b["arvore"], "classe_automatica": classe,
        "classe_final": aval[0] if aval else ("Já incorporada" if classe.startswith("Já") else ("Documentação substituída" if classe.startswith("Documentação") else classe)),
        "justificativa": aval[1] if aval else ("ancestral da main" if b["ancestral_da_main"] == "True" else ("só documentação; nenhum código" if classe.startswith("Documentação") else "")),
        "menor_unidade_reaproveitavel": aval[2] if aval else "",
    })
# builds publicados (cópias reconstruíveis)
for k, v in sorted(build_por_commit.items()):
    for d in v:
        inv.append({"tipo": "build publicado (worktree + node_modules + .next)", "identificador": d, "sha": k,
                    "situacao_publicacao": "NO AR" if k == "56a17da" else "publicada antes (reversão possível)",
                    "compat_banco": "compatível só se as migrations do seu tempo forem as atuais", "localizacao_servidor": "~/homologacao/versoes/" + d,
                    "classe_final": "Cópia reconstruível", "justificativa": "commit presente em branch do GitHub; ~1,4 GB (1,2 GB node_modules + 0,2 GB .next)"})
escrever("01_INVENTARIO_DE_VERSOES.csv",
         "versoes.py sobre o espelho do GitHub (344 branches, 66 PRs) e o repositório do servidor (290 branches locais) + ~/homologacao/versoes (239 builds) + worktrees",
         list(inv[0].keys()) if inv else [], inv)

# ---------- 05 PRs e patches ----------
linhas05 = []
por_pr = {}
for b in brutas:
    for n in re.findall(r"refs/pull/(\d+)/head", b["refs"]):
        por_pr[n] = b
for p in prs:
    num, estado, integ, rasc, head_ref, head, base, autor, criado, integ_em, titulo = (p + [""] * 11)[:11]
    b = por_pr.get(num)
    s8 = b["sha"][:8] if b else ""
    aval = AVAL.get(s8)
    if aval:
        cls, just, unid = aval
    elif b and b["ancestral_da_main"] == "True":
        cls, just, unid = "Já incorporada", "head é ancestral da main", "—"
    elif b and b["classe"].startswith("Documentação"):
        cls, just, unid = "Substituída", "só documentação (relatórios do Codex de 08–25/11); o estado vigente está em status-requisitos.json e nos pacotes de 04–05/12", "—"
    elif integ == "true":
        cls, just, unid = "Já incorporada", "integrado (merge registrado no GitHub)", "—"
    else:
        cls, just, unid = "Não verificada", "head não encontrado no espelho", "—"
    linhas05.append({"tipo": "PR", "id": "#" + num, "titulo": titulo, "estado": estado, "integrado": integ, "rascunho": rasc,
                     "head_ref": head_ref, "head_sha": head, "base_sha": base, "criado": criado, "integrado_em": integ_em,
                     "commits_fora_da_main": b["commits_fora"] if b else "", "patches_equivalentes_na_main": b["patches_equivalentes"] if b else "",
                     "arquivos_exclusivos": b["arquivos_exclusivos"] if b else "", "migrations_exclusivas": b["migrations_exclusivas"] if b else "",
                     "conflito_com_main": b["conflito_merge_tree"] if b else "", "classificacao": cls, "justificativa": just, "menor_unidade_reaproveitavel": unid})
# patches e pacotes (cobertura medida por cobertura_patch.py e git apply --check num índice temporário)
PAT = [
    ("uploads/…/c54b92c4-02-pdv-piso-pendencias.patch.txt", "Bob 27/11: piso absoluto do PDV e Pendências de desconto (rascunho, desligado)", "0/329", "não aplica (aprovacoes/page.tsx, caixa/acoes.ts, inicio mudaram)", "Recuperável mediante adaptação", "nova migration com timestamp > 20261204170000 (cria privado.pisos_do_pdv e 4 triggers; não redefine concluir_venda); reconciliar 3 telas; decidir o piso (proprietário)", "ORA-POS-005/006"),
    ("uploads/…/8366af1c-03-asaas-retencao-referencia.patch.txt", "Bob 27/11: reter a retirada/conclusão quando a Asaas registra estorno ou contestação", "15/403", "não aplica (reserva.ts mudou)", "Recuperável mediante adaptação", "migration nova (coluna atendimento_retido_em + 2 triggers + pagamento_consulta_aplicar sobre a definição de 20261128203400, que é a base do patch); worker e mensagens", "ORA-PAY-011, ORA-ONLINE-005"),
    ("uploads/…/e2141870-04-pdv-qa-referencias.txt", "Bob 27/11: 2 provas de QA do PDV (duas abas; caixa, estoque e vendedor)", "5/67", "texto com 2 patches", "Recuperável mediante adaptação", "só testes em packages/banco/src/vendas.test.ts; ajustar ao cenário atual", "ORA-POS-001/007, ORA-QUAL-012"),
    ("uploads/…/7e92e887-01-fiscal-b2-referencia.patch.txt", "Bob 27/11: NF-e B2 atômico (referência)", "31/359", "não aplica", "Substituída", "a main fez o B2 em 20261202190500/221500 (mesmas RPCs, outro desenho); o banco já tem as funções", "ORA-FISC-001, ORA-CRM-009"),
    ("uploads/…/5fc97a1e-ORA-PDV-maquininhas-UX.patch.txt", "PDV maquininhas UX", "1290/1299", "não aplica", "Já incorporada", "#112/#114; 9 linhas diferem por evolução posterior", "—"),
    ("entrada/claude-j03-j13-pay015a…/ASAAS-PAY015a-formato-disponivel-7c23e07.patch (= pacote Codex 03/12 01-asaas)", "Codex: QR do Pix Asaas no caixa mostra imagem e copia-e-cola independentes", "3/20", "APLICA LIMPO na main", "Recuperável integralmente", "1 página (/vender) + teste; PAY-015a desligado até a chave da Asaas", "ORA-PAY-001, ORA-PAY-014"),
    ("entrada/…/INV009-compra-7c23e07.patch", "Prévia de compra CSV (variante no cliente)", "120/125", "não aplica", "Já incorporada", "#136 integrou a prévia; a variante do patch não é necessária", "—"),
    ("entrada/…/J13-aviso-tecnico-7c23e07.patch", "J13 aviso do técnico", "15/15", "já aplicado (reverso aplica)", "Já incorporada", "#135", "—"),
    ("pacote Codex 03/12 02-connect/CONNECT-recarga-qr-7c23e07.patch", "QR da recarga LINK sem cancelar", "31/34", "não aplica", "Já incorporada", "#132 e #139; a condição restante mudou na main", "—"),
    ("pacote Codex 03/12 03-transferencias/TRF-busca-leitor-7c23e07.patch", "Busca pelo leitor na remessa", "—", "já aplicado (reverso aplica)", "Já incorporada", "#131", "—"),
    ("pacote Codex 03/12 04-financeiro/FIN-boleto-credito-simulado.mjs", "Simulação em memória de entrada + parcelas + repasse", "—", "não é patch", "Recuperável mediante adaptação", "não é código de produto: serve de cenário de aceite para crédito/boleto (arquivo 13 do pacote anterior)", "ORA-PAY-002/003"),
    ("pacote Codex 03/12 05-mdm/MDM-locacao-consentimento-simulado.mjs", "Simulação em memória de adesão/retirada de consentimento (MDM/locação)", "—", "não é patch", "Recuperável mediante adaptação", "cenário de aceite para MDM corporativo; sem dispositivo real", "fora dos 179 (PLAN-07)"),
    ("ZIP sete-correções 30/11 (01-lote-a, 02-online003, 03-os006, 04-fin001)", "Correções do Codex", "95–100%", "já aplicados/evoluídos", "Já incorporada", "#124–#127 e #129; os 2 testes do lote 01 que faltam foram reescritos mais rígidos na main", "—"),
    ("ZIP Vitrine V6", "Vitrine V6 (Vite)", "—", "fonte de referência", "Já incorporada", "#141 + ONLINE-k; as fotos e texturas saíram por direito de uso (6650bb3)", "—"),
    ("~/ci/pdv-patches/0001–0004", "PDV: maquininha, SKU exato, tipos, balcão", "92–100%", "não aplica", "Já incorporada", "#112/#114", "—"),
    ("provas/LOTE-BANCO-03DEZ/composicao/ajuste-244.diff", "ajuste do inventário para 244", "0/3", "não aplica", "Substituída", "d33836fc fez o mesmo com outro texto", "—"),
    ("provas/REVISAO-116-B2-02DEZ/*.diff", "diffs de revisão do #116", "93–99%", "não são patches para aplicar", "Já incorporada", "#116 integrado em 03/12", "—"),
    ("provas/V6-FOCO, D017, FIN006 (diffs)", "recortes já integrados", "—", "já aplicados", "Já incorporada", "#141, #130, #134", "—"),
]
for p in PAT:
    linhas05.append({"tipo": "patch/pacote", "id": p[0], "titulo": p[1], "patches_equivalentes_na_main": p[2], "conflito_com_main": p[3],
                     "classificacao": p[4], "justificativa": p[5], "menor_unidade_reaproveitavel": p[6]})
escrever("05_AUDITORIA_DE_PRS_E_PATCHES.csv", "conector GitHub (66 PRs), versoes.py, git apply --check em índice temporário, cobertura_patch.py",
         list(linhas05[0].keys()) + ["menor_unidade_reaproveitavel"] if False else ["tipo", "id", "titulo", "estado", "integrado", "rascunho", "head_ref", "head_sha", "base_sha", "criado", "integrado_em", "commits_fora_da_main", "patches_equivalentes_na_main", "arquivos_exclusivos", "migrations_exclusivas", "conflito_com_main", "classificacao", "justificativa", "menor_unidade_reaproveitavel"],
         linhas05)

# ---------- 06 trabalhos locais ----------
loc = []
for l in open(f"{EV}/commits-locais-fora-das-remotas.txt", encoding="utf-8"):
    sha, data, assunto, br = (l.rstrip("\n").split("|") + [""] * 4)[:4]
    s8 = sha[:8]
    a = AVAL.get(s8) or {"40a21de5": None, "7b3d927c": None}.get(s8)
    if s8 in ("40a21de5", "7b3d927c"):
        a = AVAL["a7d84a78"]
    loc.append({"origem": "commit local sem branch remota", "local": br.strip(), "sha": sha, "data": data, "descricao": assunto,
                "exclusivo": "não (substituído)" if a and a[0] in ("Substituída", "Já incorporada") else "sim",
                "classificacao": a[0] if a else "Não verificada", "justificativa": a[1] if a else ""})
loc += [
    {"origem": "clone do CI", "local": "~/ci/integrar-loja-v6", "sha": "c46d1f49, 7d1558c9", "data": "2026-12-03", "descricao": "AUD-f nova tentativa só do Dono; inventário 244",
     "exclusivo": "não", "classificacao": "Já incorporada", "justificativa": "patch-id idêntico a bcd0b860 e d33836fc da main"},
    {"origem": "clones do CI (272) e worktrees do CI (60)", "local": "~/ci/*", "sha": "—", "data": "—", "descricao": "cópias de commits para os 13 passos",
     "exclusivo": "não", "classificacao": "Cópia reconstruível", "justificativa": "nenhum outro commit desconhecido do repositório (ci-pastas.tsv)"},
    {"origem": "cópias sem Git", "local": "~/ci/cnpj-unidade-prova, loja-v6-prova, prova-piloto-05dez", "sha": "—", "data": "03–05/12", "descricao": "árvores copiadas para provas isoladas",
     "exclusivo": "não verificado arquivo a arquivo", "classificacao": "Cópia reconstruível", "justificativa": "cópias por rsync de commits conhecidos (CHECKPOINT e memória); sem .git para comparar"},
    {"origem": "cópias sem Git", "local": "~/ci/tmp-central, tmp-devolucao, tmp-ia, tmp-marketplaces, tmp-meta-google, tmp-picpay, tmp-whatsapp", "sha": "—", "data": "03–04/12", "descricao": "logs e caches dos agentes do lote 3–4",
     "exclusivo": "não (logs)", "classificacao": "Obsoleta", "justificativa": "lotes 3 e 4 integrados (b9f370e, df3efcc)"},
    {"origem": "cópia sem Git", "local": "~/ci/experimentos (conexoes.mjs, precarga.mjs)", "sha": "—", "data": "—", "descricao": "scripts de medição", "exclusivo": "sim (ferramenta)", "classificacao": "Recuperável integralmente", "justificativa": "não é produto"},
    {"origem": "worktrees", "local": "275 worktrees", "sha": "—", "data": "05/12", "descricao": "git status em todas", "exclusivo": "não", "classificacao": "—", "justificativa": "0 com alteração não commitada (worktrees-com-alteracoes.txt vazio)"},
    {"origem": "stash", "local": "repositório do servidor", "sha": "—", "data": "05/12", "descricao": "git stash list", "exclusivo": "—", "classificacao": "—", "justificativa": "0 stashes"},
    {"origem": "tags", "local": "repositório", "sha": "—", "data": "05/12", "descricao": "git tag", "exclusivo": "—", "classificacao": "—", "justificativa": "0 tags"},
    {"origem": "branch local", "local": "v6-fotos-fe2c719", "sha": "fe2c719c", "data": "2026-12-02", "descricao": "V6 com fotos iPhone/POCO e texturas do globo", "exclusivo": "não (ancestral da main)",
     "classificacao": "Bloqueado (direito de uso)", "justificativa": "removidas em 6650bb3 por falta de fonte/licença; recuperável pelo Git só com licença"},
]
escrever("06_TRABALHOS_LOCAIS_RECUPERAVEIS.csv", "git rev-list --all --not --remotes; ci-pastas.tsv; worktrees-com-alteracoes.txt; git stash list; git tag",
         ["origem", "local", "sha", "data", "descricao", "exclusivo", "classificacao", "justificativa"], loc)

# ---------- 09 os 179 ----------
r179 = list(csv.DictReader([l for l in open(f"{ANT}/08_MATRIZ_DOS_179_REQUISITOS.csv", encoding="utf-8") if not l.startswith("#")]))
OVR = {
    "ORA-POS-002": ("Recuperação de código existente", "o piloto achou a busca do PDV cortada a 360 px; a correção 71a211b está em branch e no lote 9746a1e"),
    "ORA-CRM-007": ("Integração de componentes existentes", "consentimentos e automações existem; falta as automações (WhatsApp/campanhas) consultarem o consentimento"),
    "ORA-PAY-008": ("Dependência externa", "o código existe; a prova pede as chaves de teste (Asaas sandbox, PicPay)"),
    "ORA-ONLINE-005": ("Decisão de negócio", "código no ar (ADR-032); faltam as regras de feriado/desistência parcial e D-026, e o sim para o worker"),
    "ORA-WHATS-008": ("Desenvolvimento realmente novo", "não existe recuperação de carrinho abandonado na main nem em outra versão (grep 'abandon' só acha o 2FA)"),
    "ORA-QUAL-009": ("Decisão de negócio", "o piloto da Santa Cândida começou em isolado; faltam pessoas, datas e go/no-go"),
    # nenhum arquivo cita estes IDs, mas a função existe (conferido por tela, tabela e prova)
    "ORA-ORG-002": ("Somente homologação", "vínculos com papel e vigência (tabela vinculos, /equipe) e a seleção da loja pelo vínculo (#143); o ID não aparece no código"),
    "ORA-POS-001": ("Somente homologação", "PDV no celular provado a 360 px no piloto isolado (PILOTO-SC-05DEZ V0–V12); a busca cortada depende de 71a211b"),
    "ORA-POS-003": ("Somente homologação", "concluir_venda aceita aparelho, acessório e item de serviço do Connect; atalho Ativar/Portar no PDV (#117)"),
}
for i in ("ORA-PERF-010", "ORA-AI-002", "ORA-AI-003", "ORA-AI-004", "ORA-AI-006", "ORA-AI-007", "ORA-WHATS-007"):
    OVR[i] = ("Configuração", "o código está na main (lote 5); falta a chave da Anthropic, o orçamento em /ia e o sim para o worker da IA")
for i in ("ORA-MKTPL-003", "ORA-MKTPL-005", "ORA-MKTPL-008", "ORA-WHATS-002", "ORA-WHATS-003", "ORA-WHATS-004", "ORA-WHATS-005"):
    OVR[i] = ("Dependência externa", "o código está na main; falta a conta/chave do canal (Meta, ML, Shopee, TikTok) e a prova real")
EXCL = {  # trabalho exclusivo fora da main que ajuda o requisito (não muda a categoria principal)
    "ORA-POS-002": "71a211b (busca a 360 px)", "ORA-POS-001": "71a211b; testes QA do Bob (duas abas)",
    "ORA-POS-005": "rascunho do Bob: piso absoluto do PDV (27/11)", "ORA-POS-006": "rascunho do Bob: Pendências de desconto no Início (27/11)",
    "ORA-POS-007": "teste QA do Bob: caixa, estoque e vendedor (27/11)", "ORA-PAY-011": "rascunho do Bob: retenção por estorno/contestação Asaas (27/11)",
    "ORA-ONLINE-005": "rascunho do Bob: retenção Asaas antes de entregar", "ORA-PAY-001": "patch do Codex PAY-015a: QR + copia-e-cola (aplica limpo)",
    "ORA-PAY-014": "patch do Codex PAY-015a", "ORA-CONNECT-001": "057c8d5 + bcaa2b0 (nascimento do titular com CPF no assistente)",
    "ORA-CONNECT-002": "057c8d5 + bcaa2b0", "ORA-INV-002": "#138 (prova da privacidade da prévia CSV)", "ORA-QUAL-010": "71a211b",
    "ORA-QUAL-012": "testes QA do Bob", "ORA-PAY-002": "simulação do Codex (boleto/crédito) como cenário de aceite", "ORA-PAY-003": "simulação do Codex (boleto/crédito)",
}
NOVO_DEPOIS = {"ORA-PAY-013", "ORA-FISC-003", "ORA-FISC-004", "ORA-FISC-007", "ORA-FISC-010", "ORA-ONLINE-007", "ORA-ONLINE-008"}
lin09 = []
for x in r179:
    i, st, bl, cit = x["id"], x["status_repositorio_56a17da"], x["bloqueio_principal_04dez"], int(x["arquivos_que_citam_o_id"] or 0)
    if i in OVR:
        cat, just = OVR[i]
    elif bl == "parceiro":
        cat, just = "Dependência externa", "bloqueio principal: parceiro (status 04/12)"
    elif bl == "decisão":
        cat, just = "Decisão de negócio", "bloqueio principal: decisão do proprietário (status 04/12)"
    elif bl == "configuração":
        cat, just = "Configuração", "bloqueio principal: configuração (status 04/12)"
    elif bl in ("aceite", "nada"):
        if cit > 0 or st in ("testado", "respeitado"):
            cat, just = "Somente homologação", f"código na main ({cit} arquivos citam o ID; estado {st}); falta o aceite com login"
        else:
            cat, just = "Não verificado", "estado parcial e nenhum arquivo cita o ID; não achei a implementação pelo ID"
    else:
        cat, just = "Não verificado", "bloqueio 'código' sem classificação manual"
    lin09.append({
        "id": i, "dominio": x["dominio"], "requisito": x["requisito"], "estado_documental_04dez": st, "prova_no_dominio": x["prova_no_dominio_04dez(g)"],
        "bloqueio_04dez": bl, "implementacao_na_main": (f"{cit} arquivos citam o ID; telas {x['telas']}; migrations {x['migrations_que_citam'][:120]}" if cit else "nenhum arquivo cita o ID"),
        "implementacao_em_outra_versao": EXCL.get(i, "nenhuma encontrada (700 refs, 6 commits locais, 27 patches)"),
        "melhor_implementacao_candidata": ("main 56a17da" + (" + " + EXCL[i] if i in EXCL else "")) if cit or st == "testado" else ("—" if i not in EXCL else EXCL[i]),
        "evidencias": x["evidencias_existentes/citadas"][:160], "dependencias": x["falta"][:300], "jornadas": x["jornadas"],
        "compatibilidade": "compatível com o banco atual (172 migrations)" if i not in ("ORA-POS-005", "ORA-POS-006", "ORA-PAY-011") else "o rascunho exclusivo pede migration nova (com autorização)",
        "trabalho_restante_principal": cat, "justificativa": just,
        "codigo_novo_depois_do_parceiro": "sim" if i in NOVO_DEPOIS else "",
        "criterio_de_conclusao": x["criterio_de_aceite"][:240] + " + aceite do proprietário registrado",
    })
cont = Counter(l["trabalho_restante_principal"] for l in lin09)
escrever("09_MATRIZ_DE_REAPROVEITAMENTO_179.csv",
         "08_MATRIZ_DOS_179_REQUISITOS.csv do pacote CLAUDE_ESTADO_ATUAL_ORA5G (status-requisitos.json de 04/12, sem alterar) + regras e exceções manuais de gerar_csvs.py + versoes.py e patches",
         list(lin09[0].keys()), lin09)
json.dump({"denominador": len(lin09), "por_categoria": cont, "codigo_novo_depois_do_parceiro": sorted(NOVO_DEPOIS),
           "com_trabalho_exclusivo_fora_da_main": sorted(EXCL)}, open(f"{EV}/matriz179-reaproveitamento-resumo.json", "w"), ensure_ascii=False, indent=1)
print(cont)

# ---------- 10 jornadas ----------
jj = list(csv.DictReader([l for l in open(f"{ANT}/09_MATRIZ_DAS_15_JORNADAS.csv", encoding="utf-8") if not l.startswith("#")]))
por_j = defaultdict(Counter)
for l in lin09:
    for j in l["jornadas"].split(";"):
        if j:
            por_j[j][l["trabalho_restante_principal"]] += 1
JN = {
    "J01": ("login, vínculo, escolher loja, papéis, 2FA com pausa (#122)", "nenhum em código; a equipe da SC não tem vínculo (0)", "vincular pessoas reais; e-mail do sistema (SMTP) para convite", "login-real.spec.ts, escolher-loja, ORG-002 (#143)", "1º", "entrar com cada papel numa loja comercial, ver só o menu do papel, sair"),
    "J02": ("importação Rein, catálogo, busca compartilhada, fotos em lote", "nenhum", "arquivo Rein novo (estoque de 10/11)", "REIN-*, busca.test.ts, CAT-010", "3º", "importar o arquivo novo com prévia e achar o produto no PDV, no estoque e no site"),
    "J03": ("carga do estoque, livro do estoque, inventário, prévia CSV (#136)", "#138 (prova da prévia) fora da main", "estoque atual; contagem da SC", "#138 + inventario tests", "3º", "saldo por loja igual à contagem e ajuste aprovado com trilha"),
    "J04": ("remessa, leitor, recebimento, reserva", "nenhum", "dados reais", "transferencias tests, INV-007 (#142)", "4º", "transferir 1 IMEI entre duas lojas e conferir saldo e auditoria"),
    "J05": ("caixa, venda, desconto+aprovação, pagamento misto, comprovante", "busca a 360 px (71a211b fora da main); piso/pendências do Bob (rascunho)", "maquininhas cadastradas; pessoas; caixa de 02/12", "vendas.test.ts, PILOTO-SC V0–V12, QA do Bob (2)", "1º", "venda real com 2 meios e desconto aprovado, caixa fechado e conferido"),
    "J06": ("cliente, LGPD, NF-e 55 interno (B2 na main), Dados para emitir", "emissor fiscal não integrado", "Base ERP, certificado A1, CNPJ real", "nota-no-nome.test.ts, nfe-modelo-55", "6º (parcial)", "pedido de nota aprovado pelo Dono e nota emitida no emissor com o XML anexado"),
    "J07": ("devolução, vale, estorno, retorno/avaria", "estorno pendente sem prazo; retenção Asaas fora (rascunho)", "Asaas ligado para estorno automático", "devolucao tests", "5º", "devolver 1 item com estorno manual confirmado e saldo do estoque correto"),
    "J08": ("caixa, conciliação OFX, recebíveis, resultado, previsão", "caixas abertos antigos sem alerta", "extratos reais; maquininhas", "caixa.test.ts, FIN-006 (#134)", "2º", "fechar o dia, conferir o caixa e conciliar um extrato real"),
    "J09": ("vitrine V6, loja, reserva, pedido, Pix Asaas/PicPay (desligados), retirada no PDV", "QR do Pix Asaas no caixa (patch Codex) fora", "chaves Asaas/PicPay; frete (D-025)", "loja e2e, ONLINE-k", "5º", "reservar pelo site e retirar no PDV com venda concluída"),
    "J10": ("assistente de ativação, recarga LINK/SALDO, worker, reconsulta, Pix Nogle", "nascimento com CPF (057c8d5) fora; 6 recargas sem saída de estado", "linha de teste e prazo do link (Nogle); sim para cada operação real", "connect tests, PILOTO-SC C1–C7", "2º", "ativar um chip com CPF e recarregar, confirmadas pela Nogle, com produção atribuída"),
    "J11": ("PayJoy/Aiva na venda, contas a receber, repasse parcial (#111)", "nenhum", "contratos e arquivos das financeiras", "financeiras tests", "4º", "venda financiada com entrada e repasse conciliado"),
    "J12": ("marketplaces, Meta, medição (código desligado)", "contas e chaves", "ML/Shopee/TikTok/Meta", "marketplaces tests", "último", "um pedido real de cada canal importado e conciliado"),
    "J13": ("OS, fotos, orçamento, aviso do técnico (#135)", "nenhum", "dados reais", "assistencia tests", "4º", "abrir, orçar, cobrar e entregar uma OS com garantia"),
    "J14": ("metas, bônus, painéis", "regra do bônus (D-014) e comissão Connect (D-016)", "decisão do proprietário", "metas tests", "6º", "fechamento de bonificação aprovado com eventos de venda, telecom e OS"),
    "J15": ("CI 13 passos, publicação, ronda, registro, saúde", "disco a 90%; ambientes sem separação", "retenção de builds; banco de produção", "ronda-sem-efeitos.sh, pós-deploy 17", "contínuo", "publicar, conferir o SHA no domínio e reverter em menos de 5 min"),
}
lin10 = []
for j in jj:
    k = j["jornada"]
    comp, conf, ext, testes, ordem, crit = JN[k]
    c = por_j[k]
    lin10.append({"jornada": k, "nome": j["nome"], "componentes_na_main": comp, "lotes_da_jornada": j["lotes"], "requisitos": j["requisitos"],
                  "somente_homologacao": c["Somente homologação"], "recuperacao": c["Recuperação de código existente"], "integracao": c["Integração de componentes existentes"],
                  "configuracao": c["Configuração"], "decisao": c["Decisão de negócio"], "dependencia_externa": c["Dependência externa"],
                  "codigo_novo": c["Desenvolvimento realmente novo"], "nao_verificado": c["Não verificado"],
                  "melhor_implementacao": "main 56a17da" + (" + " + conf if "fora" in conf else ""), "conflitos_ou_lacunas": conf, "dependencias_externas": ext,
                  "testes_recuperaveis": testes, "ordem_sugerida": ordem, "criterio_de_aceite": crit, "lotes_aceitos": j["lotes_aceitos"],
                  "pode_concluir_so_com_o_existente": "sim, com homologação" if ordem in ("1º", "2º", "3º", "4º") else "não (depende de terceiro/decisão)"})
escrever("10_CONSOLIDACAO_DAS_15_JORNADAS.csv", "docs/aceite/jornadas.json, 09 do pacote anterior, 09 deste pacote", list(lin10[0].keys()), lin10)

# ---------- 12 armazenamento ----------
du = open(f"{EV}/du-armazenamento.txt").read().split("---ci")[0]
lin12 = []
CL = {
    "/home/dev/homologacao": ("Builds publicados", "239 pastas de 235 commits; cada uma ≈1,2 GB node_modules + 0,2 GB .next + ~10 MB de código; todos os commits estão no GitHub", "não", "reconstruível (git checkout + npm ci + build)", "manter a versão no ar + 3 anteriores + as registradas em registro/publicacoes do último mês"),
    "/home/dev/ci": ("Cópias do CI", "272 clones + 60 worktrees + 13 cópias + logs; 1 clone com 2 commits locais idênticos à main", "não (conferido por commit)", "reconstruível", "apagar node_modules das cópias com mais de 7 dias depois do lote integrado; manter as provas (.saida/.log)"),
    "/home/dev/.claude": ("Sessões, uploads e memória", "uploads com patches/ZIPs do Bob e do Codex (exclusivos!)", "SIM (uploads 4a69f6c3)", "não reconstruível", "preservar; copiar os 4 patches do Bob para ~/relatorios"),
    "/home/dev/teste-publicacao": ("Teste de publicação", "cópia de ensaio", "não verificado", "provável cópia", "conferir antes de qualquer limpeza"),
    "/home/dev/ora5g-connect": ("Outro projeto/serviço (Connect)", "não auditado nesta etapa", "não verificado", "—", "conferir com o proprietário"),
    "/home/dev/.npm": ("Cache npm", "cache", "não", "reconstruível", "limpar com npm cache clean quando faltar disco"),
    "/home/dev/.cache": ("Caches (Playwright etc.)", "navegadores do Playwright", "não", "reconstruível", "manter o Chromium em uso"),
    "/home/dev/sistema-ora5g": ("Repositório principal", "Git + checkout em branch antiga", "histórico Git (todo no GitHub)", "—", "manter"),
    "/home/dev/.local": ("Ferramentas do usuário", "binários", "não", "reconstruível", "manter"),
    "/home/dev/relatorios": ("Relatórios e provas", "provas, pacotes, espelho desta auditoria", "SIM (provas)", "não reconstruível", "preservar"),
    "/home/dev/entrada": ("Entradas do proprietário", "XLSX da Rein (privado), kits, patches do Codex", "SIM", "não reconstruível", "preservar (dados privados)"),
}
for l in du.splitlines():
    m = re.match(r"\s*(\d+)\s+(\S+)", l)
    if m and m.group(2) != "/home/dev":
        kb, p = int(m.group(1)), m.group(2)
        c = CL.get(p, ("Outros", "", "não verificado", "", ""))
        lin12.append({"pasta": p, "gb": round(kb / 1048576, 1), "categoria": c[0], "conteudo": c[1], "codigo_exclusivo": c[2], "reconstruivel": c[3], "politica_sugerida": c[4]})
lin12.append({"pasta": "/ (disco)", "gb": "431 de 503", "categoria": "uso total 90%", "conteudo": "df -h às 12:00 de 05/12", "codigo_exclusivo": "", "reconstruivel": "", "politica_sugerida": "meta: abaixo de 70%; nada foi apagado nesta auditoria"})
lin12.append({"pasta": "/tmp (loop 3,9 GB)", "gb": "1,0", "categoria": "temporário do CI", "conteudo": "node-compile-cache e ora5g-pg-*", "codigo_exclusivo": "não", "reconstruivel": "sim", "politica_sugerida": "limpar caches velhos antes dos 13 passos"})
escrever("12_INVENTARIO_DE_ARMAZENAMENTO.csv", "du -x -k -d1 (ionice -c3) em /home/dev, /home/dev/ci e ~/homologacao/versoes às 12:03; df -h", list(lin12[0].keys()), lin12)
