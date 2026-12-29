import { describe, expect, it } from "vitest";

import { montarMenu, PAGINAS_REAIS, PERMISSOES_DO_MENU } from "./menu";

// Permissões de cada papel no banco (matriz do ADR-002, papel_permissoes), só as que o menu usa.
const PAPEL = {
  vendedor: ["locacao.vender", "venda.registrar", "caixa.abrir", "estoque.consultar", "connect.operar", "cliente.buscar", "crm.atender", "metas.ver_propria", "os.abrir", "ia.sugerir"],
  // Sem nota.aprovar desde 15/12 (ORA-FISC-002, a regra do dono de 28/11: só o dono aprova nota).
  gerente: ["mdm.consultar", "locacao.vender", "locacao.gerir", "venda.registrar", "venda.ver_unidade", "caixa.abrir", "caixa.conferir", "estoque.consultar", "connect.operar", "connect.gerir", "desconto.aprovar", "auditoria.ver", "cliente.buscar", "crm.atender", "pagamento.conciliar", "terminal.gerir", "metas.gerir", "metas.ver_unidade", "conta_pagar.gerir", "os.abrir", "os.gerir", "ia.sugerir", "ia.base", "ia.analisar", "equipe.ver_vendedores"],
  dono: ["mdm.consultar", "locacao.vender", "locacao.gerir", "venda.registrar", "venda.ver_unidade", "venda.ver_todas", "caixa.abrir", "caixa.conferir", "estoque.consultar", "connect.operar", "connect.gerir", "desconto.aprovar", "nota.aprovar", "auditoria.ver", "usuarios.gerir", "unidades.gerir", "catalogo.gerir", "cliente.buscar", "crm.atender", "pagamento.conciliar", "terminal.gerir", "metas.gerir", "metas.ver_unidade", "metas.ver_propria", "conta_pagar.gerir", "resultado.ver", "previsao.ver", "os.abrir", "os.gerir", "integracoes.chaves", "ia.sugerir", "ia.base", "ia.analisar", "ia.gerir", "equipe.ver_vendedores"],
  administrador: ["venda.ver_todas", "estoque.consultar", "auditoria.ver", "usuarios.gerir", "unidades.gerir", "catalogo.gerir"],
  tecnico: ["os.orcar"],
} as const;
const menu = (papel: keyof typeof PAPEL) => montarMenu(new Set(PAPEL[papel]));
/** Tudo o que a pessoa abre pelo menu: os itens e as guias que entraram no item do pai (T5f). */
const abertas = (m: ReturnType<typeof montarMenu>) => [...m.visiveis, ...Object.values(m.guias).flat()].sort();

describe("menu único das telas reais", () => {
  it("vendedor: vende, caixa, Connect, estoque e catálogo, sem a lista de Vendas (T5c); da gestão, só as próprias metas", () => {
    const m = menu("vendedor");
    expect(m.visiveis).toEqual(["inicio", "vender", "estoque", "transferencias", "reservas_site", "locacoes", "clientes", "agenda", "conversas", "ia", "caixa", "connect", "assistencia", "catalogo", "metas"]);
    expect(m.atalhos).toEqual(["inicio", "vender", "estoque", "transferencias"]);
    expect(m.grupos.map((g) => g.grupo)).toEqual(["Operação", "Clientes", "Estoque e catálogo", "Gestão"]);
    expect(m.grupos.find((g) => g.grupo === "Gestão")?.paginas).toEqual(["metas"]);
  });

  it("reservas do site (ONLINE-b): quem vende (dono, gerente e vendedor), no grupo Operação, sem tirar o estoque dos atalhos do celular", () => {
    for (const papel of ["dono", "gerente", "vendedor"] as const) expect(menu(papel).visiveis).toContain("reservas_site");
    for (const papel of ["administrador", "tecnico"] as const) expect(menu(papel).visiveis).not.toContain("reservas_site");
    expect(PAGINAS_REAIS.reservas_site).toMatchObject({ caminho: "/reservas-do-site", grupo: "Operação" });
    expect(menu("vendedor").atalhos).toEqual(["inicio", "vender", "estoque", "transferencias"]);
  });

  it("metas (G4b): dono e gerente (a loja e a equipe, guia do Financeiro, T5g) e vendedor (as próprias, item sozinho), no grupo Gestão; administrador e técnico não", () => {
    for (const papel of ["dono", "gerente"] as const) expect(menu(papel).guias.financeiro).toContain("metas");
    expect(menu("vendedor").visiveis).toContain("metas");
    for (const papel of ["administrador", "tecnico"] as const) expect(abertas(menu(papel))).not.toContain("metas");
    expect(PAGINAS_REAIS.metas).toMatchObject({ caminho: "/metas", grupo: "Gestão", icone: "metas" });
    expect(menu("gerente").guias.financeiro?.slice(0, 2)).toEqual(["relatorios", "metas"]);
  });

  it("contas a pagar (L8a): dono e gerente, guia do Financeiro (T5g) depois das metas; vendedor, administrador e técnico não", () => {
    for (const papel of ["dono", "gerente"] as const) expect(menu(papel).guias.financeiro).toContain("contas_pagar");
    for (const papel of ["vendedor", "administrador", "tecnico"] as const) expect(abertas(menu(papel))).not.toContain("contas_pagar");
    expect(PAGINAS_REAIS.contas_pagar).toMatchObject({ caminho: "/contas-a-pagar", grupo: "Gestão", icone: "contas" });
    expect(menu("gerente").guias.financeiro?.slice(0, 3)).toEqual(["relatorios", "metas", "contas_pagar"]);
  });

  it("resultado do mês (L8b): só o dono, guia do Financeiro (T5g) depois das contas a pagar; gerente, vendedor, administrador e técnico não", () => {
    expect(menu("dono").guias.financeiro).toContain("resultado");
    for (const papel of ["gerente", "vendedor", "administrador", "tecnico"] as const) expect(abertas(menu(papel))).not.toContain("resultado");
    expect(PAGINAS_REAIS.resultado).toMatchObject({ caminho: "/resultado", grupo: "Gestão", icone: "resultado" });
    expect(menu("dono").guias.financeiro?.slice(0, 4)).toEqual(["relatorios", "metas", "contas_pagar", "resultado"]);
  });

  it("previsão de caixa (L8c): só o dono, guia do Financeiro (T5g) depois do resultado do mês; gerente, vendedor, administrador e técnico não", () => {
    expect(menu("dono").guias.financeiro).toContain("previsao");
    for (const papel of ["gerente", "vendedor", "administrador", "tecnico"] as const) expect(abertas(menu(papel))).not.toContain("previsao");
    expect(PAGINAS_REAIS.previsao).toMatchObject({ caminho: "/previsao", grupo: "Gestão", icone: "previsao" });
    expect(menu("dono").guias.financeiro?.slice(0, 5)).toEqual(["relatorios", "metas", "contas_pagar", "resultado", "previsao"]);
  });

  it("financeiro numa tela só (T5g, pedido do dono de 14/12): um item, com as telas da gestão financeira de guia, por papel", () => {
    const telas = ["relatorios", "metas", "contas_pagar", "resultado", "previsao", "conciliacao", "recebiveis", "financeiras", "maquininhas", "operacao"] as const;
    for (const pagina of telas) expect(PAGINAS_REAIS[pagina].guiaDe).toBe("financeiro");
    expect(menu("dono").guias.financeiro).toEqual([...telas]);
    expect(menu("gerente").guias.financeiro).toEqual(["relatorios", "metas", "contas_pagar", "conciliacao", "recebiveis", "financeiras", "maquininhas", "operacao"]);
    expect(menu("administrador").guias.financeiro).toEqual(["relatorios", "operacao"]);
    for (const papel of ["dono", "gerente", "administrador"] as const) {
      expect(menu(papel).visiveis).toContain("financeiro");
      for (const pagina of telas) expect(menu(papel).visiveis).not.toContain(pagina);
    }
    // Sem o Financeiro, a tela fica com o item dela sozinho: o vendedor com as metas; quem só concilia, com as três telas dele.
    expect(menu("vendedor").guias.financeiro).toBeUndefined();
    expect(montarMenu(new Set(["pagamento.conciliar"])).visiveis).toEqual(expect.arrayContaining(["conciliacao", "recebiveis", "financeiras"]));
    expect(menu("dono").grupos.find((g) => g.grupo === "Gestão")?.paginas).toEqual(["financeiro", "aprovacoes", "entregas", "auditoria"]);
    expect(menu("gerente").grupos.find((g) => g.grupo === "Gestão")?.paginas).toEqual(["financeiro", "aprovacoes", "auditoria"]);
  });

  it("gerente: aprovações, auditoria e equipe restrita; notas só para o dono", () => {
    const m = menu("gerente");
    expect(m.visiveis).toEqual(expect.arrayContaining(["vender", "vendas"]));
    expect(m.visiveis).toContain("aprovacoes");
    expect(m.guias.aprovacoes).toBeUndefined();
    expect(menu("dono").guias.aprovacoes).toEqual(["notas"]);
    expect(m.visiveis).toContain("auditoria");
    expect(m.visiveis).toContain("equipe");
    expect(m.grupos.find((g) => g.grupo === "Administração")?.paginas).toEqual(["equipe"]);
    expect(m.atalhos).toEqual(["inicio", "vender", "aprovacoes", "vendas"]);
  });

  it("equipe (T5e): quem gere a equipe (dono e administrador) ou consulta vendedores na loja (dono e gerente); vendedor e técnico não", () => {
    for (const papel of ["dono", "administrador", "gerente"] as const) expect(menu(papel).visiveis).toContain("equipe");
    for (const papel of ["vendedor", "tecnico"] as const) expect(menu(papel).visiveis).not.toContain("equipe");
    expect(montarMenu(new Set(["equipe.ver_vendedores"])).visiveis).toContain("equipe");
    // Banco sem a migration do T5e: ninguém tem a permissão, e o gerente volta a não ver a equipe.
    expect(montarMenu(new Set(PAPEL.gerente.filter((p) => p !== "equipe.ver_vendedores"))).visiveis).not.toContain("equipe");
  });

  it("dono vê tudo (menos o Funil, fora do menu desde o T5i, e o Vender, T5c); administrador não vende, mas vê vendas, equipe e auditoria", () => {
    expect(abertas(menu("dono"))).toEqual(Object.keys(PAGINAS_REAIS).filter((p) => p !== "funil" && p !== "vender").sort());
    const admin = menu("administrador");
    expect(admin.visiveis).not.toContain("vender");
    expect(admin.visiveis).not.toContain("caixa");
    expect(admin.visiveis).toEqual(expect.arrayContaining(["vendas", "equipe", "auditoria", "estoque"]));
  });

  it("financeiro (#65): gerente, dono e administrador; vendedor e técnico não (abrir caixa não libera)", () => {
    expect(menu("gerente").visiveis).toContain("financeiro");
    expect(menu("dono").visiveis).toContain("financeiro");
    expect(menu("administrador").visiveis).toContain("financeiro");
    expect(menu("vendedor").visiveis).not.toContain("financeiro");
    expect(menu("tecnico").visiveis).not.toContain("financeiro");
    expect(menu("gerente").grupos.find((g) => g.grupo === "Gestão")?.paginas[0]).toBe("financeiro");
  });

  it("lojas da rede (L2): dono e administrador, como guia da Equipe e lojas (T5h); gerente, vendedor e técnico não", () => {
    expect(menu("dono").guias.equipe).toEqual(["lojas", "integracoes"]);
    expect(menu("administrador").guias.equipe).toEqual(["lojas"]);
    for (const papel of ["gerente", "vendedor", "tecnico"] as const) expect(abertas(menu(papel))).not.toContain("lojas");
    expect(menu("dono").grupos.find((g) => g.grupo === "Administração")?.paginas).toEqual(["equipe"]);
    expect(PAGINAS_REAIS.lojas.grupo).toBe("Administração");
  });

  it("central de integrações (INTEG-CENTRAL, ADR-026): só o dono, guia da Equipe e lojas depois das lojas (T5h); administrador (que gere a Ora Connect), gerente, vendedor e técnico não", () => {
    expect(menu("dono").guias.equipe).toContain("integracoes");
    for (const papel of ["administrador", "gerente", "vendedor", "tecnico"] as const) expect(abertas(menu(papel))).not.toContain("integracoes");
    expect(abertas(montarMenu(new Set(["integracoes.gerir", "usuarios.gerir"])))).not.toContain("integracoes");
    expect(PAGINAS_REAIS.integracoes).toMatchObject({ caminho: "/integracoes", grupo: "Administração", icone: "integracoes", titulo: "Central de integrações" });
    expect(menu("dono").atalhos).not.toContain("integracoes");
  });

  it("cadastro de produtos (L3a): dono e administrador, como guia do Catálogo (T5f); gerente e vendedor só veem o catálogo", () => {
    for (const papel of ["dono", "administrador"] as const) {
      expect(menu(papel).guias.catalogo).toEqual(["produtos"]);
      expect(menu(papel).visiveis).not.toContain("produtos");
    }
    for (const papel of ["gerente", "vendedor", "tecnico"] as const) expect(abertas(menu(papel))).not.toContain("produtos");
    expect(PAGINAS_REAIS.produtos.grupo).toBe("Estoque e catálogo");
  });

  it("catálogo (T5f, pedido do dono de 14/12): um item só, \"Catálogo\", com o cadastro de guia; quem só vê o catálogo fica como antes", () => {
    expect(PAGINAS_REAIS.catalogo).toMatchObject({ titulo: "Catálogo", caminho: "/catalogo" });
    expect(PAGINAS_REAIS.produtos.guiaDe).toBe("catalogo");
    expect(menu("dono").grupos.find((g) => g.grupo === "Estoque e catálogo")?.paginas).toEqual(["catalogo"]);
    expect(menu("administrador").grupos.find((g) => g.grupo === "Estoque e catálogo")?.paginas).toEqual(["catalogo"]);
    for (const papel of ["gerente", "vendedor", "tecnico"] as const) {
      expect(menu(papel).visiveis).toContain("catalogo");
      expect(menu(papel).guias.catalogo).toBeUndefined();
    }
    for (const papel of Object.keys(PAPEL) as (keyof typeof PAPEL)[]) expect(menu(papel).atalhos).not.toContain("produtos");
  });

  it("técnico: o início, a assistência (L12a) e o catálogo; nunca fica sem menu", () => {
    expect(menu("tecnico").visiveis).toEqual(["inicio", "assistencia", "catalogo"]);
    expect(menu("tecnico").atalhos).toEqual(["inicio", "assistencia", "catalogo"]);
  });

  it("no máximo 4 atalhos e cada página em um grupo só; a guia nunca é item quando o pai é (T5f)", () => {
    for (const papel of Object.keys(PAPEL) as (keyof typeof PAPEL)[]) {
      const m = menu(papel);
      expect(m.atalhos.length).toBeLessThanOrEqual(4);
      expect(m.grupos.flatMap((g) => g.paginas).sort()).toEqual([...m.visiveis].sort());
      for (const [pai, guias] of Object.entries(m.guias)) {
        expect(m.visiveis).toContain(pai);
        for (const guia of guias) {
          expect(m.visiveis).not.toContain(guia);
          expect(PAGINAS_REAIS[guia].guiaDe).toBe(pai);
        }
      }
    }
  });

  it("clientes (L5a): quem atende (dono, gerente e vendedor) busca e abre a ficha; administrador e técnico não", () => {
    for (const papel of ["dono", "gerente", "vendedor"] as const) expect(menu(papel).visiveis).toContain("clientes");
    for (const papel of ["administrador", "tecnico"] as const) expect(menu(papel).visiveis).not.toContain("clientes");
    expect(PAGINAS_REAIS.clientes.grupo).toBe("Clientes");
    for (const papel of ["dono", "gerente", "vendedor"] as const) expect(menu(papel).visiveis).toContain("agenda");
    for (const papel of ["administrador", "tecnico"] as const) expect(menu(papel).visiveis).not.toContain("agenda");
  });

  it("menu por papel (T5c, pedido do dono de 14/12): o dono vê Vendas e não vê Vender; o vendedor vê Vender e não vê Vendas; o gerente vê os dois", () => {
    expect(menu("dono").visiveis).toContain("vendas");
    expect(menu("dono").visiveis).not.toContain("vender");
    expect(menu("dono").atalhos).toEqual(["inicio", "aprovacoes", "vendas", "financeiro"]);
    expect(menu("vendedor").visiveis).toContain("vender");
    expect(menu("vendedor").visiveis).not.toContain("vendas");
    expect(menu("gerente").visiveis).toEqual(expect.arrayContaining(["vender", "vendas"]));
    // Administrador como antes: só a lista (não vende); técnico, nenhum dos dois.
    expect(menu("administrador").visiveis).toContain("vendas");
    expect(menu("administrador").visiveis).not.toContain("vender");
    for (const pagina of ["vender", "vendas"] as const) expect(menu("tecnico").visiveis).not.toContain(pagina);
    // A regra é por permissão, não pelo nome do papel: quem vê a rede não tem o Vender no menu, mesmo registrando vendas.
    const daRede = montarMenu(new Set(["venda.registrar", "venda.ver_todas"])).visiveis;
    expect(daRede).toContain("vendas");
    expect(daRede).not.toContain("vender");
    expect(montarMenu(new Set(["venda.registrar", "venda.ver_unidade"])).visiveis).toEqual(expect.arrayContaining(["vender", "vendas"]));
    expect(montarMenu(new Set(["venda.registrar", "venda.ver_propria"])).visiveis).not.toContain("vendas");
  });

  it("estoque e transferências (T5d, pedido do dono de 14/12): na Operação, logo abaixo do Vender; para o dono (sem o Vender), logo depois do Início", () => {
    for (const pagina of ["estoque", "transferencias"] as const) expect(PAGINAS_REAIS[pagina].grupo).toBe("Operação");
    const operacao = (papel: keyof typeof PAPEL) => menu(papel).grupos.find((g) => g.grupo === "Operação")?.paginas;
    expect(operacao("vendedor")?.slice(0, 4)).toEqual(["inicio", "vender", "estoque", "transferencias"]);
    expect(operacao("gerente")?.slice(0, 5)).toEqual(["inicio", "vender", "estoque", "transferencias", "vendas"]);
    expect(operacao("dono")?.slice(0, 4)).toEqual(["inicio", "estoque", "transferencias", "vendas"]);
    expect(operacao("administrador")?.slice(0, 4)).toEqual(["inicio", "estoque", "transferencias", "vendas"]);
    // Na barra do celular, o vendedor fica com Estoque e Transferências logo depois do Vender; a gerência e o dono continuam
    // com as Aprovações e as Vendas.
    expect(menu("vendedor").atalhos).toEqual(["inicio", "vender", "estoque", "transferencias"]);
    expect(menu("gerente").atalhos).toEqual(["inicio", "vender", "aprovacoes", "vendas"]);
    expect(menu("dono").atalhos).toEqual(["inicio", "aprovacoes", "vendas", "financeiro"]);
    expect(menu("tecnico").visiveis).toEqual(["inicio", "assistencia", "catalogo"]);
  });

  it("aprovações e equipe (T5h, pedido do dono de 14/12): um item só para cada tela, com as guias; quem só tem uma das permissões fica com o item dela sozinho", () => {
    expect(PAGINAS_REAIS.aprovacoes).toMatchObject({ titulo: "Aprovações", caminho: "/aprovacoes", grupo: "Gestão" });
    expect(PAGINAS_REAIS.equipe).toMatchObject({ titulo: "Equipe e lojas", caminho: "/equipe", grupo: "Administração" });
    expect(PAGINAS_REAIS.notas.guiaDe).toBe("aprovacoes");
    for (const pagina of ["lojas", "integracoes"] as const) expect(PAGINAS_REAIS[pagina].guiaDe).toBe("equipe");
    expect(menu("dono").guias.aprovacoes).toEqual(["notas"]);
    expect(menu("gerente").guias.aprovacoes).toBeUndefined();
    for (const papel of ["dono", "gerente"] as const) expect(menu(papel).visiveis).not.toContain("notas");
    // Sem o aprovar nota (como o gerente depois do T4b), o item fica só com os descontos; só com as notas, o item delas.
    expect(montarMenu(new Set(["desconto.aprovar"])).guias.aprovacoes).toBeUndefined();
    expect(montarMenu(new Set(["nota.aprovar"])).visiveis).toEqual(["inicio", "catalogo", "notas"]);
    // Só as lojas ou só a central: o item delas, sozinho, como antes.
    expect(montarMenu(new Set(["unidades.gerir"])).visiveis).toContain("lojas");
    expect(montarMenu(new Set(["integracoes.chaves"])).visiveis).toContain("integracoes");
    expect(menu("administrador").grupos.find((g) => g.grupo === "Administração")?.paginas).toEqual(["equipe"]);
  });

  it("funil (T5i): fora do menu de todos a pedido do dono (14/12), sem apagar a tela; a Agenda continua", () => {
    for (const papel of Object.keys(PAPEL) as (keyof typeof PAPEL)[]) {
      expect(menu(papel).visiveis).not.toContain("funil");
      expect(menu(papel).atalhos).not.toContain("funil");
    }
    // Nem com todas as permissões do menu; o endereço continua o mesmo (a Agenda, a ficha e a conversa levam até ele).
    expect(montarMenu(new Set(PERMISSOES_DO_MENU)).visiveis).not.toContain("funil");
    expect(PAGINAS_REAIS.funil).toMatchObject({ caminho: "/crm", grupo: "Clientes" });
  });

  it("conversas do WhatsApp (WHATS-b): quem atende (dono, gerente e vendedor), no grupo Clientes, sem tirar o estoque dos atalhos do celular", () => {
    for (const papel of ["dono", "gerente", "vendedor"] as const) expect(menu(papel).visiveis).toContain("conversas");
    for (const papel of ["administrador", "tecnico"] as const) expect(menu(papel).visiveis).not.toContain("conversas");
    expect(PAGINAS_REAIS.conversas).toMatchObject({ caminho: "/atendimento", grupo: "Clientes", icone: "conversas", titulo: "Conversas do WhatsApp" });
    expect(menu("vendedor").grupos.find((g) => g.grupo === "Clientes")?.paginas).toEqual(["clientes", "agenda", "conversas", "ia"]);
    expect(menu("vendedor").atalhos).toEqual(["inicio", "vender", "estoque", "transferencias"]);
  });

  it("assistente de IA (ADR-031): quem atende (dono, gerente e vendedor), em Clientes, depois das conversas; administrador e técnico não; fora dos atalhos", () => {
    for (const papel of ["dono", "gerente", "vendedor"] as const) expect(menu(papel).visiveis).toContain("ia");
    for (const papel of ["administrador", "tecnico"] as const) expect(menu(papel).visiveis).not.toContain("ia");
    expect(PAGINAS_REAIS.ia).toMatchObject({ caminho: "/ia", grupo: "Clientes", icone: "ia", titulo: "Assistente de IA" });
    // Qualquer uma das quatro permissões abre a tela (a tela mostra só a parte de cada uma); o banco confere de novo.
    for (const permissao of ["ia.sugerir", "ia.base", "ia.analisar", "ia.gerir"]) expect(montarMenu(new Set([permissao])).visiveis).toContain("ia");
    // Banco sem a migration da IA: ninguém tem as permissões, e o item não aparece (nem para quem atende).
    expect(montarMenu(new Set(["crm.atender", "cliente.buscar", "venda.registrar"])).visiveis).not.toContain("ia");
    for (const papel of ["dono", "gerente", "vendedor"] as const) expect(menu(papel).atalhos).not.toContain("ia");
  });

  it("conciliação e maquininhas (L7a): gerência da loja (dono e gerente), guias do Financeiro (T5g); vendedor, administrador e técnico não", () => {
    for (const papel of ["dono", "gerente"] as const) expect(menu(papel).guias.financeiro).toEqual(expect.arrayContaining(["conciliacao", "maquininhas"]));
    for (const papel of ["vendedor", "administrador", "tecnico"] as const) expect(abertas(menu(papel))).not.toContain("conciliacao");
    expect(PAGINAS_REAIS.conciliacao.grupo).toBe("Gestão");
  });

  it("assistência (L12a): quem recebe aparelho (dono, gerente, vendedor) e o técnico, em Operação; administrador não", () => {
    for (const papel of ["dono", "gerente", "vendedor", "tecnico"] as const) expect(menu(papel).visiveis).toContain("assistencia");
    expect(menu("administrador").visiveis).not.toContain("assistencia");
    expect(menu("tecnico").visiveis).toEqual(["inicio", "assistencia", "catalogo"]);
    expect(PAGINAS_REAIS.assistencia).toMatchObject({ grupo: "Operação", caminho: "/assistencia", icone: "assistencia" });
  });

  it("recebíveis (L8e): quem concilia (dono e gerente), guia do Financeiro (T5g); vendedor, administrador e técnico não", () => {
    for (const papel of ["dono", "gerente"] as const) expect(menu(papel).guias.financeiro).toContain("recebiveis");
    for (const papel of ["vendedor", "administrador", "tecnico"] as const) expect(abertas(menu(papel))).not.toContain("recebiveis");
    expect(PAGINAS_REAIS.recebiveis).toMatchObject({ grupo: "Gestão", caminho: "/pagamentos/recebiveis" });
  });
});

it("locações usam as permissões existentes da loja, sem retirar atalhos do celular",()=>{
  for(const papel of ["vendedor","gerente","dono"] as const) expect(menu(papel).visiveis).toContain("locacoes");
  for(const papel of ["administrador","tecnico"] as const) expect(menu(papel).visiveis).not.toContain("locacoes");
  expect(montarMenu(new Set(["locacao.gerir"])).visiveis).toContain("locacoes");
  expect(menu("vendedor").atalhos).toEqual(["inicio","vender","estoque","transferencias"]);
});

it("MDM corporativo: só dono e gerente consultam, sem atalhos extras do celular",()=>{
  for(const p of ["dono","gerente"] as const)expect(menu(p).visiveis).toContain("mdm");
  for(const p of ["administrador","vendedor","tecnico"] as const)expect(menu(p).visiveis).not.toContain("mdm");
});
