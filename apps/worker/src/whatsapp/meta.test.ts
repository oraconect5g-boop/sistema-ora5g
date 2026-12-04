// O adaptador da Cloud API do WhatsApp (WHATS-b) com o transporte SIMULADO: nada sai para a Meta. Os corpos seguem os
// exemplos da documentação oficial (lida em 03/12/2026; as URLs no cabeçalho de meta.ts), com números, ids e textos
// FICTÍCIOS. O vetor do segredo do aviso é o mesmo do teste do site (apps/plataforma/src/lib/whatsapp/aviso.test.ts).
import { describe, expect, it } from "vitest";

import type { PedidoHttp, RespostaHttp } from "../connect/transporte.ts";
import {
  assinaturaConfere, clienteDaMeta, corpoDoModelo, corpoDoTexto, impressaoDoSegredo, modeloDaMeta, resultadoDoEnvio, ROTULO_DO_SEGREDO_DO_AVISO,
  segredoDoAviso,
} from "./meta.ts";

const SEGREDO_DO_APP = "segredo-do-app-ficticio-0123456789";
const CORPO = Buffer.from('{"object":"whatsapp_business_account","entry":[]}', "utf8");

describe("o segredo e a assinatura do aviso", () => {
  it("o segredo derivado e a impressão digital (o mesmo vetor do site)", () => {
    expect(ROTULO_DO_SEGREDO_DO_AVISO).toBe("ora5g/whatsapp/aviso-v1");
    expect(segredoDoAviso(SEGREDO_DO_APP)).toBe("0ea76f48b76201b579000bed130760df50722686e2693ed579236b7c2acbc790");
    expect(impressaoDoSegredo(segredoDoAviso(SEGREDO_DO_APP))).toBe("77b16795c12dac3af0123600413d518b5ba784a740fab4c3f0744da98e4cc0f0");
  });

  it("X-Hub-Signature-256: sha256= mais o HMAC do corpo com o segredo do app; qualquer diferença não confere", () => {
    const certa = "sha256=dc2ae1c563e20493f2c233986d2ebec8120bae06b2f68c84162e2c2755a55cd0";
    expect(assinaturaConfere(CORPO, certa, SEGREDO_DO_APP)).toBe(true);
    expect(assinaturaConfere(Buffer.concat([CORPO, Buffer.from(" ")]), certa, SEGREDO_DO_APP)).toBe(false);
    expect(assinaturaConfere(CORPO, certa, `${SEGREDO_DO_APP}x`)).toBe(false);
    for (const ruim of [null, undefined, "", certa.toUpperCase(), certa.slice(0, -1), `sha1=${certa.slice(7)}`, `${certa} `]) {
      expect(assinaturaConfere(CORPO, ruim, SEGREDO_DO_APP), String(ruim)).toBe(false);
    }
    expect(assinaturaConfere(CORPO, certa, "")).toBe(false);
  });
});

describe("os corpos do envio", () => {
  it("texto: messaging_product, recipient_type individual, to com o número, sem prévia do link; sem número, recipient com o BSUID", () => {
    expect(corpoDoTexto({ waId: "5541987650001", usuario: "BR.ficticio1" }, "Olá!")).toEqual({
      messaging_product: "whatsapp", recipient_type: "individual", to: "5541987650001", type: "text", text: { preview_url: false, body: "Olá!" },
    });
    expect(corpoDoTexto({ waId: null, usuario: "BR.ficticio1" }, "Olá!")).toMatchObject({ recipient: "BR.ficticio1" });
    expect(corpoDoTexto({ waId: null, usuario: null }, "Olá!")).toBeNull();
    expect(corpoDoTexto({ waId: "5541987650001", usuario: null }, "   ")).toBeNull();
    expect(corpoDoTexto({ waId: "5541987650001", usuario: null }, "x".repeat(4097))).toBeNull();
  });

  it("modelo: o nome, o idioma e os campos do corpo por posição ou por nome; o documento no cabeçalho", () => {
    expect(corpoDoModelo({ waId: "5541987650001", usuario: null }, { nome: "pedido_pronto", idioma: "pt_BR", formato: "POSITIONAL", parametros: ["1", "2"] }, ["Carla", "123"]))
      .toEqual({
        messaging_product: "whatsapp", recipient_type: "individual", to: "5541987650001", type: "template",
        template: { name: "pedido_pronto", language: { code: "pt_BR" }, components: [{ type: "body", parameters: [{ type: "text", text: "Carla" }, { type: "text", text: "123" }] }] },
      });
    expect(corpoDoModelo({ waId: "5541987650001", usuario: null }, { nome: "pos_venda", idioma: "pt_BR", formato: "NAMED", parametros: ["nome"] }, ["Carla"]))
      .toMatchObject({ template: { components: [{ type: "body", parameters: [{ type: "text", parameter_name: "nome", text: "Carla" }] }] } });
    expect(corpoDoModelo({ waId: "5541987650001", usuario: null }, { nome: "nota_fiscal", idioma: "pt_BR", formato: "POSITIONAL", parametros: ["1"] }, ["Carla"],
      { link: "https://assinado.invalid/nota.pdf", nomeDoArquivo: "nota-801.pdf" })).toMatchObject({
      template: { components: [
        { type: "header", parameters: [{ type: "document", document: { link: "https://assinado.invalid/nota.pdf", filename: "nota-801.pdf" } }] },
        { type: "body", parameters: [{ type: "text", text: "Carla" }] },
      ] },
    });
    // Sem campos: sem components. Campos que não batem ou vazios: nada é montado.
    expect(corpoDoModelo({ waId: "5541987650001", usuario: null }, { nome: "ok", idioma: "pt_BR", formato: "POSITIONAL", parametros: [] }, []))
      .toEqual({ messaging_product: "whatsapp", recipient_type: "individual", to: "5541987650001", type: "template", template: { name: "ok", language: { code: "pt_BR" } } });
    expect(corpoDoModelo({ waId: "5541987650001", usuario: null }, { nome: "ok", idioma: "pt_BR", formato: "POSITIONAL", parametros: ["1"] }, [])).toBeNull();
    expect(corpoDoModelo({ waId: "5541987650001", usuario: null }, { nome: "ok", idioma: "pt_BR", formato: "POSITIONAL", parametros: ["1"] }, [" "])).toBeNull();
  });
});

describe("a resposta do envio", () => {
  const resposta = (status: number, corpo: unknown): RespostaHttp => ({ tipo: "resposta", status, corpo });
  const erro = (code: number, status = 400) => resposta(status, { error: { message: "texto da Meta (não é gravado)", type: "OAuthException", code, fbtrace_id: "Aficticio" } });

  it("aceita: o id da mensagem e o wa_id ou o user_id devolvidos", () => {
    expect(resultadoDoEnvio(resposta(200, { messaging_product: "whatsapp", contacts: [{ input: "5541987650001", wa_id: "5541987650001" }], messages: [{ id: "wamid.FICTICIO.1" }] })))
      .toEqual({ tipo: "aceita", id: "wamid.FICTICIO.1", waId: "5541987650001", usuario: null });
    expect(resultadoDoEnvio(resposta(200, { contacts: [{ input: "BR.ficticio1", user_id: "BR.ficticio1" }], messages: [{ id: "wamid.FICTICIO.2" }] })))
      .toEqual({ tipo: "aceita", id: "wamid.FICTICIO.2", waId: null, usuario: "BR.ficticio1" });
    // 200 sem o id: pode ter saído.
    expect(resultadoDoEnvio(resposta(200, { messages: [] })).tipo).toBe("sem_resposta");
  });

  it("os códigos de erro: esperar e tentar de novo, o token (para a rodada), o modelo (lê a lista de novo), a conta e as recusas", () => {
    for (const codigo of [4, 80007, 130429, 131056, 131000, 131016, 131057]) expect(resultadoDoEnvio(erro(codigo)), String(codigo)).toMatchObject({ tipo: "nada_saiu", pararRodada: false });
    for (const codigo of [0, 190]) expect(resultadoDoEnvio(erro(codigo, 401)), String(codigo)).toMatchObject({ tipo: "nada_saiu", pararRodada: true });
    for (const codigo of [132000, 132001, 132012, 132015, 132016]) expect(resultadoDoEnvio(erro(codigo)), String(codigo)).toMatchObject({ tipo: "recusada", refazerModelos: true, pararRodada: false });
    for (const codigo of [368, 131031]) expect(resultadoDoEnvio(erro(codigo, 403)), String(codigo)).toMatchObject({ tipo: "recusada", pararRodada: true });
    expect(resultadoDoEnvio(erro(131047))).toEqual({ tipo: "recusada", motivo: "A janela de 24 horas fechou: só um modelo aprovado pode ir agora", codigo: 131047, refazerModelos: false, pararRodada: false });
    expect(resultadoDoEnvio(erro(131026))).toMatchObject({ tipo: "recusada", motivo: "A Meta não consegue entregar a este número" });
    expect(resultadoDoEnvio(erro(100))).toMatchObject({ tipo: "recusada", motivo: "A Meta recusou a mensagem (código 100)" });
    // O texto da Meta nunca vai para o motivo.
    expect(JSON.stringify(resultadoDoEnvio(erro(100)))).not.toContain("texto da Meta");
  });

  it("sem resposta clara: 5xx sem código conhecido pode ter saído; sem conexão, nada saiu; 429 sem código, esperar", () => {
    expect(resultadoDoEnvio(resposta(502, null)).tipo).toBe("sem_resposta");
    expect(resultadoDoEnvio(erro(131000, 500)).tipo).toBe("nada_saiu");
    expect(resultadoDoEnvio({ tipo: "falha", enviada: false, motivo: "x" })).toMatchObject({ tipo: "nada_saiu", pararRodada: false });
    expect(resultadoDoEnvio({ tipo: "falha", enviada: true, motivo: "x" }).tipo).toBe("sem_resposta");
    expect(resultadoDoEnvio(resposta(429, null)).tipo).toBe("nada_saiu");
  });
});

describe("os modelos da conta", () => {
  // O formato da lista de message_templates (campos name, language, status, category, components, parameter_format, id).
  const EXEMPLO = {
    name: "pedido_pronto", parameter_format: "POSITIONAL", language: "pt_BR", status: "APPROVED", category: "UTILITY", id: "1000000000000001",
    components: [
      { type: "HEADER", format: "TEXT", text: "Pedido pronto" },
      { type: "BODY", text: "Olá {{1}}, seu pedido {{2}} está pronto. Até logo, {{1}}!", example: { body_text: [["Carla", "123"]] } },
      { type: "FOOTER", text: "Ora 5G" },
      { type: "BUTTONS", buttons: [{ type: "QUICK_REPLY", text: "Obrigado" }, { type: "URL", text: "Ver", url: "https://ora5g.com.br/loja" }] },
    ],
  };

  it("no formato do banco: os campos do corpo na ordem (sem repetir), o cabeçalho e o que pede valor que o sistema não manda", () => {
    expect(modeloDaMeta(EXEMPLO)).toEqual({
      nome: "pedido_pronto", idioma: "pt_BR", id: "1000000000000001", categoria: "UTILITY", situacao: "APPROVED", formato: "POSITIONAL",
      corpo: "Olá {{1}}, seu pedido {{2}} está pronto. Até logo, {{1}}!", parametros: ["1", "2"], cabecalho: "texto", extras_com_variavel: false,
    });
    expect(modeloDaMeta({ ...EXEMPLO, parameter_format: "NAMED", components: [{ type: "BODY", text: "Oi {{nome}}, a nota {{numero}}." }, { type: "HEADER", format: "DOCUMENT" }] }))
      .toMatchObject({ formato: "NAMED", parametros: ["nome", "numero"], cabecalho: "documento", extras_com_variavel: false });
    expect(modeloDaMeta({ ...EXEMPLO, components: [{ type: "HEADER", format: "TEXT", text: "Pedido {{1}}" }, { type: "BODY", text: "x" }] })?.extras_com_variavel).toBe(true);
    expect(modeloDaMeta({ ...EXEMPLO, components: [{ type: "BODY", text: "x" }, { type: "BUTTONS", buttons: [{ type: "URL", url: "https://x.invalid/{{1}}" }] }] })?.extras_com_variavel).toBe(true);
    expect(modeloDaMeta({ ...EXEMPLO, components: [{ type: "BODY", text: "x" }, { type: "CAROUSEL", cards: [] }] })?.extras_com_variavel).toBe(true);
    expect(modeloDaMeta({ ...EXEMPLO, components: [{ type: "HEADER", format: "LOCATION" }] })).toMatchObject({ cabecalho: "outro", corpo: null, parametros: [] });
  });

  it("o que não dá para guardar fica de fora", () => {
    for (const ruim of [null, [], { ...EXEMPLO, name: "Pedido Pronto" }, { ...EXEMPLO, language: "português" }, { ...EXEMPLO, id: 1 }, { ...EXEMPLO, status: "approved" },
      { ...EXEMPLO, components: [{ type: "BODY", text: Array.from({ length: 21 }, (_, i) => `{{${i + 1}}}`).join(" ") }] }]) {
      expect(modeloDaMeta(ruim), JSON.stringify(ruim).slice(0, 60)).toBeNull();
    }
  });

  it("a lista pelo cursor after, com o token no cabeçalho; o erro do token para a rodada; mais de 500 não grava", async () => {
    const pedidos: PedidoHttp[] = [];
    const paginas: RespostaHttp[] = [
      { tipo: "resposta", status: 200, corpo: { data: [EXEMPLO, { name: "ruim" }], paging: { cursors: { before: "A", after: "B" }, next: "https://graph.invalid/proxima" } } },
      { tipo: "resposta", status: 200, corpo: { data: [{ ...EXEMPLO, name: "outro", id: "2" }], paging: { cursors: { before: "B", after: "C" } } } },
    ];
    const meta = clienteDaMeta(async (p) => { pedidos.push(p); return paginas.shift() as RespostaHttp; }, { contaId: "100000000000001", numeroId: "109876543210", token: "EAAficticio" });
    const lista = await meta.listarModelos();
    expect(lista).toMatchObject({ tipo: "lista", ignorados: 1 });
    expect(lista.tipo === "lista" && lista.modelos.map((m) => m.nome)).toEqual(["pedido_pronto", "outro"]);
    expect(pedidos.map((p) => [p.metodo, p.caminho, p.token])).toEqual([
      ["GET", "/100000000000001/message_templates?fields=name%2Clanguage%2Cstatus%2Ccategory%2Ccomponents%2Cparameter_format%2Cid&limit=100", "EAAficticio"],
      ["GET", "/100000000000001/message_templates?fields=name%2Clanguage%2Cstatus%2Ccategory%2Ccomponents%2Cparameter_format%2Cid&limit=100&after=B", "EAAficticio"],
    ]);

    const semToken = clienteDaMeta(async () => ({ tipo: "resposta", status: 401, corpo: { error: { code: 190 } } }), { contaId: "1", numeroId: "2", token: "x" });
    expect(await semToken.listarModelos()).toEqual({ tipo: "falha", motivo: "A chave do WhatsApp venceu ou foi trocada (token)", pararRodada: true });
    const semFim = clienteDaMeta(async () => ({ tipo: "resposta", status: 200, corpo: { data: [], paging: { cursors: { after: "X" }, next: "https://graph.invalid/p" } } }),
      { contaId: "1", numeroId: "2", token: "x" });
    expect(await semFim.listarModelos()).toMatchObject({ tipo: "falha", pararRodada: false });
  });

  it("o envio vai para /<número>/messages com o token; sem destinatário, nada é chamado", async () => {
    const pedidos: PedidoHttp[] = [];
    const meta = clienteDaMeta(async (p) => {
      pedidos.push(p);
      return { tipo: "resposta", status: 200, corpo: { contacts: [{ wa_id: "5541987650001" }], messages: [{ id: "wamid.FICTICIO.9" }] } };
    }, { contaId: "100000000000001", numeroId: "109876543210", token: "EAAficticio" });
    expect(await meta.enviarTexto({ waId: "5541987650001", usuario: null }, "Oi")).toMatchObject({ tipo: "aceita", id: "wamid.FICTICIO.9" });
    expect(pedidos[0]).toMatchObject({ metodo: "POST", caminho: "/109876543210/messages", token: "EAAficticio" });
    expect(await meta.enviarTexto({ waId: null, usuario: null }, "Oi")).toMatchObject({ tipo: "recusada" });
    expect(pedidos).toHaveLength(1);
  });
});
