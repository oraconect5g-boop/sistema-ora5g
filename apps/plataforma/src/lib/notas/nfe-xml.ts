// J06: leitura estrutural do XML da NF-e/NFC-e (saxes 6.0.0, namespaces ligados, XML 1.0 forçado). Só os campos
// conferidos, nos caminhos diretos do leiaute e no namespace oficial; o mesmo nome em outro lugar (comentário, outro
// bloco ou outro namespace) não conta; o prefixo do namespace é livre. DTD, entidade desconhecida, XML malformado e os
// limites de profundidade, de elementos e de texto de campo recusam o arquivo inteiro. Nada do conteúdo vai para log.
import { SaxesParser, type SaxesTagNS } from "saxes";

export const NAMESPACE_NFE = "http://www.portalfiscal.inf.br/nfe";
export const PROFUNDIDADE_MAXIMA = 32;
export const ELEMENTOS_MAXIMOS = 200_000;
export const TEXTO_MAXIMO_DO_CAMPO = 128;

export type CampoNfe = "id" | "mod" | "finNFe" | "cnpjEmitente" | "vNF" | "chNFe" | "nProt";
/** vezes: quantas vezes o campo aparece no caminho (2 = repetido, inclusive por um bloco acima repetido); valor:
 *  o texto quando aparece uma vez só, sem elemento, comentário, CDATA ou instrução dentro. processada: a raiz é
 *  nfeProc (NF-e com o protocolo); falsa na NFe avulsa. */
export type CamposNfe = Record<CampoNfe, { vezes: number; valor: string | null }> & { processada: boolean };

// caminho a partir de NFe (raiz NFe, ou filho de nfeProc) e de protNFe (filho de nfeProc)
const FOLHAS: Record<string, CampoNfe> = {
  "NFe/infNFe/ide/mod": "mod",
  "NFe/infNFe/ide/finNFe": "finNFe",
  "NFe/infNFe/emit/CNPJ": "cnpjEmitente",
  "NFe/infNFe/total/ICMSTot/vNF": "vNF",
  "protNFe/infProt/chNFe": "chNFe",
  "protNFe/infProt/nProt": "nProt",
};
const BLOCOS = new Set(["NFe", "NFe/infNFe", "NFe/infNFe/ide", "NFe/infNFe/emit", "NFe/infNFe/total", "NFe/infNFe/total/ICMSTot", "protNFe", "protNFe/infProt"]);

export function lerNfe(texto: string): CamposNfe | null {
  const vezes = new Map<string, number>();
  const valores = new Map<string, string | null>();
  const pilha: (string | null)[] = [];
  let elementos = 0;
  let raiz: string | null | undefined;
  let folha: { caminho: string; texto: string; limpo: boolean } | null = null;
  const sujar = () => { if (folha) folha.limpo = false; };

  const parser = new SaxesParser({ xmlns: true, position: false, defaultXMLVersion: "1.0", forceXMLVersion: true });
  parser.on("error", (e) => { throw e; });
  parser.on("doctype", () => { throw new Error("doctype"); });
  parser.on("comment", sujar);
  parser.on("processinginstruction", sujar);
  parser.on("cdata", sujar);
  parser.on("text", (t) => {
    if (!folha) return;
    folha.texto += t;
    if (folha.texto.length > TEXTO_MAXIMO_DO_CAMPO) throw new Error("limite");
  });
  let finNFeFora = 0;
  parser.on("opentag", (no: SaxesTagNS) => {
    if (++elementos > ELEMENTOS_MAXIMOS || pilha.length >= PROFUNDIDADE_MAXIMA) throw new Error("limite");
    sujar();
    const oficial = no.uri === NAMESPACE_NFE;
    let caminho: string | null = null;
    if (pilha.length === 0) {
      if (!oficial || (no.local !== "nfeProc" && no.local !== "NFe")) throw new Error("raiz");
      raiz = no.local === "NFe" ? "NFe" : "";
      caminho = raiz;
    } else {
      const pai = pilha[pilha.length - 1];
      const candidato = pai === "" ? no.local : pai == null ? null : `${pai}/${no.local}`;
      if (oficial && candidato && (BLOCOS.has(candidato) || Object.hasOwn(FOLHAS, candidato))) caminho = candidato;
    }
    // finNFe oficial fora do ide torna a finalidade ambígua (regra anterior, mantida)
    if (oficial && no.local === "finNFe" && caminho !== "NFe/infNFe/ide/finNFe") finNFeFora++;
    pilha.push(caminho);
    if (!caminho) return;
    vezes.set(caminho, (vezes.get(caminho) ?? 0) + 1);
    if (caminho === "NFe/infNFe") {
      const id = no.attributes.Id;
      valores.set("id", id && id.uri === "" ? id.value : null);
    }
    if (Object.hasOwn(FOLHAS, caminho)) folha = { caminho, texto: "", limpo: true };
  });
  parser.on("closetag", () => {
    const caminho = pilha.pop();
    if (folha && caminho === folha.caminho) {
      valores.set(caminho, folha.limpo ? folha.texto : null);
      folha = null;
    }
  });

  try {
    parser.write(texto).close();
  } catch {
    return null;
  }
  if (raiz === undefined) return null;

  const repetidoAcima = (caminho: string) => {
    const partes = caminho.split("/");
    return partes.slice(0, -1).some((_, i) => (vezes.get(partes.slice(0, i + 1).join("/")) ?? 0) > 1);
  };
  const campo = (caminho: string, chave: string) => {
    const n = vezes.get(caminho) ?? 0;
    const total = repetidoAcima(caminho) || n > 1 ? Math.max(2, n) : n;
    return { vezes: total, valor: total === 1 ? (valores.get(chave) ?? null) : null };
  };
  const campos = { id: campo("NFe/infNFe", "id"), processada: raiz === "" } as CamposNfe;
  for (const [caminho, nome] of Object.entries(FOLHAS)) campos[nome] = campo(caminho, caminho);
  if (finNFeFora > 0) campos.finNFe = { vezes: Math.max(2, campos.finNFe.vezes + finNFeFora), valor: null };
  return campos;
}

/** Valor do vNF em centavos: até 13 inteiros e sempre 2 decimais (a forma sem centavos fica de fora até comprovada no
 *  leiaute); fora disso, null. */
export function centavosDoDecimal(valor: string | null): number | null {
  const m = valor === null ? null : /^(0|[1-9]\d{0,12})\.(\d{2})$/.exec(valor);
  if (!m) return null;
  const centavos = Number(m[1]) * 100 + Number(m[2]);
  return Number.isSafeInteger(centavos) ? centavos : null;
}
