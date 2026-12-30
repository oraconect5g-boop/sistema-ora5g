// Ordem de serviço da assistência técnica (lote L12a: ORA-OS-001, ORA-OS-002 e ORA-OS-005 em parte). Abertura com o
// cliente da rede e o aparelho, custódia loja → técnico → loja, devolução e cancelamento, fotos no bucket privado,
// contato para o aviso pelo WhatsApp e quem vê. Banco em memória com todas as migrations; dados FICTÍCIOS. Cada teste
// numa transação desfeita.
import type { PGlite } from "@electric-sql/pglite";
import { randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { comDigitoLuhn, comoUsuario, cpf, criarBanco, migrations, reversao, type Sessao } from "./banco-de-teste";
import { ids, montarCenario } from "./cenario";
import { cat, montarCatalogo } from "./cenario-catalogo";

let db: PGlite;
beforeAll(async () => {
  db = await criarBanco();
  await montarCenario(db);
  await montarCatalogo(db);
});
beforeEach(async () => { await db.exec("begin"); });
afterEach(async () => { await db.exec("rollback"); });
afterAll(async () => { await db.close(); });

let sessoes = 0;
let chaves = 0;
const chave = (prefixo = "os") => `${prefixo}:${String(++chaves).padStart(5, "0")}`;
async function naLoja(usuario: string, unidade: string): Promise<Sessao> {
  const s = { usuario, sessao: `0512a000-0000-4000-8000-${String(++sessoes).padStart(12, "0")}` };
  await comoUsuario(db, s, () => db.query("select public.selecionar_unidade($1)", [unidade]));
  return s;
}
async function tentar<T>(s: Sessao, sql: string, params: unknown[] = []): Promise<{ v: T } | { codigo: string; mensagem: string }> {
  return comoUsuario(db, s, async () => {
    await db.exec("savepoint passo");
    try {
      const v = (await db.query<{ v: T }>(sql, params)).rows[0]?.v as T;
      await db.exec("release savepoint passo");
      return { v };
    } catch (e) {
      await db.exec("rollback to savepoint passo");
      await db.exec("release savepoint passo");
      return { codigo: (e as { code?: string }).code ?? "sem-codigo", mensagem: (e as Error).message };
    }
  });
}
async function valor<T>(s: Sessao, sql: string, params: unknown[] = []): Promise<T> {
  const r = await tentar<T>(s, sql, params);
  if ("codigo" in r) throw new Error(`${sql.slice(0, 70)} → ${r.mensagem} (${r.codigo})`);
  return r.v;
}
const codigo = async (s: Sessao, sql: string, params: unknown[] = []) => {
  const r = await tentar(s, sql, params);
  return "codigo" in r ? r.codigo : null;
};
const comoLinhas = (s: Sessao, sql: string, params: unknown[] = []) => comoUsuario(db, s, async () => (await db.query<Record<string, unknown>>(sql, params)).rows);

const hoje = () => new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo" }).format(new Date());
const somarDias = (dia: string, n: number) => new Date(new Date(`${dia}T12:00:00Z`).getTime() + n * 86_400_000).toISOString().slice(0, 10);
const ABRIR = "select public.os_abrir($1::jsonb, $2) as v";
const PASSO = "select public.os_custodia($1, $2, $3, $4) as v";
const FOTO = "select public.os_anexar_foto_classificada($1,$2,$3,'frente',(select id from public.os_eventos where os_id=$1 and tipo in ('aberta','recebida_na_loja') order by id desc limit 1),(select public.unidade_atual())) as v";
const CONTATO = "select public.os_contato_whatsapp($1, $2) as v";
let imeis = 0;
const imei = () => comDigitoLuhn(`35209900${String(800_000 + ++imeis).padStart(6, "0")}`);

async function cliente(s: Sessao, telefone = "41987650001") {
  return (await valor<{ id: string }>(s, "select public.cliente_salvar(null, $1::jsonb, null, $2) as v",
    [JSON.stringify({ tipo: "pessoa_fisica", nome: "Cliente da Assistência", documento: cpf(String(100_000_000 + ++imeis * 7)), telefone }), chave("cliente")])).id;
}
const dados = (clienteId: string, extra: Record<string, unknown> = {}) => ({
  cliente: clienteId, aparelho: "Galaxy A15", imei: imei(), defeito: "Tela não liga", estado: "Tampa traseira riscada",
  acessorios: ["carregador", "capa"], prazo: somarDias(hoje(), 7), ...extra,
});
async function abrir(s: Sessao, clienteId: string, extra: Record<string, unknown> = {}) {
  return valor<{ id: string; numero: number; repetida: boolean }>(s, ABRIR, [JSON.stringify(dados(clienteId, extra)), chave()]);
}
type Os = { local: string; situacao: string; assistencia_id: string | null; motivo_encerramento: string | null; encerrada: boolean };
const os = async (id: string) =>
  (await db.query<Os>("select local, situacao, assistencia_id, motivo_encerramento, encerrada_em is not null as encerrada from public.ordens_servico where id = $1", [id])).rows[0];
const eventos = async (id: string) =>
  (await db.query<{ tipo: string; de: string | null; para: string | null; em_nome: boolean; observacao: string | null }>(
    "select tipo, local_de as de, local_para as para, em_nome_do_tecnico as em_nome, observacao from public.os_eventos where os_id = $1 order by id", [id])).rows;

describe("abrir a ordem de serviço (L12a, ORA-OS-001)", () => {
  it("o vendedor abre com o cliente e o aparelho; a mesma chave devolve a mesma OS; o cliente ganha a finalidade assistência", async () => {
    const ana = await naLoja(ids.vendedorA, ids.lojaA);
    const c = await cliente(ana);
    const d = dados(c);
    const k = chave();
    const r = await valor<{ id: string; numero: number; repetida: boolean }>(ana, ABRIR, [JSON.stringify(d), k]);
    expect(r.repetida).toBe(false);
    expect(await valor(ana, ABRIR, [JSON.stringify(d), k])).toEqual({ ...r, repetida: true });
    expect(await codigo(ana, ABRIR, [JSON.stringify({ ...d, defeito: "Outro defeito" }), k])).toBe("OR004");
    const linha = (await db.query<Record<string, unknown>>(
      "select unidade_id, cliente_nome, contato_mascarado, aparelho, imei, defeito, estado_entrada, acessorios, prazo::text as prazo, local, situacao, aberta_por from public.ordens_servico where id = $1", [r.id])).rows[0];
    expect(linha).toMatchObject({
      unidade_id: ids.lojaA, cliente_nome: "Cliente da Assistência", aparelho: "Galaxy A15", imei: d.imei, defeito: "Tela não liga",
      estado_entrada: "Tampa traseira riscada", acessorios: ["capa", "carregador"], prazo: d.prazo, local: "loja", situacao: "aberta", aberta_por: ids.vendedorA,
    });
    expect(String(linha?.contato_mascarado)).not.toContain("987650001");
    expect((await db.query<{ f: string[] }>("select finalidades as f from public.clientes where id = $1", [c])).rows[0]?.f).toContain("assistencia");
    expect(await eventos(r.id)).toEqual([{ tipo: "aberta", de: null, para: "loja", em_nome: false, observacao: null }]);
    // O mesmo IMEI não tem duas OS abertas na rede, nem pela outra loja.
    const bia = await naLoja(ids.vendedorAB, ids.lojaB);
    expect(await codigo(bia, ABRIR, [JSON.stringify({ ...d, cliente: c }), chave()])).toBe("OR031");
    // Sem IMEI, pelo número de série.
    expect((await abrir(ana, c, { imei: null, serie: " sn-123 abc " })).repetida).toBe(false);
  });

  it("recusa o que falta ou não confere; cliente sem WhatsApp; quem não abre OS na loja do turno", async () => {
    const ana = await naLoja(ids.vendedorA, ids.lojaA);
    const c = await cliente(ana);
    for (const [extra, nome] of [
      [{ cliente: null }, "sem cliente"], [{ imei: "352099001700011" }, "IMEI inválido"], [{ imei: null, serie: null }, "sem identificação"],
      [{ aparelho: "x" }, "aparelho"], [{ defeito: "ab" }, "defeito"], [{ estado: "" }, "estado"], [{ acessorios: ["bateria"] }, "acessório"],
      [{ acessorios: "capa" }, "acessórios fora de lista"], [{ prazo: somarDias(hoje(), -1) }, "prazo passado"], [{ prazo: somarDias(hoje(), 91) }, "prazo longe"],
      [{ prazo: "14/11/2026" }, "prazo em outro formato"], [{ serie: "a" , imei: null }, "série curta"],
    ] as const) {
      expect(await codigo(ana, ABRIR, [JSON.stringify(dados(c, extra as Record<string, unknown>)), chave()]), nome).toBe("22023");
    }
    expect(await codigo(ana, ABRIR, [JSON.stringify(dados(randomUUID())), chave()])).toBe("P0002");
    // Cadastro antigo sem WhatsApp: a OS pede completar o cadastro.
    const antigo = await cliente(ana, "41987650002");
    await db.query("update privado.cliente_dados set telefone = null where cliente_id = $1", [antigo]);
    const semWhats = await tentar(ana, ABRIR, [JSON.stringify(dados(antigo)), chave()]);
    expect(semWhats).toMatchObject({ codigo: "22023" });
    expect("mensagem" in semWhats ? semWhats.mensagem : "").toContain("WhatsApp");
    // O técnico não abre OS; o vendedor da loja B não abre na loja A (abre na loja do turno).
    expect(await codigo(await naLoja(ids.tecnico, ids.assistencia), ABRIR, [JSON.stringify(dados(c)), chave()])).toBe("42501");
    const naB = await valor<{ id: string }>(await naLoja(ids.vendedorAB, ids.lojaB), ABRIR, [JSON.stringify(dados(c)), chave()]);
    expect((await db.query<{ u: string }>("select unidade_id as u from public.ordens_servico where id = $1", [naB.id])).rows[0]?.u).toBe(ids.lojaB);
  });
});

it("T12 por unidade — técnico não lê nem recebe OS enviada a outra assistência", async () => {
  const outra = "b3000000-0000-4000-8000-000000000001";
  await db.query("insert into public.unidades (id, organizacao_id, empresa_id, codigo, nome, tipo) values ($1,$2,$3,'assist2','Assistência B','assistencia')", [outra,ids.organizacao,ids.empresa]);
  const ana = await naLoja(ids.vendedorA, ids.lojaA);
  const c = await cliente(ana);
  const local = await abrir(ana,c);
  const externa = await abrir(ana,c);
  await valor(ana,PASSO,[local.id,"enviar_ao_tecnico",ids.assistencia,null]);
  await valor(ana,PASSO,[externa.id,"enviar_ao_tecnico",outra,null]);
  const tecnico = await naLoja(ids.tecnico, ids.assistencia);
  expect(await comoLinhas(tecnico,"select id from public.ordens_servico")).toEqual([{id: local.id}]);
  expect(await comoLinhas(tecnico,"select id from public.os_eventos where os_id=$1",[externa.id])).toEqual([]);
  // A recusa é indistinguível de uma OS inexistente.
  for (const id of [externa.id,randomUUID()]) {
    expect(await codigo(tecnico,PASSO,[id,"tecnico_recebeu",null,null])).toBe("P0002");
  }
  expect((await os(externa.id))?.local).toBe("a_caminho_do_tecnico");
  expect(await valor(tecnico,PASSO,[local.id,"tecnico_recebeu",null,null])).toBe(true);
});

describe("custódia: loja → técnico → loja (L12a, ORA-OS-002)", () => {
  it("ida e volta com o técnico, passo repetido não muda, fora de ordem é recusado; a trilha guarda tudo; devolver encerra", async () => {
    const ana = await naLoja(ids.vendedorA, ids.lojaA);
    const c = await cliente(ana);
    const { id } = await abrir(ana, c);
    expect(await codigo(ana, PASSO, [id, "enviar_ao_tecnico", ids.lojaB, null])).toBe("22023"); // não é assistência
    // Sem escolher, vai para a única assistência ativa da rede (o técnico central).
    expect(await valor(ana, PASSO, [id, "enviar_ao_tecnico", null, null])).toBe(true);
    expect(await valor(ana, PASSO, [id, "enviar_ao_tecnico", ids.assistencia, null])).toBe(false);
    expect(await codigo(ana, PASSO, [id, "loja_recebeu", null, null])).toBe("22023");
    expect(await codigo(ana, PASSO, [id, "tecnico_recebeu", null, null])).toBe("42501"); // vendedor não registra pelo técnico
    const tecnico = await naLoja(ids.tecnico, ids.assistencia);
    expect(await valor(tecnico, PASSO, [id, "tecnico_recebeu", null, null])).toBe(true);
    expect(await codigo(tecnico, PASSO, [id, "loja_recebeu", null, null])).toBe("42501"); // o técnico vê a OS, mas este passo é da loja
    const dono = await naLoja(ids.dono, ids.lojaA);
    expect(await codigo(dono, PASSO, [id, "tecnico_devolveu", null, null])).toBe("22023"); // em nome do técnico pede observação
    expect(await valor(dono, PASSO, [id, "tecnico_devolveu", null, "Técnico avisou por mensagem que mandou de volta"])).toBe(true);
    expect(await valor(ana, PASSO, [id, "loja_recebeu", null, null])).toBe(true);
    expect(await os(id)).toMatchObject({ local: "loja", situacao: "aberta", assistencia_id: ids.assistencia });
    expect(await valor(ana, "select public.os_assistencias() as v")).toEqual([{ id: ids.assistencia, nome: "Assistência" }]);
    expect(await codigo(tecnico, "select public.os_assistencias() as v")).toBe("42501");
    expect(await codigo(ana, PASSO, [id, "devolver_ao_cliente", null, "ok"])).toBe("22023");
    expect(await valor(ana, PASSO, [id, "devolver_ao_cliente", null, "Cliente desistiu do conserto"])).toBe(true);
    expect(await valor(ana, PASSO, [id, "devolver_ao_cliente", null, "Cliente desistiu do conserto"])).toBe(false);
    expect(await os(id)).toEqual({ local: "com_cliente", situacao: "devolvida", assistencia_id: ids.assistencia, motivo_encerramento: "Cliente desistiu do conserto", encerrada: true });
    expect(await codigo(ana, PASSO, [id, "enviar_ao_tecnico", ids.assistencia, null])).toBe("22023");
    expect((await eventos(id)).map((e) => [e.tipo, e.de, e.para, e.em_nome])).toEqual([
      ["aberta", null, "loja", false], ["enviada_ao_tecnico", "loja", "a_caminho_do_tecnico", false],
      ["recebida_pelo_tecnico", "a_caminho_do_tecnico", "com_tecnico", false], ["devolvida_pelo_tecnico", "com_tecnico", "a_caminho_da_loja", true],
      ["recebida_na_loja", "a_caminho_da_loja", "loja", false], ["devolvida_ao_cliente", "loja", "com_cliente", false],
    ]);
    // Encerrada, o mesmo aparelho pode voltar numa OS nova.
    const imeiDaPrimeira = (await db.query<{ imei: string }>("select imei from public.ordens_servico where id = $1", [id])).rows[0]?.imei;
    expect((await abrir(ana, c, { imei: imeiDaPrimeira })).repetida).toBe(false);
  });

  it("para onde vai: a única assistência ativa; com duas, escolher; sem nenhuma, cadastrar", async () => {
    const ana = await naLoja(ids.vendedorA, ids.lojaA);
    const c = await cliente(ana);
    const { id } = await abrir(ana, c);
    await db.query("select set_config('ora.motivo', 'Segunda assistência (teste)', true)");
    const segunda = (await db.query<{ id: string }>(
      "insert into public.unidades (organizacao_id, empresa_id, codigo, nome, tipo) values ($1, $2, 'assistencia-2', 'Assistência 2', 'assistencia') returning id",
      [ids.organizacao, ids.empresa])).rows[0]?.id ?? "";
    expect(await codigo(ana, PASSO, [id, "enviar_ao_tecnico", null, null])).toBe("22023");
    expect((await valor<{ id: string }[]>(ana, "select public.os_assistencias() as v")).map((a) => a.id).sort()).toEqual([ids.assistencia, segunda].sort());
    expect(await valor(ana, PASSO, [id, "enviar_ao_tecnico", segunda, null])).toBe(true);
    expect(await os(id)).toMatchObject({ local: "a_caminho_do_tecnico", assistencia_id: segunda });
    await db.query("update public.unidades set status = 'inativa' where tipo = 'assistencia'");
    const outra = await abrir(ana, c);
    const semNenhuma = await tentar(ana, PASSO, [outra.id, "enviar_ao_tecnico", null, null]);
    expect(semNenhuma).toMatchObject({ codigo: "22023" });
    expect("mensagem" in semNenhuma ? semNenhuma.mensagem : "").toContain("cadastre");
    expect(await valor(ana, "select public.os_assistencias() as v")).toEqual([]);
  });

  it("cancelar é da gerência e só antes de o aparelho sair da loja", async () => {
    const ana = await naLoja(ids.vendedorA, ids.lojaA);
    const dono = await naLoja(ids.dono, ids.lojaA);
    const c = await cliente(ana);
    const primeira = await abrir(ana, c);
    expect(await codigo(ana, PASSO, [primeira.id, "cancelar", null, "Aberta por engano"])).toBe("42501");
    expect(await codigo(dono, PASSO, [primeira.id, "cancelar", null, null])).toBe("22023");
    expect(await valor(dono, PASSO, [primeira.id, "cancelar", null, "Aberta por engano"])).toBe(true);
    expect(await os(primeira.id)).toMatchObject({ situacao: "cancelada", local: "com_cliente" });
    const segunda = await abrir(ana, c);
    await valor(ana, PASSO, [segunda.id, "enviar_ao_tecnico", ids.assistencia, null]);
    await valor(dono, PASSO, [segunda.id, "tecnico_recebeu", null, "Entregue em mãos"]);
    await valor(dono, PASSO, [segunda.id, "tecnico_devolveu", null, "Voltou pelo motoboy"]);
    await valor(ana, PASSO, [segunda.id, "loja_recebeu", null, null]);
    expect(await codigo(dono, PASSO, [segunda.id, "cancelar", null, "Engano"])).toBe("22023");
    expect(await codigo(ana, PASSO, [segunda.id, "passear", null, null])).toBe("22023");
  });
});

describe("quem vê e quem mexe (L12a)", () => {
  it("a loja da OS e a rede veem; outra loja e outra rede não; o técnico só depois que ela vai para a assistência", async () => {
    const ana = await naLoja(ids.vendedorA, ids.lojaA);
    const { id } = await abrir(ana, await cliente(ana));
    const ver = async (s: Sessao) => (await comoLinhas(s, "select id from public.ordens_servico")).map((l) => l.id);
    const verEventos = async (s: Sessao) => (await comoLinhas(s, "select os_id from public.os_eventos")).length;
    expect(await ver(ana)).toEqual([id]);
    expect(await ver(await naLoja(ids.dono, ids.lojaB))).toEqual([id]); // o dono vê a rede de qualquer loja do turno
    expect(await ver(await naLoja(ids.vendedorAB, ids.lojaB))).toEqual([]); // na loja B, a OS da A não aparece
    expect(await ver(await naLoja(ids.gerenteB, ids.lojaB))).toEqual([]);
    expect(await ver(await naLoja(ids.donoOutraOrg, ids.lojaOutraOrg))).toEqual([]);
    const tecnico = await naLoja(ids.tecnico, ids.assistencia);
    expect(await ver(tecnico)).toEqual([]);
    expect(await verEventos(tecnico)).toBe(0);
    // Antes de a OS ir para a assistência, o técnico nem a encontra (a OS sem assistência não é dele: nulo vale "não").
    expect(await codigo(tecnico, PASSO, [id, "tecnico_recebeu", null, null])).toBe("P0002");
    await valor(ana, PASSO, [id, "enviar_ao_tecnico", ids.assistencia, null]);
    expect(await ver(tecnico)).toEqual([id]);
    expect(await verEventos(tecnico)).toBe(2);
    // Ninguém escreve direto nas tabelas.
    for (const sql of ["update public.ordens_servico set local = 'loja'", "delete from public.os_eventos", "insert into public.os_fotos (organizacao_id, os_id, caminho, tipo, bytes, sha256, enviada_por) values (gen_random_uuid(), gen_random_uuid(), 'x', 'image/jpeg', 1, 'a', gen_random_uuid())"]) {
      expect(await codigo(ana, sql), sql).toBe("42501");
    }
  });

  it("fotos: só no caminho da OS, só imagem que chegou ao Storage, até 8, sem duplicar; quem lê a OS lê as fotos", async () => {
    const ana = await naLoja(ids.vendedorA, ids.lojaA);
    const { id } = await abrir(ana, await cliente(ana));
    const pasta = `${ids.organizacao}/${ids.lojaA}/${id}`;
    const ENVIAR = "insert into storage.objects (bucket_id, name, metadata) values ('os', $1, $2)";
    const enviar = async (s: Sessao, caminho: string, tipo = "image/jpeg") => codigo(s, ENVIAR, [caminho, JSON.stringify({ mimetype: tipo, size: 182_345 })]);
    const sha = "b".repeat(64);
    const primeira = `${pasta}/${randomUUID()}.jpg`;
    expect(await enviar(ana, primeira)).toBeNull();
    const f1 = await valor<string>(ana, FOTO, [id, primeira, sha]);
    expect(await valor(ana, FOTO, [id, primeira, sha])).toBe(f1);
    expect(await valor(ana,"select public.os_anexar_foto($1,$2,$3) v",[id,primeira,sha])).toBe(f1);
    expect(await codigo(ana,FOTO,[id,primeira,"c".repeat(64)])).toBe("OR004");
    expect((await db.query("select fase,lado from public.os_fotos where id=$1",[f1])).rows).toEqual([{fase:"entrada",lado:"frente"}]);
    expect(await codigo(ana, FOTO, [id, `${pasta}/${randomUUID()}.jpg`, sha])).toBe("P0002"); // não chegou ao Storage
    expect(await codigo(ana, FOTO, [id, `${ids.organizacao}/${ids.lojaA}/${randomUUID()}/${randomUUID()}.jpg`, sha])).toBe("22023");
    expect(await codigo(ana, FOTO, [id, primeira.replace(".jpg", ".gif"), sha])).toBe("22023");
    expect(await codigo(ana, FOTO, [id, `${pasta}/${randomUUID()}.jpg`, "xyz"])).toBe("22023");
    const pdf = `${pasta}/${randomUUID()}.png`;
    await enviar(ana, pdf, "application/pdf");
    expect(await codigo(ana, FOTO, [id, pdf, sha])).toBe("22023");
    for (let i = 0; i < 7; i++) {
      const caminho = `${pasta}/${randomUUID()}.webp`;
      await enviar(ana, caminho, "image/webp");
      await valor(ana, FOTO, [id, caminho, sha]);
    }
    const nona = `${pasta}/${randomUUID()}.jpg`;
    await enviar(ana, nona);
    expect(await codigo(ana, FOTO, [id, nona, sha])).toBe("22023");
    expect((await db.query<{ n: string }>("select count(*)::text as n from public.os_fotos where os_id = $1", [id])).rows[0]?.n).toBe("8");
    expect((await eventos(id)).filter((e) => e.tipo === "foto")).toHaveLength(8);
    // A loja B não grava na pasta da loja A; o técnico lê as fotos quando a OS chega à assistência.
    expect(await enviar(await naLoja(ids.vendedorAB, ids.lojaB), `${pasta}/${randomUUID()}.jpg`)).toBe("42501");
    const tecnico = await naLoja(ids.tecnico, ids.assistencia);
    expect(await comoLinhas(tecnico, "select name from storage.objects where bucket_id = 'os'")).toEqual([]);
    await valor(ana, PASSO, [id, "enviar_ao_tecnico", ids.assistencia, null]);
    expect((await comoLinhas(tecnico, "select name from storage.objects where bucket_id = 'os'")).length).toBe(8);
    expect((await comoLinhas(tecnico, "select id from public.os_fotos")).length).toBe(8);
  });

  it("classificação por evento de custódia, legado legível e sem obrigatório para entrega",async()=>{
    const ana=await naLoja(ids.vendedorA,ids.lojaA),dono=await naLoja(ids.dono,ids.lojaA);
    await db.exec(reversao("20261230161000_os_fotos_custodia_classificada.sql"));
    const {id}=await abrir(ana,await cliente(ana));
    const pasta=`${ids.organizacao}/${ids.lojaA}/${id}`,sha="a".repeat(64);
    const enviar=(p:string,t="image/jpeg")=>codigo(ana,"insert into storage.objects(bucket_id,name,metadata) values('os',$1,$2)",[p,JSON.stringify({mimetype:t,size:800})]);
    const antiga=`${pasta}/${randomUUID()}.jpg`;await enviar(antiga);
    await valor(ana,"select public.os_anexar_foto($1,$2,$3) v",[id,antiga,sha]);
    await db.exec(migrations().find(m=>m.nome==="20261230161000_os_fotos_custodia_classificada.sql")!.sql);
    expect((await db.query("select lado,fase,custodia_evento_id from public.os_fotos where caminho=$1",[antiga])).rows).toEqual([{lado:null,fase:null,custodia_evento_id:null}]);
    expect(await comoLinhas(ana,"select name from storage.objects where bucket_id='os'")).toEqual([{name:antiga}]);
    const evento=async()=> (await db.query<{id:string}>("select id::text id from public.os_eventos where os_id=$1 and tipo in('aberta','recebida_na_loja') order by os_eventos.id desc limit 1",[id])).rows[0]!.id;
    const entrada=await evento(),entradaFoto=`${pasta}/${randomUUID()}.jpg`;
    const nova="select public.os_anexar_foto_classificada($1,$2,$3,$4,$5,$6) v";
    expect(await enviar(entradaFoto)).toBeNull();
    expect(await comoLinhas(ana,"select name from storage.objects where name=$1",[entradaFoto])).toEqual([]);
    expect(await codigo(ana,"select public.os_anexar_foto($1,$2,$3) v",[id,entradaFoto,sha])).toBe("OR004");
    expect(await codigo(ana,nova,[id,entradaFoto,sha,"lado-inventado",entrada,ids.lojaA])).toBe("22023");
    const f=await valor(ana,nova,[id,entradaFoto,sha,"verso",entrada,ids.lojaA]);
    expect(await codigo(ana,nova,[id,entradaFoto,sha,"frente",entrada,ids.lojaA])).toBe("OR004");
    await valor(ana,PASSO,[id,"enviar_ao_tecnico",ids.assistencia,null]);
    expect(await enviar(`${pasta}/${randomUUID()}.jpg`)).toBe("42501");
    await valor(dono,PASSO,[id,"tecnico_recebeu",null,"Recebeu"]);
    await valor(dono,PASSO,[id,"tecnico_devolveu",null,"Devolveu"]);
    await valor(ana,PASSO,[id,"loja_recebeu",null,null]);
    const retorno=await evento(),retornoFoto=`${pasta}/${randomUUID()}.jpg`;
    await enviar(retornoFoto);
    expect(await codigo(ana,nova,[id,retornoFoto,sha,"frente",entrada,ids.lojaA])).toBe("OR004");
    expect(await codigo(ana,nova,[id,retornoFoto,sha,"frente",retorno,ids.lojaB])).toBe("P0002");
    await valor(ana,nova,[id,retornoFoto,sha,"frente",retorno,ids.lojaA]);
    expect((await db.query("select lado,fase,custodia_evento_id::text e from public.os_fotos where caminho=$1",[retornoFoto])).rows).toEqual([{lado:"frente",fase:"retorno",e:retorno}]);
    expect(await valor(ana,nova,[id,entradaFoto,sha,"verso",entrada,ids.lojaA])).toBe(f);
    await db.exec("savepoint rev_ocupada");
    await expect(db.exec(reversao("20261230161000_os_fotos_custodia_classificada.sql"))).rejects.toMatchObject({code:"55000"});
    await db.exec("rollback to savepoint rev_ocupada");
    // Nenhum bloqueio novo de devolução por faltantes; só os critérios vigentes da OS.
    expect(await valor(ana,PASSO,[id,"devolver_ao_cliente",null,"Retirada conferida"])).toBe(true);
  });

  it("contato para o aviso pelo WhatsApp: só para a loja da OS; fica na trilha e na auditoria sem o número", async () => {
    const ana = await naLoja(ids.vendedorA, ids.lojaA);
    const { id } = await abrir(ana, await cliente(ana, "41987650077"));
    expect(await valor(ana, CONTATO, [id, "comprovante"])).toBe("41987650077");
    expect(await codigo(ana, CONTATO, [id, "na_loja"])).toBe("22023"); // ainda não foi e voltou
    expect(await codigo(ana, CONTATO, [id, "propaganda"])).toBe("22023");
    expect(await codigo(await naLoja(ids.tecnico, ids.assistencia), CONTATO, [id, "comprovante"])).toBe("P0002");
    expect(await codigo(await naLoja(ids.vendedorAB, ids.lojaB), CONTATO, [id, "comprovante"])).toBe("P0002");
    const dono = await naLoja(ids.dono, ids.lojaA);
    await valor(ana, PASSO, [id, "enviar_ao_tecnico", ids.assistencia, null]);
    await valor(dono, PASSO, [id, "tecnico_recebeu", null, "Recebeu em mãos"]);
    await valor(dono, PASSO, [id, "tecnico_devolveu", null, "Devolveu pelo motoboy"]);
    await valor(ana, PASSO, [id, "loja_recebeu", null, null]);
    expect(await valor(ana, CONTATO, [id, "na_loja"])).toBe("41987650077");
    expect((await eventos(id)).filter((e) => e.tipo === "aviso_whatsapp").map((e) => e.observacao)).toEqual(["Comprovante", "Aparelho de volta na loja"]);
    const auditoria = (await db.query<{ depois: unknown }>("select depois from public.auditoria where acao = 'os.contato_whatsapp' and alvo_id = $1 order by id", [id])).rows;
    expect(auditoria.map((a) => a.depois)).toEqual([{ aviso: "comprovante" }, { aviso: "na_loja" }]);
    expect(JSON.stringify(auditoria)).not.toContain("987650077");
  });

  it("inativar a loja (ou a assistência) com OS aberta é recusado; encerrada a OS, inativa", async () => {
    const dono = await naLoja(ids.dono, ids.lojaC);
    const { id } = await abrir(dono, await cliente(dono));
    const INATIVAR = "select public.loja_definir_situacao($1, 'inativa', 'Loja fechada (teste)') as v";
    const recusa = await tentar(dono, INATIVAR, [ids.lojaC]);
    expect(recusa).toMatchObject({ codigo: "OR019" });
    expect("mensagem" in recusa ? recusa.mensagem : "").toContain("ordem de serviço aberta");
    await valor(dono, PASSO, [id, "enviar_ao_tecnico", ids.assistencia, null]);
    expect(await codigo(dono, INATIVAR, [ids.assistencia])).toBe("OR019");
    await valor(dono, PASSO, [id, "tecnico_recebeu", null, "Recebeu"]);
    await valor(dono, PASSO, [id, "tecnico_devolveu", null, "Devolveu"]);
    await valor(dono, PASSO, [id, "loja_recebeu", null, null]);
    await valor(dono, PASSO, [id, "devolver_ao_cliente", null, "Cliente buscou sem conserto"]);
    expect(await valor(dono, INATIVAR, [ids.lojaC])).toBe(true);
    // Loja inativa não abre OS nova.
    const c = await cliente(await naLoja(ids.dono, ids.lojaA), "41987650099");
    expect(await codigo(dono, ABRIR, [JSON.stringify(dados(c)), chave()])).not.toBeNull();
  });
});

// -------------------------------------------------------------------------------------------------
// Lote L12b (ORA-OS-003 e ORA-OS-004): orçamento do técnico com histórico e a resposta do cliente
// -------------------------------------------------------------------------------------------------
const ORCAR = "select public.os_orcar($1, $2::jsonb, $3) as v";
const RESPONDER = "select public.os_responder_orcamento($1, $2, $3, $4) as v";
const CONCLUIR = "select public.os_concluir_servico($1, $2) as v";
const orcamento = (extra: Record<string, unknown> = {}) => ({
  diagnostico: "Tela quebrada e conector oxidado", mao_de_obra: 8_000, pecas: [{ descricao: "Tela", quantidade: 1, valor: 25_000 }], prazo_dias: 3, ...extra,
});
async function comOTecnico(ana: Sessao, telefone?: string) {
  const { id } = await abrir(ana, await cliente(ana, telefone));
  await valor(ana, PASSO, [id, "enviar_ao_tecnico", null, null]);
  const tecnico = await naLoja(ids.tecnico, ids.assistencia);
  await valor(tecnico, PASSO, [id, "tecnico_recebeu", null, null]);
  return { id, tecnico };
}
const servico = async (id: string) => (await db.query<{ s: string }>("select servico as s from public.ordens_servico where id = $1", [id])).rows[0]?.s;
const orcamentos = async (id: string) =>
  (await db.query<{ numero: string; situacao: string; total: string; pecas: string; em_nome: boolean; canal: string | null }>(
    "select numero::text, situacao, total_centavos::text as total, pecas_centavos::text as pecas, em_nome_do_tecnico as em_nome, resposta_canal as canal from public.os_orcamentos where os_id = $1 order by numero", [id])).rows;


const ENCAMINHAR = "select public.os_encaminhar($1,$2,$3,$4) as v";
const ESCOPO_ORCAMENTO = "select orcamento_do_responsavel as v from public.ordens_servico where id=$1";
const ATRIBUIR = "select public.os_atribuir_tecnico($1,$2) as v";

async function vincularTecnico(usuario: string, unidade: string) {
  await db.query("insert into public.vinculos (usuario_id, organizacao_id, papel, escopo, unidade_id, inicio) values ($1,$2,'tecnico','unidade',$3,now() - interval '1 day')",
    [usuario, ids.organizacao, unidade]);
}

describe("T12 individual — responsabilidade por OS e orçamento", () => {
  it("cada técnico vê a própria fila, detalhe e orçamento, mesmo havendo dois técnicos na assistência", async () => {
    const unidadeC = randomUUID();
    const usuarioC = randomUUID();
    await db.query("insert into public.unidades (id, organizacao_id, empresa_id, codigo, nome, tipo) values ($1,$2,$3,'t12-c','Assistência C','assistencia')",
      [unidadeC, ids.organizacao, ids.empresa]);
    await db.query("insert into auth.users(id,email) values ($1,'tecnico-c@teste.invalid')", [usuarioC]);
    await db.query("insert into public.perfis_usuario(id,nome,email) values ($1,'Técnico C','tecnico-c@teste.invalid')", [usuarioC]);
    await vincularTecnico(ids.semVinculo, ids.assistencia);
    await vincularTecnico(usuarioC, unidadeC);
    const loja = await naLoja(ids.vendedorA, ids.lojaA);
    const clienteId = await cliente(loja);
    const ordens = [];
    for (const [usuario, unidade] of [[ids.tecnico, ids.assistencia], [ids.semVinculo, ids.assistencia], [usuarioC, unidadeC]] as const) {
      const sessao = await naLoja(usuario, unidade);
      expect(await comoLinhas(sessao, "select current_user as papel, auth.uid() as usuario, public.unidade_atual() as unidade"))
        .toEqual([{ papel: "authenticated", usuario, unidade }]);
      const { id } = await abrir(loja, clienteId);
      expect(await valor(loja, ENCAMINHAR, [id, unidade, usuario, null])).toBe(true);
      expect(await valor(sessao, PASSO, [id, "tecnico_recebeu", null, null])).toBe(true);
      const proposta = await valor<{ id: string }>(sessao, ORCAR, [id, JSON.stringify(orcamento()), chave()]);
      ordens.push({ id, usuario, sessao, proposta: proposta.id });
    }
    for (const ordem of ordens) {
      expect(await comoLinhas(ordem.sessao, "select id, tecnico_responsavel_id from public.ordens_servico"))
        .toEqual([{ id: ordem.id, tecnico_responsavel_id: ordem.usuario }]);
      expect(await comoLinhas(ordem.sessao, "select id from public.ordens_servico where id=$1", [ordem.id])).toEqual([{ id: ordem.id }]);
      expect(await comoLinhas(ordem.sessao, "select id, os_id from public.os_orcamentos")).toEqual([{ id: ordem.proposta, os_id: ordem.id }]);
      expect(await comoLinhas(ordem.sessao, "select distinct os_id from public.os_eventos")).toEqual([{ os_id: ordem.id }]);
    }
    // A validação do comando deve manter o mesmo limite da fila e não modificar as três propostas.
    const [primeira, segunda] = ordens;
    if (!primeira || !segunda) throw new Error("Cenário incompleto");
    expect(await codigo(segunda.sessao, ORCAR, [primeira.id, JSON.stringify(orcamento()), chave()])).toBe("P0002");
    expect((await comoLinhas(loja, "select id from public.os_orcamentos")).length).toBe(3);
    expect((await comoLinhas(loja, "select id from public.ordens_servico")).length).toBe(3);
  });

  it("o envio antigo não escolhe arbitrariamente entre dois técnicos; repetir o envio escolhido preserva o responsável", async () => {
    await vincularTecnico(ids.semVinculo, ids.assistencia);
    const loja = await naLoja(ids.vendedorA, ids.lojaA);
    const { id } = await abrir(loja, await cliente(loja));
    expect(await codigo(loja, PASSO, [id, "enviar_ao_tecnico", ids.assistencia, null])).not.toBeNull();
    expect((await os(id))?.local).toBe("loja");
    expect(await valor(loja, ENCAMINHAR, [id, ids.assistencia, ids.semVinculo, null])).toBe(true);
    expect(await valor(loja, ENCAMINHAR, [id, ids.assistencia, ids.semVinculo, null])).toBe(false);
    expect(await comoLinhas(loja, "select tecnico_responsavel_id from public.ordens_servico where id=$1", [id]))
      .toEqual([{ tecnico_responsavel_id: ids.semVinculo }]);
    expect((await eventos(id)).filter((linha) => linha.tipo === "enviada_ao_tecnico")).toHaveLength(1);
  });

  it("uma OS antiga sem responsável permanece com a loja até a gerência atribuí-la", async () => {
    const loja = await naLoja(ids.vendedorA, ids.lojaA);
    const gerente = await naLoja(ids.dono, ids.lojaA);
    const { id } = await abrir(loja, await cliente(loja));
    await valor(loja, PASSO, [id, "enviar_ao_tecnico", ids.assistencia, null]);
    // Estado de uma OS já enviada antes da migração.
    await db.query("update public.ordens_servico set tecnico_responsavel_id=null where id=$1", [id]);
    await vincularTecnico(ids.semVinculo, ids.assistencia);
    const a = await naLoja(ids.tecnico, ids.assistencia);
    const b = await naLoja(ids.semVinculo, ids.assistencia);
    expect(await comoLinhas(a, "select id from public.ordens_servico")).toEqual([]);
    expect(await comoLinhas(b, "select id from public.ordens_servico")).toEqual([]);
    expect(await codigo(loja, ATRIBUIR, [id, ids.semVinculo])).not.toBeNull();
    expect(await valor(gerente, ATRIBUIR, [id, ids.semVinculo])).toBe(true);
    expect(await comoLinhas(a, "select id from public.ordens_servico")).toEqual([]);
    expect(await comoLinhas(b, "select id from public.ordens_servico")).toEqual([{ id }]);
  });

  it("uma nova remessa preserva o histórico da loja e isola o orçamento e a observação do técnico anterior", async () => {
    await vincularTecnico(ids.semVinculo, ids.assistencia);
    const loja = await naLoja(ids.vendedorA, ids.lojaA);
    const a = await naLoja(ids.tecnico, ids.assistencia);
    const b = await naLoja(ids.semVinculo, ids.assistencia);
    const { id } = await abrir(loja, await cliente(loja));
    await valor(loja, ENCAMINHAR, [id, ids.assistencia, ids.tecnico, null]);
    await valor(a, PASSO, [id, "tecnico_recebeu", null, null]);
    const primeira = await valor<{id: string}>(a, ORCAR, [id, JSON.stringify(orcamento({ observacao: "Orçamento individual A" })), chave()]);
    await valor(a, PASSO, [id, "tecnico_devolveu", null, null]);
    await valor(loja, PASSO, [id, "loja_recebeu", null, null]);
    await valor(loja, ENCAMINHAR, [id, ids.assistencia, ids.semVinculo, null]);
    expect(await comoLinhas(a, "select id from public.ordens_servico")).toEqual([]);
    expect(await comoLinhas(b, "select id from public.os_orcamentos")).toEqual([]);
    expect(await comoLinhas(b, "select id from public.os_eventos where tipo='orcamento'")).toEqual([]);
    expect(await comoLinhas(loja, "select id from public.os_orcamentos")).toEqual([{ id: primeira.id }]);
    await valor(b, PASSO, [id, "tecnico_recebeu", null, null]);
    expect(await valor(b, ESCOPO_ORCAMENTO, [id])).toBe(false);
    // A nova proposta não substitui silenciosamente a pendência de outro responsável.
    expect(await codigo(b, ORCAR, [id, JSON.stringify(orcamento()), chave()])).toBe("22023");
    expect(await valor(loja, RESPONDER, [primeira.id, "recusado", "loja", "Resposta do primeiro orçamento"])).toBe(true);
    expect(await comoLinhas(b, "select id from public.os_eventos where tipo='resposta_do_cliente'")).toEqual([]);
    const segunda = await valor<{id: string}>(b, ORCAR, [id, JSON.stringify(orcamento()), chave()]);
    expect(await comoLinhas(b, "select id from public.os_orcamentos")).toEqual([{ id: segunda.id }]);
    expect(await comoLinhas(loja, "select id from public.os_orcamentos order by numero")).toEqual([{ id: primeira.id }, { id: segunda.id }]);
  });
});

describe("orçamento vigente após troca de responsável", () => {
  async function transferir(loja: Sessao, anterior: Sessao, proximo: Sessao, id: string) {
    await valor(anterior, PASSO, [id, "tecnico_devolveu", null, null]);
    await valor(loja, PASSO, [id, "loja_recebeu", null, null]);
    await valor(loja, ENCAMINHAR, [id, ids.assistencia, proximo.usuario, null]);
    await valor(proximo, PASSO, [id, "tecnico_recebeu", null, null]);
  }

  it("uma aprovação anterior não libera serviço ou peças; a proposta do responsável atual precisa de resposta", async () => {
    const loja = await naLoja(ids.vendedorA, ids.lojaA);
    const gerencia = await naLoja(ids.dono, ids.lojaA);
    const { id, tecnico: primeiro } = await aprovadaComOTecnico(loja);
    await vincularTecnico(ids.semVinculo, ids.assistencia);
    const segundo = await naLoja(ids.semVinculo, ids.assistencia);
    const { tela } = await pecaNaAssistencia();
    expect(await valor(primeiro, ESCOPO_ORCAMENTO, [id])).toBe(true);

    for (const [anterior, atual] of [[primeiro, segundo], [segundo, primeiro]] as const) {
      await transferir(loja, anterior, atual, id);
      // No retorno ao primeiro técnico já existe uma proposta histórica própria aprovada.
      // Nenhuma das aprovações substitui a do orçamento vigente do atual responsável.
      expect(await valor(atual, ESCOPO_ORCAMENTO, [id])).toBe(false);
      expect(await servico(id)).toBe("aprovado");
      for (const sessao of [atual, gerencia]) {
        expect(await codigo(sessao, CONCLUIR, [id, "Conferido na bancada"])).toBe("22023");
        expect(await codigo(sessao, USAR, [id, tela, 1, "Conferido na bancada", chave("peca")])).toBe("22023");
      }
      expect(await saldo(ids.assistencia, tela)).toBe(5);
      const proposta = await valor<{ id: string }>(atual, ORCAR, [id, JSON.stringify(orcamento()), chave()]);
      expect(await valor(atual, ESCOPO_ORCAMENTO, [id])).toBe(true);
      expect(await servico(id)).toBe("aguardando_cliente");
      expect(await codigo(atual, CONCLUIR, [id, null])).toBe("22023");
      expect(await valor(loja, RESPONDER, [proposta.id, "aprovado", "loja", null])).toBe(true);
    }
    expect((await orcamentos(id)).map(o => o.situacao)).toEqual(["aprovado", "aprovado", "aprovado"]);
    expect((await comoLinhas(primeiro, "select numero from public.os_orcamentos where os_id=$1", [id]))).toHaveLength(2);
    expect(await valor(primeiro, USAR, [id, tela, 1, null, chave("peca")])).toMatchObject({ repetida: false });
    expect(await saldo(ids.assistencia, tela)).toBe(4);
    expect(await valor(primeiro, CONCLUIR, [id, null])).toBe(true);
  });

  it("a gerência pode substituir uma pendência em nome do novo técnico, sem registrar resposta fictícia do cliente", async () => {
    const loja = await naLoja(ids.vendedorA, ids.lojaA);
    const gerencia = await naLoja(ids.dono, ids.lojaA);
    const { id, tecnico } = await comOTecnico(loja);
    const antiga = await valor<{ id: string }>(tecnico, ORCAR, [id, JSON.stringify(orcamento()), chave()]);
    await vincularTecnico(ids.semVinculo, ids.assistencia);
    const atual = await naLoja(ids.semVinculo, ids.assistencia);
    await transferir(loja, tecnico, atual, id);
    expect(await valor(atual, ESCOPO_ORCAMENTO, [id])).toBe(false);
    expect(await comoLinhas(atual, "select id from public.os_orcamentos where os_id=$1", [id])).toEqual([]);
    const nova = await valor<{ id: string }>(gerencia, ORCAR,
      [id, JSON.stringify(orcamento({ observacao: "Novo técnico confirmou a proposta por ligação" })), chave()]);
    expect(await valor(atual, ESCOPO_ORCAMENTO, [id])).toBe(true);
    expect(await comoLinhas(atual, "select id from public.os_orcamentos where os_id=$1", [id])).toEqual([{ id: nova.id }]);
    expect(await comoLinhas(loja, "select situacao, respondido_em from public.os_orcamentos where id=$1", [antiga.id]))
      .toEqual([{ situacao: "substituido", respondido_em: null }]);
    expect(await codigo(atual, CONCLUIR, [id, null])).toBe("22023");
    expect(await valor(loja, RESPONDER, [nova.id, "aprovado", "loja", null])).toBe(true);
    expect(await valor(atual, CONCLUIR, [id, null])).toBe(true);
  });
});

describe("orçamento e resposta do cliente (L12b, ORA-OS-003 e ORA-OS-004)", () => {
  it("o técnico orça com o aparelho com ele; o novo substitui o que esperava; a loja registra a resposta; conserto só depois da aprovação", async () => {
    const ana = await naLoja(ids.vendedorA, ids.lojaA);
    const { id, tecnico } = await comOTecnico(ana);
    expect(await servico(id)).toBe("aguardando_orcamento");
    expect(await codigo(ana, ORCAR, [id, JSON.stringify(orcamento()), chave()])).toBe("42501"); // o vendedor não orça
    expect(await codigo(tecnico, CONCLUIR, [id, null])).toBe("22023"); // sem aprovação, nada de conserto
    const k = chave();
    const primeiro = await valor<{ id: string; numero: number; repetida: boolean }>(tecnico, ORCAR, [id, JSON.stringify(orcamento()), k]);
    expect(await valor(tecnico, ORCAR, [id, JSON.stringify(orcamento()), k])).toEqual({ ...primeiro, repetida: true });
    expect(await codigo(tecnico, ORCAR, [id, JSON.stringify(orcamento({ mao_de_obra: 9_000 })), k])).toBe("OR004");
    expect(await servico(id)).toBe("aguardando_cliente");
    for (const [extra, nome] of [
      [{ diagnostico: "ab" }, "diagnóstico"], [{ mao_de_obra: -1 }, "mão de obra negativa"], [{ mao_de_obra: "oito" }, "mão de obra em texto"],
      [{ pecas: Array.from({ length: 11 }, () => ({ descricao: "Peça", quantidade: 1, valor: 100 })) }, "11 peças"],
      [{ pecas: [{ descricao: "Tela", quantidade: 0, valor: 100 }] }, "quantidade zero"], [{ pecas: [{ descricao: "T", quantidade: 1, valor: 100 }] }, "descrição curta"],
      [{ mao_de_obra: 0, pecas: [] }, "total zero"], [{ prazo_dias: 61 }, "prazo longo"], [{ pecas: "tela" }, "peças fora de lista"],
    ] as const) {
      expect(await codigo(tecnico, ORCAR, [id, JSON.stringify(orcamento(extra as Record<string, unknown>)), chave()]), nome).toBe("22023");
    }
    // A gerência, em nome do técnico, precisa dizer como ele passou; o novo substitui o que esperava o cliente.
    const dono = await naLoja(ids.dono, ids.lojaA);
    expect(await codigo(dono, ORCAR, [id, JSON.stringify(orcamento({ mao_de_obra: 6_000 })), chave()])).toBe("22023");
    const segundo = await valor<{ id: string }>(dono, ORCAR, [id, JSON.stringify(orcamento({ mao_de_obra: 6_000, observacao: "Técnico mandou por mensagem" })), chave()]);
    expect((await orcamentos(id)).map((o) => [o.situacao, o.total, o.pecas, o.em_nome])).toEqual([
      ["substituido", "33000", "25000", false], ["aguardando_cliente", "31000", "25000", true],
    ]);
    // A resposta: só a loja da OS, pelo canal; o substituído não se responde; a mesma resposta repetida não muda nada.
    expect(await codigo(tecnico, RESPONDER, [segundo.id, "aprovado", "whatsapp", null])).toBe("P0002");
    expect(await codigo(ana, RESPONDER, [segundo.id, "aprovado", "email", null])).toBe("22023");
    expect(await codigo(ana, RESPONDER, [segundo.id, "talvez", "loja", null])).toBe("22023");
    expect(await codigo(ana, RESPONDER, [primeiro.id, "aprovado", "loja", null])).toBe("22023");
    expect(await valor(ana, RESPONDER, [segundo.id, "aprovado", "whatsapp", "Cliente respondeu ok"])).toBe(true);
    expect(await valor(ana, RESPONDER, [segundo.id, "aprovado", "whatsapp", "Cliente respondeu ok"])).toBe(false);
    expect(await codigo(ana, RESPONDER, [segundo.id, "recusado", "loja", null])).toBe("22023");
    expect(await servico(id)).toBe("aprovado");
    expect((await orcamentos(id)).at(-1)).toMatchObject({ situacao: "aprovado", canal: "whatsapp" });
    // O conserto: o técnico conclui; o vendedor não; repetido não muda; concluído, o orçamento não muda mais.
    expect(await codigo(ana, CONCLUIR, [id, null])).toBe("42501");
    expect(await valor(tecnico, CONCLUIR, [id, "Tela trocada"])).toBe(true);
    expect(await valor(tecnico, CONCLUIR, [id, "Tela trocada"])).toBe(false);
    expect(await servico(id)).toBe("concluido");
    expect(await codigo(tecnico, ORCAR, [id, JSON.stringify(orcamento()), chave()])).toBe("22023");
    expect((await eventos(id)).filter((e) => ["orcamento", "resposta_do_cliente", "servico_concluido"].includes(e.tipo)).map((e) => [e.tipo, e.em_nome, e.observacao])).toEqual([
      ["orcamento", false, `Orçamento nº ${primeiro.numero}`], ["orcamento", true, "Técnico mandou por mensagem"],
      ["resposta_do_cliente", false, "Aprovado pelo cliente (WhatsApp): Cliente respondeu ok"], ["servico_concluido", false, "Tela trocada"],
    ]);
  });

  it("recusa: fica registrada; outro orçamento pode vir depois; ou o aparelho volta e é devolvido; o orçamento só com o aparelho no técnico", async () => {
    const ana = await naLoja(ids.vendedorA, ids.lojaA);
    const { id, tecnico } = await comOTecnico(ana);
    const o1 = await valor<{ id: string }>(tecnico, ORCAR, [id, JSON.stringify(orcamento()), chave()]);
    expect(await valor(ana, RESPONDER, [o1.id, "recusado", "telefone", "Achou caro"])).toBe(true);
    expect(await servico(id)).toBe("recusado");
    expect(await codigo(tecnico, CONCLUIR, [id, null])).toBe("22023");
    await valor(tecnico, ORCAR, [id, JSON.stringify(orcamento({ mao_de_obra: 4_000, pecas: [] })), chave()]);
    expect(await servico(id)).toBe("aguardando_cliente");
    await valor(tecnico, PASSO, [id, "tecnico_devolveu", null, null]);
    expect(await codigo(tecnico, ORCAR, [id, JSON.stringify(orcamento()), chave()])).toBe("22023"); // o aparelho já saiu do técnico
    await valor(ana, PASSO, [id, "loja_recebeu", null, null]);
    expect(await valor(ana, PASSO, [id, "devolver_ao_cliente", null, "Cliente recusou o orçamento"])).toBe(true);
    expect((await orcamentos(id)).map((o) => o.situacao)).toEqual(["recusado", "aguardando_cliente"]);
  });

  it("quem vê o orçamento; a tabela não muda nem se apaga direto; o aviso do orçamento só enquanto espera o cliente", async () => {
    const ana = await naLoja(ids.vendedorA, ids.lojaA);
    const { id, tecnico } = await comOTecnico(ana);
    expect(await codigo(ana, CONTATO, [id, "orcamento"])).toBe("22023");
    const o = await valor<{ id: string }>(tecnico, ORCAR, [id, JSON.stringify(orcamento()), chave()]);
    expect(await valor(ana, CONTATO, [id, "orcamento"])).toBe("41987650001");
    expect((await comoLinhas(ana, "select id from public.os_orcamentos")).map((l) => l.id)).toEqual([o.id]);
    expect((await comoLinhas(tecnico, "select id from public.os_orcamentos")).map((l) => l.id)).toEqual([o.id]);
    expect(await comoLinhas(await naLoja(ids.vendedorAB, ids.lojaB), "select id from public.os_orcamentos")).toEqual([]);
    expect(await codigo(ana, "update public.os_orcamentos set total_centavos = 1")).toBe("42501");
    // Nem o dono do banco muda ou apaga um orçamento (os gatilhos recusam).
    const direto = async (sql: string) => {
      await db.exec("savepoint direto");
      try { await db.query(sql, [o.id]); return null; } catch (e) { return (e as { code?: string }).code ?? "erro"; } finally { await db.exec("rollback to savepoint direto"); }
    };
    expect(await direto("update public.os_orcamentos set diagnostico = 'Outro' where id = $1")).toBe("42501");
    expect(await direto("delete from public.os_orcamentos where id = $1")).not.toBeNull();
    await valor(ana, RESPONDER, [o.id, "aprovado", "loja", null]);
    expect(await codigo(ana, CONTATO, [id, "orcamento"])).toBe("22023");
  });
});

// -------------------------------------------------------------------------------------------------
// Lote L12c (ORA-OS-006 e ORA-OS-005 em parte): o conserto cobrado no PDV e a entrega ao cliente
// -------------------------------------------------------------------------------------------------
const COBRAR = "select public.os_cobrar($1, $2, $3) as v";
const ENTREGAR = "select public.os_entregar($1, $2) as v";
const NOVA_VENDA = "select public.criar_venda($1) as v";
const FECHAR = "select public.concluir_venda($1, $2::jsonb, '{}'::jsonb, $3) as v";
const CANCELAR = "select public.cancelar_venda($1, $2) as v";
const dinheiro = (v: number) => JSON.stringify([{ meio: "dinheiro", valor: v }]);
const esteMes = () => `${hoje().slice(0, 7)}-01`;
const TOTAL = 33_000; // orcamento(): mão de obra R$ 80,00 + tela R$ 250,00

// O conserto pronto e de volta na loja: orçamento aprovado, conserto concluído, aparelho recebido na loja.
async function prontaNaLoja(ana: Sessao, telefone?: string) {
  const { id, tecnico } = await comOTecnico(ana, telefone);
  const o = await valor<{ id: string }>(tecnico, ORCAR, [id, JSON.stringify(orcamento()), chave()]);
  await valor(ana, RESPONDER, [o.id, "aprovado", "loja", null]);
  await valor(tecnico, CONCLUIR, [id, "Tela trocada"]);
  await valor(tecnico, PASSO, [id, "tecnico_devolveu", null, null]);
  await valor(ana, PASSO, [id, "loja_recebeu", null, null]);
  return { id, tecnico };
}
async function comCaixa(s: Sessao, fundo = 10_000) {
  await valor(s, "select public.abrir_caixa($1, $2) as v", [fundo, chave("caixa")]);
  return s;
}
const cobranca = async (id: string) =>
  (await db.query<{ venda_id: string | null; cobrada: boolean; situacao: string; local: string }>(
    "select venda_id, cobrada_em is not null as cobrada, situacao, local from public.ordens_servico where id = $1", [id])).rows[0];
const vendidoLiquido = async (s: Sessao, vendedor: string) => {
  const p = await valor<{ vendedores: { vendedor_id: string; realizado: { vendido_liquido: number } }[] }>(s, "select public.metas_painel($1::date, $2) as v", [esteMes(), ids.lojaA]);
  return Number(p.vendedores.find((v) => v.vendedor_id === vendedor)?.realizado.vendido_liquido ?? 0);
};

describe("cobrança no PDV e entrega (L12c, ORA-OS-006 e ORA-OS-005)", () => {
  it("o conserto entra no carrinho pelo orçamento aprovado; a venda concluída cobra a OS; a entrega encerra; conta uma vez na produção", async () => {
    const ana = await comCaixa(await naLoja(ids.vendedorA, ids.lojaA));
    const { id } = await prontaNaLoja(ana);
    // Antes de cobrar: não entrega, e a loja não devolve "sem conserto" o conserto feito.
    expect(await codigo(ana, ENTREGAR, [id, null])).toBe("22023");
    expect(await codigo(ana, PASSO, [id, "devolver_ao_cliente", null, "Cliente levou"])).toBe("42501");
    expect(await codigo(ana, CONTATO, [id, "entrega"])).toBe("22023");
    const venda = await valor<string>(ana, NOVA_VENDA, [chave("venda")]);
    const k = chave("item");
    const item = await valor<string>(ana, COBRAR, [venda, id, k]);
    expect(await valor(ana, COBRAR, [venda, id, k])).toBe(item);
    expect(await valor(ana, COBRAR, [venda, id, chave("item")])).toBe(item); // a mesma OS na mesma venda: o mesmo item
    expect((await db.query("select tipo, quantidade, preco_unitario_centavos::int as preco, os_id, preco_id from public.venda_itens where id = $1", [item])).rows[0])
      .toEqual({ tipo: "servico", quantidade: 1, preco: TOTAL, os_id: id, preco_id: null });
    expect((await db.query(
      `select p.nome, p.tipo, p.reservado_para, v.sku, c.nome as categoria, (select count(*)::int from public.precos x where x.variante_id = v.id) as precos
       from public.venda_itens i join public.variantes v on v.id = i.variante_id join public.produtos p on p.id = v.produto_id
       join public.categorias c on c.id = p.categoria_id where i.id = $1`, [item])).rows[0])
      .toEqual({ nome: "Conserto (ordem de serviço)", tipo: "servico", reservado_para: "ordem_de_servico", sku: "OS-CONSERTO", categoria: "Assistência técnica", precos: 0 });
    expect(await cobranca(id)).toMatchObject({ venda_id: null, cobrada: false }); // no carrinho ainda não é cobrança
    const antes = await vendidoLiquido(ana, ids.vendedorA);
    const r = await valor<{ venda: string; numero: number; total: number }>(ana, FECHAR, [venda, dinheiro(TOTAL), chave("concluir")]);
    expect(Number(r.total)).toBe(TOTAL);
    expect(await cobranca(id)).toEqual({ venda_id: venda, cobrada: true, situacao: "aberta", local: "loja" });
    expect(await vendidoLiquido(ana, ids.vendedorA)).toBe(antes + TOTAL);
    // Cobrada, só sai pela entrega: nem a gerência devolve "sem conserto".
    expect(await codigo(await naLoja(ids.dono, ids.lojaA), PASSO, [id, "devolver_ao_cliente", null, "Teste de devolução"])).toBe("22023");
    expect(await valor(ana, ENTREGAR, [id, null])).toBe(true);
    expect(await valor(ana, ENTREGAR, [id, null])).toBe(false);
    expect(await os(id)).toMatchObject({ situacao: "entregue", local: "com_cliente", encerrada: true, motivo_encerramento: `Entregue ao cliente, cobrada na venda nº ${r.numero}` });
    expect((await eventos(id)).slice(-2).map((e) => [e.tipo, e.de, e.para, e.observacao])).toEqual([
      ["cobrada", null, null, `Venda nº ${r.numero}`], ["entregue_ao_cliente", "loja", "com_cliente", null],
    ]);
    // O comprovante da entrega pelo WhatsApp é depois dela; os outros avisos não valem mais.
    expect(await valor(ana, CONTATO, [id, "entrega"])).toBe("41987650001");
    expect(await valor(ana,"select public.os_minuta_whatsapp($1,'entrega',$2) as v",[id,ids.lojaA])).toMatchObject({telefone:"41987650001",entrega:{dia:hoje(),estado:"cobranca_registrada",vendaNumero:r.numero}});
    expect(await valor(ana,"select public.os_cobranca_entrega($1) as v",[id])).toEqual({estado:"cobranca_registrada",vendaNumero:r.numero});
    expect(await codigo(ana, CONTATO, [id, "na_loja"])).toBe("22023");
    // Entregue, a OS não volta a ser cobrada nem entra em outro carrinho; a produção não muda.
    const outra = await valor<string>(ana, NOVA_VENDA, [chave("venda")]);
    expect(await codigo(ana, COBRAR, [outra, id, chave("item")])).toBe("OR032");
    expect(await vendidoLiquido(ana, ids.vendedorA)).toBe(antes + TOTAL);
  });

  it("achado 6 (27/12): o conserto reembolsado por inteiro é entregue sem constar como cobrado", async () => {
    const ana = await comCaixa(await naLoja(ids.vendedorA, ids.lojaA));
    const { id } = await prontaNaLoja(ana);
    const venda = await valor<string>(ana, NOVA_VENDA, [chave("venda")]);
    const item = await valor<string>(ana, COBRAR, [venda, id, chave("item")]);
    const r = await valor<{ numero: number }>(ana, FECHAR, [venda, dinheiro(TOTAL), chave("concluir")]);
    // A gerência devolve só a linha do conserto, com o reembolso inteiro.
    const dono = await comCaixa(await naLoja(ids.dono, ids.lojaA), 50_000);
    await valor(dono, "select public.devolver_itens($1, $2::jsonb, $3::jsonb, $4, $5) as v",
      [venda, JSON.stringify([{ item, quantidade: 1 }]), JSON.stringify([{ meio: "dinheiro", valor: TOTAL }]), "Conserto não resolveu", chave("dev")]);
    expect(await valor(ana, ENTREGAR, [id, null])).toBe(true);
    expect(await os(id)).toMatchObject({ situacao: "entregue", motivo_encerramento: `Entregue ao cliente, sem nova cobrança: devolução integral do conserto da venda nº ${r.numero} registrada` });
  });

  it("J13 (27/12): com o estorno no cartão ainda pendente, entrega sem nova cobrança e sem dizer que o estorno foi pago", async () => {
    const ana = await comCaixa(await naLoja(ids.vendedorA, ids.lojaA));
    const { id } = await prontaNaLoja(ana);
    const venda = await valor<string>(ana, NOVA_VENDA, [chave("venda")]);
    const item = await valor<string>(ana, COBRAR, [venda, id, chave("item")]);
    const cartao = JSON.stringify([{ meio: "cartao_picpay", valor: TOTAL, parcelas: 1 }]);
    await valor(ana, FECHAR, [venda, JSON.stringify([{ meio: "cartao_picpay", valor: TOTAL, parcelas: 1, comprovante: "123456" }]), chave("concluir")]);
    const dono = await comCaixa(await naLoja(ids.dono, ids.lojaA));
    await valor(dono, "select public.devolver_itens($1, $2::jsonb, $3::jsonb, $4, $5) as v",
      [venda, JSON.stringify([{ item, quantidade: 1 }]), cartao, "Conserto não resolveu", chave("dev")]);
    expect(await valor(ana,"select public.os_cobranca_entrega($1) as v",[id])).toMatchObject({estado:"devolucao_registrada"});
    expect(await valor(ana, ENTREGAR, [id, null])).toBe(true);
    // Depois da entrega o estorno do cartão segue pendente (nada o deu por pago) e o texto não afirma reembolso.
    expect((await db.query("select situacao from public.estornos_externos")).rows).toEqual([{ situacao: "pendente" }]);
    expect((await os(id))?.motivo_encerramento).toMatch(/sem nova cobrança: devolução integral .* registrada$/);
    const minuta=await valor(ana,"select public.os_minuta_whatsapp($1,'entrega',$2) as v",[id,ids.lojaA]);
    const fato=await valor(ana,"select public.os_cobranca_entrega($1) as v",[id]);
    expect(minuta).toMatchObject({entrega:{dia:hoje(),estado:"devolucao_registrada"}});
    expect(fato).toMatchObject({estado:"devolucao_registrada"});
    expect((await db.query("select situacao from public.estornos_externos")).rows).toEqual([{situacao:"pendente"}]);
    expect(await codigo(await naLoja(ids.vendedorAB,ids.lojaB),"select public.os_minuta_whatsapp($1,'entrega',$2) as v",[id,ids.lojaA])).toBe("P0002");
    expect(await codigo(await naLoja(ids.donoOutraOrg,ids.lojaOutraOrg),"select public.os_cobranca_entrega($1) as v",[id])).toBe("P0002");
  });

  it("a mesma OS em dois carrinhos: só uma venda conclui (OR032); cancelada antes da entrega, a cobrança se desfaz; depois da entrega, não", async () => {
    const ana = await comCaixa(await naLoja(ids.vendedorA, ids.lojaA));
    const { id } = await prontaNaLoja(ana);
    const venda1 = await valor<string>(ana, NOVA_VENDA, [chave("venda")]);
    await valor(ana, COBRAR, [venda1, id, chave("item")]);
    const dono = await comCaixa(await naLoja(ids.dono, ids.lojaA), 50_000);
    const venda2 = await valor<string>(dono, NOVA_VENDA, [chave("venda")]);
    const itemDono = await valor<string>(dono, COBRAR, [venda2, id, chave("item")]);
    const r1 = await valor<{ numero: number }>(ana, FECHAR, [venda1, dinheiro(TOTAL), chave("concluir")]);
    const segunda = await tentar(dono, FECHAR, [venda2, dinheiro(TOTAL), chave("concluir")]);
    expect(segunda).toMatchObject({ codigo: "OR032" });
    expect("mensagem" in segunda ? segunda.mensagem : "").toContain(`venda nº ${r1.numero}`);
    await valor(dono, "select public.remover_item($1) as v", [itemDono]);
    expect(await codigo(dono, COBRAR, [venda2, id, chave("item")])).toBe("OR032");
    // A venda é cancelada antes da entrega: a OS volta a "não cobrada", com o evento, e é cobrada de novo.
    expect(await valor(dono, CANCELAR, [venda1, "Pagamento lançado errado"])).toBe(true);
    expect(await cobranca(id)).toMatchObject({ venda_id: null, cobrada: false, situacao: "aberta", local: "loja" });
    expect((await eventos(id)).at(-1)).toMatchObject({ tipo: "cobranca_desfeita", observacao: `Venda nº ${r1.numero} cancelada` });
    await valor(dono, COBRAR, [venda2, id, chave("item")]);
    await valor(dono, FECHAR, [venda2, dinheiro(TOTAL), chave("concluir")]);
    expect(await cobranca(id)).toMatchObject({ venda_id: venda2, cobrada: true });
    expect(await valor(dono, ENTREGAR, [id, "Cliente conferiu o aparelho"])).toBe(true);
    // Entregue, o cancelamento da venda não reabre a OS (fica para o relatório de OS sem venda válida).
    expect(await valor(dono, CANCELAR, [venda2, "Cliente reclamou do conserto"])).toBe(true);
    expect(await cobranca(id)).toEqual({ venda_id: venda2, cobrada: true, situacao: "entregue", local: "com_cliente" });
  });

  it("recusas: conserto não concluído, OS de outra loja, quem não vende; o produto do conserto fora da OS; desconto pede aprovação; a gerência devolve sem cobrar com motivo", async () => {
    const ana = await comCaixa(await naLoja(ids.vendedorA, ids.lojaA));
    const venda = await valor<string>(ana, NOVA_VENDA, [chave("venda")]);
    const { id: comTecnico } = await comOTecnico(ana);
    expect(await codigo(ana, COBRAR, [venda, comTecnico, chave("item")])).toBe("22023"); // sem conserto concluído
    expect(await codigo(ana, COBRAR, [venda, randomUUID(), chave("item")])).toBe("P0002");
    expect(await codigo(ana, COBRAR, [venda, comTecnico, " "])).toBe("22023");
    const { id, tecnico } = await prontaNaLoja(ana, "41987650011");
    // A loja B não cobra a OS da loja A; o técnico não mexe na venda de ninguém.
    const bia = await naLoja(ids.vendedorAB, ids.lojaB);
    const vendaB = await valor<string>(bia, NOVA_VENDA, [chave("venda")]);
    expect(await codigo(bia, COBRAR, [vendaB, id, chave("item")])).toBe("P0002");
    expect(await codigo(tecnico, COBRAR, [venda, id, chave("item")])).toBe("P0002");
    // Chave já usada para a outra OS.
    const k = chave("item");
    const item = await valor<string>(ana, COBRAR, [venda, id, k]);
    expect(await codigo(ana, COBRAR, [venda, comTecnico, k])).toBe("OR004");
    // O produto do conserto não entra no carrinho sozinho, nem com um preço cadastrado para ele.
    const variante = (await db.query<{ v: string }>("select variante_id as v from public.venda_itens where id = $1", [item])).rows[0]?.v;
    expect(await codigo(ana, "select public.adicionar_item($1, $2, null, 1, $3) as v", [venda, variante, chave("item")])).toBe("P0002");
    await db.query("insert into public.precos (organizacao_id, variante_id, valor_centavos, origem) select organizacao_id, id, 5_000, 'manual' from public.variantes where id = $1", [variante]);
    const sozinho = await tentar(ana, "select public.adicionar_item($1, $2, null, 1, $3) as v", [venda, variante, chave("item")]);
    expect(sozinho).toMatchObject({ codigo: "22023" });
    expect("mensagem" in sozinho ? sozinho.mensagem : "").toContain("pela ordem de serviço");
    // Nem o dono do banco muda o tipo do produto do sistema.
    const direto = async (sql: string, params: unknown[]) => {
      await db.exec("savepoint direto");
      try { await db.query(sql, params); return null; } catch (e) { return (e as { code?: string }).code ?? "erro"; } finally { await db.exec("rollback to savepoint direto"); }
    };
    expect(await direto("update public.produtos set tipo = 'acessorio' where id = (select produto_id from public.variantes where id = $1)", [variante])).toBe("42501");
    expect(await direto("update public.produtos set reservado_para = 'ordem_de_servico' where id = (select produto_id from public.variantes where id = $1)", [cat.capa])).toBe("42501");
    // Desconto no conserto: como em qualquer item sem política, pede a aprovação da gerência.
    expect(await valor(ana, "select public.aplicar_desconto($1, 3_000) as v", [item])).toBe("precisa_aprovacao");
    // Um segundo conserto pronto: a gerência devolve sem cobrar, com o motivo; a loja não.
    const { id: garantia } = await prontaNaLoja(ana, "41987650012");
    expect(await codigo(ana, PASSO, [garantia, "devolver_ao_cliente", null, "Garantia do conserto anterior"])).toBe("42501");
    const gerente = await naLoja(ids.dono, ids.lojaA);
    expect(await valor(gerente, PASSO, [garantia, "devolver_ao_cliente", null, "Garantia do conserto anterior"])).toBe(true);
    expect(await os(garantia)).toMatchObject({ situacao: "devolvida", motivo_encerramento: "Garantia do conserto anterior" });
    expect(await codigo(ana, CONTATO, [garantia, "entrega"])).toBe("22023");
  });

  it("a rede já tem \"assistência técnica\" (outras maiúsculas) e um SKU \"os-conserto\": o produto do sistema usa a categoria e outro SKU", async () => {
    await db.query("insert into public.categorias (organizacao_id, nome) values ($1, 'assistência técnica')", [ids.organizacao]);
    await db.query("insert into public.variantes (organizacao_id, produto_id, sku, nome) select organizacao_id, produto_id, 'os-conserto', 'Outra coisa' from public.variantes where id = $1", [cat.capa]);
    const ana = await comCaixa(await naLoja(ids.vendedorA, ids.lojaA));
    const { id } = await prontaNaLoja(ana);
    const venda = await valor<string>(ana, NOVA_VENDA, [chave("venda")]);
    const item = await valor<string>(ana, COBRAR, [venda, id, chave("item")]);
    const produto = (await db.query<{ categoria: string; sku: string }>(
      `select c.nome as categoria, v.sku from public.venda_itens i join public.variantes v on v.id = i.variante_id
       join public.produtos p on p.id = v.produto_id join public.categorias c on c.id = p.categoria_id where i.id = $1`, [item])).rows[0];
    expect(produto?.categoria).toBe("assistência técnica");
    expect(produto?.sku).toMatch(/^OS-CONSERTO-[0-9A-F]{8}$/);
  });

  it("quem vê: a ligação da venda com a OS segue o RLS de cada tabela; ninguém escreve direto", async () => {
    const ana = await comCaixa(await naLoja(ids.vendedorA, ids.lojaA));
    const { id } = await prontaNaLoja(ana);
    const venda = await valor<string>(ana, NOVA_VENDA, [chave("venda")]);
    const item = await valor<string>(ana, COBRAR, [venda, id, chave("item")]);
    expect((await comoLinhas(ana, "select os_id from public.venda_itens where id = $1", [item]))[0]?.os_id).toBe(id);
    expect(await comoLinhas(await naLoja(ids.vendedorAB, ids.lojaB), "select os_id from public.venda_itens where id = $1", [item])).toEqual([]);
    expect(await codigo(ana, "update public.venda_itens set os_id = null where id = $1", [item])).toBe("42501");
    expect(await codigo(ana, "update public.ordens_servico set venda_id = $2 where id = $1", [id, venda])).toBe("42501");
  });
});

// -------------------------------------------------------------------------------------------------
// Lote L12d (ORA-OS-006 em parte): peças do estoque da assistência ligadas à OS
// -------------------------------------------------------------------------------------------------
const USAR = "select public.os_usar_peca($1, $2, $3, $4, $5) as v";
const DEVOLVER_PECA = "select public.os_devolver_peca($1, $2) as v";
const PECA_DA_CATEGORIA = "select public.catalogo_definir_peca_de_assistencia($1, $2, $3, $4) as v";
const saldo = async (unidade: string, variante: string) =>
  Number((await db.query<{ q: number }>("select coalesce(sum(quantidade), 0)::int as q from public.estoque_saldos where unidade_id = $1 and variante_id = $2", [unidade, variante])).rows[0]?.q ?? 0);
// Uma categoria de peças com a tela do A15 (5 no estoque da assistência e com preço na loja A, para provar que o PDV recusa
// a peça pela categoria, não pela falta de preço).
async function pecaNaAssistencia() {
  const categoria = randomUUID(), produto = randomUUID(), tela = randomUUID();
  await db.query("insert into public.categorias (id, organizacao_id, nome) values ($1, $2, 'Peças de reposição')", [categoria, ids.organizacao]);
  await db.query("insert into public.produtos (id, organizacao_id, tipo, nome, categoria_id) values ($1, $2, 'acessorio', 'Tela A15', $3)", [produto, ids.organizacao, categoria]);
  await db.query("insert into public.variantes (id, organizacao_id, produto_id, sku, nome) values ($1, $2, $3, 'PEC-TELA-A15', 'Tela A15 original')", [tela, ids.organizacao, produto]);
  await db.query("select privado.lancar_movimento($1, $2, 5, 'entrada_compra', null, null, null, null, $3)", [ids.assistencia, tela, chave("entrada")]);
  await db.query("insert into public.precos (organizacao_id, variante_id, valor_centavos, origem) values ($1, $2, 20_000, 'manual')", [ids.organizacao, tela]);
  return { categoria, tela };
}
// A OS com o conserto aprovado e o aparelho com o técnico.
async function aprovadaComOTecnico(ana: Sessao, telefone?: string) {
  const { id, tecnico } = await comOTecnico(ana, telefone);
  const o = await valor<{ id: string }>(tecnico, ORCAR, [id, JSON.stringify(orcamento()), chave()]);
  await valor(ana, RESPONDER, [o.id, "aprovado", "loja", null]);
  return { id, tecnico };
}

describe("peças da assistência ligadas à OS (L12d, ORA-OS-006)", () => {
  it("o técnico usa a peça: sai do estoque da assistência com a OS como referência; a mesma chave não baixa duas vezes; a devolução volta uma vez", async () => {
    const { tela } = await pecaNaAssistencia();
    const ana = await naLoja(ids.vendedorA, ids.lojaA);
    const { id, tecnico } = await aprovadaComOTecnico(ana);
    const k = chave("peca");
    const usada = await valor<{ id: string; repetida: boolean }>(tecnico, USAR, [id, tela, 2, null, k]);
    expect(usada.repetida).toBe(false);
    expect(await valor(tecnico, USAR, [id, tela, 2, null, k])).toEqual({ ...usada, repetida: true });
    expect(await codigo(tecnico, USAR, [id, tela, 3, null, k])).toBe("OR004");
    expect(await saldo(ids.assistencia, tela)).toBe(3);
    expect((await db.query("select tipo, quantidade, referencia_tipo, referencia_id from public.estoque_movimentos where variante_id = $1 and unidade_id = $2 order by id", [tela, ids.assistencia])).rows)
      .toEqual([{ tipo: "entrada_compra", quantidade: 5, referencia_tipo: null, referencia_id: null }, { tipo: "consumo_os", quantidade: -2, referencia_tipo: "os", referencia_id: id }]);
    expect((await eventos(id)).at(-1)).toMatchObject({ tipo: "peca_usada", em_nome: false, observacao: "2 × Tela A15 original" });
    // Sem saldo: recusada, nada sai.
    expect(await codigo(tecnico, USAR, [id, tela, 4, null, chave("peca")])).toBe("OR001");
    expect(await saldo(ids.assistencia, tela)).toBe(3);
    // A gerência da loja registra em nome do técnico, dizendo como ele passou.
    const dono = await naLoja(ids.dono, ids.lojaA);
    expect(await codigo(dono, USAR, [id, tela, 1, null, chave("peca")])).toBe("22023");
    const emNome = await valor<{ id: string }>(dono, USAR, [id, tela, 1, "Técnico mandou foto da peça", chave("peca")]);
    expect(await saldo(ids.assistencia, tela)).toBe(2);
    // A peça que não foi usada volta, uma vez, com o motivo; a trilha guarda.
    expect(await codigo(tecnico, DEVOLVER_PECA, [emNome.id, null])).toBe("22023");
    expect(await valor(tecnico, DEVOLVER_PECA, [emNome.id, "Não precisou trocar"])).toBe(true);
    expect(await valor(tecnico, DEVOLVER_PECA, [emNome.id, "Não precisou trocar"])).toBe(false);
    expect(await saldo(ids.assistencia, tela)).toBe(3);
    expect((await db.query("select devolvida_em is not null as d, motivo_devolucao from public.os_pecas where id = $1", [emNome.id])).rows[0]).toEqual({ d: true, motivo_devolucao: "Não precisou trocar" });
    expect((await eventos(id)).at(-1)).toMatchObject({ tipo: "peca_devolvida", observacao: "1 × Tela A15 original: Não precisou trocar" });
    // Depois do conserto concluído e do aparelho de volta na loja, peça nova não entra; a usada não volta pela OS encerrada.
    await valor(tecnico, CONCLUIR, [id, "Tela trocada"]);
    await valor(tecnico, PASSO, [id, "tecnico_devolveu", null, null]);
    expect(await codigo(tecnico, USAR, [id, tela, 1, null, chave("peca")])).toBe("22023");
    await valor(ana, PASSO, [id, "loja_recebeu", null, null]);
    await valor(await naLoja(ids.dono, ids.lojaA), PASSO, [id, "devolver_ao_cliente", null, "Garantia de outro conserto"]);
    expect(await codigo(tecnico, DEVOLVER_PECA, [usada.id, "Sobrou"])).toBe("22023");
  });

  it("após nova remessa, o estorno exige mandato sobre a assistência que forneceu a peça", async () => {
    const loja = await naLoja(ids.vendedorAB, ids.lojaB);
    const gerente = await naLoja(ids.gerenteB, ids.lojaB);
    const dono = await naLoja(ids.dono, ids.lojaB);
    const { tela } = await pecaNaAssistencia();
    const { id, tecnico } = await aprovadaComOTecnico(loja);
    const usada = await valor<{ id: string }>(tecnico, USAR, [id, tela, 2, null, chave("peca")]);
    // Na remessa original a gerência da loja continua representando a assistência.
    const outra = await valor<{ id: string }>(tecnico, USAR, [id, tela, 1, null, chave("peca")]);
    expect(await valor(gerente, DEVOLVER_PECA, [outra.id, "Peça não utilizada"])).toBe(true);
    const destino = randomUUID();
    await db.query("insert into public.unidades (id, organizacao_id, empresa_id, codigo, nome, tipo) values ($1,$2,$3,'destino','Assistência de destino','assistencia')",
      [destino, ids.organizacao, ids.empresa]);
    await vincularTecnico(ids.semVinculo, destino);
    const responsavel = await naLoja(ids.semVinculo, destino);
    await valor(tecnico, PASSO, [id, "tecnico_devolveu", null, null]);
    await valor(loja, PASSO, [id, "loja_recebeu", null, null]);
    await valor(loja, ENCAMINHAR, [id, destino, ids.semVinculo, null]);
    await valor(responsavel, PASSO, [id, "tecnico_recebeu", null, null]);
    for (const sessao of [responsavel, gerente]) {
      expect(await codigo(sessao, DEVOLVER_PECA, [usada.id, "Conferência da devolução"])).toBe("42501");
    }
    expect(await saldo(ids.assistencia, tela)).toBe(3);
    expect(await saldo(destino, tela)).toBe(0);
    expect((await db.query("select devolvida_em, estorno_movimento_id from public.os_pecas where id=$1", [usada.id])).rows)
      .toEqual([{ devolvida_em: null, estorno_movimento_id: null }]);
    expect(await valor(dono, DEVOLVER_PECA, [usada.id, "Devolução conferida na origem"])).toBe(true);
    expect(await valor(dono, DEVOLVER_PECA, [usada.id, "Devolução conferida na origem"])).toBe(false);
    expect(await saldo(ids.assistencia, tela)).toBe(5);
    expect(await saldo(destino, tela)).toBe(0);
  });

  it("recusas: o vendedor e a outra loja não registram peça; sem aprovação; quantidade; aparelho ou serviço não saem como peça", async () => {
    const { tela } = await pecaNaAssistencia();
    const ana = await naLoja(ids.vendedorA, ids.lojaA);
    const { id: semAprovacao, tecnico } = await comOTecnico(ana);
    expect(await codigo(tecnico, USAR, [semAprovacao, tela, 1, null, chave("peca")])).toBe("22023");
    const { id } = await aprovadaComOTecnico(ana, "41987650021");
    expect(await codigo(ana, USAR, [id, tela, 1, null, chave("peca")])).toBe("42501");
    expect(await codigo(await naLoja(ids.vendedorAB, ids.lojaB), USAR, [id, tela, 1, null, chave("peca")])).toBe("P0002");
    for (const quantidade of [0, 21]) expect(await codigo(tecnico, USAR, [id, tela, quantidade, null, chave("peca")]), String(quantidade)).toBe("22023");
    expect(await codigo(tecnico, USAR, [id, cat.aparelho, 1, null, chave("peca")])).toBe("22023");
    expect(await codigo(tecnico, USAR, [id, cat.recarga, 1, null, chave("peca")])).toBe("22023");
    expect(await codigo(tecnico, USAR, [id, randomUUID(), 1, null, chave("peca")])).toBe("P0002");
    expect(await codigo(tecnico, USAR, [id, tela, 1, null, "curta"])).toBe("22023");
    const usada = await valor<{ id: string }>(tecnico, USAR, [id, tela, 1, null, chave("peca")]);
    expect(await codigo(ana, DEVOLVER_PECA, [usada.id, "Tentativa"])).toBe("42501");
    expect(await codigo(tecnico, DEVOLVER_PECA, [randomUUID(), "Tentativa"])).toBe("P0002");
    // O registro não muda nem se apaga direto, nem pelo dono do banco; o livro de estoque também não.
    const direto = async (sql: string, params: unknown[]) => {
      await db.exec("savepoint direto");
      try { await db.query(sql, params); return null; } catch (e) { return (e as { code?: string }).code ?? "erro"; } finally { await db.exec("rollback to savepoint direto"); }
    };
    expect(await direto("update public.os_pecas set quantidade = 5 where id = $1", [usada.id])).toBe("42501");
    expect(await direto("delete from public.os_pecas where id = $1", [usada.id])).not.toBeNull();
    expect(await codigo(tecnico, "update public.os_pecas set quantidade = 5 where id = $1", [usada.id])).toBe("42501");
    // O movimento da OS precisa da OS como referência.
    expect(await direto("select privado.lancar_movimento($1, $2, -1, 'consumo_os', null, null, null, null, 'sem:referencia')", [ids.assistencia, tela])).toBe("23514");
  });

  it("a categoria de peças: marcada por quem cadastra o catálogo; a peça não entra no carrinho; categoria com aparelho não vira peça; quem vê", async () => {
    const { categoria, tela } = await pecaNaAssistencia();
    await db.query("select privado.lancar_movimento($1, $2, 2, 'entrada_compra', null, null, null, null, $3)", [ids.lojaA, tela, chave("entrada")]);
    const dono = await naLoja(ids.dono, ids.lojaA);
    const ana = await comCaixa(await naLoja(ids.vendedorA, ids.lojaA));
    expect(await codigo(ana, PECA_DA_CATEGORIA, [ids.organizacao, categoria, true, "Peças de reposição"])).toBe("42501");
    expect(await codigo(dono, PECA_DA_CATEGORIA, [ids.organizacao, categoria, true, null])).toBe("22023");
    expect(await codigo(dono, PECA_DA_CATEGORIA, [ids.organizacao, categoria, null, "Motivo"])).toBe("22023");
    expect(await codigo(dono, PECA_DA_CATEGORIA, [ids.organizacao, randomUUID(), true, "Motivo"])).toBe("P0002");
    expect(await codigo(dono, PECA_DA_CATEGORIA, [ids.organizacao, cat.celulares, true, "Celular não é peça"])).toBe("22023");
    // Antes de marcar, a tela entra no carrinho como qualquer acessório com preço.
    const venda = await valor<string>(ana, NOVA_VENDA, [chave("venda")]);
    expect(await codigo(ana, "select public.adicionar_item($1, $2, null, 1, $3) as v", [venda, tela, chave("item")])).toBeNull();
    expect(await valor(dono, PECA_DA_CATEGORIA, [ids.organizacao, categoria, true, "Peças de reposição da assistência"])).toBe(true);
    expect(await valor(dono, PECA_DA_CATEGORIA, [ids.organizacao, categoria, true, "Peças de reposição da assistência"])).toBe(false);
    const recusa = await tentar(ana, "select public.adicionar_item($1, $2, null, 1, $3) as v", [venda, tela, chave("item")]);
    expect(recusa).toMatchObject({ codigo: "22023" });
    expect("mensagem" in recusa ? recusa.mensagem : "").toContain("pela ordem de serviço");
    // Quem vê as peças usadas: quem lê a OS (a loja, o técnico); a outra loja não.
    const { id, tecnico } = await aprovadaComOTecnico(ana, "41987650031");
    const usada = await valor<{ id: string }>(tecnico, USAR, [id, tela, 1, null, chave("peca")]);
    expect((await comoLinhas(ana, "select id from public.os_pecas")).map((l) => l.id)).toEqual([usada.id]);
    expect((await comoLinhas(tecnico, "select id from public.os_pecas")).map((l) => l.id)).toEqual([usada.id]);
    expect(await comoLinhas(await naLoja(ids.vendedorAB, ids.lojaB), "select id from public.os_pecas")).toEqual([]);
  });
});

// -------------------------------------------------------------------------------------------------
// Lote L12e (ORA-OS-006, o resto): relatórios da assistência
// -------------------------------------------------------------------------------------------------
const RELATORIO = "select public.os_relatorio($1::date, $2::date, $3) as v";
type Relatorio = {
  resumo: Record<string, number>; por_loja: Record<string, unknown>[];
  sem_venda: { id: string; numero: number; tipo: string; motivo: string | null; venda: number | null; dias: number | null }[];
  por_pessoa: { pessoa: string; abertas: number; cobrados: number; valor: number }[];
  tempo: Record<string, number | null>; lojas: { id: string; nome: string }[];
};

describe("relatórios da assistência (L12e, ORA-OS-006)", () => {
  it("resumo, OS sem venda, por pessoa, tempo de conserto e peças × serviços da loja, com as regras de quem vê", async () => {
    const { tela } = await pecaNaAssistencia();
    const ana = await comCaixa(await naLoja(ids.vendedorA, ids.lojaA));
    // A OS com o conserto pronto na loja, com peças usadas antes de concluir.
    async function pronta(telefone: string, pecas = 0) {
      const { id, tecnico } = await aprovadaComOTecnico(ana, telefone);
      if (pecas) await valor(tecnico, USAR, [id, tela, pecas, null, chave("peca")]);
      await valor(tecnico, CONCLUIR, [id, "Pronto"]);
      await valor(tecnico, PASSO, [id, "tecnico_devolveu", null, null]);
      await valor(ana, PASSO, [id, "loja_recebeu", null, null]);
      return id;
    }
    const dono = await comCaixa(await naLoja(ids.dono, ids.lojaA), 50_000);
    // 1: cobrada pela Ana e entregue (2 peças).
    const os1 = await pronta("41987650041", 2);
    const venda1 = await valor<string>(ana, NOVA_VENDA, [chave("venda")]);
    await valor(ana, COBRAR, [venda1, os1, chave("item")]);
    await valor(ana, FECHAR, [venda1, dinheiro(TOTAL), chave("concluir")]);
    await valor(ana, ENTREGAR, [os1, null]);
    // 2: devolvida sem cobrar pela gerência (1 peça usada).
    const os2 = await pronta("41987650042", 1);
    await valor(dono, PASSO, [os2, "devolver_ao_cliente", null, "Garantia do conserto anterior"]);
    // 3: pronta, parada na loja.
    const os3 = await pronta("41987650043");
    // 4: devolvida sem conserto; 5: cancelada (aberta por engano).
    const { id: os4 } = await abrir(ana, await cliente(ana, "41987650044"));
    await valor(ana, PASSO, [os4, "devolver_ao_cliente", null, "Cliente desistiu"]);
    const { id: os5 } = await abrir(ana, await cliente(ana, "41987650045"));
    await valor(dono, PASSO, [os5, "cancelar", null, "Aberta por engano"]);
    // 6: cobrada pelo dono, entregue e a venda cancelada depois.
    const os6 = await pronta("41987650046");
    const venda6 = await valor<string>(dono, NOVA_VENDA, [chave("venda")]);
    await valor(dono, COBRAR, [venda6, os6, chave("item")]);
    const r6 = await valor<{ numero: number }>(dono, FECHAR, [venda6, dinheiro(TOTAL), chave("concluir")]);
    await valor(dono, ENTREGAR, [os6, null]);
    await valor(dono, CANCELAR, [venda6, "Cliente reclamou do conserto"]);

    const r = await valor<Relatorio>(dono, RELATORIO, [esteMes(), hoje(), ids.lojaA]);
    expect(r.resumo).toEqual({
      abertas: 6, entregues: 2, devolvidas_sem_conserto: 1, devolvidas_sem_cobrar: 1, canceladas: 1, prontas_paradas: 1,
      consertos_cobrados: 1, valor_cobrado: TOTAL, pecas_usadas: 3,
    });
    expect(r.por_loja).toEqual([expect.objectContaining({ unidade: ids.lojaA, abertas: 6, consertos_cobrados: 1, valor_cobrado: TOTAL, pecas_usadas: 3, os_com_peca: 2, os_com_peca_sem_cobranca: 1 })]);
    expect(r.sem_venda.map((s) => [s.id, s.tipo]).sort()).toEqual([[os2, "devolvida_sem_cobrar"], [os3, "pronta_parada"], [os6, "venda_cancelada"]].sort());
    expect(r.sem_venda.find((s) => s.id === os2)?.motivo).toBe("Garantia do conserto anterior");
    expect(r.sem_venda.find((s) => s.id === os6)?.venda).toBe(r6.numero);
    expect(r.sem_venda.find((s) => s.id === os3)?.dias).toBe(0);
    expect(r.por_pessoa).toEqual([{ pessoa: ids.vendedorA, nome: expect.any(String), abertas: 6, cobrados: 1, valor: TOTAL }]);
    expect(r.tempo).toEqual({ consertos: 4, media_dias_conserto: 0, maior_dias_conserto: 0, entregas: 2, media_dias_ate_entrega: 0 });
    // A rede inteira (sem loja escolhida) dá o mesmo para o dono, que só tem OS na loja A.
    expect((await valor<Relatorio>(dono, RELATORIO, [esteMes(), hoje(), null])).resumo).toEqual(r.resumo);
    // Quem vê: a vendedora e o técnico não; o gerente da loja B não vê a loja A e, na dele, não há OS.
    expect(await codigo(ana, RELATORIO, [esteMes(), hoje(), ids.lojaA])).toBe("42501");
    expect(await codigo(await naLoja(ids.tecnico, ids.assistencia), RELATORIO, [esteMes(), hoje(), null])).toBe("42501");
    const gerenteB = await naLoja(ids.gerenteB, ids.lojaB);
    expect(await codigo(gerenteB, RELATORIO, [esteMes(), hoje(), ids.lojaA])).toBe("42501");
    const daB = await valor<Relatorio>(gerenteB, RELATORIO, [esteMes(), hoje(), null]);
    expect(daB.resumo.abertas).toBe(0);
    expect(daB.sem_venda).toEqual([]);
    expect(daB.lojas.map((l) => l.id)).not.toContain(ids.lojaA);
    // O período: de um dia a um ano.
    expect(await codigo(dono, RELATORIO, [hoje(), somarDias(hoje(), -1), null])).toBe("22023");
    expect(await codigo(dono, RELATORIO, [somarDias(hoje(), -400), hoje(), null])).toBe("22023");
    // Fora do período (o mês que vem), nada conta, mas a pronta parada continua (é o estado de agora).
    const futuro = await valor<Relatorio>(dono, RELATORIO, [somarDias(hoje(), 40), somarDias(hoje(), 45), ids.lojaA]);
    expect(futuro.resumo).toMatchObject({ abertas: 0, entregues: 0, consertos_cobrados: 0, valor_cobrado: 0, prontas_paradas: 1 });
    expect(futuro.sem_venda.map((s) => s.tipo)).toEqual(["pronta_parada"]);
  });
});

describe("minuta J13 com orçamento e estado esperados",()=>{
  it("orçamento A substituído: nenhuma minuta/aviso antigo; B vigente e contato só da loja",async()=>{
    const ana=await naLoja(ids.vendedorA,ids.lojaA);
    const {id,tecnico}=await comOTecnico(ana);
    const a=await valor<{id:string}>(tecnico,ORCAR,[id,JSON.stringify(orcamento()),chave("orc-a")]);
    const b=await valor<{id:string;numero:number}>(tecnico,ORCAR,[id,JSON.stringify(orcamento({diagnostico:"Nova avaliação",mao_de_obra:4000,pecas:[]})),chave("orc-b")]);
    const antes=(await eventos(id)).length;
    const minuta="select public.os_minuta_whatsapp($1,'orcamento',$3,$2) as v";
    expect(await codigo(ana,minuta,[id,a.id,ids.lojaA])).toBe("22023");
    expect(await codigo(tecnico,minuta,[id,b.id,ids.lojaA])).toBe("P0002");
    expect(await codigo(await naLoja(ids.vendedorAB,ids.lojaB),minuta,[id,b.id,ids.lojaA])).toBe("P0002");
    expect(await codigo(await naLoja(ids.donoOutraOrg,ids.lojaOutraOrg),minuta,[id,b.id,ids.lojaA])).toBe("P0002");
    expect((await eventos(id)).length).toBe(antes);
    expect(await valor(ana,minuta,[id,b.id,ids.lojaA])).toMatchObject({telefone:"41987650001",os:{numero:expect.any(Number),servico:"aguardando_cliente"},orcamento:{numero:b.numero,diagnostico:"Nova avaliação",total_centavos:4000}});
    expect((await eventos(id)).at(-1)).toMatchObject({tipo:"aviso_whatsapp",observacao:`Orçamento nº ${b.numero}`});
    expect((await db.query("select count(*)::int n from public.auditoria where alvo_id=$1 and acao='os.contato_whatsapp'",[id])).rows).toEqual([{n:1}]);
  });
});
