"use server";

import { redirect } from "next/navigation";

import { permite } from "../../../lib/acesso/molde";
import { ehUuid } from "../../../lib/acesso/regras";
import { obterSessao } from "../../../lib/acesso/sessao";
import { erroDoCadastro } from "../../../lib/catalogo/cadastro";
import { ehCodigoDeBarras } from "../../../lib/catalogo/codigos";

/** Liga o código lido na embalagem à variação escolhida. O banco confere a permissão (catalogo.gerir), recusa o código que já está em outra variação e audita. */
export async function ligarCodigoDaEmbalagem(dados: FormData) {
  const codigo = dados.get("codigo");
  const variante = dados.get("variante");
  const q = dados.get("q");
  const voltar = (parametros: Record<string, string>): never => redirect(`/produtos/codigo?${new URLSearchParams(parametros)}`);
  if (!ehCodigoDeBarras(codigo)) return voltar({ erro: "codigo_barras" });
  const aqui: Record<string, string> = { codigo };
  if (typeof q === "string" && q) aqui.q = q.slice(0, 60);
  if (!ehUuid(variante)) return voltar({ ...aqui, erro: "dados" });
  if (dados.get("unidade_vendavel") !== "sim") return voltar({ ...aqui, erro: "embalagem_unidade" });
  const sessao = await obterSessao({ exigirLoja: true });
  const unidade = dados.get("unidade");
  if (!permite(sessao, "catalogo.gerir") || !ehUuid(unidade) || unidade !== sessao.situacao.unidade_id) return voltar({ ...aqui, erro: "dados" });
  const { error } = await sessao.supabase.rpc("catalogo_ligar_embalagem", {
    p_variante: variante, p_codigo: codigo, p_unidade_esperada: unidade, p_unidade_vendavel: true,
  });
  if (error) return voltar({ ...aqui, erro: erroDoCadastro(error) });
  return voltar({ ligado: codigo });
}
