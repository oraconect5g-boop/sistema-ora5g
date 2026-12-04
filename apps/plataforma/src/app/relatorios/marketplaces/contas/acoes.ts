"use server";

import { redirect } from "next/navigation";

import { obterSessao } from "../../../../lib/acesso/sessao";
import { erroDasContas, PAGINA_DAS_CONTAS, validarAnuncio, type ErroDasContas, type OkDasContas } from "../../../../lib/marketplaces/pela-api";

// O anúncio do marketplace ligado a um produto (lote MKTPL-b: ORA-MKTPL-002 e ORA-MKTPL-007; ADR-028). Cada ação chama UMA
// função do banco como a pessoa logada: o banco confere que é o dono, reserva as unidades ANTES de o worker publicar (o
// mesmo IMEI nunca fica no anúncio e no balcão), e grava a auditoria.
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function voltar(parametros: { ok?: OkDasContas; erro?: ErroDasContas }): never {
  const busca = new URLSearchParams();
  for (const [k, v] of Object.entries(parametros)) if (v) busca.set(k, v);
  redirect(`${PAGINA_DAS_CONTAS}${busca.size ? `?${busca}` : ""}`);
}

export async function salvarAnuncio(dados: FormData) {
  const r = validarAnuncio(dados);
  if (!r.ok) voltar({ erro: r.erro });
  const { supabase, molde } = await obterSessao({ exigirLoja: true });
  if (!molde.permissoes.has("resultado.ver")) voltar({ erro: "permissao" });
  const a = r.anuncio;
  const { error } = await supabase.rpc("marketplace_anuncio_salvar", {
    p_conta: a.conta, p_sku: a.sku, p_unidade: a.unidade, p_id_externo: a.idExterno, p_variacao_externa: a.variacaoExterna as string,
    p_preco_centavos: a.precoCentavos, p_quantidade: a.quantidade,
  });
  if (error) voltar({ erro: erroDasContas(error) });
  voltar({ ok: "anuncio_salvo" });
}

export async function encerrarAnuncio(dados: FormData) {
  const anuncio = dados.get("anuncio");
  if (typeof anuncio !== "string" || !UUID.test(anuncio)) voltar({ erro: "produto" });
  const { supabase, molde } = await obterSessao({ exigirLoja: true });
  if (!molde.permissoes.has("resultado.ver")) voltar({ erro: "permissao" });
  const { error } = await supabase.rpc("marketplace_anuncio_encerrar", { p_anuncio: anuncio });
  if (error) voltar({ erro: erroDasContas(error) });
  voltar({ ok: "anuncio_encerrado" });
}
