// Inadimplência de clientes (lote FIN-007b): recebíveis vencidos de clientes, para
// acompanhar e cobrar. Diferente dos atrasados das financeiras (pagamentos/atrasados.ts),
// que trata valores que a empresa deve às financeiras; aqui é o cliente que deve à loja.
//
// Contrato (centavos inteiros; leitura de public.inadimplencia_da_loja):
//   recebimento   venda financiada ou com prazo cujo pagamento venceu
//   faixa         idade do atraso (até 7, 8-30, 31-60, 61-90, 90+ dias)
//   acao          tipo de ação tomada (contato, promessa, negociação)
//   historico     log das ações

import { ehUuid } from "../acesso/regras";
import type { obterSessao } from "../acesso/sessao";
import { RespostaInesperada } from "../financeiro/painel";
import { booleano, contagem, ehObjeto, inteiro, lista, objeto, texto, textoOuNulo as tOuNulo, type Leitura, type Linha } from "../leitura-do-banco";

// ---------------------------------------------------------------------------------------------
// Tipos
// ---------------------------------------------------------------------------------------------

export type FaixaDeAtrasoCliente = {
  rotulo: string;
  minimo: number;
  maximo: number | null;
  contas: number;
  valor: number;
};

export const FAIXAS_DE_ATRASO_CLIENTE: ReadonlyArray<{ rotulo: string; minimo: number; maximo: number | null }> = [
  { rotulo: "até 7 dias", minimo: 1, maximo: 7 },
  { rotulo: "8 a 30 dias", minimo: 8, maximo: 30 },
  { rotulo: "31 a 60 dias", minimo: 31, maximo: 60 },
  { rotulo: "61 a 90 dias", minimo: 61, maximo: 90 },
  { rotulo: "mais de 90 dias", minimo: 91, maximo: null },
];

export const TIPOS_DE_ACAO_COBRANCA = {
  contato: "Contato realizado",
  promessa: "Promessa de pagamento",
  renegociacao: "Renegociação",
  protesto: "Protesto/ judicial",
  baixa: "Baixa/ perdida",
} as const;
export type TipoDeAcaoCobranca = keyof typeof TIPOS_DE_ACAO_COBRANCA;

export type AcaoDeCobranca = {
  id: string;
  quando: string;
  tipo: TipoDeAcaoCobranca;
  resumo: string;
  por: string | null;
};

export type ContaInadimplente = {
  id: string;
  vendaId: string;
  vendaNumero: number;
  clienteId: string;
  clienteNome: string;
  clienteTelefone: string | null;
  unidadeId: string;
  unidadeNome: string;
  valor: number;
  vencimento: string;
  atraso: number;
  situacao: "aberta" | "parcial" | "paga" | "cancelada";
  acoes: AcaoDeCobranca[];
};

export type InadimplenciaDaLoja = {
  hoje: string;
  podeRegistrarAcao: boolean;
  totais: {
    contas: number;
    valorTotal: number;
    valorEmAberto: number;
    maiorAtraso: number;
    porSituacao: Record<string, { contas: number; valor: number }>;
  };
  faixas: FaixaDeAtrasoCliente[];
  porLoja: { unidadeId: string; nome: string; contas: number; valor: number; maiorAtraso: number }[];
  contas: ContaInadimplente[];
};

// ---------------------------------------------------------------------------------------------
// Leitura
// ---------------------------------------------------------------------------------------------

const DIA = /^\d{4}-\d{2}-\d{2}$/;
const ehTipoAcao = (v: unknown): v is TipoDeAcaoCobranca =>
  typeof v === "string" && Object.hasOwn(TIPOS_DE_ACAO_COBRANCA, v);

function acao(l: Linha): AcaoDeCobranca {
  const tipo = l.tipo;
  if (!ehTipoAcao(tipo)) throw new RespostaInesperada("acao_tipo");
  return {
    id: texto(l, "id"),
    quando: texto(l, "quando"),
    tipo,
    resumo: texto(l, "resumo"),
    por: tOuNulo(l, "por"),
  };
}

function conta(l: Linha): ContaInadimplente {
  const id = texto(l, "id");
  const vendaId = texto(l, "venda_id");
  const clienteId = texto(l, "cliente_id");
  const unidadeId = texto(l, "unidade_id");
  if (!ehUuid(id) || !ehUuid(vendaId) || !ehUuid(clienteId) || !ehUuid(unidadeId)) throw new RespostaInesperada("id");

  const situacao = texto(l, "situacao");
  if (!["aberta", "parcial", "paga", "cancelada"].includes(situacao)) throw new RespostaInesperada("situacao");

  const acoes = lista(l, "acoes").map(acao);

  return {
    id, vendaId,
    vendaNumero: contagem(l, "venda_numero"),
    clienteId, clienteNome: texto(l, "cliente_nome"), clienteTelefone: tOuNulo(l, "cliente_telefone"),
    unidadeId, unidadeNome: texto(l, "unidade_nome"),
    valor: inteiro(l, "valor"),
    vencimento: texto(l, "vencimento"),
    atraso: contagem(l, "atraso"),
    situacao: situacao as ContaInadimplente["situacao"],
    acoes,
  };
}

/** Converte a resposta de public.inadimplencia_da_loja. */
export function lerInadimplencia(dado: unknown): InadimplenciaDaLoja {
  if (!ehObjeto(dado)) throw new RespostaInesperada("inadimplencia");

  const hoje = texto(dado, "hoje");
  if (!DIA.test(hoje)) throw new RespostaInesperada("hoje");

  const contas = lista(dado, "contas").map(conta);

  // Valida faixas
  const faixasRaw = lista(dado, "faixas");
  const faixas: FaixaDeAtrasoCliente[] = faixasRaw.map((f) => ({
    rotulo: texto(f, "rotulo"),
    minimo: contagem(f, "minimo"),
    maximo: f.maximo === null ? null : contagem(f, "maximo"),
    contas: contagem(f, "contas"),
    valor: inteiro(f, "valor"),
  }));
  // Confere que a soma das faixas bate com as contas abertas
  const abertas = contas.filter((c) => c.situacao === "aberta" || c.situacao === "parcial");
  const somaFaixas = faixas.reduce((s, f) => s + f.contas, 0);
  const somaValor = faixas.reduce((s, f) => s + f.valor, 0);
  if (somaFaixas !== abertas.length) throw new RespostaInesperada("faixas_contas");
  if (somaValor !== abertas.reduce((s, c) => s + c.valor, 0)) throw new RespostaInesperada("faixas_valor");

  const porLoja = lista(dado, "por_loja").map((l) => ({
    unidadeId: texto(l, "unidade_id"),
    nome: texto(l, "nome"),
    contas: contagem(l, "contas"),
    valor: inteiro(l, "valor"),
    maiorAtraso: contagem(l, "maior_atraso"),
  }));

  const totaisRaw = objeto(dado, "totais");
  const porSituacao: Record<string, { contas: number; valor: number }> = {};
  for (const s of ["aberta", "parcial", "paga", "cancelada"]) {
    porSituacao[s] = { contas: contagem(totaisRaw, `situacao_${s}`), valor: inteiro(totaisRaw, `valor_${s}`) };
  }
  const totais = {
    contas: contagem(totaisRaw, "contas"),
    valorTotal: inteiro(totaisRaw, "valor_total"),
    valorEmAberto: inteiro(totaisRaw, "valor_em_aberto"),
    maiorAtraso: contagem(totaisRaw, "maior_atraso"),
    porSituacao: porSituacao as Record<ContaInadimplente["situacao"], { contas: number; valor: number }>,
  };

  // Valida totais
  const somaContas = totais.porSituacao.aberta.contas + totais.porSituacao.parcial.contas + totais.porSituacao.paga.contas + totais.porSituacao.cancelada.contas;
  if (totais.contas !== somaContas) throw new RespostaInesperada("totais_contas");

  return {
    hoje,
    podeRegistrarAcao: booleano(dado, "pode_registrar_acao"),
    totais,
    faixas,
    porLoja,
    contas,
  };
}

// ---------------------------------------------------------------------------------------------
// Consulta
// ---------------------------------------------------------------------------------------------

type Cliente = Awaited<ReturnType<typeof obterSessao>>["supabase"];
const FUNCAO_AUSENTE = new Set(["PGRST202", "42883"]);

export async function consultarInadimplencia(supabase: Cliente, unidade: string | null): Promise<Leitura<InadimplenciaDaLoja> | null> {
  const r = await supabase.rpc("inadimplencia_da_loja", unidade ? { p_unidade: unidade } : {});
  if (r.error) {
    if (FUNCAO_AUSENTE.has(r.error.code)) return null;
    console.error("pagamentos: falha ao consultar inadimplencia_da_loja", { codigo: r.error.code || null });
    return { estado: "falha" };
  }
  try {
    return { estado: "ok", dados: lerInadimplencia(r.data) };
  } catch (erro) {
    if (!(erro instanceof RespostaInesperada)) throw erro;
    console.error("pagamentos: resposta inesperada de inadimplencia_da_loja", { campo: erro.message });
    return { estado: "falha" };
  }
}

// ---------------------------------------------------------------------------------------------
// Formulário: registrar ação de cobrança
// ---------------------------------------------------------------------------------------------

export const ERROS_DA_INADIMPLENCIA = {
  acao_dados: "Confira a ação: o tipo e o resumo (de 5 a 500 letras).",
  acao_conta: "Conta não encontrada.",
  acao_fechada: "Só se registra ação em conta aberta ou parcial.",
  cobranca_repetida: "Esta ação já foi registrada.",
  inadimplencia_falha: "Não deu para gravar agora. Tente de novo em instantes.",
} as const;
export type ErroDaInadimplencia = keyof typeof ERROS_DA_INADIMPLENCIA;

type Formulario = { get: (nome: string) => unknown };
const limpar = (v: unknown) => (typeof v === "string" ? v.trim().replace(/\s+/g, " ") : "");

export function lerAcaoDeCobranca(dados: Formulario): { ok: true; conta: string; tipo: TipoDeAcaoCobranca; resumo: string } | { ok: false; erro: ErroDaInadimplencia } {
  const conta = dados.get("conta");
  if (typeof conta !== "string" || !conta) return { ok: false, erro: "acao_conta" };

  const tipo = dados.get("tipo");
  if (!ehTipoAcao(tipo)) return { ok: false, erro: "acao_dados" };

  const resumo = limpar(dados.get("resumo"));
  if (resumo.length < 5 || resumo.length > 500) return { ok: false, erro: "acao_dados" };

  return { ok: true, conta, tipo, resumo };
}

/** O erro do banco → mensagem da tela. */
export function erroDaAcao(erro: { code?: string } | null | undefined): ErroDaInadimplencia {
  const codigo = erro?.code ?? "";
  if (codigo === "P0002" || codigo === "42501") return "acao_conta";
  if (codigo === "OR005") return "cobranca_repetida";
  if (codigo === "OR006") return "acao_fechada";
  return codigo !== "22023" ? "inadimplencia_falha" : "acao_dados";
}
