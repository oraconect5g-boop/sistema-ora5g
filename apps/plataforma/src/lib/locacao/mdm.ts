import { imeiValido } from "@ora5g/dominio";

// A custódia é apurada no banco pela saída serializada e pelo último movimento.
export function conferirVinculoMdm(imei: string, situacao: string, posicao?: boolean) {
  if (situacao !== "ativo") return "Sem contrato ativo. Confira o ciclo da locação.";
  if (!imeiValido(imei)) return "Confira o IMEI antes de associar o aparelho.";
  if (posicao === undefined) return "Não foi possível confirmar a custódia do aparelho.";
  if (!posicao) return "A saída do aparelho diverge do contrato. Confira os movimentos de estoque.";
  return "IMEI e saída conferidos no sistema. Inscrição no provedor ainda não verificada.";
}
