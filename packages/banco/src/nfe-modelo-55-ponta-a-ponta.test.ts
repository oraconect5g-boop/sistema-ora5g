// NF-e modelo 55 no fluxo interno, de ponta a ponta numa venda só (frente pedida pelo proprietário em 27/11/2026). Cada
// pedaço já tem a sua prova (clientes, notas, destinatario-fiscal, carta-de-correcao, whatsapp-nota, pendencias-numa-ida);
// esta junta o caminho como a loja vai vivê-lo, com as funções que já existem (nada novo no banco):
//   1. a venda concluída SEM cliente (a identificação não é exigida em toda venda);
//   2. o cadastro rápido (nome completo + WhatsApp) e a ligação à venda já concluída, com motivo;
//   3. a nota no nome do cliente pede o CPF e o endereço; completados no MESMO cadastro, o pedido entra na fila uma vez;
//   4. o dono vê a contagem nas pendências e aprova (a vendedora não); com a sessão dele, lê os dados para emitir e as
//      mesmas tabelas que a tela "Dados para emitir" lê (a gerente de outra loja não lê a venda);
//   5. a emissão EXTERNA registrada pela chave de acesso FICTÍCIA de modelo 55, do CNPJ da loja: sem emissão, assinatura,
//      SEFAZ nem tributo (o modelo e os tributos são do contador, ADR-006);
//   6. o PDF guardado e o envio pelo WhatsApp SÓ na fila, com a trilha e sem duplicar; nenhum worker roda (a Meta não está
//      configurada).
// Banco em memória com todas as migrations; dados FICTÍCIOS; cada teste numa transação desfeita.
import type { PGlite } from "@electric-sql/pglite";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { cnpj, comoUsuario, cpf, criarBanco, reversao, type Sessao } from "./banco-de-teste";
import { ids, montarCenario, RAIZ } from "./cenario";
import { cat, montarCatalogo } from "./cenario-catalogo";

let db: PGlite;
let cnpjA = "";
let aamm = "";
beforeAll(async () => {
  db = await criarBanco();
  await montarCenario(db);
  await montarCatalogo(db);
  cnpjA = (await db.query<{ cnpj: string }>("select cnpj from public.unidades where id = $1", [ids.lojaA])).rows[0]!.cnpj;
  aamm = (await db.query<{ aamm: string }>("select to_char(now() at time zone 'America/Sao_Paulo', 'YYMM') as aamm")).rows[0]!.aamm;
});
beforeEach(async () => { await db.exec("begin"); });
afterEach(async () => { await db.exec("rollback"); });
afterAll(async () => { await db.close(); });

let sessoes = 0;
let chaves = 0;
const chave = (p: string) => `nfe55:${p}:${String(++chaves).padStart(4, "0")}`;
async function naLoja(usuario: string, unidade: string): Promise<Sessao> {
  const s = { usuario, sessao: `7e550000-0000-4000-8000-${String(++sessoes).padStart(12, "0")}` };
  await comoUsuario(db, s, () => db.query("select public.selecionar_unidade($1)", [unidade]));
  return s;
}
// O passo num savepoint: o erro de verdade aparece (e não o "current transaction is aborted" do passo seguinte).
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

/** Chave de acesso FICTÍCIA de NF-e: cUF 41 (PR), AAMM de agora, o CNPJ, modelo 55, série 1, o número, emissão normal, código; DV aqui. */
function chaveDaNfe(numero: number, cnpj = cnpjA) {
  const base = `41${aamm}${cnpj}55001${String(numero).padStart(9, "0")}187654321`;
  let soma = 0;
  let peso = 2;
  for (let i = base.length - 1; i >= 0; i--) { soma += Number(base[i]) * peso; peso = peso === 9 ? 2 : peso + 1; }
  const resto = soma % 11;
  return base + String(resto < 2 ? 0 : 11 - resto);
}

const SALVAR = "select public.cliente_salvar($1, $2::jsonb, $3, $4) as v";
const SOLICITAR = "select public.notas_solicitar($1, $2::jsonb, $3) as v";
const PENDENCIAS = "select public.pendencias_da_loja() as v";
const REGISTRAR = "select public.notas_registrar_emissao($1, $2, null) as v";
const ENVIAR = "select public.nota_enviar_whatsapp($1, $2, $3) as v";
const ENDERECO = { cep: "82000100", logradouro: "Rua das Notas", numero: "55", bairro: "Santa Cândida", cidade: "Curitiba", uf: "PR" };

describe("NF-e modelo 55 no fluxo interno, de ponta a ponta (27/11/2026)", () => {
  it("venda sem cliente → cadastro rápido e ligação → CPF e endereço só quando a nota no nome pede → fila e contagem do dono → aprovação → chave 55 → PDF → WhatsApp na fila, sem duplicar", async () => {
    const ana = await naLoja(ids.vendedorA, ids.lojaA);
    const dono = await naLoja(ids.dono, ids.lojaA);
    const notasNaFila = async () => {
      const notas = (await valor<Record<string, number>>(dono, PENDENCIAS)).notas;
      if (notas === undefined) throw new Error("o dono não vê a fila de notas nas pendências");
      return notas;
    };
    const antes = await notasNaFila();
    // A loja com os dados fiscais configurados pelo caminho de sempre (o dono, com motivo): é o que a tela mostra de quem emite.
    await valor(dono, "select public.loja_definir_configuracao($1, $2::jsonb, null, 'Dados fiscais da loja de teste') as v",
      [ids.lojaA, JSON.stringify({ cep: "82000000", logradouro: "Rua do Teste", numero: "100", bairro: "Santa Cândida", inscricao_estadual: "1234567890" })]);

    // 1. Uma capa em dinheiro, concluída sem cliente.
    await valor(ana, "select public.abrir_caixa(10000, $1) as v", [chave("caixa")]);
    const venda = await valor<string>(ana, "select public.criar_venda($1) as v", [chave("venda")]);
    await valor(ana, "select public.adicionar_item($1, $2, null, 1, $3) as v", [venda, cat.capa, chave("item")]);
    await valor(ana, "select public.concluir_venda($1, $2::jsonb, '{}'::jsonb, $3) as v", [venda, JSON.stringify([{ meio: "dinheiro", valor: 7_900 }]), chave("concluir")]);

    // 2. O cadastro rápido é nome completo + WhatsApp (o CPF não é pedido aqui); a ligação à venda concluída leva motivo.
    expect(await tentar(ana, SALVAR, [null, JSON.stringify({ tipo: "pessoa_fisica", nome: "Joana", telefone: "41987650955" }), null, chave("cliente")]))
      .toMatchObject({ codigo: "22023", mensagem: "Informe o nome completo (nome e sobrenome)" });
    const joana = (await valor<{ id: string }>(ana, SALVAR, [null, JSON.stringify({ tipo: "pessoa_fisica", nome: "Joana Nota Teste", telefone: "41987650955" }), null, chave("cliente")])).id;
    await valor(ana, "select public.venda_vincular_cliente($1, $2, 'Cliente pediu a nota no nome dela') as v", [venda, joana]);
    // WHATS-b: a cliente autoriza os avisos do serviço pelo WhatsApp (sem isso, a nota não vai por lá).
    await valor(ana, "select public.cliente_consentir($1, 'whatsapp', 'servico', true, 'loja') as v", [joana]);

    // 3. A nota no nome da cliente pede o CPF e depois o endereço; os dois entram no MESMO cadastro, e o pedido sai uma vez.
    const NO_NOME = JSON.stringify({ cliente: joana });
    expect(await tentar(ana, SOLICITAR, [venda, NO_NOME, chave("nota")])).toMatchObject({ codigo: "22023", mensagem: expect.stringContaining("não tem CPF/CNPJ no cadastro") });
    await valor(ana, SALVAR, [joana, JSON.stringify({ documento: cpf("529982955") }), "CPF para a nota fiscal da venda", null]);
    expect(await tentar(ana, SOLICITAR, [venda, NO_NOME, chave("nota")])).toMatchObject({ codigo: "22023", mensagem: expect.stringContaining("não tem o endereço completo") });
    // Dados mínimos: o endereço só fica guardado com a finalidade que o pede (aqui, a nota fiscal). As finalidades vão
    // inteiras a cada gravação (a lista substitui a anterior): quem completa o cadastro manda as atuais mais "nota_fiscal".
    expect(await tentar(ana, SALVAR, [joana, JSON.stringify({ endereco: ENDERECO }), "Endereço para a nota fiscal da venda", null]))
      .toMatchObject({ codigo: "22023", mensagem: expect.stringContaining("Endereço só fica guardado para entrega, Ora Connect, financiamento ou nota fiscal") });
    await valor(ana, SALVAR, [joana, JSON.stringify({ endereco: ENDERECO, finalidades: ["nota_fiscal"] }), "Endereço para a nota fiscal da venda", null]);
    const doPedido = chave("nota");
    const pedido = await valor<string>(ana, SOLICITAR, [venda, NO_NOME, doPedido]);
    expect(await valor<string>(ana, SOLICITAR, [venda, NO_NOME, doPedido])).toBe(pedido); // o mesmo clique, repetido
    expect(await tentar(ana, SOLICITAR, [venda, NO_NOME, chave("nota")])).toMatchObject({ codigo: "OR014" }); // outro pedido para a mesma venda

    // 4. O dono vê a contagem e aprova; a vendedora não vê a fila nem aprova. Aprovada, a nota segue na conta até a emissão.
    expect(await notasNaFila()).toBe(antes + 1);
    expect(Object.keys(await valor<Record<string, number>>(ana, PENDENCIAS))).not.toContain("notas");
    expect(await tentar(ana, "select public.notas_decidir($1, true, null) as v", [pedido])).toMatchObject({ codigo: "P0002" });
    expect(await valor<string>(dono, "select public.notas_decidir($1, true, null) as v", [pedido])).toBe("aprovada");
    expect(await notasNaFila()).toBe(antes + 1);
    expect(await valor<Record<string, unknown>>(dono, "select public.notas_dados_para_emitir($1) as v", [pedido]))
      .toMatchObject({ nome: "Joana Nota Teste", documento: cpf("529982955"), endereco: ENDERECO, cliente: joana });
    // O que a tela "Dados para emitir" lê, com a sessão de quem abre: o dono lê tudo; a gerente da loja B, nada da venda.
    // (Revisão de 27/11: as mesmas colunas da leitura do comprovante, com o troco, a entrada, o estorno e a devolução.)
    const fatos = (s: Sessao) => comoUsuario(db, s, async () => ({
      venda: (await db.query(
        "select numero::int, situacao, total_centavos::int as total, troco_centavos::int as troco, a_receber_centavos::int as a_receber, devolvido_centavos::int as devolvido from public.vendas where id = $1",
        [venda])).rows,
      itens: (await db.query("select variante_id, tipo, quantidade::int, preco_unitario_centavos::int as unitario from public.venda_itens where venda_id = $1", [venda])).rows,
      pagamentos: (await db.query(
        "select meio, valor_centavos::int as valor, entrada_centavos::int as entrada, situacao, parcelas, entrada_do_financiamento, acrescimo_cliente_centavos from public.venda_pagamentos where venda_id = $1",
        [venda])).rows,
      devolucoes: (await db.query("select id from public.venda_devolucoes where venda_id = $1", [venda])).rows,
      estornos: (await db.query("select id from public.estornos_externos where venda_id = $1", [venda])).rows,
      variantes: (await db.query("select sku, nome from public.variantes where id = $1", [cat.capa])).rows,
      loja: (await db.query("select cnpj, unidade_emissora_id from public.unidades where id = $1", [ids.lojaA])).rows,
      configuracao: (await db.query(
        "select inscricao_estadual, logradouro, numero from public.unidade_configuracoes where unidade_id = $1 and vigente_desde <= now() order by vigente_desde desc, id desc limit 1",
        [ids.lojaA])).rows,
    }));
    expect(await fatos(dono)).toMatchObject({
      venda: [{ situacao: "concluida", total: 7_900, troco: 0, a_receber: 0, devolvido: 0 }], itens: [{ variante_id: cat.capa, tipo: "acessorio", quantidade: 1, unitario: 7_900 }],
      pagamentos: [{ meio: "dinheiro", valor: 7_900, entrada: 0, situacao: "confirmado", parcelas: null, entrada_do_financiamento: false }], devolucoes: [], estornos: [],
      variantes: [{ sku: "ACE-0001" }], loja: [{ cnpj: cnpjA, unidade_emissora_id: null }], configuracao: [{ inscricao_estadual: "1234567890", logradouro: "Rua do Teste", numero: "100" }],
    });
    expect(await fatos(await naLoja(ids.gerenteB, ids.lojaB))).toMatchObject({ venda: [], itens: [], pagamentos: [], devolucoes: [], estornos: [], configuracao: [] });

    // 5. A emissão externa registrada pela chave: de outro CNPJ, recusada; a do CNPJ da loja vira NF-e 55, série 1, nº 955.
    expect(await tentar(dono, REGISTRAR, [pedido, chaveDaNfe(955, "11444777000161")])).toMatchObject({ codigo: "22023", mensagem: "A chave de acesso não é do CNPJ desta loja" });
    await valor(dono, REGISTRAR, [pedido, chaveDaNfe(955)]);
    expect((await db.query("select situacao, origem_emissao, modelo, serie, numero_documento::int as numero, chave_acesso from public.notas_pedidos where id = $1", [pedido])).rows[0])
      .toEqual({ situacao: "emitida", origem_emissao: "manual_portal", modelo: "55", serie: 1, numero: 955, chave_acesso: chaveDaNfe(955) });
    expect(await notasNaFila()).toBe(antes);
    // O CPF guardado só para a emissão sai do pedido; os dados para emitir não abrem mais.
    expect((await db.query("select 1 from privado.notas_destinatarios where pedido_id = $1", [pedido])).rows).toHaveLength(0);
    expect(await tentar(dono, "select public.notas_dados_para_emitir($1) as v", [pedido])).toMatchObject({ codigo: "22023" });

    // 6. O PDF guardado e o envio SÓ na fila: o mesmo clique e outro clique com o envio na fila não duplicam; a trilha tem
    // um passo; ninguém reivindica o envio (o worker da Meta não existe aqui), e o número fica só no privado.
    const caminho = `${ids.organizacao}/${ids.lojaA}/${pedido}/00000000-0000-4000-a000-000000000955.pdf`;
    await comoUsuario(db, dono, () => db.query("insert into storage.objects (bucket_id, name, metadata) values ('notas', $1, $2)", [caminho, JSON.stringify({ size: 50_000, mimetype: "application/pdf" })]));
    await valor(dono, "select public.notas_anexar_documento_na_chave($1, 'pdf', $2, $3, null,(select chave_acesso from public.notas_pedidos where id=$1)) as v", [pedido, caminho, "c".repeat(64)]);
    await valor(dono,"select public.nota_conferir_pdf(p.id,d.id,d.sha256,p.chave_acesso,p.cliente_id,p.conferencia_pdf_revisao,true) v from public.notas_pedidos p join public.notas_documentos d on d.pedido_id=p.id and d.tipo='pdf' and d.substituido_em is null where p.id=$1",[pedido]);
    const envio = await valor<string>(ana, ENVIAR, [pedido, "form:envio:0955", null]);
    expect(await valor<string>(ana, ENVIAR, [pedido, "form:envio:0955", null])).toBe(envio);
    expect(await valor<string>(dono, ENVIAR, [pedido, "form:envio:0956", null])).toBe(envio);
    expect((await db.query("select id, situacao, tentativas, provedor_id, destino_mascarado from public.whatsapp_envios where pedido_id = $1", [pedido])).rows)
      .toEqual([{ id: envio, situacao: "na_fila", tentativas: 0, provedor_id: null, destino_mascarado: "(41) •••••-0955" }]);
    expect((await db.query<{ situacao: string; origem: string }>("select situacao, origem from public.whatsapp_envio_eventos where envio_id = $1 order by id", [envio])).rows
      .map((e) => `${e.situacao}/${e.origem}`)).toEqual(["na_fila/pedido"]);
    expect((await db.query("select telefone from privado.whatsapp_destinos where envio_id = $1", [envio])).rows).toEqual([{ telefone: "41987650955" }]);
  });
});

const COMPLETAR = "select public.nota_no_nome_completar($1, $2, $3::jsonb, $4) as v";
const DECIDIR = "select public.notas_decidir($1, true, null) as v";

async function vendaSemCliente() {
  const ana = await naLoja(ids.vendedorA, ids.lojaA);
  await valor(ana, "select public.abrir_caixa(10000, $1) as v", [chave("caixa")]);
  const venda = await valor<string>(ana, "select public.criar_venda($1) as v", [chave("venda")]);
  await valor(ana, "select public.adicionar_item($1, $2, null, 1, $3) as v", [venda, cat.capa, chave("item")]);
  await valor(ana, "select public.concluir_venda($1, $2::jsonb, '{}'::jsonb, $3) as v",
    [venda, JSON.stringify([{ meio: "dinheiro", valor: 7_900 }]), chave("concluir")]);
  return { ana, venda };
}

async function vendaParaComplemento() {
  const { ana, venda } = await vendaSemCliente();
  const cliente = (await valor<{ id: string }>(ana, SALVAR, [null,
    JSON.stringify({ tipo: "pessoa_fisica", nome: "Cliente Fictício B2", telefone: "41987650955", finalidades: ["assistencia"] }),
    null, chave("cliente")])).id;
  await valor(ana, "select public.venda_vincular_cliente($1, $2, 'Cliente pediu nota') as v", [venda, cliente]);
  const documento = cpf("529982955");
  return { ana, venda, cliente, documento, params: [venda, cliente, JSON.stringify({ documento, endereco: ENDERECO }), chave("nota")] };
}

async function estadoDoComplemento(cliente: string, venda: string) {
  return (await db.query(`
    select (select to_jsonb(c) from public.clientes c where c.id=$1) as cliente,
           (select to_jsonb(d) from privado.cliente_dados d where d.cliente_id=$1) as dados,
           (select to_jsonb(v) from public.vendas v where v.id=$2) as venda,
           (select count(*) from public.notas_pedidos p where p.venda_id=$2) as pedidos,
           (select to_jsonb(p) from public.notas_pedidos p where p.venda_id=$2 order by p.criado_em desc limit 1) as pedido,
           (select count(*) from privado.notas_destinatarios d join public.notas_pedidos p on p.id=d.pedido_id where p.venda_id=$2) as destinatarios,
           (select count(*) from public.auditoria where alvo_id=$1::uuid::text) as auditoria
  `, [cliente, venda])).rows[0];
}

describe("NFE55-b2, complemento atômico do cliente e da nota", () => {
  it("grava o CPF e endereço no mesmo cadastro e cria um pedido pendente, idempotente e sujeito ao Dono", async () => {
    const { ana, venda, cliente, documento, params } = await vendaParaComplemento();
    const dono = await naLoja(ids.dono, ids.lojaA);
    await db.query("insert into public.vinculos (usuario_id, organizacao_id, papel, escopo, unidade_id, inicio) values ($1, $2, 'gerente', 'unidade', $3, now() - interval '1 day')",
      [ids.gerenteB, ids.organizacao, ids.lojaA]);
    const gerente = await naLoja(ids.gerenteB, ids.lojaA);
    const pedido = await valor<string>(ana, COMPLETAR, params);
    const antesDaRepeticao = await estadoDoComplemento(cliente, venda);
    expect(await valor(ana, COMPLETAR, params)).toBe(pedido);
    expect(await estadoDoComplemento(cliente, venda)).toEqual(antesDaRepeticao);
    expect(antesDaRepeticao).toMatchObject({
      cliente: { finalidades: ["assistencia", "nota_fiscal"] }, dados: { documento, endereco: ENDERECO }, venda: { cliente_id: cliente },
    });
    expect((await db.query("select situacao::text, chave_acesso from public.notas_pedidos where id=$1", [pedido])).rows[0])
      .toEqual({ situacao: "aguardando_aprovacao", chave_acesso: null });
    expect(await tentar(ana, DECIDIR, [pedido])).toMatchObject({ codigo: "P0002" });
    // Desde 15/12 o gerente não aprova nota nenhuma (ORA-FISC-002): o pedido nem chega a ele.
    expect(await tentar(gerente, DECIDIR, [pedido])).toMatchObject({ codigo: "P0002" });
    // A trava do B2 continua para quem aprova nota e não é o Dono: o gerente de antes de 15/12 (pela reversão), só aqui.
    const semAlcada = { codigo: "42501", mensagem: "Só o Dono aprova ou registra a emissão de nota com complemento fiscal B2" };
    await db.exec("savepoint gerente_aprova");
    await db.exec(reversao("20261218101623_nota_aprovar_so_o_dono.sql"));
    expect(await tentar(gerente, DECIDIR, [pedido])).toMatchObject(semAlcada);
    await db.exec("rollback to savepoint gerente_aprova");
    await db.exec("release savepoint gerente_aprova");
    expect(await valor(dono, DECIDIR, [pedido])).toBe("aprovada");
    expect(await tentar(gerente, REGISTRAR, [pedido, chaveDaNfe(955)])).toMatchObject({ codigo: "P0002" });
    await db.exec("savepoint gerente_registra");
    await db.exec(reversao("20261218101623_nota_aprovar_so_o_dono.sql"));
    expect(await tentar(gerente, REGISTRAR, [pedido, chaveDaNfe(955)])).toMatchObject(semAlcada);
    await db.exec("rollback to savepoint gerente_registra");
    await db.exec("release savepoint gerente_registra");
    expect(await valor(dono, "select public.notas_dados_para_emitir($1) as v", [pedido]))
      .toMatchObject({ cliente, documento, endereco: ENDERECO });

    const reverter = reversao("20261202190500_nota_no_nome_atomica.sql");
    await db.exec("savepoint reversao");
    await expect(db.exec(reverter)).rejects.toThrow("Reconcilie os pedidos B2 pendentes");
    await db.exec("rollback to savepoint reversao");
    await db.exec("release savepoint reversao");
    await valor(dono, "select public.notas_cancelar($1, 'Encerramento fictício do teste') as v", [pedido]);
    const encerrado = await estadoDoComplemento(cliente, venda) as { pedido: Record<string, unknown> };
    await db.exec(reverter);
    expect((await db.query("select to_regprocedure('public.nota_no_nome_completar(uuid,uuid,jsonb,text)') as f")).rows[0]).toEqual({ f: null });
    const { complemento_atomico, ...pedidoSemMarcacao } = encerrado.pedido;
    expect(complemento_atomico).toBe(true);
    expect(await estadoDoComplemento(cliente, venda)).toEqual({ ...encerrado, pedido: pedidoSemMarcacao });
  });

  it("desfaz CPF, endereço, finalidades, pedido e auditoria se a gravação fiscal falhar depois do cadastro", async () => {
    const { ana, venda, cliente, params } = await vendaParaComplemento();
    await db.exec(`
      create function privado.falha_fiscal_b2_teste() returns trigger language plpgsql as $$
      begin
        if not exists (select 1 from privado.cliente_dados d where d.cliente_id = new.cliente_id
                       and d.documento = new.documento and d.endereco = new.endereco) then
          raise exception 'O cadastro ainda não foi gravado';
        end if;
        raise exception 'Falha fiscal sintética após gravar o cadastro';
      end
      $$;
      create trigger falha_fiscal_b2_teste before insert on privado.notas_destinatarios
        for each row execute function privado.falha_fiscal_b2_teste();
    `);
    const antes = await estadoDoComplemento(cliente, venda);
    expect(await tentar(ana, COMPLETAR, params)).toMatchObject({ mensagem: "Falha fiscal sintética após gravar o cadastro" });
    expect(await estadoDoComplemento(cliente, venda)).toEqual(antes);
  });

  it("desfaz o complemento quando o pedido é criado mas falta a linha para confirmar a alçada B2", async () => {
    const { ana, venda, cliente, params } = await vendaParaComplemento();
    await db.exec(`
      create function privado.omitir_destinatario_b2_teste() returns trigger language plpgsql as $$
      begin
        return null;
      end;
      $$;
      create trigger omitir_destinatario_b2_teste before insert on privado.notas_destinatarios
        for each row execute function privado.omitir_destinatario_b2_teste();
    `);
    const antes = await estadoDoComplemento(cliente, venda);
    expect(await tentar(ana, COMPLETAR, params)).toEqual({ codigo: "P0001", mensagem: "Não foi possível marcar o pedido fiscal B2" });
    expect(await estadoDoComplemento(cliente, venda)).toEqual(antes);
  });

  it("recusa outra loja, outro vendedor, vínculo divergente e pedido existente sem gravar", async () => {
    const { ana, venda, cliente, params } = await vendaParaComplemento();
    const outroVendedor = await naLoja(ids.vendedorAB, ids.lojaA);
    const outraLoja = await naLoja(ids.gerenteB, ids.lojaB);
    const antes = await estadoDoComplemento(cliente, venda);
    expect(await tentar(outroVendedor, COMPLETAR, params)).toMatchObject({ codigo: "P0002" });
    expect(await tentar(outraLoja, COMPLETAR, params)).toMatchObject({ codigo: "P0002" });
    expect(await tentar(ana, COMPLETAR, [venda, venda, ...params.slice(2)])).toMatchObject({ codigo: "22023" });
    expect(await estadoDoComplemento(cliente, venda)).toEqual(antes);
    await valor(ana, SOLICITAR, [venda, "{}", chave("nota-sem-nome")]);
    const comPedido = await estadoDoComplemento(cliente, venda);
    expect(await tentar(ana, COMPLETAR, params)).toMatchObject({ codigo: "OR014" });
    expect(await estadoDoComplemento(cliente, venda)).toEqual(comPedido);
  });
});

const CADASTRAR_NA_VENDA = "select public.venda_cadastrar_cliente($1, $2::jsonb, $3) as v";
const CLIENTE_RAPIDO = { tipo: "pessoa_fisica", nome: "Cliente Rápido Fictício", telefone: "41987650956" };

async function estadoDoCadastroRapido(venda: string) {
  return (await db.query<{ cliente: string | null; cadastros: number; dados: number; auditorias: number; pedidos: number }>(`
    select (select cliente_id from public.vendas where id = $1) as cliente,
           (select count(*) from public.clientes) as cadastros,
           (select count(*) from privado.cliente_dados) as dados,
           (select count(*) from public.auditoria) as auditorias,
           (select count(*) from public.notas_pedidos where venda_id = $1) as pedidos
  `, [venda])).rows[0];
}

describe("NFE55-b2, cadastro rápido atômico", () => {
  it("cadastra e liga uma vez, sem criar pedido fiscal, e a reversão preserva o resultado", async () => {
    const { ana, venda } = await vendaSemCliente();
    const params = [venda, JSON.stringify(CLIENTE_RAPIDO), chave("rapido")];
    const antes = (await estadoDoCadastroRapido(venda))!;
    const cliente = await valor<string>(ana, CADASTRAR_NA_VENDA, params);
    const estado = (await estadoDoCadastroRapido(venda))!;
    expect(estado.cliente).toBe(cliente);
    expect(Number(estado.cadastros)).toBe(Number(antes.cadastros) + 1);
    expect(Number(estado.dados)).toBe(Number(antes.dados) + 1);
    expect(estado.pedidos).toBe(antes.pedidos);
    expect(await valor(ana, CADASTRAR_NA_VENDA, params)).toBe(cliente);
    expect(await estadoDoCadastroRapido(venda)).toEqual(estado);
    expect(await tentar(ana, CADASTRAR_NA_VENDA, [venda, JSON.stringify({ ...CLIENTE_RAPIDO, nome: "Outro Nome Fictício" }), params[2]]))
      .toMatchObject({ codigo: "OR004" });
    expect(await estadoDoCadastroRapido(venda)).toEqual(estado);

    await db.exec(reversao("20261202221500_venda_cadastro_rapido_atomico.sql"));
    expect(await estadoDoCadastroRapido(venda)).toEqual(estado);
    expect(await tentar(ana, CADASTRAR_NA_VENDA, params)).toMatchObject({ codigo: "42883" });
  });

  it("desfaz cadastro, dados, vínculo e auditoria quando o vínculo falha depois da criação", async () => {
    const { ana, venda } = await vendaSemCliente();
    await db.exec(`
      create function privado.falha_vinculo_b2_teste() returns trigger language plpgsql as $$
      begin
        if not exists (select 1 from privado.cliente_dados where cliente_id = new.cliente_id) then
          raise exception 'O cadastro ainda não foi gravado' using errcode = 'P0001';
        end if;
        raise exception 'Falha de vínculo simulada' using errcode = 'P0001';
      end;
      $$;
      create trigger falha_vinculo_b2_teste before update of cliente_id on public.vendas
        for each row when (new.cliente_id is not null) execute function privado.falha_vinculo_b2_teste();
    `);
    const antes = await estadoDoCadastroRapido(venda);
    expect(await tentar(ana, CADASTRAR_NA_VENDA, [venda, JSON.stringify(CLIENTE_RAPIDO), chave("rapido")]))
      .toEqual({ codigo: "P0001", mensagem: "Falha de vínculo simulada" });
    expect(await estadoDoCadastroRapido(venda)).toEqual(antes);
  });

  it("recusa outra loja, outro vendedor, campos fiscais e mudança de vínculo sem deixar gravações", async () => {
    const { ana, venda } = await vendaSemCliente();
    const outraLoja = await naLoja(ids.gerenteB, ids.lojaB);
    const outroVendedor = await naLoja(ids.vendedorAB, ids.lojaA);
    const params = [venda, JSON.stringify(CLIENTE_RAPIDO), chave("rapido")];
    const antes = await estadoDoCadastroRapido(venda);
    expect(await tentar(outraLoja, CADASTRAR_NA_VENDA, params)).toMatchObject({ codigo: "P0002" });
    expect(await tentar(outroVendedor, CADASTRAR_NA_VENDA, params)).toMatchObject({ codigo: "P0002" });
    expect(await tentar(ana, CADASTRAR_NA_VENDA, [venda, JSON.stringify({ ...CLIENTE_RAPIDO, documento: cpf("529982955") }), params[2]]))
      .toMatchObject({ codigo: "22023" });
    expect(await estadoDoCadastroRapido(venda)).toEqual(antes);

    await valor(ana, CADASTRAR_NA_VENDA, params);
    const outro = (await valor<{ id: string }>(ana, SALVAR, [null,
      JSON.stringify({ ...CLIENTE_RAPIDO, nome: "Outro Cliente Fictício", telefone: "41987650957" }), null, chave("outro")])).id;
    await valor(ana, "select public.venda_vincular_cliente($1, $2, 'Cliente corrigido no PDV') as v", [venda, outro]);
    const corrigido = await estadoDoCadastroRapido(venda);
    expect(await tentar(ana, CADASTRAR_NA_VENDA, params)).toMatchObject({ codigo: "22023" });
    expect(await estadoDoCadastroRapido(venda)).toEqual(corrigido);
    await valor(ana, "select public.venda_vincular_cliente($1, null, 'Vínculo removido no PDV') as v", [venda]);
    const removido = await estadoDoCadastroRapido(venda);
    expect(await tentar(ana, CADASTRAR_NA_VENDA, params)).toMatchObject({ codigo: "OR004" });
    expect(await estadoDoCadastroRapido(venda)).toEqual(removido);
  });
});

// Fluxo K do roteiro de 04/12: a loja sem CNPJ, liberada para vender pela referência comercial (ORG-ELEG), vende e pede a
// nota como qualquer loja; a emissão espera a identidade fiscal da própria loja (o documento da referência não é emitente).
// Sem a referência, a venda nova volta a ser recusada (OR038) e o pedido aberto continua esperando, sem sumir.
describe("fluxo K do roteiro: loja liberada pela referência comercial", () => {
  it("abre, reserva e conclui a venda; a nota é pedida e aprovada, mas a emissão espera o CNPJ da loja; sem a referência, a venda nova é recusada", async () => {
    const documentoC = cnpj(RAIZ, "0093");
    for (const [sql, params] of [
      ["update public.unidades set cnpj = null where id = any($1::uuid[])", [[ids.lojaB, ids.lojaC]]],
      ["insert into privado.referencias_comerciais (unidade_id, organizacao_id, cnpj) values ($1, $2, $3)", [ids.lojaC, ids.organizacao, documentoC]],
      ["update public.unidades set unidade_referencia_comercial_id = $2 where id = $1", [ids.lojaB, ids.lojaC]],
    ] as const) await db.query(sql, [...params]);
    const bia = await naLoja(ids.vendedorAB, ids.lojaB);
    const dono = await naLoja(ids.dono, ids.lojaB);
    const capa = async () => (await db.query<{ quantidade: number; reservado: number }>(
      "select quantidade::int, reservado::int from public.estoque_saldos where unidade_id = $1 and variante_id = $2", [ids.lojaB, cat.capa])).rows[0]!;
    const inicio = await capa();

    // A venda: aberta, a capa reservada no carrinho e baixada na conclusão.
    await valor(bia, "select public.abrir_caixa(10000, $1) as v", [chave("caixa")]);
    const venda = await valor<string>(bia, "select public.criar_venda($1) as v", [chave("venda")]);
    await valor(bia, "select public.adicionar_item($1, $2, null, 1, $3) as v", [venda, cat.capa, chave("item")]);
    expect(await capa()).toEqual({ quantidade: inicio.quantidade, reservado: inicio.reservado + 1 });
    await valor(bia, "select public.concluir_venda($1, $2::jsonb, '{}'::jsonb, $3) as v", [venda, JSON.stringify([{ meio: "dinheiro", valor: 7_900 }]), chave("concluir")]);
    expect(await capa()).toEqual({ quantidade: inicio.quantidade - 1, reservado: inicio.reservado });

    // A nota ao consumidor, pedida pela vendedora e aprovada pelo dono, como em qualquer loja.
    const pedido = await valor<string>(bia, SOLICITAR, [venda, "{}", chave("nota")]);
    expect(await valor<string>(dono, "select public.notas_decidir($1, true, null) as v", [pedido])).toBe("aprovada");
    const naFila = async () => (await valor<Record<string, number>>(dono, PENDENCIAS)).notas;
    const fila = await naFila();
    // A emissão espera o CNPJ da própria loja: nem o documento da referência nem o CNPJ de outra loja da rede servem.
    for (const documento of [documentoC, cnpjA]) {
      expect(await tentar(dono, REGISTRAR, [pedido, chaveDaNfe(960, documento)])).toMatchObject({ codigo: "22023", mensagem: "A chave de acesso não é do CNPJ desta loja" });
    }
    const situacao = async () => (await db.query("select situacao, chave_acesso from public.notas_pedidos where id = $1", [pedido])).rows;
    expect(await situacao()).toEqual([{ situacao: "aprovada", chave_acesso: null }]);
    expect(await naFila()).toBe(fila);

    // Sem a referência, a loja B não tem cadastro comercial: a venda nova é recusada e o pedido aberto segue esperando.
    await db.query("update public.unidades set unidade_referencia_comercial_id = null where id = $1", [ids.lojaB]);
    expect(await tentar(bia, "select public.criar_venda($1) as v", [chave("venda")])).toMatchObject({ codigo: "OR038" });
    expect(await situacao()).toEqual([{ situacao: "aprovada", chave_acesso: null }]);
    expect(await naFila()).toBe(fila);
  });
});
