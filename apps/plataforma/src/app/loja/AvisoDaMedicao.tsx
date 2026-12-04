import { Botao } from "../../componentes/ui";
import { TEXTO_DO_AVISO, type DecisaoDaMedicao } from "../../lib/loja/medicao";
import { decidirMedicao } from "./medicao-acoes";

// A medição dos anúncios (INTEG-MG; ORA-META-005; ADR-027): o aviso aparece enquanto o visitante não escolheu (e só com a
// medição configurada); nada é registrado antes do sim. A escolha muda a qualquer hora pelo rodapé. As cores são as da
// loja (a superfície dos cartões e o texto claro da V6), como os cartões do produto e do carrinho.
export function AvisoDaMedicao() {
  return (
    <section aria-labelledby="aviso-da-medicao" className="mx-auto mt-3 w-[calc(100%-2rem)] max-w-6xl rounded-cartao border border-borda bg-white p-4 text-sm">
      <h2 id="aviso-da-medicao" className="font-semibold">Medição dos anúncios</h2>
      <p className="mt-1">{TEXTO_DO_AVISO}</p>
      <form action={decidirMedicao} className="mt-3 flex flex-wrap gap-2">
        <Botao type="submit" name="decisao" value="sim">Aceito</Botao>
        <Botao type="submit" name="decisao" value="nao" variante="secundario">Não aceito</Botao>
      </form>
    </section>
  );
}

/** No rodapé: a escolha em vigor e o botão para mudar. */
export function EscolhaDaMedicao({ decisao }: { decisao: DecisaoDaMedicao | null }) {
  const aceita = decisao?.situacao === "sim";
  return (
    <form action={decidirMedicao} className="mt-1">
      <p>Medição dos anúncios: {aceita ? "aceita" : decisao ? "recusada" : "sem escolha"}.</p>
      <button type="submit" name="decisao" value={aceita ? "nao" : "sim"} className="mt-1 min-h-11 underline underline-offset-2">
        {aceita ? "Não quero mais a medição" : "Aceito a medição"}
      </button>
    </form>
  );
}
