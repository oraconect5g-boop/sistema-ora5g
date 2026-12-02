import { Archivo } from "next/font/google";
import { Fragment, type CSSProperties } from "react";

// A fonte da vitrine V6: Archivo variável com o eixo de largura (a V6 usa 104% a 125%). Baixada na build, como a do
// sistema; a variável --fonte-vitrine entra no CSS da vitrine (--fonte).
export const archivo = Archivo({ subsets: ["latin"], axes: ["wdth"], variable: "--fonte-vitrine", display: "swap" });

// O atendimento oficial (WhatsApp da Supercell): boleto, análise de crédito, ativação e portabilidade começam por ele.
// O site não ativa serviço, não coleta CPF e não garante aprovação.
export const ATENDIMENTO = "https://api.whatsapp.com/message/3JMQNRATJXAME1?app_absent=0&autoload=1";

/**
 * as linhas de um título, que sobem de dentro da máscara quando o bloco aparece (uma atrás da outra); o espaço entre
 * elas não aparece (as linhas são blocos), mas separa as palavras na leitura de tela
 */
export function Linhas({ linhas }: { linhas: readonly string[] }) {
  return linhas.map((texto, i) => (
    <Fragment key={texto}>
      {i > 0 && " "}
      <span className="linha" style={{ "--i": i } as CSSProperties}>
        <span>{texto}</span>
      </span>
    </Fragment>
  ));
}

/** o rótulo do botão sobe no hover e a cópia entra por baixo (a cópia não é lida) */
export function Rola({ texto }: { texto: string }) {
  return (
    <span className="rola">
      <span className="rola__a">{texto}</span>
      <span className="rola__b" aria-hidden="true">{texto}</span>
    </span>
  );
}
