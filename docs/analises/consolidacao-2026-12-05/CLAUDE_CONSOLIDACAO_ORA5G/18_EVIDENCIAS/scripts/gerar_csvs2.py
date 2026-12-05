#!/usr/bin/env python3
"""Gera 03 (funções e implementações), 04 (duplicações e regressões) e 08 (dependências entre módulos). Só leitura."""
import csv, re, subprocess
from collections import defaultdict

PAC = "/home/dev/relatorios/CLAUDE_CONSOLIDACAO_ORA5G"
REPO = "/home/dev/sistema-ora5g"
MAIN = "56a17da"
M = "packages/banco/supabase/migrations/"
CAB = "# SHA 56a17da (main = servida = registrada 4833be4) · ambiente: Ora Dev + Supabase ora5g-dev · data 05/12/2026 · "


def git(*a):
    return subprocess.run(["git", "-C", REPO, *a], capture_output=True, text=True).stdout


defs = defaultdict(list)
for f in sorted(git("ls-tree", "--name-only", MAIN, M).split()):
    sql = git("show", f"{MAIN}:{f}").lower()
    for m in re.finditer(r"create\s+(?:or\s+replace\s+)?function\s+(?:public\.)?([a-z0-9_]+)\s*\(", sql):
        defs[m.group(1)].append(f.rsplit("/", 1)[-1][:14])


def fn(*nomes):
    out = []
    for n in nomes:
        v = defs.get(n, [])
        out.append(f"{n} ({len(v)} def., última {v[-1] if v else 'NÃO ENCONTRADA'})")
    return "; ".join(out)


def escrever(nome, fonte, linhas):
    with open(f"{PAC}/{nome}", "w", newline="", encoding="utf-8") as f:
        f.write(CAB + "fonte: " + fonte + "\n")
        w = csv.DictWriter(f, fieldnames=list(linhas[0].keys()))
        w.writeheader()
        w.writerows(linhas)
    print(nome, len(linhas))


# funcionalidade, arquivos atuais, RPCs, anteriores/alternativas, melhor, dependências, estratégia, risco, teste obrigatório
F = [
    ("Abrir e fechar o caixa com fundo e conferência", "app/caixa, app/vender/acoes.ts", ("abrir_caixa", "fechar_caixa", "conferir_caixa"), "D-017 troco fixo (#130); nenhuma alternativa fora", "main", "unidade, vínculo, caixa_movimentos", "preservar", "caixa aberto de outro dia sem alerta", "abrir, vender, sangria, fechar e conferir no mesmo dia; segundo caixa na mesma loja recusado"),
    ("Venda com pagamento misto", "app/vender/acoes.ts (concluirVenda)", ("concluir_venda",), "11 definições evolutivas (último cartão manual 26/11); QA do Bob (2 testes) fora", "main + testes QA do Bob", "estoque, caixa, pagamentos, cliente, desconto, financeiro", "preservar; recuperar os 2 testes", "alta: função com 11 versões; qualquer patch antigo que a redefina apaga regras novas", "dinheiro+Pix+cartão na mesma venda, mesma chave repetida não duplica, estoque baixa 1 vez"),
    ("Desconto e aprovação do gerente", "app/aprovacoes, app/vender/acoes.ts", ("aplicar_desconto", "pedir_aprovacao", "decidir_aprovacao"), "rascunho do Bob: piso absoluto + Pendências no Início (27/11)", "main; piso como complemento", "vendas, papéis, auditoria", "preservar; adaptar o piso com migration nova (triggers, sem redefinir concluir_venda)", "médio: trigger no item pode recusar vendas hoje aceitas", "desconto acima do limite pede aprovação; vendedor não aprova o próprio; abaixo do piso recusa"),
    ("Cancelar venda", "app/vender/acoes.ts", ("cancelar_venda",), "5 definições evolutivas", "main", "estoque, caixa, Pix/cartão Asaas", "preservar", "médio", "cancelar rascunho e venda concluída com estorno; estoque volta 1 vez"),
    ("Devolução e troca", "app/vendas/[id], reservas-do-site/devolucoes", ("devolver_itens", "confirmar_estorno_externo"), "worker executar-devolucoes (lote 4, fora do cron)", "main", "estoque, caixa, Asaas, metas", "preservar; ligar o worker com sim", "estorno_pendente sem prazo", "devolver 1 item: vale ou estorno, retorno/avaria no livro"),
    ("Busca de produto (PDV, estoque, catálogo)", "lib/catalogo/busca.ts", (), "71a211b (campo a 360 px) fora; lote 01 do Codex evoluído", "main + 71a211b", "catálogo, estoque, permissões", "recuperar 71a211b", "baixo (2 arquivos de tela)", "a 360 px o campo ocupa a linha; SKU exato, nome, sufixo de IMEI só com estoque.consultar"),
    ("Entrada de estoque com IMEI 1 e 2", "app/estoque/entrada", ("estoque_registrar_entrada",), "#110 integrado", "main", "catálogo, itens_serializados", "preservar", "baixo", "entrar aparelho dual-SIM e vender pelo IMEI 2"),
    ("Transferência entre lojas", "app/transferencias", ("transferencia_remessa_enviar", "transferencia_enviar", "transferencia_receber"), "#131, #142 integrados", "main", "estoque, reserva, auditoria", "preservar", "baixo", "pedir, enviar e receber 1 IMEI; saldo e trilha"),
    ("Inventário e ajuste aprovado", "app/estoque", ("inventario_abrir", "inventario_contar", "inventario_decidir"), "nenhuma", "main", "estoque, aprovação", "preservar", "baixo", "contagem com diferença gera ajuste só com aprovação"),
    ("Importação da Rein com prévia", "lib/importacao, app/catalogo", ("importacao_aplicar",), "REIN-a..d integrados", "main", "catálogo, preços", "preservar", "médio: arquivo novo pode ter colunas novas", "importar o XLSX novo com prévia, sem duplicar SKU"),
    ("Cliente: cadastro, ficha, revelar dado", "app/clientes, lib/clientes", ("cliente_salvar", "cliente_ficha", "cliente_revelar", "clientes_mesclar"), "5 caminhos de cadastro (PDV, Connect, OS, site, /clientes)", "main", "LGPD, vendas, Connect, OS, site", "integrar: cliente_id em Connect e site (migration de dados)", "médio (duplicados)", "o mesmo CPF pelo PDV e pelo Connect cai no mesmo cliente"),
    ("Cadastro rápido e nota no nome (NF-e B2)", "app/notas/acoes.ts, app/vendas/[id]", ("venda_cadastrar_cliente", "nota_no_nome_completar"), "B2 local 28/11 (privado.nfe55_b2_operacoes) e referência do Bob: SUBSTITUÍDOS", "main (20261202190500/221500)", "cliente, vendas, notas", "preservar; descartar o B2 local", "alto se o B2 local for reaplicado (create function sem replace falha; tabela inexistente)", "duas abas cadastrando o mesmo cliente: um vínculo só"),
    ("Pedido e aprovação de nota; registrar emissão", "app/notas, app/notas/[id]/emitir", ("notas_solicitar", "notas_decidir", "notas_registrar_emissao"), "#119, #121, #116 integrados", "main", "vendas, cliente, emissor externo", "preservar; integrar o emissor quando houver", "dependência do Base ERP", "pedido aprovado pelo Dono e chave de 44 dígitos registrada"),
    ("Ora Connect: registrar operação", "app/connect/ativar, app/connect/acoes.ts", ("connect_registrar",), "5 definições; assistente CONNECT-n (25/11) com a correção 057c8d5 fora", "main + 057c8d5", "venda concluída (SALDO), Nogle, vendedor", "recuperar 057c8d5 + bcaa2b0", "baixo", "ativar com CPF sem nascimento: o passo do cliente pede a data"),
    ("Ora Connect: worker, reconsulta e resolução", "apps/worker/src/connect", ("connect_worker_registrar_consulta", "connect_resolver", "connect_cancelar"), "6 definições do registrar_consulta", "main", "Nogle, filas", "preservar; projetar a saída para link não pago (decisão)", "6 recargas sem saída", "recarga LINK não paga expira por regra e sai da fila"),
    ("Pix da Nogle (QR) e recarga LINK", "app/connect", ("connect_consultar", "connect_worker_registrar_resposta_da_consulta"), "#132, #139 e patch do Codex (já absorvido)", "main", "Nogle", "preservar", "baixo", "QR aparece em aguardando_operadora sem cancelar"),
    ("Pix Asaas no caixa (PAY-015a)", "app/vender/page.tsx, worker pagamentos", ("caixa_pix_pedir", "caixa_pix_cancelar"), "patch do Codex: imagem e copia-e-cola independentes (aplica limpo)", "main + patch do Codex", "Asaas (desligado), caixa", "recuperar o patch", "baixo (1 página)", "Pix só com copia-e-cola mostra o código; com imagem mostra o QR"),
    ("Cartão Asaas no caixa e assinatura", "app/vender, worker", ("caixa_cartao_pedir", "assinatura_pedir"), "PAY-015b/c integrados (desligados)", "main", "Asaas, D-063", "preservar", "dependência externa", "com sandbox: cobrar, cancelar e não confirmar 2 vezes"),
    ("Retenção da retirada por estorno/contestação", "—", (), "rascunho do Bob 27/11 (OR060, trigger)", "rascunho do Bob adaptado", "loja_pagamentos, vendas, worker Asaas", "adaptar com migration nova sobre pagamento_consulta_aplicar de 20261128203400", "médio", "pedido com contestação não pode ser entregue nem concluído"),
    ("PicPay online (Pix e-commerce)", "worker executar-picpay", (), "ADR-030 (lote 3), desligado", "main", "PicPay (contrato)", "preservar", "dependência externa", "aviso repetido não confirma 2 vezes"),
    ("Financeiras: venda financiada e repasse parcial", "app/financeiro, concluir_venda", ("financeira_registrar_repasse",), "#111 integrado", "main", "contas_a_receber, prazos", "preservar", "baixo", "PayJoy com entrada; repasse parcial deixa saldo em aberto"),
    ("Conciliação OFX e extratos", "app/pagamentos/contas-bancarias", ("extrato_importar", "extrato_ignorar"), "FIN-006 (#134); contas bancárias wip local SUBSTITUÍDO", "main", "contas bancárias", "preservar", "baixo", "OFX com saldo diferente aparece sem importar"),
    ("Resultado e previsão", "app/resultado, app/previsao", ("resultado_do_mes", "previsao_de_caixa"), "4–5 definições evolutivas", "main", "vendas, caixa, financeiro", "preservar", "baixo", "números do painel batem com a soma das vendas"),
    ("Metas e bônus", "app/metas, lib/bonus", ("metas_painel",), "nenhuma", "main", "vendas, Connect, OS; D-014, D-016", "preservar; falta a regra", "decisão", "fechamento de bônus com eventos e estornos"),
    ("Assistência (OS)", "app/assistencia", ("os_abrir", "os_cobrar"), "#126, #135 integrados", "main", "cliente, aparelho, pagamento", "preservar", "baixo", "abrir, orçar, cobrar e entregar com garantia"),
    ("Loja online: vitrine, reserva, pedido", "app/loja, componentes/vitrine", ("loja_reservar", "loja_pedir", "loja_pedido_atender"), "V6 (#141 + ONLINE-k); #140 SUBSTITUÍDO; fotos V6 removidas por direito de uso", "main", "estoque, lojas elegíveis (CNPJ)", "preservar", "lojas de teste seguram a vitrine", "reservar e retirar no PDV"),
    ("Devolução pelo site (arrependimento)", "reservas-do-site/devolucoes", (), "ADR-032 (lote 4)", "main", "Asaas, worker devoluções", "preservar; ligar o worker com sim", "dependência", "arrependimento em 7 dias devolve o Pix uma vez"),
    ("WhatsApp oficial e caixa de entrada", "lib/whatsapp, worker", ("whatsapp_worker_reivindicar",), "4 definições; desligado", "main", "Meta", "preservar", "dependência externa", "conversa real atribuída à loja"),
    ("Marketplaces", "lib/marketplaces, worker", (), "lote 3, desligado", "main", "contas dos canais", "preservar", "dependência externa", "1 pedido real por canal"),
    ("Medição e anúncios (Meta/Google)", "worker medicao", (), "lote 3, desligado", "main", "contas", "preservar", "dependência externa", "custo e atribuição de 1 campanha"),
    ("IA supervisionada", "app/ia, worker ia", (), "lotes 4–5, desligado até a chave", "main", "Anthropic, orçamento", "preservar; configurar", "configuração", "sugestão revisada por humano; custo registrado"),
    ("Central de integrações e chaves", "app/integracoes", ("integracoes_gravar_chave",), "#148", "main", "privado.integracoes_chaves", "preservar", "baixo", "uma chave Asaas por ambiente"),
    ("Login, sessão, 2FA e pausa", "app/entrar, lib/acesso", ("situacao_da_sessao",), "#122 pausa reversível; login-real wip SUBSTITUÍDO", "main", "Supabase Auth", "preservar; ligar senha vazada", "baixo", "entrar, 2FA, pausar e voltar sem perder autenticador"),
    ("Escolher loja e permissões", "app/escolher-loja, lib/acesso/menu.ts", ("selecionar_unidade", "tem_permissao"), "#143", "main", "vínculos", "preservar", "baixo", "vendedor de 2 lojas troca de loja; outra aba não conclui o rascunho (teste QA do Bob)"),
    ("Varredura sem efeitos (ronda)", "scripts/varrer-telas.mjs", (), "75395fa (travas da ficha do cliente) fora", "main + 75395fa", "—", "recuperar 75395fa", "baixo", "a ronda não abre telas que gravam no GET"),
    ("Crédito próprio / boleto", "—", (), "simulação em memória do Codex (03/12)", "nenhuma de produto", "contratos, parcelas, jurídico", "desenvolvimento novo depois das decisões", "alto", "ver 13 do pacote anterior"),
    ("MDM Apple corporativo", "—", (), "simulação em memória do Codex (03/12)", "nenhuma de produto", "ABM, fornecedor MDM", "desenvolvimento novo depois das decisões", "alto", "ver 14 do pacote anterior"),
]
l03 = [{"funcionalidade": a, "implementacao_atual_56a17da": b, "rpcs_e_definicoes": fn(*c) if c else "—", "implementacoes_anteriores_ou_alternativas": d,
        "melhor_implementacao": e, "dependencias": f_, "estrategia": g, "risco_de_regressao": h, "teste_obrigatorio": i} for a, b, c, d, e, f_, g, h, i in F]
escrever("03_MATRIZ_DE_FUNCOES_E_IMPLEMENTACOES.csv", "migrations da main (contagem de create function por nome), versoes.py, patches e 05", l03)

D = [
    ("A", "Cópias idênticas", "239 builds em ~/homologacao/versoes de 235 commits (4 recompilados com outra configuração)", "todos os commits estão no GitHub", "manter política de retenção (12)"),
    ("A", "Cópias idênticas", "272 clones e 60 worktrees do CI", "1 clone com 2 commits; patch-id idêntico a bcd0b860 e d33836fc", "descartáveis depois do lote integrado"),
    ("A", "Cópias idênticas", "migrations 20261126230100–230400 (ensaios locais) = 20261128203100–203400 da main", "diff vazio arquivo a arquivo", "não reaplicar as antigas"),
    ("A", "Cópias idênticas", "patches do ZIP de 30/11, ~/ci/pdv-patches, J13, TRF-leitor, recortes D-017/FIN-006/V6-foco", "92–100% das linhas na main; vários aplicam ao contrário", "nada a recuperar"),
    ("B", "Dependências e builds", "node_modules de ~1,2 GB em cada build e clone (~510 cópias)", "du 12:03", "reconstruível com npm ci"),
    ("C", "Evolução legítima", "130 funções SQL redefinidas por create or replace; concluir_venda 11 vezes, connect_worker_registrar_consulta 6, cancelar_venda 5, connect_registrar 5, loja_reservar 5, previsao_de_caixa 5", "modulos-historico.json", "sempre partir da última definição"),
    ("C", "Evolução legítima", "PR #119 e #121: o head difere da main porque a main evoluiu o mesmo código depois", "frases do head conferidas na main", "nada a recuperar"),
    ("C", "Evolução legítima", "testes do lote 01 (busca) reescritos mais rígidos na main", "busca.test.ts linhas 120 e 140", "nada a recuperar"),
    ("D", "Reimplementação desnecessária", "cadastro de cliente por 5 caminhos (cliente_salvar, venda_cadastrar_cliente, venda_vincular_cliente, nome solto no Connect, os_abrir com nome, loja_reservar com nome+WhatsApp)", "15 do pacote anterior", "unificar pelo cliente_id (integração, com migration de dados)"),
    ("D", "Reimplementação desnecessária", "telas do Connect refeitas no 'formato da demonstração' (CONNECT-m/n/o) enquanto as 19 páginas /demo e os _paineis da demo continuam no build", "git log CONNECT-m/n/o; app/demo", "retirar /demo do build de homologação (decisão)"),
    ("D", "Reimplementação desnecessária", "classe de campo de formulário definida localmente em 94 arquivos (const campo = …) e 27 arquivos com <button> cru apesar de Botao em ui.tsx", "git grep", "componente Campo em componentes/ui.tsx (11)"),
    ("D", "Reimplementação desnecessária", "contas bancárias feitas duas vezes em 18/11 (20:19 na main; 23:59 wip local)", "96566d3 × 20261118201911", "manter a da main"),
    ("E", "Implementações alternativas", "NF-e B2: local de 28/11 (tabela privado.nfe55_b2_operacoes) × main de 02/12 (nota_no_nome_atomica + venda_cadastro_rapido_atomico)", "a7d84a7, 7e92e887 × 20261202190500/221500", "a da main; descartar a local"),
    ("E", "Implementações alternativas", "Pix do site: Asaas (PAY-014a) e PicPay e-commerce (ADR-030) lado a lado", "intencional (ADR-030)", "manter; ligar o que tiver contrato"),
    ("E", "Implementações alternativas", "Pix do Connect: direto da Nogle × cliente na Asaas e depois Nogle pelo saldo (regra de 02/12)", "memória regra-pagamento-connect", "manter as duas com a regra"),
    ("F", "Incompletas que se complementam", "retenção Asaas do Bob completa o registro de estorno/contestação do #113 (a main registra, não segura a entrega)", "8366af1c × 20261128203400", "adaptar"),
    ("F", "Incompletas que se complementam", "piso absoluto do Bob completa a alçada de desconto da main", "c54b92c4", "adaptar com decisão do piso"),
    ("F", "Incompletas que se complementam", "QR Asaas do Codex completa PAY-015a", "aplica limpo", "recuperar"),
    ("F", "Incompletas que se complementam", "nascimento no assistente (057c8d5) completa a regra do banco que existe desde 09/11 em connect_registrar", "menções a nascimento em todas as 5 definições", "recuperar"),
    ("G", "Incompatíveis", "B2 local × banco atual: create function sem or replace falha (as 2 funções existem) e a tabela privado.nfe55_b2_operacoes não existe", "Supabase 05/12: b2_funcoes=2, b2_tabela_antiga=0", "não reaproveitar"),
    ("G", "Incompatíveis", "PR #140 × V6 da main (page.tsx, VitrineDaLoja.tsx)", "merge-tree com conflito", "não reaproveitar"),
    ("G", "Incompatíveis", "PR #92 @types/node 26 × Node 22.23.4 no servidor; #93 TypeScript 7; #107 eslint 10", "versões maiores", "só com teste de migração de ferramenta"),
    ("H", "Regressões", "nenhuma regressão comprovada por reverter código: 0 commits de revert, 0 funções SQL removidas sem recriar, arquivos de código removidos só os 8 ativos da V6", "modulos-historico.json; git log --diff-filter=D", "—"),
    ("H", "Regressões (perda intencional)", "fotos iPhone/POCO e texturas do globo da V6 removidas em 6650bb3 (direito de uso)", "branch local v6-fotos-fe2c719", "recuperável pelo Git só com licença"),
    ("H", "Defeito de integração (não regressão)", "assistente CONNECT-n (25/11) deixava avançar sem nascimento, regra do banco desde 09/11; achado no piloto em 05/12", "PILOTO-SC C6", "recuperar 057c8d5"),
    ("H", "Defeito de integração (não regressão)", "busca do PDV cortada a 360 px; achada no piloto em 05/12", "PILOTO-SC defeito 1", "recuperar 71a211b"),
]
escrever("04_DUPLICACOES_E_REGRESSOES.csv", "versoes.py, patch-id, cobertura_patch.py, modulos-historico.json, git grep e Supabase (05/12)",
         [{"tipo": a, "categoria": b, "achado": c, "evidencia": d, "decisao_proposta": e} for a, b, c, d, e in D])

X = [
    ("Login → funcionário → unidade → permissões", "Supabase Auth → contexto_sessao → vinculos → selecionar_unidade → tem_permissao(code, unidade_atual())", "sessão por JWT (sessao_id)", "—", "0 vínculos nas lojas comerciais: ninguém entra numa loja de verdade", "OK no código; falta dado", "vincular a equipe da SC"),
    ("Catálogo → estoque → preço → PDV", "produtos/variações → estoque_saldos/itens_serializados → preços vigentes → adicionar_item (reserva o IMEI)", "chave de idempotência por item", "—", "estoque de 10/11", "OK", "carga nova"),
    ("Venda → desconto → aprovação", "aplicar_desconto → aprovacoes_desconto (expira, ninguém aprova o próprio) → concluir_venda confere", "aprovação vinculada à venda", "piso do Bob adiciona triggers no item", "o trigger do piso pode recusar itens já no carrinho", "OK; piso a adaptar", "decidir o piso antes"),
    ("Venda → pagamento misto → caixa", "concluir_venda grava venda_pagamentos e caixa_movimentos (livro imutável) na mesma transação", "chave + advisory lock; OR004 para chave reaproveitada", "QA do Bob: outra aba troca a loja", "trocar a loja numa aba e concluir na outra", "OK (teste do Bob prova P0002)", "recuperar o teste"),
    ("Venda → estoque → IMEI → garantia", "concluir_venda baixa estoque_movimentos; itens_serializados.vendido; OS consulta o IMEI", "baixa uma vez", "—", "—", "OK", "—"),
    ("Venda → financeira → recebível", "concluir_venda (payjoy/aiva) → contas_a_receber + prazos_de_repasse → repasse parcial (#111)", "uma conta por venda", "—", "—", "OK", "arquivos reais das financeiras"),
    ("Venda → cliente → fiscal", "vendas.cliente_id → notas_solicitar → nota_aprovar (Dono) → emissor externo → registrar emissão", "pedido único por venda", "B2 da main; B2 local incompatível", "nota sem emissor integrado", "parcial", "Base ERP"),
    ("Venda → Ora Connect → Nogle", "SALDO: venda concluída → connect_registrar → fila → worker → Nogle → reconsulta 2min/10min/1h/6h → connect_resolver", "índice único connect_uma_recarga_em_curso (aguardando_operadora não bloqueia)", "057c8d5 corrige o passo do cliente", "LINK não pago fica aguardando para sempre; operação sem cliente_id", "parcial", "regra de expiração + cliente_id"),
    ("Pedido online → reserva → venda presencial", "loja_reservar (limites: 2 por WhatsApp, 20/h por loja, 24 h) → loja_pedido_atender → venda no PDV; pago pelo site no balcão (PAY-014b)", "uma venda por pedido (#129)", "retenção Asaas do Bob", "pedido com contestação pode ser entregue", "parcial", "adaptar a retenção"),
    ("Cancelamento → estoque → estorno → metas", "cancelar_venda / devolver_itens → estoque volta → estorno (manual ou Asaas) → painéis de metas recalculam pela venda", "estorno uma vez", "—", "estorno_pendente sem prazo; metas sem regra de bônus", "parcial", "prazo/alerta e D-014"),
    ("Assistência → cliente → aparelho → pagamento", "os_abrir (cliente_id ou nome) → orçamento → os_cobrar (venda) → entrega", "—", "—", "OS por nome solto duplica cliente", "parcial", "cliente_id obrigatório"),
    ("Integrações → worker → filas", "privado.integracoes_chaves → executar-* (cron) → filas no banco → receptores com token", "reivindicação de fila com trava", "—", "só avisos, identidade e connect no cron; os outros 8 workers fora", "configuração", "sim por worker"),
]
escrever("08_DEPENDENCIAS_ENTRE_MODULOS.csv", "código e migrations de 56a17da, 05 do pacote anterior, PILOTO-SC-05DEZ, Supabase 05/12",
         [{"cadeia": a, "como_funciona_na_main": b, "idempotencia_e_estado": c, "candidatos_de_fora_que_mexem": d, "conflito_ou_lacuna_quando_integrado": e, "situacao": f, "o_que_falta": g} for a, b, c, d, e, f, g in X])
