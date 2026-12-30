// Regras puras das telas de venda e caixa (ADR-004). O banco decide tudo de novo; aqui só se lê
// o formulário e se escolhe a mensagem. Mensagem só por código de catálogo (o endereço não injeta texto).
import { CARTAO_POR_PROVEDOR, ehBandeira, politicaDoCartao, type Bandeira, type Modalidade, type ProvedorManual } from "./cartao-manual";
import { MAXIMO_DE_PARCELAS, MEIOS, MEIOS_SO_DO_BANCO, ehMeioDaEntrada, type MeioPagamento, lerReais, LIMITE_TECNICO_VENDA_CENTAVOS } from "@ora5g/dominio";

export const ERROS_DA_VENDA = {
  financeiras_encerradas: "Novas contratações PayJoy e Aiva foram encerradas. Escolha outra forma de pagamento.",
  sem_estoque: "Não há quantidade suficiente nesta loja.",
  indisponivel: "Este aparelho ou chip não está disponível (já reservado, vendido ou com a reserva vencida). Tire e coloque de novo.",
  outra_loja: "Este IMEI/ICCID é de outra loja.",
  chave: "Essa ação já foi feita com outro conteúdo. Recarregue a tela.",
  preco_mudou: "O preço de um item mudou. Confira o carrinho: atualize o preço cobrado no balcão ou siga a orientação do item.",
  abaixo_da_tabela: "O preço cadastrado é o mínimo. Para cobrar menos, peça a aprovação de um desconto.",
  limite_tecnico: "O valor passa do limite técnico de centavos do sistema. Confira o carrinho e os pagamentos.",
  sem_caixa: "Abra o seu caixa antes de concluir a venda.",
  pix_picpay_legado: "Pix PicPay não aceita novo lançamento. Consulte a venda e o comprovante anteriores; não lance novamente um pagamento já feito.",
  pagamento: "O pagamento não confere. Confira os valores, a modalidade e os dados exigidos pela forma.",
  parcelas: "Informe as parcelas: na PayJoy e na Aiva, de 1 a 48; no crédito, até 18; Simp, até 6 no Mercado Pago (1 é à vista). Dinheiro, Pix e vale-troca não têm parcelas.",
  so_celular: "A PayJoy e a Aiva financiam só o valor do celular: o chip, os acessórios e os serviços entram na mesma venda e são pagos à parte.",
  entrada: "A entrada da PayJoy ou da Aiva é um pagamento à parte, em dinheiro, Pix ou cartão, numa venda com o financiamento.",
  aprovacao: "Há desconto sem aprovação válida. Peça a aprovação ou tire o desconto.",
  sem_permissao: "Você não tem permissão para isso.",
  nao_encontrado: "Não encontrado (talvez já tenha sido alterado).",
  dados: "Confira os dados digitados.",
  ja_aberto: "Você já tem um caixa aberto nesta loja.",
  limite: "O valor passa do que há no caixa ou deixa o estoque negativo.",
  fundo_indisponivel: "Não foi possível conferir o fundo de troco desta loja. O caixa não foi aberto. Tente novamente ou avise o suporte.",
  fundo_piloto: "Confira o dinheiro antes de abrir. Esta loja exige o fundo fixo de troco (R$ 100,00), que fica na gaveta de um turno para o outro.",
  valor: "Valor em reais inválido. Use, por exemplo, 1.299,90.",
  motivo: "Informe o motivo (fica na auditoria).",
  connect: "Há operação da Ora Connect em andamento ou feita ligada a esta venda (chip ativado ou serviço pago): a gerência resolve a operação antes de cancelar.",
  nota_emitida: "Esta venda tem nota fiscal emitida: cancele a nota no portal do fisco e registre o cancelamento no bloco “Nota fiscal” desta venda (ou faça a devolução); depois a venda pode ser cancelada.",
  financiada: "Venda financiada (PayJoy/Aiva): a devolução parcial passa pela financeira; use o cancelamento total.",
  com_devolucao: "Esta venda já tem devolução: devolva os itens que restam em vez de cancelar tudo.",
  vale: "Vale-troca não encontrado ou sem saldo suficiente: confira o número e o valor.",
  vale_numero: "Vale-troca: informe o número do vale no campo do comprovante.",
  conferencia: "Confira o IMEI/ICCID e a condição do item devolvido: o IMEI/ICCID precisa ser o do item vendido.",
  comprovante: "Informe o código do comprovante do estorno (de 4 a 60 caracteres): maquininha, banco ou protocolo da financeira.",
  explicacao: "Explique por que o item não voltou (pelo menos 10 caracteres).",
  reembolso: "O reembolso precisa somar o valor devolvido, só nos meios que a venda usou e até o que cada um pagou.",
  sem_item: "Escolha a quantidade de pelo menos um item para devolver.",
  condicao: "Escolha a condição de cada item devolvido (novo, seminovo ou avariado): nada volta ao estoque como novo sem alguém decidir.",
  // ORA-INV-010 (15/12): o avariado vai para o DEFEITOS da rede, que precisa ser um só e estar ativo.
  defeitos: "O item avariado vai para o DEFEITOS, e a rede precisa ter um só local DEFEITOS ativo. Acerte o cadastro em Gestão → Lojas (dono ou administrador) e registre a devolução de novo: nada foi gravado.",
  bandeira: "Selecione a bandeira. Simp só passa no crédito Mercado Pago.",
  acrescimo: "Confira o total informado pela maquininha. No crédito comum, só informe acréscimo de 13x a 18x.",
  maquininha: "Escolha o provedor aceito. Se informar terminal, ele deve estar ativo nesta loja e ser do mesmo provedor.",
  cliente: "Cliente não encontrado nesta rede (ou inativo): busque de novo pelo CPF ou telefone.",
  os_cobrada: "Esta ordem de serviço já foi cobrada em outra venda: tire o conserto do carrinho.",
  so_pela_os: "Este item só sai pela ordem de serviço: o conserto entra pela OS e a peça da assistência não se vende no PDV.",
  loja_sem_cnpj: "Esta loja ainda não está liberada para vender: falta o CNPJ da filial ou uma referência comercial ativa no cadastro da loja (Gestão → Lojas).",
  deposito: "O depósito não vende: ele guarda o estoque e abastece as lojas. Para vender, troque para uma loja (Trocar de loja).",
  pago_pelo_site: "Este pedido foi pago pelo site: os itens dele saem pelo preço pago, sem desconto, e não saem da venda. Conclua a venda; se o cliente desistir, o estorno é pelo painel da Asaas ou, se foi pela PicPay, o Dono pede em Reservas do site.",
  // ONLINE-005 (ADR-032): o cliente desistiu do pedido pago pelo site antes da retirada.
  desistencia_do_site: "O cliente desistiu deste pedido pelo site: a venda não se conclui. O gerente aprova o reembolso em Reservas do site → Devoluções do site; depois do estorno, cancele esta venda.",
  retirada_vencida: "O prazo de retirada deste pedido pago pelo site venceu: a venda não se conclui. O cliente pede a desistência pelo site (código do pedido e WhatsApp); o gerente aprova o reembolso em Reservas do site → Devoluções do site; depois do estorno, cancele esta venda.",
  // PAY-015a: o Pix pela Asaas no caixa.
  pix_desligado: "O Pix pela Asaas está desligado agora: use o Pix direto ou a maquininha. Ele volta quando o servidor confere a conta da Asaas.",
  pix_passa: "O Pix passa do que falta pagar nesta venda: gere o QR Code com o valor que falta.",
  pix_esperando: "Há um Pix ou cartão pela Asaas aguardando resolução. Confira o pagamento antes de continuar.",
  pix_pago: "Esta venda tem Pix pela Asaas pago: conclua a venda. Se o cliente desistir, o estorno é pelo painel da Asaas.",
  pix_passa_do_total: "O Pix pela Asaas pago passa do total da venda: devolva a diferença pela Asaas ou ponha o item de volta.",
  // PAY-015b: o cartão pela Asaas no caixa.
  cartao_desligado: "O cartão pela Asaas está desligado agora: use a maquininha. Ele volta quando o servidor fala com a Asaas.",
  cartao_passa: "O cartão passa do que falta pagar nesta venda: gere o link com o valor que falta.",
  cartao_esperando: "Há um cartão pela Asaas esperando: espere o pagamento (a tela se atualiza sozinha) ou cancele o link.",
  cartao_pago: "Esta venda tem cartão pela Asaas pago: conclua a venda. Se o cliente desistir, o estorno é pelo painel da Asaas.",
  cartao_passa_do_total: "O cartão pela Asaas pago passa do total da venda: devolva a diferença pela Asaas ou ponha o item de volta.",
  falha: "Não foi possível concluir agora. Tente de novo em instantes.",
} as const;
export type ErroDaVenda = keyof typeof ERROS_DA_VENDA;

const DO_BANCO: Record<string, ErroDaVenda> = {
  OR001: "sem_estoque", OR002: "indisponivel", OR003: "outra_loja", OR004: "chave", OR005: "indisponivel", OR007: "preco_mudou",
  OR008: "sem_caixa", OR009: "pagamento", OR010: "aprovacao", "42501": "sem_permissao", P0002: "nao_encontrado",
  "22023": "dados", "23505": "ja_aberto", "23514": "limite", OR013: "connect", OR015: "nota_emitida", OR016: "financiada", OR017: "com_devolucao", OR018: "vale",
  OR032: "os_cobrada", OR038: "loja_sem_cnpj", OR043: "deposito", OR048: "pago_pelo_site", OR058: "pix_desligado", OR059: "pix_esperando",
  OR075: "desistencia_do_site", OR080: "defeitos", OR093: "financeiras_encerradas", OR094: "retirada_vencida", OR095: "abaixo_da_tabela", OR096: "limite_tecnico",
};
export function erroDaVenda(erro: { code?: string } | null | undefined): ErroDaVenda {
  const codigo = erro?.code;
  return codigo && Object.hasOwn(DO_BANCO, codigo) ? (DO_BANCO[codigo] as ErroDaVenda) : "falha";
}

export const ehMeio = (valor: unknown): valor is MeioPagamento => typeof valor === "string" && Object.hasOwn(MEIOS, valor);

export function lerValor(texto: unknown): number | null {
  if (typeof texto !== "string" || texto.trim() === "") return null;
  try {
    return lerReais(texto);
  } catch {
    return null;
  }
}

export type LinhaDePagamento = {
  meio: MeioPagamento; valor: number; entrada?: number; meio_entrada?: MeioPagamento; comprovante?: string; terminal?: string;
  /** PDV-c: em quantas parcelas (a PayJoy e a Aiva, de 1 a 48; o cartão, de 1 a 18). */
  parcelas?: number;
  modalidade_cartao?: Modalidade;
  bandeira_cartao?: Bandeira;
  acrescimo_cliente_centavos?: number;
  /** PDV-c: este pagamento (dinheiro, Pix ou cartão) é a entrada da PayJoy ou da Aiva da mesma venda. */
  entrada_do_financiamento?: true;
};
/** PDV-c: os meios que parcelam e o máximo de parcelas de cada um (a regra do domínio, a mesma do banco). */
/** PDV-c: o máximo de parcelas e os meios da entrada do financiamento vêm do domínio (a mesma regra da tela e do banco). */
export { MAXIMO_DE_PARCELAS, ehMeioDaEntrada };
/** Meios que passam por maquininha (o provedor decide quais maquininhas servem: L7a). */
export const PROVEDOR_DO_MEIO: Partial<Record<MeioPagamento, ProvedorManual>> = { pix_picpay: "picpay", cartao_picpay: "picpay", cartao_pagseguro: "pagbank", pix_mercado_pago: "mercado_pago", cartao_mercado_pago: "mercado_pago" };

// Lê até N linhas do formulário (pagamento_1_meio, pagamento_1_valor...); linha sem valor é ignorada.
/** PAY-014b: `pagoPeloSite` (a venda atende um pedido pago pelo site) deixa a lista vazia passar: o banco confere se o pago
 *  cobre a venda. O link de pagamento nunca vem da tela: só o banco grava a linha do pago pelo site. */
export function lerPagamentos(dados: { get: (nome: string) => unknown }, linhas = 8, pagoPeloSite = false): { ok: true; pagamentos: LinhaDePagamento[] } | { ok: false; erro: ErroDaVenda } {
  const pagamentos: LinhaDePagamento[] = [];
  for (let i = 1; i <= linhas; i++) {
    const bruto = dados.get(`pagamento_${i}_valor`);
    if (typeof bruto !== "string" || bruto.trim() === "") continue;
    const meio = dados.get(`pagamento_${i}_meio`);
    const valor = lerValor(bruto);
    // O pago pelo site e o Pix pela Asaas só o banco grava (na conclusão): a tela não os declara.
    if (meio === "pix_picpay") return { ok: false, erro: "pix_picpay_legado" };
    if (!ehMeio(meio) || MEIOS_SO_DO_BANCO.includes(meio) || valor === null || valor <= 0) return { ok: false, erro: valor === null ? "valor" : "pagamento" };
    const linha: LinhaDePagamento = { meio, valor };
    const comprovante = dados.get(`pagamento_${i}_comprovante`);
    if (typeof comprovante === "string" && comprovante.trim()) linha.comprovante = comprovante.trim().slice(0, 60);
    // Maquininha usada (L7a): só nos meios de maquininha; o banco confere se é da loja, ativa e do mesmo provedor.
    const terminal = dados.get(`pagamento_${i}_terminal`);
    if (terminal !== null && terminal !== undefined && terminal !== "") {
      if (!PROVEDOR_DO_MEIO[meio] || typeof terminal !== "string" || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(terminal)) return { ok: false, erro: "maquininha" };
      linha.terminal = terminal;
    }
    if (meio === "vale_troca") {
      // O número do vale vai no campo do comprovante; o banco confere o vale e o saldo.
      const numero = (linha.comprovante ?? "").replace(/\D/g, "");
      if (!/^\d{1,12}$/.test(numero)) return { ok: false, erro: "vale_numero" };
      linha.comprovante = `VT-${Number(numero)}`;
    }
    // PDV-c: as parcelas, obrigatórias na PayJoy e na Aiva; no cartão, sem informar é à vista; nos outros meios, nenhuma.
    const parcelasBrutas = dados.get(`pagamento_${i}_parcelas`);
    const textoDasParcelas = typeof parcelasBrutas === "string" ? parcelasBrutas.trim() : "";
    const maximo = MAXIMO_DE_PARCELAS[meio];
    if (textoDasParcelas !== "") {
      const parcelas = /^\d{1,2}$/.test(textoDasParcelas) ? Number(textoDasParcelas) : 0;
      if (maximo === undefined ? parcelas !== 1 : parcelas < 1 || parcelas > maximo) return { ok: false, erro: "parcelas" };
      if (maximo !== undefined) linha.parcelas = parcelas;
    } else if (MEIOS[meio].financeira) {
      return { ok: false, erro: "parcelas" };
    }
    const provedor = PROVEDOR_DO_MEIO[meio];
    if ((provedor || meio === "cartao_indeterminado" || meio === "pix_maquininha_indeterminado") && typeof comprovante === "string" && comprovante.trim() && (comprovante.trim().length < 4 || comprovante.trim().length > 60)) return { ok: false, erro: "pagamento" };
    const cartao = meio === "cartao_indeterminado" || (provedor !== undefined && CARTAO_POR_PROVEDOR[provedor] === meio);
    const modalidade = dados.get(`pagamento_${i}_modalidade_cartao`);
    const bandeiraBruta = dados.get(`pagamento_${i}_bandeira_cartao`);
    const bandeira = bandeiraBruta === "" ? null : bandeiraBruta;
    const brutoTerminal = dados.get(`pagamento_${i}_total_maquininha`);
    const informouTotal = typeof brutoTerminal === "string" && brutoTerminal.trim() !== "";
    const terminalGerenciado = dados.get(`pagamento_${i}_maquininha_manual`) === "sim" || meio === "cartao_mercado_pago" || meio === "pix_mercado_pago" || meio === "cartao_indeterminado" || meio === "pix_maquininha_indeterminado";
    if (terminalGerenciado && !provedor && meio !== "cartao_indeterminado" && meio !== "pix_maquininha_indeterminado") return { ok: false, erro: "maquininha" };
    if (cartao) {
      if (modalidade !== null && modalidade !== undefined && modalidade !== "credito" && modalidade !== "debito") return { ok: false, erro: "bandeira" };
      if ((terminalGerenciado || bandeira != null || !linha.comprovante) && modalidade == null) return { ok: false, erro: "bandeira" };
      if (bandeira != null && !ehBandeira(bandeira)) return { ok: false, erro: "bandeira" };
      if (modalidade != null && linha.parcelas === undefined && (meio === "cartao_indeterminado" || (linha.comprovante ?? "").length < 4)) return { ok: false, erro: "parcelas" };
      const regra = politicaDoCartao(provedor, modalidade ?? "credito", ehBandeira(bandeira) ? bandeira : undefined);
      const parcelas = linha.parcelas ?? 1;
      if (regra.maximo === 0) return { ok: false, erro: "bandeira" };
      if (parcelas > regra.maximo) return { ok: false, erro: "parcelas" };
      const totalNaMaquininha = informouTotal ? lerValor(brutoTerminal) : valor;
      if (totalNaMaquininha === null || totalNaMaquininha < valor) return { ok: false, erro: "acrescimo" };
      const acrescimo = totalNaMaquininha - valor;
      const exigeAcrescimo = regra.jurosApartirDe !== null && parcelas >= regra.jurosApartirDe;
      if (exigeAcrescimo ? acrescimo === 0 : bandeira !== "simp" && acrescimo !== 0) return { ok: false, erro: "acrescimo" };
      if (modalidade) linha.modalidade_cartao = modalidade;
      if (ehBandeira(bandeira)) linha.bandeira_cartao = bandeira;
      if (acrescimo > 0) linha.acrescimo_cliente_centavos = acrescimo;
    } else if (modalidade != null || bandeira != null || informouTotal) {
      return { ok: false, erro: "bandeira" };
    }
    // PDV-c: a entrada da PayJoy e da Aiva é um lançamento à parte, em dinheiro, Pix ou cartão.
    if (dados.get(`pagamento_${i}_entrada_do_financiamento`) === "sim") {
      if (!ehMeioDaEntrada(meio)) return { ok: false, erro: "entrada" };
      linha.entrada_do_financiamento = true;
    }
    if (MEIOS[meio].financeira) {
      const entradaBruta = dados.get(`pagamento_${i}_entrada`);
      const entrada = typeof entradaBruta === "string" && entradaBruta.trim() ? lerValor(entradaBruta) : 0;
      if (entrada === null) return { ok: false, erro: "valor" };
      if (entrada > 0) {
        linha.entrada = entrada;
        // Sem o campo, a entrada é em dinheiro; meio inválido é recusado, nunca trocado por dinheiro (#52).
        const meioEntrada = dados.get(`pagamento_${i}_meio_entrada`);
        if (meioEntrada === "pix_picpay") return { ok: false, erro: "pix_picpay_legado" };
        if (typeof meioEntrada === "string" && meioEntrada !== "" && (!ehMeio(meioEntrada) || MEIOS[meioEntrada].financeira || meioEntrada === "vale_troca" || meioEntrada === "link_pagamento")) {
          return { ok: false, erro: "pagamento" };
        }
        linha.meio_entrada = ehMeio(meioEntrada) ? meioEntrada : "dinheiro";
        // Entrada por Pix ou cartão: o comprovante da entrada vai no campo do comprovante da linha (#46).
        if (MEIOS[linha.meio_entrada].comprovante && (linha.comprovante ?? "").length < 4) return { ok: false, erro: "pagamento" };
      }
    }
    pagamentos.push(linha);
  }
  if (pagamentos.reduce((s, p) => s + BigInt(p.valor) + BigInt(p.acrescimo_cliente_centavos ?? 0), 0n) > BigInt(LIMITE_TECNICO_VENDA_CENTAVOS)) return { ok: false, erro: "limite_tecnico" };
  if (pagamentos.some((p) => p.entrada_do_financiamento) && !pagamentos.some((p) => MEIOS[p.meio].financeira)) return { ok: false, erro: "entrada" };
  return pagamentos.length || pagoPeloSite ? { ok: true, pagamentos } : { ok: false, erro: "pagamento" };
}

/** PDV-c: a recusa do banco na conclusão (OR009) vira a mensagem da regra que falhou; o texto do banco não vai à tela. */
export function erroDoPagamento(mensagem: string): ErroDaVenda | null {
  if (/Pix na maquininha: somente Mercado Pago/i.test(mensagem)) return "pix_picpay_legado";
  if (/bandeira/i.test(mensagem)) return "bandeira";
  if (/acréscimo/i.test(mensagem)) return "acrescimo";
  if (/maquininha/i.test(mensagem)) return "maquininha";
  if (/parcela/i.test(mensagem)) return "parcelas";
  if (/financiam só/i.test(mensagem)) return "so_celular";
  if (/entrada/i.test(mensagem)) return "entrada";
  if (/pago pelo site/i.test(mensagem)) return "pago_pelo_site";
  if (/cartão pela Asaas pago passa/i.test(mensagem)) return "cartao_passa_do_total";
  if (/cartão pela Asaas pago|tem cartão pela Asaas/i.test(mensagem)) return "cartao_pago";
  if (/Pix pela Asaas pago passa/i.test(mensagem)) return "pix_passa_do_total";
  if (/Pix passa do que falta/i.test(mensagem)) return "pix_passa";
  if (/Pix pela Asaas pago|tem Pix pela Asaas/i.test(mensagem)) return "pix_pago";
  return null;
}


export const CONDICOES_DE_RETORNO = { novo: "Novo (lacrado)", seminovo: "Seminovo", avariado: "Avariado" } as const;
export type CondicaoDeRetorno = keyof typeof CONDICOES_DE_RETORNO;
export type ItemDevolvivel = { id: string; restante: number; fisico: boolean; serializado?: boolean };
export type PedidoDeDevolucao = {
  itens: { item: string; quantidade: number; condicao?: CondicaoDeRetorno; identificador?: string }[];
  reembolsos: { meio: MeioPagamento; valor: number }[];
};

/**
 * Formulário de devolução (adendo do ADR-004): devolver_<item> = quantidade (até o que resta),
 * condicao_<item> nos itens físicos, identificador_<item> (IMEI/ICCID conferido no balcão, #51) nos
 * aparelhos e chips; reembolso_N_meio/_valor em até 3 linhas (vale-troca é um meio).
 * O banco confere de novo valores, meios, limites e a identidade do item.
 */
export function lerDevolucao(dados: { get: (nome: string) => unknown }, itens: readonly ItemDevolvivel[], linhas = 3):
  { ok: true; pedido: PedidoDeDevolucao } | { ok: false; erro: ErroDaVenda } {
  const pedido: PedidoDeDevolucao = { itens: [], reembolsos: [] };
  for (const item of itens) {
    const bruto = dados.get(`devolver_${item.id}`);
    const texto = typeof bruto === "string" ? bruto.trim() : "";
    if (texto === "" || texto === "0") continue;
    if (!/^\d{1,4}$/.test(texto) || Number(texto) > item.restante) return { ok: false, erro: "dados" };
    const linha: PedidoDeDevolucao["itens"][number] = { item: item.id, quantidade: Number(texto) };
    if (item.fisico) {
      // A condição é escolhida por quem recebe (ORA-INV-010): sem ela, nada volta ao estoque como novo.
      const condicao = dados.get(`condicao_${item.id}`);
      if (typeof condicao !== "string" || !Object.hasOwn(CONDICOES_DE_RETORNO, condicao)) return { ok: false, erro: "condicao" };
      linha.condicao = condicao as CondicaoDeRetorno;
    }
    if (item.serializado) {
      const identificador = String(dados.get(`identificador_${item.id}`) ?? "").replace(/\D/g, "");
      if (!/^\d{14,20}$/.test(identificador)) return { ok: false, erro: "conferencia" };
      linha.identificador = identificador;
    }
    pedido.itens.push(linha);
  }
  if (pedido.itens.length === 0) return { ok: false, erro: "sem_item" };
  for (let i = 1; i <= linhas; i++) {
    const bruto = dados.get(`reembolso_${i}_valor`);
    if (typeof bruto !== "string" || bruto.trim() === "") continue;
    const meio = dados.get(`reembolso_${i}_meio`);
    const valor = lerValor(bruto);
    if (valor === null || valor <= 0) return { ok: false, erro: "valor" };
    if (!ehMeio(meio) || MEIOS[meio].financeira || meio === "link_pagamento") return { ok: false, erro: "reembolso" };
    pedido.reembolsos.push({ meio, valor });
  }
  return pedido.reembolsos.length ? { ok: true, pedido } : { ok: false, erro: "reembolso" };
}
