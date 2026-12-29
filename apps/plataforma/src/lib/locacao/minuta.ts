import type { FichaLocacao } from "./consulta";
import { entradaSugerida } from "../loja/analise-locacao";

export const VERSAO_MODELO_MINUTA = "minuta-ficticia-v1";
export const MARCA_MINUTA = "MINUTA FICTÍCIA — NÃO ASSINAR — SUJEITA A REVISÃO JURÍDICA";

// Mesmo formato de condições que o banco congela na proposta. Não recebe contrato real nesta fase.
// Encargos nulos são pendências, nunca zero presumido. Preço de balcão é só referência do exemplo.
type Condicoes = Omit<Pick<FichaLocacao, "mensalidade" | "prazo" | "caucao" | "diaVencimento" | "multa" | "juros" | "versao" | "modalidade" | "preco">, "multa" | "juros"> & {
  multa: number | null; juros: number | null; referenciaBalcao: number;
};
const inteiro = (n: unknown, min: number, max: number) => typeof n === "number" && Number.isSafeInteger(n) && n >= min && n <= max;
export function calcularMinuta(c: Condicoes) {
  if (!inteiro(c.mensalidade, 1000, 2000000) || !inteiro(c.prazo, 3, 36) || !inteiro(c.caucao, 0, 2000000)
    || !inteiro(c.diaVencimento, 1, 28) || !inteiro(c.referenciaBalcao, 1, Number.MAX_SAFE_INTEGER)
    || (c.multa !== null && !inteiro(c.multa, 0, 200)) || (c.juros !== null && !inteiro(c.juros, 0, 100))
    || !/^[A-Za-z0-9._ -]{2,40}$/.test(c.versao)
    || (c.modalidade === null ? c.preco !== null : !inteiro(c.preco, 0, 2000000)
      || (c.modalidade === "incluido_na_ultima" ? c.preco! > c.mensalidade
        : c.modalidade !== "residual_separado" || c.preco === 0))) throw new Error("Condições de minuta inválidas");
  const mensalidades = c.mensalidade * c.prazo;
  const residual = c.modalidade === "residual_separado" ? c.preco! : 0;
  return { mensalidades, entradaSugerida: entradaSugerida(c.referenciaBalcao), primeiraMaisCaucao: c.mensalidade + c.caucao,
    totalDevolver: mensalidades, totalExercer: c.modalidade === null ? null : mensalidades + residual, residualSeparado: residual };
}
// Exemplo de valores FICTÍCIOS, não configurações comerciais da Ora. Encargos não definidos.
export const EXEMPLO_MINUTA: Condicoes = {
  mensalidade: 9990, prazo: 12, caucao: 20000, diaVencimento: 10, multa: null, juros: null,
  versao: "exemplo-v1", modalidade: "incluido_na_ultima", preco: 2000, referenciaBalcao: 149900,
};
