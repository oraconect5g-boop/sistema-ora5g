// O WhatsApp oficial de ponta a ponta, SEM credencial real (lote WHATS-b): o banco com todas as migrations (PGlite), o
// worker de verdade (o cliente da Meta e o transporte HTTP) e um servidor local no papel da Meta, que responde como a
// documentação oficial descreve (lida em 03/12/2026). O worker registra o número; o Dono o liga à rede; o aviso chega
// pelo caminho do site (o segredo derivado e a assinatura do corpo); o worker lê, a conversa aparece na caixa da loja; a
// vendedora responde; o worker expede e a situação "entregue" volta pelo aviso. Prova o fluxo; não prova a Meta (isso é
// o ensaio com o número de teste do painel da Meta, com a chave do Dono). Números, nomes e ids FICTÍCIOS.
import { createHmac } from "node:crypto";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";

import type { PGlite } from "@electric-sql/pglite";
import { comoUsuario, criarBanco, type Sessao } from "@ora5g/banco/src/banco-de-teste.ts";
import { ids, montarCenario } from "@ora5g/banco/src/cenario.ts";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { transporteHttp } from "../connect/transporte.ts";
import { rodadaDaCaixa, type BancoDaCaixa } from "./caixa.ts";
import { clienteDaMeta, segredoDoAviso } from "./meta.ts";

const SEGREDO_DO_APP = "segredo-do-app-ficticio-0123456789";
const TOKEN = "EAAficticio000000000000000000000000";
const NUMERO = "109876543210";
const CONTA = "100000000000001";
let db: PGlite;
let servidor: Server;
let base = "";
// O que a "Meta" recebeu: os envios (o corpo inteiro) e o token de cada pedido.
const meta = { envios: [] as Record<string, unknown>[], tokens: new Set<string>(), listas: 0 };

beforeAll(async () => {
  db = await criarBanco();
  await montarCenario(db);
  servidor = createServer((req, res) => {
    let texto = "";
    req.on("data", (c: Buffer) => { texto += c.toString("utf8"); });
    req.on("end", () => {
      const json = (status: number, dados: unknown) => { res.writeHead(status, { "content-type": "application/json" }); res.end(JSON.stringify(dados)); };
      meta.tokens.add(String(req.headers.authorization));
      if (req.headers.authorization !== `Bearer ${TOKEN}`) return json(401, { error: { message: "Invalid OAuth access token", type: "OAuthException", code: 190 } });
      const caminho = req.url ?? "";
      if (req.method === "GET" && caminho.startsWith(`/v23.0/${CONTA}/message_templates?`)) {
        meta.listas += 1;
        return json(200, {
          data: [
            { name: "pedido_pronto", parameter_format: "POSITIONAL", language: "pt_BR", status: "APPROVED", category: "UTILITY", id: "1000000000000001",
              components: [{ type: "BODY", text: "Olá {{1}}, seu pedido está pronto." }] },
            { name: "promocao_natal", parameter_format: "POSITIONAL", language: "pt_BR", status: "APPROVED", category: "MARKETING", id: "1000000000000002",
              components: [{ type: "BODY", text: "Promoção!" }] },
          ],
          paging: { cursors: { before: "A", after: "B" } },
        });
      }
      if (req.method === "POST" && caminho === `/v23.0/${NUMERO}/messages`) {
        const corpo = JSON.parse(texto) as Record<string, unknown>;
        meta.envios.push(corpo);
        return json(200, { messaging_product: "whatsapp", contacts: [{ input: corpo.to, wa_id: corpo.to }], messages: [{ id: `wamid.PONTA.${meta.envios.length}` }] });
      }
      return json(404, { error: { code: 100 } });
    });
  });
  await new Promise<void>((pronto) => servidor.listen(0, "127.0.0.1", pronto));
  base = `http://127.0.0.1:${(servidor.address() as AddressInfo).port}/v23.0`;
});
afterAll(async () => {
  await new Promise((fim) => servidor.close(fim));
  await db.close();
});

// As funções do worker no banco de teste, com o papel da chave secreta do servidor.
async function servico<T>(sql: string, params: unknown[] = []): Promise<T> {
  await db.exec("set role service_role");
  try { return (await db.query<{ v: T }>(sql, params)).rows[0]?.v as T; } finally { await db.exec("reset role"); }
}
const banco: BancoDaCaixa = {
  ligar: async (numero, impressao) => {
    const r = await servico<{ organizacao_id: string | null; modelos_sincronizados_em: string | null }>("select public.whatsapp_worker_ligar($1, $2) as v", [numero, impressao]);
    return { organizacaoId: r.organizacao_id, modelosSincronizadosEm: r.modelos_sincronizados_em, nota: null };
  },
  gravarModelos: (numero, modelos) => servico("select public.whatsapp_worker_modelos($1, $2::jsonb) as v", [numero, JSON.stringify(modelos)]),
  avisos: (limite) => servico("select public.whatsapp_worker_avisos($1) as v", [limite]),
  aplicarAviso: (id, resultado) => servico("select public.whatsapp_worker_aviso_aplicar($1, $2::jsonb) as v", [id, JSON.stringify(resultado)]),
  saidas: async (numero, limite) => (await servico<{ id: number; wa_id: string | null; usuario: string | null; tipo: string; texto: string | null }[]>(
    "select public.whatsapp_worker_saidas($1, $2) as v", [numero, limite])).map((s) => ({ id: s.id, waId: s.wa_id, usuario: s.usuario, tipo: s.tipo, texto: s.texto, modelo: null, valores: [] })),
  resultadoDaSaida: (id, resultado) => servico("select public.whatsapp_worker_saida_resultado($1, $2::jsonb) as v", [id, JSON.stringify(resultado)]),
  limpar: () => servico("select public.whatsapp_worker_limpar() as v"),
};
let sessoes = 0;
async function naLoja(usuario: string, unidade: string): Promise<Sessao> {
  const s = { usuario, sessao: `7d300000-0000-4000-8000-${String(++sessoes).padStart(12, "0")}` };
  await comoUsuario(db, s, () => db.query("select public.selecionar_unidade($1)", [unidade]));
  return s;
}
const como = <T>(s: Sessao | null, sql: string, params: unknown[] = []) =>
  comoUsuario(db, s, async () => (await db.query<{ v: T }>(sql, params)).rows[0]?.v as T, { criarSessao: false });
/** O que a rota do site faz depois de conferir a assinatura: repassa o corpo com o segredo derivado (o papel anon). */
const peloSite = (corpo: string, assinatura = `sha256=${createHmac("sha256", SEGREDO_DO_APP).update(corpo, "utf8").digest("hex")}`) =>
  comoUsuario(db, null, async () => (await db.query<{ v: string }>("select public.whatsapp_aviso_receber($1, $2, $3) as v", [segredoDoAviso(SEGREDO_DO_APP), corpo, assinatura])).rows[0]?.v);
const rodar = () => rodadaDaCaixa({ banco, meta: clienteDaMeta(transporteHttp(base, 2_000, "Meta"), { contaId: CONTA, numeroId: NUMERO, token: TOKEN }), numero: NUMERO, segredoDoApp: SEGREDO_DO_APP });
const agora = () => String(Math.floor(Date.now() / 1000));
const avisoDaMeta = (value: object) => JSON.stringify({
  object: "whatsapp_business_account",
  entry: [{ id: CONTA, changes: [{ value: { messaging_product: "whatsapp", metadata: { display_phone_number: "554130000000", phone_number_id: NUMERO }, ...value }, field: "messages" }] }],
});

describe("de ponta a ponta, com o banco de teste e uma Meta de mentira (WHATS-b)", () => {
  it("o número ligado pelo Dono, o aviso pelo site, a conversa na caixa da loja, a resposta expedida e a entrega de volta", async () => {
    // 1. Antes de o worker rodar, o site não consegue guardar nada (o banco não tem a impressão do segredo).
    const primeira = avisoDaMeta({
      contacts: [{ profile: { name: "Carla (perfil)" }, wa_id: "5541987650001", user_id: "BR.ponta1" }],
      messages: [{ from: "5541987650001", from_user_id: "BR.ponta1", id: "wamid.ENTRADA.1", timestamp: agora(), type: "text", text: { body: "Vocês têm capa para o A15?" } }],
    });
    await expect(peloSite(primeira)).rejects.toMatchObject({ code: "42501" });

    // 2. A primeira rodada registra o número e a impressão; sem o Dono ligar o número, nada sai.
    expect(await rodar()).toMatchObject({ ligada: false, parada: null, modelos: null });
    expect(meta.envios).toEqual([]);

    // 3. O Dono liga o número à rede, com a loja A como a das conversas sem loja.
    const dono = await naLoja(ids.dono, ids.lojaA);
    expect(await como(dono, "select public.atendimento_ajustar($1::jsonb) as v", [JSON.stringify({ numero: NUMERO, unidade_padrao: ids.lojaA })])).toBe(true);

    // 4. O aviso chega pelo site (o mesmo corpo de novo é "repetido"); um corpo com a assinatura errada passa pelo
    //    segredo, mas o worker confere a assinatura de novo e o recusa.
    expect(await peloSite(primeira)).toBe("guardado");
    expect(await peloSite(primeira)).toBe("repetido");
    expect(await peloSite(avisoDaMeta({ messages: [] }), `sha256=${"0".repeat(64)}`)).toBe("guardado");
    const segunda = await rodar();
    expect(segunda).toMatchObject({ ligada: true, parada: null, avisos: { lidos: 1, recusados: 1, falhas: 0, eventos: 1 }, modelos: { lidos: 2, ignorados: 0, falha: null } });
    expect(meta.listas).toBe(1);

    // 5. A conversa está na caixa da loja A, sem dono; a Ana (vendedora da loja A) responde e assume.
    const ana = await naLoja(ids.vendedorA, ids.lojaA);
    const caixa = await como<{ conversas: { id: string; nome: string }[] }>(ana, "select public.atendimento_caixa(null, null) as v");
    expect(caixa.conversas).toHaveLength(1);
    const conversa = caixa.conversas[0]?.id ?? "";
    expect(await como(ana, "select public.atendimento_responder($1, 'Temos sim! Passe na loja.', 'ponta:whatsapp:1') as v", [conversa])).toEqual(expect.any(Number));

    // 6. O worker expede: a "Meta" recebe o texto para o número do cliente, com o token; a mensagem fica "aceita".
    expect((await rodar()).saidas).toEqual({ aceitas: 1, falhas: 0, desconhecidas: 0, devolvidas: 0 });
    expect(meta.envios).toEqual([{ messaging_product: "whatsapp", recipient_type: "individual", to: "5541987650001", type: "text", text: { preview_url: false, body: "Temos sim! Passe na loja." } }]);
    expect([...meta.tokens]).toEqual([`Bearer ${TOKEN}`]);

    // 7. A entrega volta pelo aviso de situação e a mensagem passa a "entregue" na conversa.
    expect(await peloSite(avisoDaMeta({ statuses: [{ id: "wamid.PONTA.1", status: "delivered", timestamp: agora(), recipient_id: "5541987650001" }] }))).toBe("guardado");
    expect((await rodar()).avisos).toMatchObject({ lidos: 1, eventos: 1 });
    const vista = await como<{ mensagens: { direcao: string; situacao: string; texto: string }[]; atendente: { id: string } | null }>(ana, "select public.atendimento_conversa($1) as v", [conversa]);
    expect(vista.mensagens.map((m) => [m.direcao, m.situacao, m.texto])).toEqual([
      ["entrada", "recebida", "Vocês têm capa para o A15?"],
      ["saida", "entregue", "Temos sim! Passe na loja."],
    ]);
    // Nada ficou na fila dos avisos com o corpo.
    expect((await db.query<{ n: number }>("select count(*)::int as n from privado.whatsapp_avisos where corpo is not null")).rows[0]?.n).toBe(0);
  });
});
