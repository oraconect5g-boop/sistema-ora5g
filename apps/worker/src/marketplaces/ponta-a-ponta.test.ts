// Os marketplaces de ponta a ponta SEM credencial real (lote MKTPL-b, 03/12/2026; ORA-MKTPL-001, 002, 005 e 007): o
// banco com todas as migrations (PGlite), o dono conectando a conta como a pessoa logada, o site pondo o aviso na fila
// (o token da fila), e o worker de verdade (a ligação com o banco de supabase.ts, o adaptador, o transporte HTTP e a
// cifra) contra um servidor local que responde com os EXEMPLOS DA DOCUMENTAÇÃO OFICIAL (fixtures.ts, com a URL e a
// data). Prova o fluxo; não prova o canal (isso é a homologação com a conta de teste do canal).
import { createHash } from "node:crypto";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";

import type { PGlite } from "@electric-sql/pglite";
import { comoUsuario, criarBanco, migrations, reversao, type Sessao } from "@ora5g/banco/src/banco-de-teste.ts";
import { ids, montarCenario } from "@ora5g/banco/src/cenario.ts";
import { itens, montarCatalogo } from "@ora5g/banco/src/cenario-catalogo.ts";
import { tokenDaFilaDeAvisos, type ConfiguracaoDoMercadoLivre, type ConfiguracaoDoTikTokShop } from "@ora5g/dominio/marketplaces";
import type { SupabaseClient } from "@supabase/supabase-js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { bancoDosMarketplaces } from "../supabase.ts";
import { chaveDaCifra, contextoDoToken, criarCifra } from "./cifra.ts";
import { transporteDoCanal, type TransporteDoCanal } from "./http.ts";
import { API_DO_MERCADO_LIVRE, criarAdaptadorDoMercadoLivre } from "./mercado-livre/adaptador.ts";
import { BUSCA_DO_EXEMPLO, PEDIDO_DO_EXEMPLO, TOKEN_DO_EXEMPLO } from "./mercado-livre/fixtures.ts";
import { rodadaDoCanal } from "./processar.ts";
import { API_DO_TIKTOK_SHOP, criarAdaptadorDoTikTokShop, TOKENS_DO_TIKTOK_SHOP } from "./tiktok-shop/adaptador.ts";
import { LOJAS_DO_EXEMPLO, TOKEN_DO_EXEMPLO as TOKEN_DO_TIKTOK } from "./tiktok-shop/fixtures.ts";

const ML: ConfiguracaoDoMercadoLivre = { appId: "1234567890123456", segredo: "segredo-ficticio-do-app-0001", retorno: "https://ora5g.com.br/api/marketplaces/mercadolivre/retorno" };
const TIKTOK: ConfiguracaoDoTikTokShop = {
  appKey: "6abcdefghijk", appSecret: "segredo-ficticio-do-app-0002", serviceId: "7001234567890", retorno: "https://ora5g.com.br/api/marketplaces/tiktokshop/retorno",
};
const cifra = criarCifra(chaveDaCifra(Buffer.alloc(32, 5).toString("base64")) as Buffer);
const ESTADO = "estado-ficticio-do-ponta-a-ponta-0001";
const VERIFICADOR = "verificador-ficticio-do-pkce-ponta-a-ponta".padEnd(64, "x");
const CODIGO = "TG-codigo-ficticio-do-ponta-a-ponta";
const VENDEDOR = String(TOKEN_DO_EXEMPLO.user_id);
const PEDIDO = String(PEDIDO_DO_EXEMPLO.id);
const ANUNCIO = PEDIDO_DO_EXEMPLO.order_items[0]?.item.id ?? "";
const sha256 = (texto: string) => createHash("sha256").update(texto, "utf8").digest("hex");

// O que o servidor simulado do canal aceita agora (os tokens trocam na renovação) e o que ele recebeu.
const canal = { acesso: "", renovacao: "", trocas: 0, situacaoDoPedido: "paid", busca: [] as string[], recusarRenovacao: false, falhaPedido: 0, pedidoForaFormato: false };
const recebidos: { metodo: string; caminho: string; corpo: string }[] = [];
let db: PGlite;
let servidor: Server;
let base = "";

beforeAll(async () => {
  db = await criarBanco();
  await montarCenario(db);
  await montarCatalogo(db);
  servidor = createServer((req, res) => {
    let corpo = "";
    req.on("data", (parte: Buffer) => { corpo += parte.toString("utf8"); });
    req.on("end", () => {
      const url = new URL(req.url ?? "/", "http://127.0.0.1");
      recebidos.push({ metodo: req.method ?? "", caminho: url.pathname + url.search, corpo });
      const json = (status: number, dados: unknown) => { res.writeHead(status, { "Content-Type": "application/json" }); res.end(JSON.stringify(dados)); };
      // O Mercado Livre: o token (formulário), o pedido, a busca e o anúncio.
      if (req.method === "POST" && url.pathname === "/oauth/token") {
        const f = new URLSearchParams(corpo);
        if (f.get("client_id") !== ML.appId || f.get("client_secret") !== ML.segredo) return json(401, { error: "invalid_client" });
        const certo = f.get("grant_type") === "authorization_code"
          ? f.get("code") === CODIGO && f.get("code_verifier") === VERIFICADOR && f.get("redirect_uri") === ML.retorno
          : f.get("grant_type") === "refresh_token" && !canal.recusarRenovacao && f.get("refresh_token") === canal.renovacao;
        if (!certo) return json(400, { error: "invalid_grant" });
        canal.trocas++;
        canal.acesso = `APP_USR-ficticio-acesso-${canal.trocas}`;
        canal.renovacao = `TG-ficticio-renovacao-${canal.trocas}`;
        return json(200, { ...TOKEN_DO_EXEMPLO, access_token: canal.acesso, refresh_token: canal.renovacao });
      }
      if (url.pathname.startsWith("/orders") || url.pathname.startsWith("/items")) {
        if (req.headers.authorization !== `Bearer ${canal.acesso}`) return json(401, { message: "invalid access token" });
        if (url.pathname === "/orders/search") {
          return json(200, { ...BUSCA_DO_EXEMPLO, results: canal.busca.map((id) => ({ id: Number(id) })), paging: { total: canal.busca.length, offset: 0, limit: 50 } });
        }
        if (url.pathname === `/orders/${PEDIDO}` && canal.falhaPedido) return json(canal.falhaPedido, {});
        if (url.pathname === `/orders/${PEDIDO}`) return json(200, { ...PEDIDO_DO_EXEMPLO, status: canal.situacaoDoPedido, ...(canal.pedidoForaFormato ? { total_amount: 130 } : {}) });
        if (url.pathname.startsWith("/orders/")) return json(404, { message: "order not found" });
        if (req.method === "PUT" && url.pathname === `/items/${ANUNCIO}`) return json(200, { id: ANUNCIO });
      }
      // O TikTok Shop: o token (os parâmetros na consulta) e as lojas autorizadas (assinada).
      if (url.pathname === "/api/v2/token/get") {
        const certo = url.searchParams.get("app_key") === TIKTOK.appKey && url.searchParams.get("app_secret") === TIKTOK.appSecret
          && url.searchParams.get("grant_type") === "authorized_code" && url.searchParams.get("auth_code") === "codigo-ficticio-do-tiktok";
        return certo ? json(200, TOKEN_DO_TIKTOK) : json(400, { code: 36004004, message: "invalid auth code" });
      }
      if (url.pathname === "/authorization/202309/shops") {
        return req.headers["x-tts-access-token"] === TOKEN_DO_TIKTOK.data.access_token ? json(200, LOJAS_DO_EXEMPLO) : json(401, { code: 105002 });
      }
      return json(404, {});
    });
  });
  await new Promise<void>((pronto) => servidor.listen(0, "127.0.0.1", () => pronto()));
  base = `http://127.0.0.1:${(servidor.address() as AddressInfo).port}`;
}, 120_000);
afterAll(async () => {
  servidor.closeAllConnections();
  await new Promise<void>((pronto) => servidor.close(() => pronto()));
  await db.close();
});

// O cliente do Supabase sobre o PGlite: cada rpc vira a chamada da função pelo NOME dos argumentos, como o PostgREST faz,
// no papel service_role. Assim a ligação de verdade (bancoDosMarketplaces) é provada contra as funções de verdade.
const clienteDoPGlite = {
  rpc: async (nome: string, argumentos: Record<string, unknown>) => {
    if (!/^marketplace_worker_[a-z_]+$/.test(nome)) throw new Error("função fora do worker dos marketplaces");
    const nomes = Object.keys(argumentos);
    const sql = `select public.${nome}(${nomes.map((n, i) => `${n} => $${i + 1}`).join(", ")}) as v`;
    const valores = nomes.map((n) => { const v = argumentos[n]; return v !== null && typeof v === "object" ? JSON.stringify(v) : v; });
    await db.exec("set role service_role");
    try {
      return { data: (await db.query<{ v: unknown }>(sql, valores)).rows[0]?.v ?? null, error: null };
    } catch (erro) {
      return { data: null, error: erro };
    } finally {
      await db.exec("reset role");
    }
  },
} as unknown as SupabaseClient;
const banco = bancoDosMarketplaces(clienteDoPGlite);

/** O transporte de verdade, com os endereços do canal trocados pelo servidor local. */
const paraOServidorLocal = (enderecos: string[]): TransporteDoCanal => {
  const real = transporteDoCanal([base], 5_000, "canal");
  return (p) => real({ ...p, url: enderecos.reduce((u, e) => u.replace(e, base), p.url) });
};
const mercadoLivre = () => criarAdaptadorDoMercadoLivre(ML, paraOServidorLocal([API_DO_MERCADO_LIVRE]));
const rodadaDoMercadoLivre = () => rodadaDoCanal({ adaptador: mercadoLivre(), banco, cifra, segredoDoCanal: ML.segredo });

let sessoes = 0;
const naLoja = async (usuario: string, unidade: string): Promise<Sessao> => {
  const s = { usuario, sessao: `4f000000-0000-4000-8000-${String(++sessoes).padStart(12, "0")}` };
  await comoUsuario(db, s, () => db.query("select public.selecionar_unidade($1)", [unidade]));
  return s;
};
const valor = <T>(s: Sessao | null, sql: string, params: unknown[] = []) =>
  comoUsuario(db, s, async () => (await db.query<{ v: T }>(sql, params)).rows[0]?.v as T, { criarSessao: false });
/** O site: o aviso conferido entra na fila com o token da fila (papel anon, sem a chave secreta). */
const sitePoeNaFila = (canalDoAviso: string, segredo: string, aviso: Record<string, unknown>) =>
  valor<string>(null, "select public.marketplace_aviso_receber($1, $2, $3::jsonb) as v",
    [canalDoAviso, tokenDaFilaDeAvisos(canalDoAviso as "mercado_livre", segredo), JSON.stringify(aviso)]);
const AVISO_DO_PEDIDO = { chave: `orders_v2:/orders/${PEDIDO}`, conta: VENDEDOR, recurso: `/orders/${PEDIDO}`, topico: "orders_v2" };
const linhas = async <T>(sql: string, params: unknown[] = []) => (await db.query<T>(sql, params)).rows;
const divergencias = () => linhas<{ regra: string }>("select regra from privado.divergencias_estoque()");
let conta = "";

describe("os marketplaces de ponta a ponta (MKTPL-b)", () => {
  it("o dono conecta a conta: o worker troca o código (com o PKCE) e guarda os tokens só cifrados; a fila só abre depois do worker", async () => {
    const dono = await naLoja(ids.dono, ids.lojaA);
    await valor(dono, "select public.marketplace_autorizacao_iniciar('mercado_livre', $1, $2) as v", [sha256(ESTADO), VERIFICADOR]);
    await valor(dono, "select public.marketplace_autorizacao_receber('mercado_livre', $1, $2) as v", [ESTADO, CODIGO]);
    // Antes da primeira rodada, o banco não conhece o token da fila: o site não põe nada.
    await expect(sitePoeNaFila("mercado_livre", ML.segredo, AVISO_DO_PEDIDO)).rejects.toMatchObject({ code: "42501" });

    const resumo = await rodadaDoMercadoLivre();
    expect(resumo).toMatchObject({ autorizacoes: { trocadas: 1, recusadas: 0 }, contas: { prontas: 1 }, consultas: { feitas: 1 }, desligadas: ["devolucoes"] });
    const [guardada] = await linhas<{ id: string; conta_externa: string; acesso_cifrado: string; renovacao_cifrado: string; situacao: string }>(
      "select id, conta_externa, acesso_cifrado, renovacao_cifrado, situacao from privado.marketplace_contas");
    conta = guardada?.id ?? "";
    expect(guardada).toMatchObject({ conta_externa: VENDEDOR, situacao: "conectada" });
    expect(cifra.decifrar(guardada?.acesso_cifrado ?? "", contextoDoToken("mercado_livre", VENDEDOR, "acesso"))).toBe(canal.acesso);
    expect(cifra.decifrar(guardada?.renovacao_cifrado ?? "", contextoDoToken("mercado_livre", VENDEDOR, "renovacao"))).toBe(canal.renovacao);
    // Nenhum token, código ou verificador em claro no banco.
    const tudo = JSON.stringify(await linhas("select row_to_json(x) as v from privado.marketplace_contas x union all select row_to_json(y) from privado.marketplace_autorizacoes y"));
    for (const segredo of [canal.acesso, canal.renovacao, CODIGO, VERIFICADOR]) expect(tudo).not.toContain(segredo);
    // A consulta periódica começou 24 horas atrás, pelo vendedor da conta.
    const busca = new URL(`http://x${recebidos.find((r) => r.caminho.startsWith("/orders/search"))?.caminho ?? ""}`).searchParams;
    expect(busca.get("seller")).toBe(VENDEDOR);
    expect(Date.parse(busca.get("order.date_last_updated.to") ?? "") - Date.parse(busca.get("order.date_last_updated.from") ?? "")).toBeCloseTo(24 * 3_600_000, -4);
    // Agora o site põe o aviso.
    expect(await sitePoeNaFila("mercado_livre", ML.segredo, AVISO_DO_PEDIDO)).toBe("na_fila");
    expect(await sitePoeNaFila("mercado_livre", ML.segredo, AVISO_DO_PEDIDO)).toBe("repetido");
  });

  it("o anúncio sobe com a unidade reservada; o aviso do pedido pago prende o IMEI uma vez só; a consulta não repete nada", async () => {
    const dono = await naLoja(ids.dono, ids.lojaA);
    // O aviso que chegou antes de o anúncio existir espera a rodada; o anúncio é salvo antes dela.
    await db.query("update privado.marketplace_avisos set situacao = 'processado'");
    const { anuncio } = await valor<{ anuncio: string }>(dono, "select public.marketplace_anuncio_salvar($1, 'APA-0001', $2, $3, null, 159900, 1) as v", [conta, ids.lojaA, ANUNCIO]);
    const sincronizou = await rodadaDoMercadoLivre();
    expect(sincronizou.anuncios).toEqual({ sincronizados: 1, recusados: 0, falhas: 0, desconhecidos: 0 });
    const put = recebidos.filter((r) => r.metodo === "PUT");
    expect(put).toEqual([{ metodo: "PUT", caminho: `/items/${ANUNCIO}`, corpo: JSON.stringify({ available_quantity: 1, price: 1599 }) }]);

    canal.busca = [PEDIDO, "2195160687"];
    expect(await sitePoeNaFila("mercado_livre", ML.segredo, AVISO_DO_PEDIDO)).toBe("na_fila");
    const antes = recebidos.length;
    const pago = await rodadaDoMercadoLivre();
    expect(pago).toMatchObject({ avisos: { processados: 1, pendentes: 0 }, pedidos: { lidos: 1, novos: 1, eventos_novos: 2, unidades_ligadas: 1, faltaram: 0 }, consultas: { feitas: 0, falharam: 1 } });
    // O aviso é processado uma vez; a busca que inclui um ID cujo detalhe retorna 404 fica incompleta.
    expect(recebidos.slice(antes).filter((r) => r.caminho === `/orders/${PEDIDO}`)).toHaveLength(1);
    const [gravado] = await linhas<{ id: string; bruto_centavos: number; tarifas_centavos: number; data_repasse: string; situacao_no_canal: string; importacao_id: string | null }>(
      "select id, bruto_centavos, tarifas_centavos, data_repasse::text, situacao_no_canal, importacao_id from public.marketplace_pedidos where conta_id = $1", [conta]);
    expect(gravado).toMatchObject({ bruto_centavos: 12_592, tarifas_centavos: 1_511, data_repasse: "2026-12-20", situacao_no_canal: "paid", importacao_id: null });
    const [unidade] = await linhas<{ pedido_id: string | null; item: string; situacao: string }>(
      `select ar.pedido_id, r.item_serializado_id as item, i.situacao from privado.marketplace_anuncio_reservas ar
         join public.estoque_reservas r on r.id = ar.reserva_id join public.itens_serializados i on i.id = r.item_serializado_id where ar.anuncio_id = $1`, [anuncio]);
    expect(unidade?.pedido_id).toBe(gravado?.id);
    expect([itens.a1, itens.a2]).toContain(unidade?.item);
    // O IMEI segue reservado (não vendido no PDV); a baixa do estoque pelo pedido do canal é decisão do proprietário.
    expect(unidade?.situacao).toBe("reservado");
    expect(await divergencias()).toEqual([]);

    canal.busca = [PEDIDO];
    // O canal avisa o mesmo pedido de novo: lido de novo, nada se repete.
    expect(await sitePoeNaFila("mercado_livre", ML.segredo, AVISO_DO_PEDIDO)).toBe("na_fila");
    expect((await rodadaDoMercadoLivre()).pedidos).toMatchObject({ lidos: 1, novos: 0, eventos_novos: 0, unidades_ligadas: 0 });
    expect((await linhas<{ evento: string }>("select evento from privado.marketplace_eventos where conta_id = $1 order by evento", [conta])).map((e) => e.evento))
      .toEqual(["efeito:pago", "repasse:2026-12-20", "situacao:paid"]);
  });

  it("404 de aviso sem ID na busca continua ignorado, sem inventar cancelamento", async () => {
    canal.busca = [PEDIDO];
    const ausente = { ...AVISO_DO_PEDIDO, chave: "orders_v2:/orders/9999999998", recurso: "/orders/9999999998" };
    expect(await sitePoeNaFila("mercado_livre", ML.segredo, ausente)).toBe("na_fila");
    const resumo = await rodadaDoMercadoLivre();
    expect(resumo.avisos).toMatchObject({ ignorados: 1, processados: 0 });
    expect(resumo.consultas).toMatchObject({ feitas: 1, falharam: 0 });
    expect(await linhas("select situacao, motivo from privado.marketplace_avisos where chave = $1", [ausente.chave]))
      .toEqual([{ situacao: "ignorado", motivo: "pedido_nao_encontrado" }]);
    expect(await linhas("select situacao_no_canal from public.marketplace_pedidos where conta_id = $1", [conta]))
      .toEqual([{ situacao_no_canal: "paid" }]);
  });

  it.each([400, 503, 404])("preserva o cursor se o detalhe do pedido retorna %s e recupera sem duplicar", async (status) => {
    canal.busca = [PEDIDO];
    const cursor = async () => (await linhas<{ consultado_ate: string }>("select consultado_ate::text from privado.marketplace_contas where id = $1", [conta]))[0]?.consultado_ate;
    const anterior = await cursor();
    canal.falhaPedido = status;
    try {
      const falhou = await rodadaDoMercadoLivre();
      expect(falhou.consultas).toMatchObject({ feitas: 0, falharam: 1 });
      expect(falhou.pedidos.fora_do_formato).toBe(0);
      expect(await cursor()).toBe(anterior);
    } finally { canal.falhaPedido = 0; }
    const retomou = await rodadaDoMercadoLivre();
    expect(retomou.consultas).toMatchObject({ feitas: 1, falharam: 0 });
    expect(retomou.pedidos).toMatchObject({ novos: 0, eventos_novos: 0, unidades_ligadas: 0 });
  });

  it("conta uma vez pedido fora do formato do adaptador, mesmo em aviso e busca simultâneos", async () => {
    canal.busca = [PEDIDO];
    canal.pedidoForaFormato = true;
    try {
      expect(await sitePoeNaFila("mercado_livre", ML.segredo, AVISO_DO_PEDIDO)).toBe("na_fila");
      const resumo = await rodadaDoMercadoLivre();
      expect(resumo.consultas).toMatchObject({ feitas: 0, falharam: 1 });
      expect(resumo.avisos).toMatchObject({ pendentes: 1 });
      expect(resumo.pedidos.fora_do_formato).toBe(1);
    } finally { canal.pedidoForaFormato = false; }
    expect((await rodadaDoMercadoLivre()).pedidos).toMatchObject({ fora_do_formato: 0, novos: 0, eventos_novos: 0, unidades_ligadas: 0 });
  });

  it("preserva cursor em recusa 22023 do banco e formato inválido; não corta lacuna antiga", async () => {
    const cursor = async () => (await linhas<{ consultado_ate: string }>("select consultado_ate::text from privado.marketplace_contas where id = $1", [conta]))[0]?.consultado_ate;
    const anterior = await cursor();
    const adaptador = mercadoLivre();
    const rodar = (b: typeof banco, a = adaptador) => rodadaDoCanal({ adaptador: a, banco: b, cifra, segredoDoCanal: ML.segredo });
    const recusado = await rodar({ ...banco, gravarPedido: async () => { throw { code: "22023" }; } });
    expect(recusado.consultas).toMatchObject({ feitas: 0, falharam: 1 });
    expect(recusado.pedidos.fora_do_formato).toBe(1);
    expect(await cursor()).toBe(anterior);
    const invalido = await rodar(banco, { ...adaptador, pedido: async () => ({ tipo: "pedido", pedido: { id_externo: PEDIDO, data: "invalida", bruto: 1, itens: [], efeito: "nenhum", eventos: [] } }) });
    expect(invalido.consultas).toMatchObject({ feitas: 0, falharam: 1 });
    expect(invalido.pedidos.fora_do_formato).toBe(1);
    expect(await cursor()).toBe(anterior);
    // A janela permitida não alcança o último checkpoint: nenhuma consulta parcial se declara completa.
    await db.query("update privado.marketplace_contas set consultado_ate = now() - interval '8 days' where id = $1", [conta]);
    const velho = await cursor();
    const antes = recebidos.length;
    expect((await rodadaDoMercadoLivre()).consultas).toMatchObject({ feitas: 0, falharam: 1, fora_da_janela: 1 });
    expect(await cursor()).toBe(velho);
    expect(recebidos.slice(antes).filter(r => r.caminho.startsWith("/orders/search"))).toHaveLength(0);
    await db.query("update privado.marketplace_contas set consultado_ate = $1::timestamptz where id = $2", [anterior, conta]);
  });

  it("o pedido cancelado no canal devolve a unidade ao anúncio, que volta ao canal na mesma rodada", async () => {
    canal.situacaoDoPedido = "cancelled";
    expect(await sitePoeNaFila("mercado_livre", ML.segredo, AVISO_DO_PEDIDO)).toBe("na_fila");
    const antes = recebidos.length;
    const cancelado = await rodadaDoMercadoLivre();
    // Só a situação é evento novo: o repasse do pedido já estava gravado.
    expect(cancelado).toMatchObject({ avisos: { processados: 1 }, pedidos: { eventos_novos: 1 }, anuncios: { sincronizados: 1 } });
    expect(recebidos.slice(antes).filter((r) => r.metodo === "PUT").map((r) => r.corpo)).toEqual([JSON.stringify({ available_quantity: 1, price: 1599 })]);
    expect(await linhas("select pedido_id from privado.marketplace_anuncio_reservas")).toEqual([{ pedido_id: null }]);
    expect(await divergencias()).toEqual([]);
  });

  it("a âncora da primeira consulta é a primeira conexão auditada, não o relógio da rodada ou da reconexão", async () => {
    const original = await banco.contas("mercado_livre");
    const atual = original[0];
    expect(atual?.consulta_inicial_desde).toBeNull(); // checkpoint já feito
    await db.query("update privado.marketplace_contas set consultado_ate = null where id = $1", [conta]);
    const primeira = (await banco.contas("mercado_livre"))[0]?.consulta_inicial_desde;
    expect(typeof primeira).toBe("string");
    const [evento] = await linhas<{ desde: string }>("select (ocorrido_em - interval '24 hours')::text as desde from public.auditoria where alvo_tipo = 'marketplace_contas' and alvo_id = $1 and acao = 'marketplace_contas.conectada' order by ocorrido_em limit 1", [conta]);
    expect(Date.parse(primeira ?? "")).toBe(Date.parse(evento?.desde ?? ""));
    const dono = await naLoja(ids.dono, ids.lojaA);
    const estadoNovo = "estado-ficticio-de-reconexao-0001";
    await valor(dono, "select public.marketplace_autorizacao_iniciar('mercado_livre', $1, $2) as v", [sha256(estadoNovo), VERIFICADOR]);
    await valor(dono, "select public.marketplace_autorizacao_receber('mercado_livre', $1, $2) as v", [estadoNovo, CODIGO]);
    // Uma falha inicial não permite declarar o novo relógio como início.
    const adaptador = { ...mercadoLivre(), pedidosMudados: async () => ({ tipo: "falha" as const, motivo: "falha_ficticia", repetir: false }) };
    expect((await rodadaDoCanal({ adaptador, banco, cifra, segredoDoCanal: ML.segredo })).consultas).toMatchObject({ feitas: 0, falharam: 1 });
    expect((await banco.contas("mercado_livre"))[0]?.consulta_inicial_desde).toBe(primeira);
    expect((await banco.contas("mercado_livre"))[0]?.consultado_ate).toBeNull();
    const datas: string[] = [];
    const captura = { ...adaptador, operacoes: { ...adaptador.operacoes, autorizar: "ensaio sem renovar" }, pedidosMudados: async (_c: unknown, desde: Date) => {
      expect(Object.keys(_c as object).sort()).toEqual(["acesso", "cifraDaLoja", "contaExterna"]);
      datas.push(desde.toISOString()); return { tipo: "falha" as const, motivo: "falha_ficticia", repetir: true };
    } };
    const diaDepois = new Date(Date.now() + 48 * 3_600_000);
    await rodadaDoCanal({ adaptador: captura, banco, cifra, segredoDoCanal: ML.segredo, agora: () => diaDepois });
    expect(datas).toEqual([new Date(primeira ?? "").toISOString()]);
    // A rodada seguinte válida começa da mesma âncora e grava seu primeiro checkpoint.
    expect((await rodadaDoMercadoLivre()).consultas).toMatchObject({ feitas: 1, falharam: 0 });
    expect((await banco.contas("mercado_livre"))[0]?.consulta_inicial_desde).toBeNull();
  });

  it("a conta sem âncora ou com lacuna antiga não consulta nem avança; checkpoint exato de 7 dias conserva cobertura", async () => {
    const c = (await banco.contas("mercado_livre"))[0];
    if (!c) throw new Error("conta fictícia ausente");
    const fim = new Date();
    const datas: string[] = [];
    const adaptador = { ...mercadoLivre(), pedidosMudados: async (_c: unknown, desde: Date) => {
      expect(Object.keys(_c as object).sort()).toEqual(["acesso", "cifraDaLoja", "contaExterna"]);
      datas.push(desde.toISOString()); return { tipo: "falha" as const, motivo: "falha_ficticia", repetir: true };
    } };
    const rodar = (contaFicticia: typeof c) => rodadaDoCanal({
      adaptador, banco: { ...banco, contas: async () => [contaFicticia] }, cifra, segredoDoCanal: ML.segredo, agora: () => fim,
    });
    for (const primeira of [undefined, null, "invalida", new Date(fim.getTime() + 1).toISOString(), new Date(fim.getTime() - 8 * 86_400_000).toISOString()]) {
      expect((await rodar({ ...c, consultado_ate: null, consulta_inicial_desde: primeira })).consultas)
        .toMatchObject({ feitas: 0, falharam: 1 });
    }
    expect(datas).toEqual([]);
    const limite = new Date(fim.getTime() - 7 * 86_400_000).toISOString();
    await rodar({ ...c, consultado_ate: null, consulta_inicial_desde: limite });
    await rodar({ ...c, consultado_ate: limite, consulta_inicial_desde: null });
    expect(datas).toEqual([limite, limite]);
  });

  it("projeção da âncora preserva ACL e reverte exatamente; SQL anterior não libera nova primeira consulta", async () => {
    const nome = "20261231054751_marketplace_ancora_primeira_consulta.sql";
    const migration = migrations().find(m => m.nome === nome);
    if (!migration) throw new Error("migration não encontrada");
    const acl = () => linhas("select proacl::text, prosecdef from pg_proc where oid = 'public.marketplace_worker_contas(text)'::regprocedure");
    const novaAcl = await acl();
    const consulta = (await banco.contas("mercado_livre"))[0]?.consultado_ate;
    await db.query("update privado.marketplace_contas set consultado_ate = null where id = $1", [conta]);
    await db.exec(reversao(nome));
    try {
      expect(await acl()).toEqual(novaAcl);
      expect((await banco.contas("mercado_livre"))[0]).not.toHaveProperty("consulta_inicial_desde");
      const antes = recebidos.length;
      expect((await rodadaDoMercadoLivre()).consultas).toMatchObject({ feitas: 0, falharam: 1, sem_ancora: 1 });
      expect(recebidos.slice(antes).filter(r => r.caminho.startsWith("/orders/search"))).toHaveLength(0);
      expect((await banco.contas("mercado_livre"))[0]?.consultado_ate).toBeNull();
    } finally {
      await db.exec(migration.sql);
      await db.query("update privado.marketplace_contas set consultado_ate = $1::timestamptz where id = $2", [consulta, conta]);
    }
    expect(await acl()).toEqual(novaAcl);
    expect((await banco.contas("mercado_livre"))[0]?.consulta_inicial_desde).toBeNull();
  });

  it("o token que vence em menos de 30 minutos é renovado (o novo de renovação vale); o recusado e o ilegível pedem ao dono conectar de novo", async () => {
    await db.query("update privado.marketplace_contas set acesso_vence_em = now() + interval '10 minutes'");
    const anterior = canal.renovacao;
    const renovou = await rodadaDoMercadoLivre();
    expect(renovou.contas).toMatchObject({ renovadas: 1, prontas: 1 });
    expect(canal.renovacao).not.toBe(anterior);
    const [depois] = await linhas<{ renovacao_cifrado: string; vence_em_horas: number }>(
      "select renovacao_cifrado, round(extract(epoch from acesso_vence_em - now()) / 3600) as vence_em_horas from privado.marketplace_contas");
    expect(cifra.decifrar(depois?.renovacao_cifrado ?? "", contextoDoToken("mercado_livre", VENDEDOR, "renovacao"))).toBe(canal.renovacao);
    expect(Number(depois?.vence_em_horas)).toBe(6);

    // O refresh_token recusado (invalid_grant): a conta espera o dono; o aviso dela espera também.
    canal.recusarRenovacao = true;
    await db.query("update privado.marketplace_contas set acesso_vence_em = now() + interval '5 minutes'");
    const recusou = await rodadaDoMercadoLivre();
    expect(recusou.contas).toMatchObject({ reautorizar: 1, prontas: 0 });
    const dono = await naLoja(ids.dono, ids.lojaA);
    const painel = await valor<{ contas: { situacao: string; motivo: string }[] }>(dono, "select public.marketplace_contas_painel() as v");
    expect(painel.contas[0]).toMatchObject({ situacao: "reautorizar", motivo: "mercado_livre_renovacao_recusada" });
    expect(await sitePoeNaFila("mercado_livre", ML.segredo, AVISO_DO_PEDIDO)).toBe("na_fila");
    expect((await rodadaDoMercadoLivre()).avisos).toEqual({ processados: 0, ignorados: 0, pendentes: 1 });

    // A chave da cifra trocada: o token não se lê, e a conta espera o dono (nada é chamado com lixo).
    await db.query("update privado.marketplace_contas set situacao = 'conectada', motivo = null");
    const outraChave = criarCifra(chaveDaCifra(Buffer.alloc(32, 6).toString("base64")) as Buffer);
    const antes = recebidos.length;
    const ilegivel = await rodadaDoCanal({ adaptador: mercadoLivre(), banco, cifra: outraChave, segredoDoCanal: ML.segredo });
    expect(ilegivel.contas).toMatchObject({ reautorizar: 1, prontas: 0 });
    expect(recebidos.length).toBe(antes);
    expect((await linhas<{ motivo: string }>("select motivo from privado.marketplace_contas"))[0]?.motivo).toBe("token_ilegivel");
  });

  it("o TikTok Shop conecta a loja (o código, o token e a cifra da loja pela chamada assinada); os avisos esperam os pedidos ligados", async () => {
    const dono = await naLoja(ids.dono, ids.lojaA);
    await valor(dono, "select public.marketplace_autorizacao_iniciar('tiktok_shop', $1, null) as v", [sha256("estado-ficticio-do-tiktok-0001")]);
    await valor(dono, "select public.marketplace_autorizacao_receber('tiktok_shop', null, 'codigo-ficticio-do-tiktok') as v");
    const agora = () => new Date(TOKEN_DO_TIKTOK.data.access_token_expire_in * 1000 - 7 * 86_400_000);
    const tiktok = criarAdaptadorDoTikTokShop(TIKTOK, paraOServidorLocal([TOKENS_DO_TIKTOK_SHOP, API_DO_TIKTOK_SHOP]), agora);
    const resumo = await rodadaDoCanal({ adaptador: tiktok, banco, cifra, segredoDoCanal: TIKTOK.appSecret, agora });
    expect(resumo).toMatchObject({ autorizacoes: { trocadas: 1 }, desligadas: ["pedidos", "anuncios", "devolucoes", "repasses"] });
    const [loja] = await linhas<{ conta_externa: string; nome: string; cifra_da_loja: string }>(
      "select conta_externa, nome, cifra_da_loja from privado.marketplace_contas where canal = 'tiktok_shop'");
    expect(loja).toEqual({ conta_externa: TOKEN_DO_TIKTOK.data.open_id, nome: "Loja de teste", cifra_da_loja: LOJAS_DO_EXEMPLO.data.shops[0]?.cipher });
    expect(await sitePoeNaFila("tiktok_shop", TIKTOK.appSecret, { chave: "7300000000000000001", conta: "7490000000000000001", recurso: "576000000000000001", topico: "1" }))
      .toBe("na_fila");
    await rodadaDoCanal({ adaptador: tiktok, banco, cifra, segredoDoCanal: TIKTOK.appSecret, agora });
    expect(await linhas("select situacao, tentativas from privado.marketplace_avisos where canal = 'tiktok_shop'")).toEqual([{ situacao: "pendente", tentativas: 0 }]);
  });
  it("a SQL não inventa âncora sem auditoria válida, nem usa outra rede/canal/identidade ou data futura", async () => {
    const falsa = "4f000000-0000-4000-8000-000000900001";
    const externa = "ficticia";
    await db.query(`insert into privado.marketplace_contas (id, organizacao_id, canal, conta_externa, acesso_cifrado, renovacao_cifrado, acesso_vence_em)
      select $1, organizacao_id, 'shopee', $2, acesso_cifrado, renovacao_cifrado, acesso_vence_em
      from privado.marketplace_contas where id = $3`, [falsa, externa, conta]);
    const ancora = async () => (await banco.contas("shopee"))[0]?.consulta_inicial_desde;
    expect(await ancora()).toBeNull();
    const inserirEvento = (org: string, canal: string, identidade: string, quando: string) => db.query(
      `insert into public.auditoria (ocorrido_em, organizacao_id, acao, alvo_tipo, alvo_id, origem, depois)
        values ($1::timestamptz, $2, 'marketplace_contas.conectada', 'marketplace_contas', $3, 'worker',
          jsonb_build_object('canal', $4::text, 'conta_externa', $5::text))`, [quando, org, falsa, canal, identidade]);
    const passado = new Date(Date.now() - 2 * 86_400_000).toISOString();
    await inserirEvento(ids.outraOrganizacao, "shopee", externa, passado);
    await inserirEvento(ids.organizacao, "mercado_livre", externa, passado);
    await inserirEvento(ids.organizacao, "shopee", "outra", passado);
    await inserirEvento(ids.organizacao, "shopee", externa, new Date(Date.now() + 86_400_000).toISOString());
    expect(await ancora()).toBeNull();
    await inserirEvento(ids.organizacao, "shopee", externa, passado);
    expect(Date.parse(await ancora() ?? "")).toBe(Date.parse(passado) - 86_400_000);
    // A busca por alvo usa o índice existente quando seletiva (sem afirmar o plano do banco real).
    await db.exec("set enable_seqscan = off");
    try {
      const plano = await linhas("explain select ocorrido_em from public.auditoria where alvo_tipo = 'marketplace_contas' and alvo_id = $1 order by ocorrido_em asc limit 1", [falsa]);
      expect(JSON.stringify(plano)).toContain("auditoria_alvo");
    } finally { await db.exec("reset enable_seqscan"); }
  });


});
