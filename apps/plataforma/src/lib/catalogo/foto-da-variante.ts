import type { obterSessao } from "../acesso/sessao";
import type { FotoDaTela } from "./tela";

type Cliente = Awaited<ReturnType<typeof obterSessao>>["supabase"];
type Foto = Omit<FotoDaTela, "id">;
type Variante = { id: string; produto_id: string };

export function miniatura(foto: Foto | undefined, urls: ReadonlyMap<string | null, string | null>) {
  const url = foto ? urls.get(foto.caminho) || null : null;
  return { url, ilustracao: foto?.ilustracao ?? false, ...(foto && !url && { aviso: "foto indisponível" }) };
}

// fotos_uma_em_uso garante uma principal por escopo. Uma variante visual pendente nunca herda a geral.
// A busca e o IMEI podem trazer só uma das cores, mesmo quando há outras sem saldo.
export async function fotosDasVariantes(
  banco: Cliente, variantes: Variante[], fotos: Foto[], conhecidas = new Map<string, boolean>(),
) {
  const propria = (v: Variante) => fotos.find((f) => f.produto_id === v.produto_id && f.variante_id === v.id);
  const geral = (v: Variante) => fotos.find((f) => f.produto_id === v.produto_id && f.variante_id === null);
  const consultar = [...new Set(variantes.filter((v) => !conhecidas.has(v.id) && !propria(v) && geral(v)).map((v) => v.id))];
  const [assinadas, pendencias] = await Promise.all([
    fotos.length ? banco.storage.from("produtos").createSignedUrls(fotos.map((f) => f.caminho), 3600) : { data: [], error: null },
    consultar.length ? banco.rpc("pendencias_de_foto", {}, { count: "exact" }).in("variante_id", consultar)
      : { data: [], count: 0, error: null },
  ]);
  if (assinadas.error || assinadas.data?.some(a => a.error)) console.error("estoque: falha ao obter miniaturas do Storage");
  const urls = new Map((assinadas.data ?? []).map((a) => [a.path, a.error ? null : a.signedUrl]));
  const incompleta = pendencias.error || pendencias.count !== pendencias.data?.length;
  const pendentes = new Set(pendencias.data?.map((p) => p.variante_id));
  return (v: Variante) => {
    const foto = propria(v);
    if (foto) return miniatura(foto, urls);
    if (incompleta && consultar.includes(v.id)) return { url: null, ilustracao: false, aviso: "foto indisponível" };
    if (conhecidas.get(v.id) || pendentes.has(v.id)) return { url: null, ilustracao: false, aviso: "variante sem foto própria" };
    return miniatura(geral(v), urls);
  };
}
