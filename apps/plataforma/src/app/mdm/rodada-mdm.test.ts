import { beforeEach, it, expect, vi } from "vitest";
import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { cpfValido, imeiValido } from "@ora5g/dominio";
import Pagina from "./page";
import { lerCadastroMdm } from "./regras";
const c = vi.hoisted(() => ({
  permissoes: new Set<string>(),
  rpc: vi.fn(),
  unidade: "00000000-0000-4000-8000-000000000001",
}));
vi.mock("../../lib/acesso/sessao", () => ({
  obterSessao: async () => ({
    molde: { permissoes: c.permissoes },
    situacao: { unidade_id: c.unidade, unidade_nome: "Loja Fictícia" },
    supabase: { rpc: c.rpc },
  }),
}));
vi.mock("../../componentes/MoldeReal", () => ({
  MoldeReal: ({ children }: { children: ReactNode }) => children,
}));
beforeEach(() => {
  c.permissoes.clear();
  c.rpc.mockReset();
});
const render = async (query: { apos?: string; unidade?: string } = {}) =>
  renderToStaticMarkup(await Pagina({ searchParams: Promise.resolve(query) }));
it("sem consulta não lista e não oferece cadastro", async () => {
  const html = await render();
  expect(html).toContain("Seu papel não consulta");
  expect(html).not.toContain("Registrar patrimônio");
  expect(c.rpc).not.toHaveBeenCalled();
});
it("gerente vê lista vazia da loja, sem formulário", async () => {
  c.permissoes.add("mdm.consultar");
  c.rpc.mockResolvedValue({ data: [], error: null });
  const html = await render();
  expect(html).toContain("Nenhum aparelho declarado nesta loja");
  expect(html).not.toContain("Registrar patrimônio");
  expect(c.rpc).toHaveBeenCalledExactlyOnceWith("mdm_listar_pagina", { p_unidade_esperada: c.unidade });
});
it("dono vê cadastro e inscrição não verificada", async () => {
  c.permissoes.add("mdm.consultar");
  c.permissoes.add("mdm.cadastrar");
  c.rpc.mockResolvedValue({
    error: null,
    data: [
      {
        id: c.unidade,
        patrimonio: "FICTICIO-1",
        plataforma: "android",
        situacao: "inscricao_nao_verificada",
      },
    ],
  });
  const html = await render();
  expect(html).toContain("Registrar patrimônio");
  expect(html).toContain("FICTICIO-1");
  expect(html).toContain("Não verificada");
});
it.each([
  { error: { code: "erro" }, data: null },
  { error: null, data: { invalido: true } },
])("erro ou formato desconhecido não vira frota vazia", async (result) => {
  c.permissoes.add("mdm.consultar");
  c.rpc.mockResolvedValue(result);
  const html = await render();
  expect(html).toContain("Consulta indisponível");
  expect(html).not.toContain("Nenhum aparelho declarado");
});
const formulario = (patrimonio: string, termo: string) => {
  const d = new FormData();
  for (const [k, v] of Object.entries({
    patrimonio,
    termo,
    chave: "chave-ficticia-01",
    plataforma: "android",
    unidade: c.unidade,
    corporativo: "sim",
  }))
    d.set(k, v);
  return d;
};
it.each([
  ["CPF", "11144477735", cpfValido],
  ["IMEI", "490154203237518", imeiValido],
] as const)(
  "servidor deve recusar %s de exemplo no patrimônio",
  (_, codigo, validador) => {
    expect(validador(codigo)).toBe(true);
    expect(lerCadastroMdm(formulario(codigo, "TERMO-001")) === null).toBe(true);
  },
);
it("servidor deve recusar termo sem referência", () =>
  expect(lerCadastroMdm(formulario("ORA-01", "------")) === null).toBe(true));

it("navega por UUID sem expor o patrimônio no link e não repete o primeiro da próxima página", async () => {
  c.permissoes.add("mdm.consultar");
  const linhas = Array.from({ length: 51 }, (_, i) => ({
    id: `00000000-0000-4000-8000-${String(i + 1).padStart(12, "0")}`,
    patrimonio: `ORA-${String(i + 1).padStart(3, "0")}`,
    plataforma: "android", situacao: "inscricao_nao_verificada",
  }));
  c.rpc.mockResolvedValueOnce({data: linhas, error: null}).mockResolvedValueOnce({data: linhas.slice(50), error: null});
  const primeira = await render();
  const cursor = linhas[49]!.id;
  expect(primeira).toContain("Próxima página");
  expect(primeira).toContain("apos=" + cursor);
  expect(primeira).toContain("ORA-050");
  expect(primeira).not.toContain("ORA-051");
  const ultima = await render({unidade: c.unidade, apos: cursor});
  expect(c.rpc).toHaveBeenLastCalledWith("mdm_listar_pagina", {p_unidade_esperada: c.unidade, p_apos: cursor});
  expect(ultima).toContain("ORA-051");
  expect(ultima).not.toContain("Próxima página");
});

it("link de outro turno não carrega a lista da loja atual", async () => {
  c.permissoes.add("mdm.consultar");
  const html = await render({unidade:"00000000-0000-4000-8000-000000000002",apos:c.unidade});
  expect(html).toContain("Consulta indisponível");
  expect(html).toContain("Voltar ao início");
  expect(c.rpc).not.toHaveBeenCalled();
});

it("código antigo que coincide com identificador pessoal não aparece na tela", async () => {
  c.permissoes.add("mdm.consultar");
  c.rpc.mockResolvedValue({data:[{id:c.unidade,patrimonio:"11144477735",plataforma:"android",situacao:"inscricao_nao_verificada"}],error:null});
  const html = await render();
  expect(html).toContain("Código a revisar");
  expect(html).not.toContain("11144477735");
});

it("lote acima de 51, ID repetido ou linha inválida falha fechado, sem paginação ou cadastro confirmado", async () => {
  c.permissoes.add("mdm.consultar");
  const linhas = Array.from({ length: 52 }, (_, i) => ({
    id: `00000000-0000-4000-8000-${String(i + 1).padStart(12, "0")}`,
    patrimonio: `ORA-${String(i + 1).padStart(3, "0")}`,
    plataforma: "android", situacao: "inscricao_nao_verificada",
  }));
  for (const data of [linhas, [linhas[0], linhas[0]], [{ ...linhas[0], situacao: "inscrito" }]]) {
    c.rpc.mockResolvedValueOnce({ data, error: null });
    const html = await render();
    expect(html).toContain("Consulta indisponível");
    expect(html).not.toContain("Próxima página");
    expect(html).not.toContain("ORA-001");
  }
});

it("Apple: mostra apenas leitura histórica confirmada da página e mantém inscrição não verificada",async()=>{
 c.permissoes.add("mdm.consultar");
 c.rpc.mockResolvedValueOnce({error:null,data:[{id:c.unidade,patrimonio:"IPHONE-TESTE",plataforma:"apple",situacao:"inscricao_nao_verificada"}]})
  .mockResolvedValueOnce({error:null,data:[{ativoId:c.unidade,inscricaoReportada:true,supervisionado:null,lidaEm:"2026-12-31T12:00:00Z"}]});
 const html=await render();
 expect(html).toContain("Inscrição reportada em leitura histórica");
 expect(html).toContain("Não comprova gestão atual");
 expect(html).toContain("Não verificada");
 expect(c.rpc).toHaveBeenLastCalledWith("mdm_apple_leituras",{p_unidade_esperada:c.unidade,p_ativos:[c.unidade]});
});
it("Apple: erro, outro ativo e campos privados não viram prova",async()=>{
 for(const r of [{error:{code:"PGRST202"},data:null},{error:null,data:[{ativoId:"11111111-0000-4000-8000-000000000002",inscricaoReportada:true,supervisionado:true,lidaEm:"2026-12-31T12:00:00Z"}]},
 {error:null,data:[{ativoId:c.unidade,inscricaoReportada:true,supervisionado:true,lidaEm:"2026-12-31T12:00:00Z",referencia:"PRIVADO-FICTICIO"}]}]){
  c.permissoes.add("mdm.consultar");c.rpc.mockReset();
  c.rpc.mockResolvedValueOnce({error:null,data:[{id:c.unidade,patrimonio:"IPHONE-TESTE",plataforma:"apple",situacao:"inscricao_nao_verificada"}]}).mockResolvedValueOnce(r);
  const html=await render();expect(html).toContain("Leitura Apple indisponível");expect(html).not.toContain("Inscrição reportada em leitura histórica");expect(html).not.toContain("PRIVADO-FICTICIO");
 }
});
