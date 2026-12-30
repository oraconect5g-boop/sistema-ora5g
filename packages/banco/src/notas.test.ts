// ADR-006: fila fiscal interna. Pedido a partir da venda concluída, aprovação do dono (só o dono desde 15/12: a regra do
// dono de 28/11, ORA-FISC-002) que nunca impede a emissão, registro da nota emitida no portal pela chave de acesso (dígito
// e CNPJ conferidos), cancelamento ligado à venda. Dados FICTÍCIOS; nada é emitido.
import type { PGlite } from "@electric-sql/pglite";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { comoUsuario, criarBanco, migrations, reversao, type Sessao } from "./banco-de-teste";
import { ids, montarCenario } from "./cenario";
import { cat, montarCatalogo } from "./cenario-catalogo";

let db: PGlite;
let cnpjA = "";
let cnpjB = "";
beforeAll(async () => {
  db = await criarBanco();
  await montarCenario(db);
  await montarCatalogo(db);
  const cnpjs = (await db.query<{ id: string; cnpj: string }>("select id, cnpj from public.unidades where id in ($1, $2)", [ids.lojaA, ids.lojaB])).rows;
  cnpjA = cnpjs.find((u) => u.id === ids.lojaA)?.cnpj ?? "";
  cnpjB = cnpjs.find((u) => u.id === ids.lojaB)?.cnpj ?? "";
});
beforeEach(async () => { await db.exec("begin"); });
afterEach(async () => { await db.exec("rollback"); });
afterAll(async () => { await db.close(); });

let sessoes = 0;
let chaves = 0;
const chave = (prefixo: string) => `${prefixo}:${++chaves}`;
async function erroDe(acao: () => Promise<unknown>): Promise<string | null> {
  await db.exec("savepoint tentativa");
  try {
    await acao();
    await db.exec("release savepoint tentativa");
    return null;
  } catch (e) {
    await db.exec("rollback to savepoint tentativa");
    await db.exec("release savepoint tentativa");
    return (e as { code?: string }).code ?? "sem-codigo";
  }
}
async function naLoja(usuario: string, unidade: string): Promise<Sessao> {
  const s = { usuario, sessao: `48000000-0000-4000-8000-${String(++sessoes).padStart(12, "0")}` };
  await comoUsuario(db, s, () => db.query("select public.selecionar_unidade($1)", [unidade]));
  return s;
}
const valor = async <T>(s: Sessao, sql: string, params: unknown[] = []) =>
  comoUsuario(db, s, async () => (await db.query<{ v: T }>(sql, params)).rows[0]?.v as T);
const errou = (s: Sessao, sql: string, params: unknown[] = []) => comoUsuario(db, s, () => erroDe(() => db.query(sql, params)));

// Chave de acesso fictícia no padrão nacional, com o dígito calculado aqui (oráculo independente do banco).
function chaveDeAcesso(cnpj: string, numero: number, modelo = "65") {
  const base = `432611${cnpj}${modelo}001${String(numero).padStart(9, "0")}112345678`;
  let soma = 0;
  let peso = 2;
  for (let i = base.length - 1; i >= 0; i--) {
    soma += Number(base[i]) * peso;
    peso = peso === 9 ? 2 : peso + 1;
  }
  const resto = soma % 11;
  return base + String(resto < 2 ? 0 : 11 - resto);
}

async function vendaConcluida(s: Sessao) {
  const aberto = await db.query("select 1 from public.caixas where operador_id = $1 and situacao = 'aberto'", [s.usuario]);
  if (aberto.rows.length === 0) await valor(s, "select public.abrir_caixa(10000, $1) as v", [chave("caixa")]);
  const venda = await valor<string>(s, "select public.criar_venda($1) as v", [chave("venda")]);
  await valor(s, "select public.adicionar_item($1, $2, null, 1, $3) as v", [venda, cat.capa, chave("item")]);
  await valor(s, "select public.concluir_venda($1, '[{\"meio\":\"dinheiro\",\"valor\":7900}]'::jsonb, '{}'::jsonb, $2) as v", [venda, chave("concluir")]);
  return venda;
}
const SOLICITAR = "select public.notas_solicitar($1, $2::jsonb, $3) as v";
const pedido = async (id: string) => (await db.query<Record<string, unknown>>(
  "select situacao, destinatario_mascarado, aprovado_por, emitida_por, modelo, serie, numero_documento, chave_acesso from public.notas_pedidos where id = $1", [id])).rows[0];
const eventos = async (id: string) => (await db.query<{ tipo: string }>("select tipo from public.notas_eventos where pedido_id = $1 order by id", [id])).rows.map((e) => e.tipo);
const documentoGuardado = async (id: string) => (await db.query("select 1 from privado.notas_destinatarios where pedido_id = $1", [id])).rows.length;

describe("pedido de nota a partir da venda", () => {
  it("só venda concluída; CPF na nota mascarado; mesma chave devolve o mesmo pedido; um pedido vivo por venda", async () => {
    const ana = await naLoja(ids.vendedorA, ids.lojaA);
    await valor(ana, "select public.abrir_caixa(10000, $1) as v", [chave("caixa")]);
    const rascunho = await valor<string>(ana, "select public.criar_venda($1) as v", [chave("venda")]);
    expect(await errou(ana, SOLICITAR, [rascunho, "{}", chave("nota")])).toBe("22023");

    const venda = await vendaConcluida(await naLoja(ids.vendedorA, ids.lojaA));
    expect(await errou(ana, SOLICITAR, [venda, JSON.stringify({ documento: "123.456.789-00" }), chave("nota")])).toBe("22023");
    const k = chave("nota");
    const id = await valor<string>(ana, SOLICITAR, [venda, JSON.stringify({ nome: "Cliente Fictício", documento: "123.456.789-09" }), k]);
    expect(await valor<string>(ana, SOLICITAR, [venda, "{}", k])).toBe(id);
    expect(await errou(ana, SOLICITAR, [venda, "{}", chave("nota")])).toBe("OR014");
    expect(await pedido(id)).toMatchObject({ situacao: "aguardando_aprovacao", destinatario_mascarado: "•••.•••.789-09" });
    expect(await documentoGuardado(id)).toBe(1);
    expect(await errou(ana, "select * from privado.notas_destinatarios")).toBe("42501");
  });

  it("outra loja, outra rede e técnico não pedem; o colega vendedor não pede pela venda alheia", async () => {
    const venda = await vendaConcluida(await naLoja(ids.vendedorA, ids.lojaA));
    expect(await errou(await naLoja(ids.gerenteB, ids.lojaB), SOLICITAR, [venda, "{}", chave("nota")])).toBe("P0002");
    expect(await errou(await naLoja(ids.donoOutraOrg, ids.lojaOutraOrg), SOLICITAR, [venda, "{}", chave("nota")])).toBe("P0002");
    expect(await errou(await naLoja(ids.tecnico, ids.assistencia), SOLICITAR, [venda, "{}", chave("nota")])).toBe("P0002");
    expect(await errou(await naLoja(ids.vendedorAB, ids.lojaA), SOLICITAR, [venda, "{}", chave("nota")])).toBe("P0002");
    expect(await valor<string>(await naLoja(ids.dono, ids.lojaA), SOLICITAR, [venda, "{}", chave("nota")])).toMatch(/^[0-9a-f-]{36}$/);
  });
});

describe("aprovação e registro da emissão", () => {
  it("dono aprova; correção volta ao pedido; vendedor não aprova; registro confere dígito e CNPJ e apaga o documento", async () => {
    const ana = await naLoja(ids.vendedorA, ids.lojaA);
    const venda = await vendaConcluida(ana);
    const id = await valor<string>(ana, SOLICITAR, [venda, JSON.stringify({ documento: "12345678909" }), chave("nota")]);
    expect(await errou(ana, "select public.notas_decidir($1, true, null)", [id])).toBe("P0002");
    const dono = await naLoja(ids.dono, ids.lojaA);
    expect(await errou(dono, "select public.notas_decidir($1, false, null)", [id])).toBe("22023");
    expect(await valor<string>(dono, "select public.notas_decidir($1, false, 'CPF do cliente errado') as v", [id])).toBe("correcao_solicitada");
    expect(await valor<boolean>(ana, "select public.notas_corrigir($1, $2::jsonb) as v", [id, JSON.stringify({ nome: "Cliente Fictício", documento: "11.222.333/0001-81" })])).toBe(true);
    expect(await pedido(id)).toMatchObject({ situacao: "aguardando_aprovacao", destinatario_mascarado: "••.•••.•••/0001-81" });
    expect(await valor<string>(dono, "select public.notas_decidir($1, true, null) as v", [id])).toBe("aprovada");

    const boa = chaveDeAcesso(cnpjA, 123);
    expect(await errou(dono, "select public.notas_registrar_emissao($1, $2, null)", [id, `${boa.slice(0, 43)}${(Number(boa[43]) + 1) % 10}`])).toBe("22023");
    expect(await errou(dono, "select public.notas_registrar_emissao($1, $2, null)", [id, chaveDeAcesso(cnpjB, 123)])).toBe("22023");
    expect(await errou(ana, "select public.notas_registrar_emissao($1, $2, null)", [id, boa])).toBe("P0002");
    expect(await valor<string>(dono, "select public.notas_registrar_emissao($1, $2, 'Emitida no portal') as v", [id, boa.replace(/(\d{4})/g, "$1 ")])).toBe("emitida");
    expect(await pedido(id)).toMatchObject({ situacao: "emitida", modelo: "65", serie: 1, numero_documento: 123, chave_acesso: boa, emitida_por: ids.dono });
    expect(await documentoGuardado(id)).toBe(0);
    expect(await eventos(id)).toEqual(["pedida", "correcao_solicitada", "corrigida", "aprovada", "emitida"]);
    expect(await errou(dono, "select public.notas_cancelar($1, 'Desistência')", [id])).toBe("OR015");
  });

  it("só o dono aprova (ORA-FISC-002, a regra do dono de 28/11): o gerente da loja não aprova, não registra nem cancela; pede a nota das vendas dele", async () => {
    // O gerente na loja A (o da loja B com um vínculo também na A, como no NFE55-b2).
    await db.query("insert into public.vinculos (usuario_id, organizacao_id, papel, escopo, unidade_id, inicio) values ($1, $2, 'gerente', 'unidade', $3, now() - interval '1 day')",
      [ids.gerenteB, ids.organizacao, ids.lojaA]);
    const gerente = await naLoja(ids.gerenteB, ids.lojaA);
    const ana = await naLoja(ids.vendedorA, ids.lojaA);
    const id = await valor<string>(ana, SOLICITAR, [await vendaConcluida(ana), "{}", chave("nota")]);
    expect(await errou(gerente, "select public.notas_decidir($1, true, null)", [id])).toBe("P0002");
    expect(await errou(gerente, "select public.notas_decidir($1, false, 'CPF do cliente errado')", [id])).toBe("P0002");
    expect(await errou(gerente, "select public.notas_registrar_emissao($1, $2, null)", [id, chaveDeAcesso(cnpjA, 700)])).toBe("P0002");
    expect(await errou(gerente, "select public.notas_cancelar($1, 'Desistência do cliente')", [id])).toBe("P0002");
    expect(await pedido(id)).toMatchObject({ situacao: "aguardando_aprovacao", aprovado_por: null });
    // Pela venda de outra pessoa ele não pede mais (era pela permissão de aprovar); pela dele, pede, e o dono aprova.
    expect(await errou(gerente, SOLICITAR, [await vendaConcluida(ana), "{}", chave("nota")])).toBe("P0002");
    const daGerencia = await valor<string>(gerente, SOLICITAR, [await vendaConcluida(gerente), "{}", chave("nota")]);
    const dono = await naLoja(ids.dono, ids.lojaA);
    expect(await valor<string>(dono, "select public.notas_decidir($1, true, null) as v", [daGerencia])).toBe("aprovada");
    expect(await valor<string>(dono, "select public.notas_decidir($1, true, null) as v", [id])).toBe("aprovada");
    // Na matriz, só o dono aprova; a remoção ficou na auditoria com o motivo.
    expect((await db.query("select papel from public.papel_permissoes where permissao = 'nota.aprovar' order by 1")).rows).toEqual([{ papel: "dono" }]);
    expect((await db.query("select motivo from public.auditoria where acao = 'papel_permissoes.removido' and alvo_id = 'gerente:nota.aprovar'")).rows)
      .toEqual([{ motivo: "Regra do dono de 28/11: só o dono aprova nota (ORA-FISC-002)" }]);
  });

  it("a aprovação não segura a emissão: registrar sem aprovação vale como aprovação, com evento; a mesma chave não serve a dois pedidos", async () => {
    const ana = await naLoja(ids.vendedorA, ids.lojaA);
    const dono = await naLoja(ids.dono, ids.lojaA);
    const v1 = await vendaConcluida(ana);
    const v2 = await vendaConcluida(await naLoja(ids.vendedorA, ids.lojaA));
    const p1 = await valor<string>(ana, SOLICITAR, [v1, "{}", chave("nota")]);
    const p2 = await valor<string>(ana, SOLICITAR, [v2, "{}", chave("nota")]);
    const k = chaveDeAcesso(cnpjA, 500);
    expect(await valor<string>(dono, "select public.notas_registrar_emissao($1, $2, null) as v", [p1, k])).toBe("emitida");
    expect(await pedido(p1)).toMatchObject({ aprovado_por: ids.dono });
    expect(await eventos(p1)).toEqual(["pedida", "emitida_sem_aprovacao_previa", "emitida"]);
    expect(await errou(dono, "select public.notas_registrar_emissao($1, $2, null)", [p2, k])).toBe("22023");
  });
});

describe("ligação com a venda", () => {
  it("venda cancelada cancela o pedido sem nota; com nota emitida, a venda espera o tratamento fiscal", async () => {
    const ana = await naLoja(ids.vendedorA, ids.lojaA);
    const dono = await naLoja(ids.dono, ids.lojaA);
    await valor(dono, "select public.abrir_caixa(50000, $1) as v", [chave("caixa")]);
    const v1 = await vendaConcluida(ana);
    const p1 = await valor<string>(ana, SOLICITAR, [v1, JSON.stringify({ documento: "12345678909" }), chave("nota")]);
    expect(await valor<boolean>(dono, "select public.cancelar_venda($1, 'Cliente desistiu') as v", [v1])).toBe(true);
    expect(await pedido(p1)).toMatchObject({ situacao: "cancelada" });
    expect(await documentoGuardado(p1)).toBe(0);

    const v2 = await vendaConcluida(await naLoja(ids.vendedorA, ids.lojaA));
    const p2 = await valor<string>(ana, SOLICITAR, [v2, "{}", chave("nota")]);
    await valor(dono, "select public.notas_registrar_emissao($1, $2, null) as v", [p2, chaveDeAcesso(cnpjA, 777)]);
    expect(await errou(dono, "select public.cancelar_venda($1, 'Cliente desistiu')", [v2])).toBe("OR015");
  });

  it("prazo de alerta só com a fonte, por quem gere as lojas; leitura pela rede", async () => {
    const ana = await naLoja(ids.vendedorA, ids.lojaA);
    expect(await errou(ana, "select public.fiscal_definir_politica(30, 'Orientação do contador por e-mail')")).toBe("42501");
    const dono = await naLoja(ids.dono, ids.lojaA);
    expect(await errou(dono, "select public.fiscal_definir_politica(30, 'curto')")).toBe("22023");
    expect(await valor<boolean>(dono, "select public.fiscal_definir_politica(30, 'Orientação do contador por e-mail (fictício)') as v")).toBe(true);
    expect(await valor<number>(ana, "select alerta_minutos as v from public.fiscal_politicas")).toBe(30);
    expect((await db.query("select acao from public.auditoria where alvo_tipo = 'fiscal_politicas'")).rows).toEqual([{ acao: "fiscal_politicas.criado" }]);
  });
});

// Lote L10a (14/11/2026, ORA-FISC-005; migration 20261114150027_notas_documentos): o PDF e o XML da nota emitida
// num bucket privado, o protocolo de autorização e quem lê. O "envio" grava em storage.objects como o usuário
// logado, como nas fotos dos produtos; o conteúdo (o XML com a chave desta nota) é conferido pelo servidor antes.
describe("documentos da nota emitida (L10a)", () => {
  const ENVIAR = "insert into storage.objects (bucket_id, name, metadata) values ('notas', $1, $2)";
  const ANEXAR = "select public.notas_anexar_documento_na_chave($1, $2, $3, $4, $5,(select chave_acesso from public.notas_pedidos where id=$1)) as v";
  const SHA = "a".repeat(64);
  const caminho = (pedidoId: string, tipo: "pdf" | "xml", loja = ids.lojaA) => `${ids.organizacao}/${loja}/${pedidoId}/${randomUUIDv4()}.${tipo}`;
  const meta = (tipo: string, bytes = 80_000) => JSON.stringify({ size: bytes, mimetype: tipo });
  let contador = 0;
  function randomUUIDv4() { return `00000000-0000-4000-a000-${String(++contador).padStart(12, "0")}`; }
  const como = (s: Sessao, sql: string, params: unknown[] = []) => comoUsuario(db, s, async () => (await db.query(sql, params)).rows);
  async function emitida(dono: Sessao, ana: Sessao, numero: number) {
    const venda = await vendaConcluida(ana);
    const id = await valor<string>(ana, SOLICITAR, [venda, "{}", chave("nota")]);
    await valor(dono, "select public.notas_registrar_emissao($1, $2, null) as v", [id, chaveDeAcesso(cnpjA, numero)]);
    return { venda, id };
  }

  it("quem aprova envia o PDF e o XML da nota emitida; o protocolo fica uma vez; trocar guarda o anterior; tudo na auditoria", async () => {
    const ana = await naLoja(ids.vendedorA, ids.lojaA);
    const dono = await naLoja(ids.dono, ids.lojaA);
    const nota = await emitida(dono, ana, 701);
    const pdf = caminho(nota.id, "pdf");
    await como(dono, ENVIAR, [pdf, meta("application/pdf")]);
    const doc = await valor<string>(dono, ANEXAR, [nota.id, "pdf", pdf, SHA, "141260000123456"]);
    expect((await db.query("select tipo, bytes, sha256, enviado_por from public.notas_documentos where id = $1", [doc])).rows[0])
      .toEqual({ tipo: "pdf", bytes: 80_000, sha256: SHA, enviado_por: ids.dono });
    expect((await db.query("select protocolo from public.notas_pedidos where id = $1", [nota.id])).rows[0]).toEqual({ protocolo: "141260000123456" });
    // Repetir o mesmo arquivo devolve o mesmo registro; outro hash e protocolo são recusados.
    expect(await valor<string>(dono, ANEXAR, [nota.id, "pdf", pdf, SHA, null])).toBe(doc);
    expect(await errou(dono, ANEXAR, [nota.id, "pdf", pdf, "f".repeat(64), null])).toBe("OR004");
    const xml = caminho(nota.id, "xml");
    await como(dono, ENVIAR, [xml, meta("application/xml", 20_000)]);
    expect(await errou(dono, ANEXAR, [nota.id, "xml", xml, SHA, "141260000999999"])).toBe("22023");
    expect(await valor<string>(dono, ANEXAR, [nota.id, "xml", xml, SHA, "141260000123456"])).toMatch(/^[0-9a-f-]{36}$/);
    // Trocar o PDF: o novo fica vigente e o anterior, substituído (nada se apaga).
    const outroPdf = caminho(nota.id, "pdf");
    await como(dono, ENVIAR, [outroPdf, meta("application/pdf", 90_000)]);
    await valor(dono, ANEXAR, [nota.id, "pdf", outroPdf, "b".repeat(64), null]);
    expect((await db.query("select caminho, substituido_em is not null as substituido from public.notas_documentos where pedido_id = $1 and tipo = 'pdf' order by enviado_em, caminho", [nota.id])).rows)
      .toEqual(expect.arrayContaining([{ caminho: pdf, substituido: true }, { caminho: outroPdf, substituido: false }]));
    expect(await errou(dono, "delete from public.notas_documentos where id = $1", [doc])).toBe("42501");
    expect((await db.query("select count(*)::int as n from public.auditoria where acao = 'notas_documentos.criado' and alvo_id in (select id::text from public.notas_documentos where pedido_id = $1)", [nota.id])).rows[0]).toEqual({ n: 3 });
  });

  it("nota não emitida, caminho de outra nota, tipo trocado e arquivo que não chegou são recusados", async () => {
    const ana = await naLoja(ids.vendedorA, ids.lojaA);
    const dono = await naLoja(ids.dono, ids.lojaA);
    const venda = await vendaConcluida(ana);
    const pendente = await valor<string>(ana, SOLICITAR, [venda, "{}", chave("nota")]);
    const naoEmitida = caminho(pendente, "pdf");
    expect(await errou(dono, ENVIAR, [naoEmitida, meta("application/pdf")])).toBe("42501");
    expect(await errou(dono, ANEXAR, [pendente, "pdf", naoEmitida, SHA, null])).toBe("22023");
    const nota = await emitida(dono, ana, 702);
    const outra = await emitida(dono, ana, 703);
    const daOutra = caminho(outra.id, "pdf");
    await como(dono, ENVIAR, [daOutra, meta("application/pdf")]);
    expect(await errou(dono, ANEXAR, [nota.id, "pdf", daOutra, SHA, null])).toBe("22023");
    const trocado = caminho(nota.id, "pdf");
    await como(dono, ENVIAR, [trocado, meta("application/xml")]);
    expect(await errou(dono, ANEXAR, [nota.id, "pdf", trocado, SHA, null])).toBe("22023");
    expect(await errou(dono, ANEXAR, [nota.id, "pdf", caminho(nota.id, "pdf"), SHA, null])).toBe("P0002");
    expect(await errou(dono, ANEXAR, [nota.id, "pdf", trocado.replace(".pdf", ".exe"), SHA, null])).toBe("22023");
  });

  it("recusa caminho cruzado, não UUID, metadados ausentes/fora dos limites e turno trocado",async()=>{
    const ana=await naLoja(ids.vendedorA,ids.lojaA),dono=await naLoja(ids.dono,ids.lojaA);
    const nota=await emitida(dono,ana,705);
    await db.query("insert into public.vinculos(usuario_id,organizacao_id,papel,escopo,unidade_id,inicio) values($1,$2,'gerente','unidade',$3,now()-interval '1 day')",[ids.gerenteB,ids.organizacao,ids.lojaA]);
    const gerente=await naLoja(ids.gerenteB,ids.lojaA);
    const outro=await naLoja(ids.donoOutraOrg,ids.lojaOutraOrg);
    const valido=caminho(nota.id,"pdf");
    for(const p of [valido.replace(ids.organizacao,ids.outraOrganizacao),valido.replace(ids.lojaA,ids.lojaB),valido.replace(nota.id,ids.lojaA),valido.replace(/[0-9a-f-]{36}\.pdf$/,"------------------------------------.pdf")])
      expect(await errou(dono,ENVIAR,[p,meta("application/pdf")])).toBe("42501");
    expect(await errou(gerente,ENVIAR,[valido,meta("application/pdf")])).toBe("42501");
    expect(await errou(outro,ENVIAR,[valido,meta("application/pdf")])).toBe("42501");
    for(const m of [{size:8000},{mimetype:"application/pdf"},{size:0,mimetype:"application/pdf"},{size:5242881,mimetype:"application/pdf"},{size:"1.5",mimetype:"application/pdf"}]){
      const p=caminho(nota.id,"pdf");await como(dono,ENVIAR,[p,JSON.stringify(m)]);
      expect(await errou(dono,ANEXAR,[nota.id,"pdf",p,SHA,null])).toBe("22023");
    }
    await como(dono,ENVIAR,[valido,meta("application/pdf")]);
    await como(dono,"select public.selecionar_unidade($1)",[ids.lojaB]);
    expect(await errou(dono,ANEXAR,[nota.id,"pdf",valido,SHA,null])).toBe("P0002");
    expect(await como(dono,"select name from storage.objects where bucket_id='notas'")).toEqual([]);
    expect(await como(ana,"select name from storage.objects where bucket_id='notas'")).toEqual([]);
    expect((await db.query("select count(*)::int n from public.notas_documentos where pedido_id=$1",[nota.id])).rows).toEqual([{n:0}]);
  });

  it("reversão vazia restaura ambas versões e preserva documento legado",async()=>{
    await db.exec(reversao("20261230173000_notas_pdf_conferencia_humana.sql"));
    await db.exec(reversao("20261230084000_whatsapp_nota_chave_vigente.sql"));
    await db.exec(reversao("20261230082000_notas_documentos_chave_esperada.sql"));
    const ana=await naLoja(ids.vendedorA,ids.lojaA),dono=await naLoja(ids.dono,ids.lojaA);
    const nota=await emitida(dono,ana,706),pdf=caminho(nota.id,"pdf");
    const legado="select public.notas_anexar_documento($1,$2,$3,$4,$5) v";
    await como(dono,ENVIAR,[pdf,meta("application/pdf")]);
    const id=await valor<string>(dono,legado,[nota.id,"pdf",pdf,SHA,null]);
    const def=()=>db.query<{v:string}>("select pg_get_functiondef('public.notas_anexar_documento(uuid,text,text,text,text)'::regprocedure) v");
    expect((await def()).rows[0]?.v).toContain("for share of cs,u");
    await db.exec(reversao("20261230080700_notas_documentos_escopo.sql"));
    expect((await def()).rows[0]?.v).not.toContain("for share of cs,u");
    expect(await como(ana,"select name from storage.objects where bucket_id='notas'")).toEqual([{name:pdf}]);
    expect(await valor(dono,legado,[nota.id,"pdf",pdf,SHA,null])).toBe(id);
    expect(await errou(ana,legado,[nota.id,"pdf",pdf,SHA,null])).toBe("P0002");
  });

  it("chave A corrigida para B após upload: recusa vínculo A, legado novo, aceita B comprovada e replay exato",async()=>{
    const ana=await naLoja(ids.vendedorA,ids.lojaA),dono=await naLoja(ids.dono,ids.lojaA);
    const nota=await emitida(dono,ana,710),a=chaveDeAcesso(cnpjA,710),b=chaveDeAcesso(cnpjA,711);
    const xmlA=caminho(nota.id,"xml"),xmlB=caminho(nota.id,"xml");
    const nova="select public.notas_anexar_documento_na_chave($1,'xml',$2,$3,$4,$5) v";
    const legado="select public.notas_anexar_documento($1,'xml',$2,$3,$4) v";
    await como(dono,ENVIAR,[xmlA,meta("application/xml")]);
    expect(await errou(dono,legado,[nota.id,xmlA,SHA,null])).toBe("OR004");
    expect(await errou(dono,"select privado.notas_anexar_documento_na_chave($1,'xml',$2,$3,null,$4,false)",[nota.id,xmlA,SHA,a])).toBe("42501");
    await valor(dono,"select public.notas_corrigir_chave($1,$2,'Conferi a chave no emissor') v",[nota.id,b]);
    expect(await errou(dono,nova,[nota.id,xmlA,SHA,"141260000123456",a])).toBe("OR004");
    expect((await db.query("select protocolo from public.notas_pedidos where id=$1",[nota.id])).rows).toEqual([{protocolo:null}]);
    expect((await db.query("select count(*)::int n from public.notas_documentos where pedido_id=$1",[nota.id])).rows).toEqual([{n:0}]);
    await como(dono,ENVIAR,[xmlB,meta("application/xml")]);
    const id=await valor<string>(dono,nova,[nota.id,xmlB,SHA,"141260000123456",b]);
    expect(await valor(dono,nova,[nota.id,xmlB,SHA,null,b])).toBe(id);
    expect(await valor(dono,legado,[nota.id,xmlB,SHA,null])).toBe(id);
    expect(await errou(dono,nova,[nota.id,xmlB,SHA,null,a])).toBe("OR004");
    expect((await como(ana,"select chave_acesso_no_vinculo from public.notas_documentos where id=$1",[id]))).toEqual([{chave_acesso_no_vinculo:b}]);
    const outro=await naLoja(ids.donoOutraOrg,ids.lojaOutraOrg);
    expect(await como(outro,"select chave_acesso_no_vinculo from public.notas_documentos where id=$1",[id])).toEqual([]);
    await db.exec("savepoint reversao_ocupada");
    await expect(db.exec(reversao("20261230082000_notas_documentos_chave_esperada.sql"))).rejects.toMatchObject({code:"55000"});
    await db.exec("rollback to savepoint reversao_ocupada");
    expect(await valor(dono,nova,[nota.id,xmlB,SHA,null,b])).toBe(id);
  });

  it("PDF histórico sem snapshot e PDF de chave corrigida não ganham replay como documento da nova chave",async()=>{
    // Simula documento realmente anterior à migração, sem inventar seu snapshot.
    await db.exec(reversao("20261230173000_notas_pdf_conferencia_humana.sql"));
    await db.exec(reversao("20261230084000_whatsapp_nota_chave_vigente.sql"));
    await db.exec(reversao("20261230082000_notas_documentos_chave_esperada.sql"));
    const ana=await naLoja(ids.vendedorA,ids.lojaA),dono=await naLoja(ids.dono,ids.lojaA);
    const nota=await emitida(dono,ana,712),pdf=caminho(nota.id,"pdf");
    const legado="select public.notas_anexar_documento($1,'pdf',$2,$3,null) v";
    const nova="select public.notas_anexar_documento_na_chave($1,'pdf',$2,$3,null,$4) v";
    await como(dono,ENVIAR,[pdf,meta("application/pdf")]);const historico=await valor(dono,legado,[nota.id,pdf,SHA]);
    await db.exec(migrations().find(m=>m.nome==="20261230082000_notas_documentos_chave_esperada.sql")!.sql);
    await db.exec(migrations().find(m=>m.nome==="20261230084000_whatsapp_nota_chave_vigente.sql")!.sql);
    await db.exec(migrations().find(m=>m.nome==="20261230173000_notas_pdf_conferencia_humana.sql")!.sql);
    expect(await errou(dono,legado,[nota.id,pdf,SHA])).toBe("OR004");
    expect(await errou(dono,nova,[nota.id,pdf,SHA,chaveDeAcesso(cnpjA,712)])).toBe("OR004");
    expect(await como(ana,"select id from public.notas_documentos where id=$1",[historico])).toEqual([{id:historico}]);
    const outroPdf=caminho(nota.id,"pdf");await como(dono,ENVIAR,[outroPdf,meta("application/pdf")]);
    await valor(dono,nova,[nota.id,outroPdf,SHA,chaveDeAcesso(cnpjA,712)]);
    await valor(dono,"select public.notas_corrigir_chave($1,$2,'Conferencia da chave no emissor') v",[nota.id,chaveDeAcesso(cnpjA,713)]);
    expect(await errou(dono,legado,[nota.id,outroPdf,SHA])).toBe("OR004");
    expect(await errou(dono,nova,[nota.id,outroPdf,SHA,chaveDeAcesso(cnpjA,713)])).toBe("OR004");
  });

  it("vendedor não envia; quem pode ler o pedido lê o documento; outra loja e outra rede não", async () => {
    const ana = await naLoja(ids.vendedorA, ids.lojaA);
    const dono = await naLoja(ids.dono, ids.lojaA);
    const nota = await emitida(dono, ana, 704);
    const pdf = caminho(nota.id, "pdf");
    expect(await errou(ana, ENVIAR, [pdf, meta("application/pdf")])).toBe("42501"); // o vendedor não envia
    await como(dono, ENVIAR, [pdf, meta("application/pdf")]);
    expect(await como(ana, "select name from storage.objects where bucket_id = 'notas'")).toEqual([]);
    expect(await como(dono, "select name from storage.objects where bucket_id = 'notas'")).toEqual([]);
    await valor(dono, ANEXAR, [nota.id, "pdf", pdf, SHA, null]);
    expect(await errou(ana, ANEXAR, [nota.id, "pdf", pdf, SHA, null])).toBe("P0002");
    // A vendedora lê o documento da nota da venda dela (o mesmo RLS do pedido).
    expect(await como(ana, "select name from storage.objects where bucket_id = 'notas'")).toEqual([{ name: pdf }]);
    expect((await como(ana, "select caminho from public.notas_documentos where pedido_id = $1", [nota.id])).length).toBe(1);
    const gerenteB = await naLoja(ids.gerenteB, ids.lojaB);
    expect(await como(gerenteB, "select name from storage.objects where bucket_id = 'notas'")).toEqual([]);
    expect(await como(gerenteB, "select id from public.notas_documentos")).toEqual([]);
    expect(await errou(gerenteB, ENVIAR, [caminho(nota.id, "pdf"), meta("application/pdf")])).toBe("42501");
    const outraRede = await naLoja(ids.donoOutraOrg, ids.lojaOutraOrg);
    expect(await como(outraRede, "select name from storage.objects where bucket_id = 'notas'")).toEqual([]);
  });
});

it("falha e contingência exigem aprovação, preservam a venda e não duplicam emissão",async()=>{
  const vendedor=await naLoja(ids.vendedorA,ids.lojaA);
  const dono=await naLoja(ids.dono,ids.lojaA);
  const outro=await naLoja(ids.dono,ids.lojaB);
  const venda=await vendaConcluida(vendedor);
  const id=await valor<string>(vendedor,SOLICITAR,[venda,"{}",chave("nota")]);
  const sql="select public.notas_incidente($1,$2,'Portal indisponível',$3) as v";
  expect(await errou(dono,sql,[id,"falha",0])).toBe("22023");
  await valor(dono,"select public.notas_decidir($1,true,null) as v",[id]);
  for(const s of [vendedor,outro])expect(await errou(s,sql,[id,"falha",0])).toBe("P0002");
  expect(await errou(dono,sql,[id,"retomada",0])).toBe("22023");
  const falha=await valor(dono,sql,[id,"falha",0]);
  expect(await errou(dono,sql,[id,"falha",0])).toBe("22023");
  const cont=await valor(dono,sql,[id,"contingencia",falha]);
  const etapa="select etapa as v from public.notas_incidentes(array[$1::uuid])";
  expect(await valor(dono,etapa,[id])).toBe("contingencia");
  expect(await valor(outro,etapa,[id])).toBeUndefined();
  const fim=await valor(dono,sql,[id,"retomada",cont]);
  expect(await pedido(id)).toMatchObject({situacao:"aprovada",chave_acesso:null});
  const emitir="select public.notas_registrar_emissao($1,$2,null) as v";
  expect(await errou(dono,emitir,[id,chaveDeAcesso(cnpjB,321)])).toBe("22023");
  await valor(dono,emitir,[id,chaveDeAcesso(cnpjA,321)]);
  expect(await errou(dono,sql,[id,"falha",fim])).toBe("22023");
  expect(await errou(dono,emitir,[id,chaveDeAcesso(cnpjA,322)])).toBe("22023");
});

it("classificação só para mercadoria do pedido e dono da loja, sem perder atualização concorrente",async()=>{
  const ana=await naLoja(ids.vendedorA,ids.lojaA);
  const dono=await naLoja(ids.dono,ids.lojaA);
  const outra=await naLoja(ids.dono,ids.lojaB);
  const id=await valor(ana,SOLICITAR,[await vendaConcluida(ana),"{}",chave("nota")]);
  const sql="select public.notas_classificar($1,$2,$3,$4,'un') as v";
  const args=[id,cat.capa,0,"12345678"];
  for(const pessoa of [ana,outra])expect(await errou(pessoa,sql,args)).toBe("P0002");
  expect(await errou(dono,sql,[id,cat.chip,0,"12345678"])).toBe("P0002");
  expect(await errou(dono,sql,[id,cat.capa,0,"00000000"])).toBe("22023");
  const v=await valor(dono,sql,args);
  expect(await valor(dono,sql,args)).toBe(v);
  expect(await errou(dono,sql,[id,cat.capa,0,"87654321"])).toBe("55000");
  const ler="select row_to_json(t) as v from public.notas_mercadorias($1) t";
  expect(await valor(dono,ler,[id])).toMatchObject({ncm:"12345678",unidade:"UN",versao:v});
  expect(await valor(outra,ler,[id])).toBeUndefined();
});
