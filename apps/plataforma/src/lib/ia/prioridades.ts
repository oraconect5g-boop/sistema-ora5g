import type { Pendencia } from "../inicio/pendencias";

const orientacoes: Record<string,string> = {
  ativacao_com_falha: "Consulte o resultado na operadora antes de repetir a ativação.",
  operadora: "Confira o protocolo da operadora antes de decidir.",
  caixa_com_diferenca: "Compare a contagem com os lançamentos e confira os estornos.",
  nota_parada: "Confira o documento no emissor antes de tentar emitir novamente.",
  nota_com_divergencia: "Compare a chave, o emitente e os valores com a venda.",
  repasse_atrasado: "Confira o extrato antes de cobrar a financeira.",
  cobranca_a_retomar: "Leia o último contato e confira se o repasse já entrou.",
  os_atrasada: "Confirme a previsão com a assistência antes de atualizar o cliente.",
  retorno: "Confira o estado físico antes de devolver o item ao saldo disponível.",
  transferencia: "Compare a remessa e a conferência de destino.",
  estorno: "Confira a confirmação do parceiro antes de repetir o estorno.",
};

export function prioridades(pendencias: Pendencia[]) {
  return pendencias.filter(p => p.quantidade > 0 && Object.hasOwn(orientacoes, p.icone))
    .sort((a,b) => Number(b.alerta) - Number(a.alerta) || b.quantidade - a.quantidade)
    .map(({rotulo, quantidade, href, icone, detalhe}) => ({ rotulo, quantidade, href, detalhe, sugestao: orientacoes[icone] }));
}
