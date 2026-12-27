import type { Metadata } from "next";

import { Movimento } from "../componentes/vitrine/Movimento";
import { archivo } from "../componentes/vitrine/partes";
import { Aparelhos, Barra, CamadasDoGlobo, Chips, Fecho, Hero, NavDaVitrine, OraConnect, Regioes, Rodape } from "../componentes/vitrine/secoes";
import { portaoDaDemo } from "../lib/acesso/portao-da-demo";
import "lenis/dist/lenis.css";
import "../componentes/vitrine/vitrine.css";

// A página inicial pública (ONLINE-001, vitrine V6 de 02/12/2026): celular e iPhone no boleto, o globo com os pontos de
// luz no Brasil, a Ora Connect (ativação e portabilidade) e o caminho para a loja online. A equipe entra por "Entrar".
// O título é o da prévia; a descrição continua a do layout (a página responde nos endereços de índice do Apache).
export const metadata: Metadata = { title: { absolute: "Ora 5G | Celular no boleto e Ora Connect" } };

// Calculada a cada acesso: a demonstração (DEMO-a, ADR-022) depende do ambiente do servidor; ORA_DEMO_DESLIGADA=1 a tira
// do ar, e o link do rodapé some junto.
export const dynamic = "force-dynamic";

export default function Inicio() {
  const demonstracao = portaoDaDemo().tipo !== "fechada";
  return (
    <div className={`ora-site ora-brand ora-home ${archivo.variable}`}>
      <a className="pular" href="#conteudo">Pular para o conteúdo</a>
      <CamadasDoGlobo />
      <NavDaVitrine />
      <main id="conteudo">
        <Hero />
        <Regioes />
        <OraConnect />
        <Chips />
        <Aparelhos modelosDoIphone="/loja#iphone" modelosDeCelular="/loja#celular" />
        <Fecho />
      </main>
      <Rodape demonstracao={demonstracao} />
      <Barra />
      <Movimento />
    </div>
  );
}
