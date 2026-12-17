"use server";
import { redirect } from "next/navigation";
import { ehUuid } from "../../../lib/acesso/regras";
import { obterSessao } from "../../../lib/acesso/sessao";

const destino = "/crm/encomendas";
export async function registrarEncomenda(form: FormData) {
  const cliente = String(form.get("cliente") ?? "");
  const chave = String(form.get("chave") ?? "");
  const sku = String(form.get("sku") ?? "").trim();
  if (!ehUuid(cliente) || !ehUuid(chave) || !sku || sku.length > 60) redirect(destino + "?aviso=dados");
  const { supabase } = await obterSessao({ exigirLoja: true });
  const { error } = await supabase.rpc("encomenda_registrar", { p_cliente: cliente, p_chave: chave, p_sku: sku });
  const aviso = !error ? "criada" : error.code === "23505" ? "duplicada" : error.code === "55000" ? "saldo"
    : error.code === "22023" ? "dados" : "erro";
  redirect(destino + "?aviso=" + aviso + (error ? "&cliente=" + cliente : ""));
}

export async function encerrarEncomenda(form: FormData) {
  const id = String(form.get("id") ?? "");
  if (!ehUuid(id) || form.get("confirmar") !== "sim") redirect(destino + "?aviso=erro");
  const { supabase } = await obterSessao({ exigirLoja: true });
  const { error } = await supabase.rpc("encomenda_encerrar", { p_id: id });
  redirect(destino + "?aviso=" + (error ? "erro" : "encerrada"));
}

export async function reservarEncomenda(form: FormData) {
  const id = String(form.get("id") ?? "");
  if (!ehUuid(id)) redirect(destino + "?aviso=erro");
  const {supabase} = await obterSessao({exigirLoja:true});
  const {data,error} = await supabase.rpc("encomenda_reservar",{p_id:id});
  const aviso=error?.code==="55000"?"anterior":error?"erro":data??"erro";
  redirect(destino+"?aviso="+encodeURIComponent(aviso));
}

export async function atenderEncomenda(form: FormData) {
  const id = String(form.get("id") ?? "");
  if (!ehUuid(id)) redirect(destino + "?aviso=erro");
  const {supabase}=await obterSessao({exigirLoja:true});
  const {data,error}=await supabase.rpc("encomenda_atender",{p_id:id});
  if(error||!data) redirect(destino+"?aviso="+(error?.code==="55000"?"aberta":"retirada"));
  redirect("/vender");
}
