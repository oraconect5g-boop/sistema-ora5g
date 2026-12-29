"use server";

import { redirect } from "next/navigation";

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
  const { supabase } = await obterSessao({ exigirLoja: true });
  const { error } = await supabase.rpc("catalogo_ligar_codigo", {
    p_variante: variante, p_canal: "embalagem", p_codigo: codigo,
    // O tipo gerado não marca como opcional o parâmetro que o banco aceita nulo.
    p_sku_no_canal: null as unknown as string, p_motivo: "Código lido na embalagem",
  });
  if (error) return voltar({ ...aqui, erro: erroDoCadastro(error) });
  return voltar({ ligado: codigo });
}
