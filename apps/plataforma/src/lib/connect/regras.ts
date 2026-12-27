// Regras puras da tela da Ora Connect (ADR-005): ler o formulário e escolher a mensagem. O banco
// valida tudo de novo; o servidor web nunca fala com a Nogle (só o worker do servidor).
import { documentoParaBuscar } from "./cadastro-da-nogle";
import { diaValido, linhaValida, pixCopiaECola, type TipoOperacao } from "@ora5g/dominio/nogle";

export const ERROS_DO_CONNECT = {
  nao_habilitada: "Esta operação ainda não foi liberada: falta a homologação com a Nogle.",
  chip_no_estoque: "Este chip ainda está no estoque: venda o chip no PDV antes de ativar.",
  em_andamento: "Já existe operação em andamento (ou feita) para este chip, linha ou serviço pago.",
  chave: "Essa ação já foi feita com outro conteúdo. Recarregue a tela.",
  sem_permissao: "Você não tem permissão para isso (quem registrou não resolve a própria operação).",
  nao_encontrado: "Não encontrado: plano fora da lista da Nogle, serviço não pago nesta loja ou operação já alterada.",
  dados: "Confira os dados digitados.",
  cancelamento_nao_confirmado: "O cancelamento não foi confirmado. Confira a situação do pedido original antes de registrar outro pedido ou pagar o Pix.",
  nome: "Informe o nome completo do cliente, como no documento.",
  nascimento_obrigatorio: "Informe a data de nascimento do cliente (obrigatória para CPF).",
  nascimento: "Confira a data de nascimento. Informe uma data válida, entre 1900 e ontem.",
  email: "Confira o e-mail (ou deixe em branco).",
  telefone: "Telefone com DDD: informe 11 dígitos ou deixe em branco.",
  cep: "CEP com 8 dígitos (a Nogle confere o endereço).",
  cidade: "Escolha a cidade do endereço.",
  endereco: "Informe a rua, o número e o bairro.",
  documento: "Informe um CPF (11 dígitos) ou CNPJ (14 dígitos) válido.",
  linha: "Linha com DDD: 11 dígitos (ex.: 51 99999-9999).",
  motivo: "Informe o motivo (fica na auditoria).",
  evidencia: "Descreva a evidência com pelo menos 10 caracteres (fica na auditoria).",
  sem_servico_pago: "O crédito da carteira (SALDO) pede o serviço pago no caixa: venda a ativação ou a recarga no PDV antes, ou escolha o Pix da Nogle.",
  outro_plano: "O serviço pago no caixa é de outro plano: escolha a venda do plano pedido, ou venda no caixa o serviço do plano certo.",
  // T4c (a decisão do dono de 15/12/2026): o encerramento da recarga pelo Pix da Nogle que não foi paga, só do dono.
  conferencia_na_nogle: "Escreva o que conferiu na Nogle, de 10 a 300 letras (fica na operação e na auditoria).",
  so_o_dono_encerra: "Só o dono encerra a recarga pelo Pix da Nogle que não foi paga.",
  encerramento_nao_feito: "A recarga não foi encerrada: ela já não espera o Pix da Nogle ou a Nogle já confirmou o pagamento. Confira a situação na lista.",
  falha: "Não foi possível concluir agora. Tente de novo em instantes.",
} as const;
export type ErroDoConnect = keyof typeof ERROS_DO_CONNECT;

const DO_BANCO: Record<string, ErroDoConnect> = {
  OR004: "chave", OR011: "chip_no_estoque", OR012: "nao_habilitada", OR013: "em_andamento", OR055: "outro_plano",
  "42501": "sem_permissao", P0002: "nao_encontrado", "22023": "dados",
};
export function erroDoConnect(erro: { code?: string } | null | undefined): ErroDoConnect {
  const codigo = erro?.code;
  return codigo && Object.hasOwn(DO_BANCO, codigo) ? (DO_BANCO[codigo] as ErroDoConnect) : "falha";
}

type Formulario = { get: (nome: string) => unknown };
const texto = (dados: Formulario, nome: string, maximo = 120) => {
  const valor = dados.get(nome);
  return typeof valor === "string" ? valor.trim().slice(0, maximo) : "";
};
const digitos = (valor: string) => valor.replace(/\D/g, "");
const ehUuid = (valor: string) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(valor);

export type Pedido = Record<string, unknown>;

/** Regras comuns ao passo Cliente e à ação que registra a ativação; o banco valida novamente. */
export function erroDoTitularParaAtivar(dados: Formulario, hoje = new Date().toISOString().slice(0, 10)): ErroDoConnect | null {
  if (texto(dados, "nome").length < 3) return "nome";
  const informado = dados.get("documento");
  const documento = typeof informado === "string" && /^[\d. /-]+$/.test(informado) ? documentoParaBuscar(informado) : null;
  if (!documento) return "documento";
  if (documento.length === 11) {
    const data = texto(dados, "data_nascimento");
    if (!data) return "nascimento_obrigatorio";
    if (!diaValido(data) || data < "1900-01-01" || data >= hoje) return "nascimento";
  }
  const email = texto(dados, "email", 201);
  if (email && (email.length > 200 || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email))) return "email";
  const telefone = texto(dados, "telefone");
  if (telefone && (!/^[\d ().+-]+$/.test(telefone) || !/^[1-9]{2}\d{9}$/.test(digitos(telefone)))) return "telefone";
  if (!/^\d{5}-?\d{3}$/.test(texto(dados, "cep"))) return "cep";
  if (!/^\d{1,9}$/.test(texto(dados, "id_cidade"))) return "cidade";
  if (!texto(dados, "rua") || !texto(dados, "numero_endereco") || !texto(dados, "bairro")) return "endereco";
  return null;
}

/**
 * Pedido no formato de connect_registrar. Plano, DDD, cidade e operadora são códigos das listas
 * oficiais (o valor nunca vem da tela). O serviço pago no caixa é o item da venda concluída (obrigatório no SALDO;
 * no Pix da Nogle, diz que quem paga o link é a loja).
 */
export function lerPedido(tipo: TipoOperacao, dados: Formulario): { ok: true; pedido: Pedido } | { ok: false; erro: ErroDoConnect } {
  const vendaItem = texto(dados, "venda_item", 36);
  if (vendaItem && !ehUuid(vendaItem)) return { ok: false, erro: "dados" };
  const comItem = vendaItem ? { venda_item: vendaItem } : {};
  if (tipo === "portabilidade") {
    const linha = digitos(texto(dados, "linha"));
    const doadora = digitos(texto(dados, "linha_doadora"));
    if (!linhaValida(linha) || !linhaValida(doadora)) return { ok: false, erro: "linha" };
    const operadora = texto(dados, "operadora", 9);
    if (!/^\d{1,9}$/.test(operadora)) return { ok: false, erro: "dados" };
    return { ok: true, pedido: { linha, linha_doadora: doadora, operadora: Number(operadora), ...comItem } };
  }
  const metodo = texto(dados, "metodo", 5);
  const plano = texto(dados, "plano", 9);
  if ((metodo !== "LINK" && metodo !== "SALDO") || !/^\d{1,9}$/.test(plano)) return { ok: false, erro: "dados" };
  // D-062 (o proprietário, 25/11: "não com o crédito da Nogle"): o Pix da Nogle (LINK) é o padrão, com o serviço recebido
  // no caixa (quem paga o link é a loja, com o dinheiro do cliente) ou sem ele (o cliente paga direto à Nogle, na hora).
  // O crédito da carteira (SALDO) segue pedindo o serviço pago no caixa; o banco confere tudo de novo.
  if (metodo === "SALDO" && !vendaItem) return { ok: false, erro: "sem_servico_pago" };
  if (tipo === "recarga") {
    const linha = digitos(texto(dados, "linha"));
    if (!linhaValida(linha)) return { ok: false, erro: "linha" };
    return { ok: true, pedido: { metodo, plano: Number(plano), linha, ...comItem } };
  }
  const esim = dados.get("esim") === "on";
  const iccid = digitos(texto(dados, "iccid", 30));
  const ddd = texto(dados, "ddd", 2);
  const documento = digitos(texto(dados, "documento"));
  if (!/^[1-9]{2}$/.test(ddd) || (!esim && !iccid)) return { ok: false, erro: "dados" };
  const erro = erroDoTitularParaAtivar(dados);
  if (erro) return { ok: false, erro };
  const opcional = (nome: string, maximo = 120) => texto(dados, nome, maximo) || undefined;
  const cidade = texto(dados, "id_cidade", 9);
  const cliente = {
    nome: texto(dados, "nome"),
    ...(documento.length === 11 ? { cpf: documento, data_nascimento: opcional("data_nascimento", 10) } : { cnpj: documento }),
    email: opcional("email", 200),
    telefone: digitos(texto(dados, "telefone", 20)) || undefined,
    endereco: {
      rua: texto(dados, "rua"), numero: texto(dados, "numero_endereco", 20), complemento: opcional("complemento"),
      bairro: texto(dados, "bairro"), cep: digitos(texto(dados, "cep", 10)), id_cidade: /^\d{1,9}$/.test(cidade) ? Number(cidade) : undefined,
    },
  };
  return { ok: true, pedido: { metodo, plano: Number(plano), ddd: Number(ddd), ...(esim ? { esim: true } : { iccid }), cliente, ...comItem } };
}

/** Início de uma janela de N dias até agora (ISO), para filtrar os serviços pagos recentes. */
export const inicioDaJanela = (dias: number, agora: Date = new Date()) => new Date(agora.getTime() - dias * 86_400_000).toISOString();

/**
 * O link de pagamento da Nogle (o Pix da Nogle; CONNECT-l) que a tela mostra no QR Code e no botão: só https, sem
 * espaço nem aspas, até 500 caracteres (o tamanho que o banco guarda). Fora disso, a tela não mostra.
 */
export const linkDePagamento = (link: string | null | undefined): string | null =>
  typeof link === "string" && link.length <= 500 && /^https:\/\/[^\s"'<>\\]+$/.test(link) ? link : null;

/** Quem paga o Pix da Nogle: com o serviço recebido no caixa, a loja (o cliente já pagou); sem ele, o cliente. */
export const quemPagaOPix = (vendaItem: string | null | undefined): "loja" | "cliente" => (vendaItem ? "loja" : "cliente");

/**
 * AUD-f (auditoria de e7f55b2): o que a tela mostra do pagamento de uma operação pelo Pix da Nogle (o método LINK).
 * - O link de pagamento é uma PÁGINA https da Nogle: o QR Code dele abre a página (não é o Pix copia e cola).
 * - O Pix copia e cola é o código EMV (000201…), quando a Nogle o devolve no envio (o campo oficial pix_copia_cola).
 * - O pagamento confirmado na Nogle NÃO é a linha ativa: a tela diz que está pago, a operação sai da fila "a loja paga" (para
 *   ninguém pagar duas vezes) e a linha espera a prova oficial (o ICCID ativo) ou a conferência da gerência.
 * - Sem link nem código, a tela avisa e manda conferir na Nogle pelo número da Nogle: nada é reenviado sozinho, e nenhum prazo
 *   de vencimento é inventado (a Nogle não informa um).
 */
export type PagamentoNaNogle =
  | { estado: "confirmado"; em: string }
  | { estado: "a_pagar"; quemPaga: "loja" | "cliente"; link: string | null; pix: string | null }
  | { estado: "sem_meio"; quemPaga: "loja" | "cliente"; idNaNogle: string | null };

export function pagamentoNaNogle(o: {
  metodo_pagamento: string | null; situacao: string; venda_item_id: string | null; link_pagamento: string | null;
  pix_copia_cola: string | null; pagamento_confirmado_em: string | null; id_externo: string | null;
}): PagamentoNaNogle | null {
  if (o.metodo_pagamento !== "LINK") return null;
  if (o.pagamento_confirmado_em) return o.situacao === "aguardando_operadora" || o.situacao === "resultado_desconhecido" ? { estado: "confirmado", em: o.pagamento_confirmado_em } : null;
  if (o.situacao !== "aguardando_operadora") return null;
  const link = linkDePagamento(o.link_pagamento);
  const pix = pixCopiaECola(o.pix_copia_cola) ?? null;
  const quemPaga = quemPagaOPix(o.venda_item_id);
  return link || pix ? { estado: "a_pagar", quemPaga, link, pix } : { estado: "sem_meio", quemPaga, idNaNogle: o.id_externo };
}

/** T3e: por quanto tempo, depois do registro, a tela espera o QR Code da ativação se atualizando sozinha. */
export const MINUTOS_DE_ESPERA_DO_QR = 10;
/**
 * T3e (ORA-CONNECT-005, 15/12): a ativação pelo Pix da Nogle (LINK) que ainda espera o QR Code (registrada, enviando ou aceita
 * sem link nem Pix copia e cola), como a recarga. O servidor envia em até 1 minuto e o QR chega na resposta do envio; a tela se
 * atualiza sozinha só nos primeiros minutos depois do registro (a aceita sem meio não muda sozinha: manda conferir na Nogle).
 */
export function esperaOQrDaNogle(o: Parameters<typeof pagamentoNaNogle>[0] & { tipo: string; criado_em: string }, agora: Date): boolean {
  if ((o.tipo !== "ativacao" && o.tipo !== "recarga") || o.metodo_pagamento !== "LINK" || o.pagamento_confirmado_em) return false;
  const idade = agora.getTime() - Date.parse(o.criado_em);
  if (!Number.isFinite(idade) || idade < -60_000 || idade >= MINUTOS_DE_ESPERA_DO_QR * 60_000) return false;
  return o.situacao === "registrada" || o.situacao === "enviando" || (o.situacao === "aguardando_operadora" && pagamentoNaNogle(o)?.estado === "sem_meio");
}

/** J10: a cada quantos segundos a tela se pede de novo enquanto espera o QR Code. */
export const SEGUNDOS_ENTRE_ATUALIZACOES_DO_QR = 5;
/**
 * J10 (26/12): quantas atualizações a tela ainda faz para cobrir a espera do QR Code até o fim dos MINUTOS_DE_ESPERA_DO_QR da
 * operação mais nova que espera. Antes o relógio parava em 90 segundos (45 × 2 s) e o QR que chegava aos 120 s só aparecia
 * recarregando a página. Só relê a tela: não reenvia, não cancela e não reemite nada.
 */
export function atualizacoesAteOQr(lista: readonly (Parameters<typeof esperaOQrDaNogle>[0])[], agora: Date): number {
  const restante = Math.max(0, ...lista.filter((o) => esperaOQrDaNogle(o, agora))
    .map((o) => MINUTOS_DE_ESPERA_DO_QR * 60_000 - (agora.getTime() - Date.parse(o.criado_em))));
  return Math.ceil(restante / (SEGUNDOS_ENTRE_ATUALIZACOES_DO_QR * 1000));
}

/**
 * AUD-f: o material de instalação do eSIM (o link do QR Code da Nogle e o código de ativação LPA) é só para quem registrou a
 * ativação e para quem gere a loja (o RLS das operações já é esse), e só enquanto a ativação está viva ou feita: some depois
 * de cancelada, recusada ou não recebida. Nunca vai para a planilha nem para os eventos.
 */
export function podeVerMaterialDoEsim(o: { tipo: string; esim: boolean; situacao: string; vendedor_id: string }, usuario: string, gere: boolean): boolean {
  return o.tipo === "ativacao" && o.esim && (o.vendedor_id === usuario || gere)
    && (o.situacao === "aguardando_operadora" || o.situacao === "resultado_desconhecido" || o.situacao === "confirmada");
}
export type MaterialDoEsimNaTela = { link: string | null; codigo: string | null };
export function materialDoEsimNaTela(o: { link_esim: string | null; esim_codigo: string | null }): MaterialDoEsimNaTela | null {
  const link = linkDePagamento(o.link_esim);
  const codigo = typeof o.esim_codigo === "string" && o.esim_codigo.length <= 300 && /^LPA:1\$[^\s$]+\$\S+$/.test(o.esim_codigo) ? o.esim_codigo : null;
  return link || codigo ? { link, codigo } : null;
}

/**
 * AUD-f (auditoria de e7f55b2): o plano de um serviço pago no caixa, pelo código do produto, com a mesma regra do banco (o
 * connect_registrar recusa com OR055 a venda de outro plano): a ativação é ATV-<plano> e a recarga é REC-<plano>. Outro tipo
 * (a portabilidade não tem plano) ou outro código: nenhum plano.
 */
export function planoDoServico(tipo: TipoOperacao, sku: string | null | undefined): string | null {
  const prefixo = tipo === "ativacao" ? "ATV-" : tipo === "recarga" ? "REC-" : null;
  if (!prefixo || typeof sku !== "string" || !sku.startsWith(prefixo)) return null;
  const codigo = sku.slice(prefixo.length);
  return /^\d{1,9}$/.test(codigo) ? codigo : null;
}
