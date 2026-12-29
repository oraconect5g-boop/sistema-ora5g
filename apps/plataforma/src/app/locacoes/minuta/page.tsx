import type { Metadata } from "next";
import { MoldeReal } from "../../../componentes/MoldeReal";
import { Aviso, BotaoLink, TituloPagina } from "../../../componentes/ui";
import { permite } from "../../../lib/acesso/molde";
import { obterSessao } from "../../../lib/acesso/sessao";
import { MinutaLocacao } from "./MinutaLocacao";

export const metadata: Metadata = { title: "Minuta fictícia de locação", robots: { index: false, follow: false } };
export const dynamic = "force-dynamic";
export default async function Minuta() {
  const sessao = await obterSessao({ exigirLoja: true });
  return <MoldeReal sessao={sessao}><div className="nao-imprimir"><TituloPagina titulo="Minuta fictícia de locação" acao={<BotaoLink href="/locacoes" variante="secundario">Voltar</BotaoLink>} /></div>
    {!permite(sessao, "locacao.vender") && !permite(sessao, "locacao.gerir") ? <Aviso tom="aviso">Seu papel não consulta locações.</Aviso> : <MinutaLocacao />}
  </MoldeReal>;
}
