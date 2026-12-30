// Rota de envio do documento da nota (lote L10a) com a sessão, o Storage e o banco SIMULADOS: o que ela confere
// antes de gravar e para onde volta em cada caso. As regras do banco estão em packages/banco/src/notas.test.ts.
import { beforeEach, describe, expect, it, vi } from "vitest";

const PEDIDO = "00000000-0000-4000-9000-0000000000f1";
const VENDA = "00000000-0000-4000-9000-0000000000f2";
const ORG = "00000000-0000-4000-9000-0000000000a1";
const LOJA = "00000000-0000-4000-9000-0000000000b1";
const CHAVE = "41261111222333000181650010000007011123456781";
const cenario = vi.hoisted(() => ({
  nota: null as Record<string, unknown> | null,
  permissoes: new Set<string>(),
  unidade: "",
  envio: { error: null as null | { statusCode?: string } },
  rpc: { data: "doc" as unknown, error: null as null | { code: string; message?: string } },
  enviados: [] as { caminho: string; tipo: string }[],
  chamadas: [] as { nome: string; argumentos: Record<string, unknown> }[],
  venda: { data: { total_centavos: 123_456 } as unknown, error: null as unknown },
  leuVenda: 0,
}));
vi.mock("next/headers", () => ({ cookies: async () => ({ getAll: () => [], set: () => undefined }) }));
vi.mock("next/navigation", () => ({ redirect: (d: string) => { throw new Error(`redirecionou para ${d}`); } }));
vi.mock("../../../../lib/acesso/sessao", () => ({
  FalhaDoServico: class extends Error {},
  obterSessao: async () => ({
    usuario: { id: "u" },
    molde: { permissoes: cenario.permissoes },
    situacao: { usuario_ativo: true, sessao_no_turno: true, unidade_id: cenario.unidade, unidade_nome: "Loja", turno_termina_em: "2026-11-14T23:00:00Z" },
    supabase: {
      from: (tabela: string) => ({ select: () => ({ eq: () => ({ maybeSingle: async () => {
        if (tabela === "vendas") { cenario.leuVenda += 1; return cenario.venda; }
        return { data: cenario.nota, error: null };
      } }) }) }),
      storage: { from: () => ({ upload: async (caminho: string, _b: unknown, o: { contentType: string }) => { cenario.enviados.push({ caminho, tipo: o.contentType }); return cenario.envio; } }) },
      rpc: async (nome: string, argumentos: Record<string, unknown>) => { cenario.chamadas.push({ nome, argumentos }); return cenario.rpc; },
    },
  }),
}));

import { POST } from "./route";

const pedir = (arquivo: Blob | null, extras: Record<string, string> = {}, origem = "https://ora5g.com.br") => {
  const dados = new FormData();
  if (arquivo) dados.set("arquivo", new File([arquivo], "nota.pdf"));
  for (const [k, v] of Object.entries(extras)) dados.set(k, v);
  return new Request(`https://ora5g.com.br/notas/${PEDIDO}/documentos`, { method: "POST", body: dados, headers: { origin: origem, host: "ora5g.com.br" } });
};
const destino = async (r: Promise<Response>) => {
  try { const resposta = await r; return `status ${resposta.status}`; } catch (e) { return (e as Error).message.replace("redirecionou para ", ""); }
};
const contexto = { params: Promise.resolve({ id: PEDIDO }) };

beforeEach(() => {
  cenario.permissoes = new Set(["nota.aprovar"]); cenario.unidade=LOJA;
  cenario.nota = { id: PEDIDO, organizacao_id: ORG, unidade_id: LOJA, venda_id: VENDA, situacao: "emitida", chave_acesso: CHAVE };
  cenario.envio = { error: null };
  cenario.rpc = { data: "doc", error: null };
  cenario.enviados = [];
  cenario.chamadas = [];
  cenario.venda = { data: { total_centavos: 123_456 }, error: null };
  cenario.leuVenda = 0;
  vi.spyOn(console, "error").mockImplementation(() => undefined);
});

describe("/notas/[id]/documentos (L10a)", () => {
  it("sem permissão ou unidade do turno divergente rejeita antes de upload ou RPC",async()=>{
    cenario.permissoes.clear();
    expect(await destino(POST(pedir(new Blob(["%PDF-1.7"])),contexto))).toBe("status 403");
    cenario.permissoes.add("nota.aprovar"); cenario.unidade="00000000-0000-4000-9000-0000000000b2";
    expect(await destino(POST(pedir(new Blob(["%PDF-1.7"])),contexto))).toBe("status 403");
    expect(cenario.enviados).toHaveLength(0);expect(cenario.chamadas).toHaveLength(0);
  });
  it("PDF conferido vai para o Storage no caminho da nota e o banco registra com o SHA-256", async () => {
    expect(await destino(POST(pedir(new Blob(["%PDF-1.7 fictício"])), contexto))).toBe(`/vendas/${VENDA}?nota=documento_pdf`);
    expect(cenario.enviados).toHaveLength(1);
    expect(cenario.enviados[0]?.caminho).toMatch(new RegExp(`^${ORG}/${LOJA}/${PEDIDO}/[0-9a-f-]{36}\\.pdf$`));
    expect(cenario.chamadas[0]).toMatchObject({ nome: "notas_anexar_documento_na_chave", argumentos: { p_chave_esperada: CHAVE, p_pedido: PEDIDO, p_tipo: "pdf", p_protocolo: null } });
    expect(String(cenario.chamadas[0]?.argumentos.p_sha256)).toMatch(/^[0-9a-f]{64}$/);
  });

  it("chave corrigida no intervalo volta com aviso e mantém chave esperada capturada",async()=>{
    cenario.rpc={data:null,error:{code:"OR004",message:"A chave da nota mudou durante o envio; reabra e confira o documento"}};
    expect(await destino(POST(pedir(new Blob(["%PDF-1.7"])),contexto))).toBe(`/vendas/${VENDA}?erro_nota=documento_chave_mudou`);
    expect(cenario.chamadas[0]?.argumentos.p_chave_esperada).toBe(CHAVE);
    expect(cenario.enviados).toHaveLength(1);
  });

  it("outra origem é recusada; nota não emitida, arquivo errado, falha do Storage e erro do banco voltam com a mensagem", async () => {
    expect(await destino(POST(pedir(new Blob(["%PDF-1.7"]), {}, "https://outro-site.com"), contexto))).toBe("status 403");
    cenario.nota = { ...cenario.nota, situacao: "aprovada" };
    expect(await destino(POST(pedir(new Blob(["%PDF-1.7"])), contexto))).toBe(`/vendas/${VENDA}?erro_nota=dados`);
    cenario.nota = { ...cenario.nota, situacao: "emitida" };
    expect(await destino(POST(pedir(new Blob(["<html></html>"])), contexto))).toBe(`/vendas/${VENDA}?erro_nota=documento_tipo`);
    expect(await destino(POST(pedir(new Blob([`<nfeProc xmlns="http://www.portalfiscal.inf.br/nfe"><NFe><infNFe Id="NFe${CHAVE.replace(/1$/, "2")}"></infNFe></NFe></nfeProc>`])), contexto))).toBe(`/vendas/${VENDA}?erro_nota=documento_outra_nota`);
    cenario.envio = { error: { statusCode: "403" } };
    expect(await destino(POST(pedir(new Blob(["%PDF-1.7"])), contexto))).toBe(`/vendas/${VENDA}?erro_nota=falha`);
    cenario.envio = { error: null };
    cenario.rpc = { data: null, error: { code: "22023", message: "Esta nota já tem outro protocolo registrado" } };
    expect(await destino(POST(pedir(new Blob(["%PDF-1.7"]), { protocolo: "141260000123456" }), contexto))).toBe(`/vendas/${VENDA}?erro_nota=protocolo_outro`);
    cenario.nota = null;
    expect(await destino(POST(pedir(new Blob(["%PDF-1.7"])), contexto))).toBe("status 404");
  });
});

// T8: XML fictício de NF-e 55, mesma chave e protocolo; só muda o vNF ou a finalidade. Nada é emitido nem enviado.
describe("/notas/[id]/documentos: vNF da NF-e 55 (T8)", () => {
  const CHAVE55 = "41261111222333000181550010000007011123456781";
  const nfe = (fin = "<finNFe>1</finNFe>", vnf = "1234.56") => new Blob([
    `<nfeProc xmlns="http://www.portalfiscal.inf.br/nfe"><NFe><infNFe Id="NFe${CHAVE55}"><ide><mod>55</mod>${fin}</ide><emit><CNPJ>11222333000181</CNPJ></emit>` +
    `<total><ICMSTot><vNF>${vnf}</vNF></ICMSTot></total></infNFe></NFe><protNFe><infProt><chNFe>${CHAVE55}</chNFe><nProt>141260000123456</nProt></infProt></protNFe></nfeProc>`]);
  const venda55 = (extra: Record<string, unknown> = {}) => { cenario.nota = { ...cenario.nota, chave_acesso: CHAVE55, tipo: "venda", ...extra }; };

  it("vNF certo é guardado; um centavo a mais é recusado antes do Storage; o B2 do cadastro (complemento_atomico) também confere", async () => {
    venda55();
    expect(await destino(POST(pedir(nfe()), contexto))).toBe(`/vendas/${VENDA}?nota=documento_xml`);
    expect(cenario.enviados).toHaveLength(1);
    expect(await destino(POST(pedir(nfe(undefined, "1234.57")), contexto))).toBe(`/vendas/${VENDA}?erro_nota=documento_valor`);
    expect(cenario.enviados).toHaveLength(1);
    venda55({ complemento_atomico: true });
    expect(await destino(POST(pedir(nfe(undefined, "1234.57")), contexto))).toBe(`/vendas/${VENDA}?erro_nota=documento_valor`);
    expect(await destino(POST(pedir(nfe()), contexto))).toBe(`/vendas/${VENDA}?nota=documento_xml`);
    expect(cenario.enviados).toHaveLength(2);
  });

  it("finNFe ausente, inválido ou repetido é recusado antes do Storage; 2/3/4 válidos não comparam o total", async () => {
    venda55();
    for (const fin of ["", "<finNFe>9</finNFe>", "<finNFe>1</finNFe><finNFe>1</finNFe>"]) {
      expect(await destino(POST(pedir(nfe(fin)), contexto)), fin).toBe(`/vendas/${VENDA}?erro_nota=documento_finalidade`);
    }
    expect(cenario.enviados).toHaveLength(0);
    for (const fin of ["2", "3", "4"]) {
      expect(await destino(POST(pedir(nfe(`<finNFe>${fin}</finNFe>`, "1.00")), contexto)), fin).toBe(`/vendas/${VENDA}?nota=documento_xml`);
    }
    expect(cenario.enviados).toHaveLength(3);
    for (const fin of ["5", "6"]) {
      expect(await destino(POST(pedir(nfe(`<finNFe>${fin}</finNFe>`, "1.00")), contexto)), fin).toBe(`/vendas/${VENDA}?erro_nota=documento_finalidade_fora_fluxo`);
    }
    expect(cenario.enviados).toHaveLength(3);
    expect(cenario.leuVenda).toBe(0);
  });

  it("J06: vNF só em comentário não conta e XML sem o namespace oficial é recusado, antes do Storage", async () => {
    venda55();
    const comentado = (await nfe().text()).replace("<vNF>1234.56</vNF>", "<!-- <vNF>1234.56</vNF> -->");
    expect(await destino(POST(pedir(new Blob([comentado])), contexto))).toBe(`/vendas/${VENDA}?erro_nota=documento_valor`);
    const semNamespace = (await nfe().text()).replace(' xmlns="http://www.portalfiscal.inf.br/nfe"', "");
    expect(await destino(POST(pedir(new Blob([semNamespace])), contexto))).toBe(`/vendas/${VENDA}?erro_nota=documento_tipo`);
    expect(cenario.enviados).toHaveLength(0);
  });

  it("pedido de devolução não usa o total da venda; venda que não responde vira falha, sem guardar; PDF e NFC-e seguem como antes", async () => {
    venda55({ tipo: "devolucao" });
    expect(await destino(POST(pedir(nfe(undefined, "1.00")), contexto))).toBe(`/vendas/${VENDA}?nota=documento_xml`);
    expect(cenario.leuVenda).toBe(0);
    venda55();
    cenario.venda = { data: null, error: { code: "57014" } };
    expect(await destino(POST(pedir(nfe()), contexto))).toBe(`/vendas/${VENDA}?erro_nota=falha`);
    expect(await destino(POST(pedir(new Blob(["%PDF-1.7 fictício"])), contexto))).toBe(`/vendas/${VENDA}?nota=documento_pdf`);
    cenario.nota = { ...cenario.nota, chave_acesso: CHAVE };
    expect(await destino(POST(pedir(new Blob([`<NFe xmlns="http://www.portalfiscal.inf.br/nfe"><infNFe Id="NFe${CHAVE}"></infNFe></NFe>`])), contexto))).toBe(`/vendas/${VENDA}?nota=documento_xml`);
    expect(cenario.leuVenda).toBe(1);
    expect(cenario.enviados).toHaveLength(3);
  });
});
