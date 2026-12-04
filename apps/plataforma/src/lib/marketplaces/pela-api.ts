// Os marketplaces pela API no site (lote MKTPL-b, 03/12/2026; ORA-MKTPL-001, 002, 005 e 007; ADR-028): o que o site lê,
// sem rede e sem banco (as rotas e a tela usam daqui). O site não guarda token de conta nem usa a chave secreta do
// Supabase: o aviso (webhook) entra pela função pública marketplace_aviso_receber com o token da fila, que sai do segredo
// do canal; a conexão e a volta do canal passam pela sessão do dono, e o worker troca o código pelos tokens.
import {
  CANAIS_DE_MARKETPLACE, DESCRICOES, NOME_NO_CAMINHO, oQueFaltaAoCanal, type CanalDeMarketplace, type Ler,
} from "@ora5g/dominio/marketplaces";

/** O leitor das variáveis no site (o mesmo formato do worker): hoje o process.env; depois da junção, o cofre da central. */
export const lerDoAmbiente: Ler = (nome) => process.env[nome]?.trim() ?? "";

/** O aviso no formato da fila (privado.marketplace_avisos): a chave do canal (uma linha por chave), a conta, o recurso e o tópico. */
export type AvisoParaAFila = { chave: string; conta: string; recurso: string | null; topico: string };
/** O que o site faz com o aviso: põe na fila, responde 200 sem guardar (tópico que não usamos), ou recusa. */
export type LeituraDoAviso = { tipo: "fila"; aviso: AvisoParaAFila } | { tipo: "ignorar" } | { tipo: "assinatura" } | { tipo: "invalido" };

/** O tamanho máximo do corpo do aviso (os dos canais têm poucas centenas de bytes). */
export const TAMANHO_MAXIMO_DO_AVISO = 64 * 1024;

export type RespostaAoCanal = { status: 200 | 400 | 401 | 413 | 429 | 503; corpo: { ok: true; aviso: string } | { erro: string } };

/** A resposta ao canal pelo que o site leu do aviso (antes do banco). */
export function respostaDaLeitura(lido: Exclude<LeituraDoAviso, { tipo: "fila" }>): RespostaAoCanal {
  if (lido.tipo === "ignorar") return { status: 200, corpo: { ok: true, aviso: "ignorado" } };
  if (lido.tipo === "assinatura") return { status: 401, corpo: { erro: "assinatura" } };
  return { status: 400, corpo: { erro: "aviso" } };
}

/**
 * A resposta ao canal pelo que o banco disse. 200 só com o aviso guardado (ou já na fila: a entrega dos canais é "pelo
 * menos uma vez"). O aviso fora do formato, 400. O token da fila que não confere (o worker ainda não ligou a fila, ou o
 * segredo do canal acabou de mudar) e o banco fora do ar são 503: o canal manda de novo depois, e nada se perde.
 */
export function respostaDaFila(data: unknown, erro: { code?: string } | null): RespostaAoCanal {
  if (!erro && (data === "na_fila" || data === "repetido")) return { status: 200, corpo: { ok: true, aviso: data } };
  if (erro?.code === "22023") return { status: 400, corpo: { erro: "aviso" } };
  return { status: 503, corpo: { erro: "indisponivel" } };
}

// --- A conexão da conta e a tela ---
export const PAGINA_DAS_CONTAS = "/relatorios/marketplaces/contas";

export const ERROS_DAS_CONTAS = {
  permissao: "Só o dono conecta as contas dos marketplaces e liga os anúncios.",
  aguardando_chave: "O canal está desligado: faltam as variáveis dele no servidor (veja abaixo quais).",
  negado: "A conexão não foi autorizada no canal. Comece de novo pelo botão Conectar.",
  estado: "Este retorno não é de um pedido de conexão seu (ou já passou). Comece de novo pelo botão Conectar.",
  expirada: "O pedido de conexão passou de 15 minutos. Comece de novo pelo botão Conectar.",
  retorno: "O retorno do canal veio fora do formato. Comece de novo pelo botão Conectar.",
  anuncio: "Confira os campos do anúncio: o código do anúncio no canal (letras, números, - e _), o preço e a quantidade (de 0 a 500).",
  produto: "O produto (SKU), a conta, a loja ou o anúncio não foram encontrados.",
  sem_estoque: "Este produto não tem estoque (um serviço, por exemplo): não se anuncia.",
  loja: "A loja escolhida não vende pelos marketplaces (DEFEITOS, depósito, assistência, inativa ou sem CNPJ).",
  trocar: "Para trocar a loja ou o anúncio do canal, encerre este anúncio antes e ligue de novo.",
  ligado: "Este anúncio do canal já está ligado a outro produto.",
  sem_unidades: "A loja não tem unidades disponíveis para reservar no anúncio (as do anúncio ficam reservadas antes de publicar).",
  falha: "Não deu para concluir agora. Tente de novo em instantes.",
} as const;
export type ErroDasContas = keyof typeof ERROS_DAS_CONTAS;

export const OK_DAS_CONTAS = {
  recebida: "Conta autorizada no canal. O servidor termina a conexão em até alguns minutos; atualize a página para ver a conta.",
  repetida: "Este retorno já tinha sido recebido: nada mudou.",
  anuncio_salvo: "Anúncio salvo: as unidades ficaram reservadas, e o preço e a quantidade vão ao canal na próxima rodada do servidor.",
  anuncio_encerrado: "Anúncio encerrado: as unidades que não foram vendidas voltam para a loja (o publicado vai a zero no canal antes).",
} as const;
export type OkDasContas = keyof typeof OK_DAS_CONTAS;

/** As recusas de formato do banco (22023), pela mensagem das funções marketplace_* (migration 20261203204217). */
const RECUSAS: readonly [RegExp, ErroDasContas][] = [
  [/^Anúncio inválido/, "anuncio"], [/^Este item não tem estoque/, "sem_estoque"], [/^Esta loja não vende/, "loja"],
  [/^Para trocar a loja/, "trocar"], [/^Este anúncio do canal já está ligado/, "ligado"], [/^Retorno da conexão|^Pedido de conexão inválido/, "retorno"],
];

/** O erro do banco no catálogo da tela (o banco confere tudo; o código e a mensagem dizem o quê). */
export function erroDasContas(erro: { code?: string; message?: string } | null): ErroDasContas {
  const mensagem = erro?.message ?? "";
  if (erro?.code === "42501") return "permissao";
  if (erro?.code === "P0002") return /^Pedido de conexão/.test(mensagem) ? "estado" : "produto";
  if (erro?.code === "OR001") return "sem_unidades";
  if (erro?.code === "22023") return RECUSAS.find(([padrao]) => padrao.test(mensagem))?.[1] ?? "anuncio";
  return "falha";
}

/** O estado de cada canal na tela: ligado, ou o que falta (só os nomes das variáveis; o contrato, por extenso). */
export type SituacaoDoCanal = { canal: CanalDeMarketplace; nome: string; caminho: string; documentacao: string; faltam: string[]; contrato: string | null };
export function situacaoDosCanais(ler: Ler): SituacaoDoCanal[] {
  return CANAIS_DE_MARKETPLACE.map((canal) => {
    const falta = oQueFaltaAoCanal(canal, ler);
    return {
      canal, nome: DESCRICOES[canal].nome, caminho: NOME_NO_CAMINHO[canal], documentacao: DESCRICOES[canal].documentacao,
      faltam: falta.filter((n) => /^[A-Z][A-Z0-9_]+$/.test(n)), contrato: falta.find((n) => !/^[A-Z][A-Z0-9_]+$/.test(n)) ?? null,
    };
  });
}

// --- O painel (public.marketplace_contas_painel) ---
export type ContaNoPainel = {
  id: string; canal: CanalDeMarketplace; contaExterna: string; nome: string | null; situacao: "conectada" | "reautorizar"; motivo: string | null;
  acessoVenceEm: string; conectadaEm: string; consultadoAte: string | null;
};
export type AnuncioNoPainel = {
  id: string; canal: CanalDeMarketplace; contaId: string; sku: string; produto: string; loja: string; idExterno: string; variacaoExterna: string | null;
  precoCentavos: number; quantidadeDesejada: number; quantidadePublicada: number | null; noAnuncio: number; emPedidos: number;
  situacao: "a_sincronizar" | "sincronizado" | "a_encerrar" | "encerrado" | "erro" | "conferir"; motivo: string | null; sincronizadoEm: string | null;
};
export type PainelDasContas = {
  contas: ContaNoPainel[]; anuncios: AnuncioNoPainel[];
  autorizacoes: { canal: CanalDeMarketplace; situacao: string; motivo: string | null; criadaEm: string }[];
  avisos: { canal: CanalDeMarketplace; pendentes: number; falhas: number }[];
  eventos: { canal: CanalDeMarketplace; pedido: string; evento: string; aplicadoEm: string }[];
};

export class PainelInesperado extends Error {}
const obj = (v: unknown): Record<string, unknown> => {
  if (!v || typeof v !== "object" || Array.isArray(v)) throw new PainelInesperado("objeto");
  return v as Record<string, unknown>;
};
const lista = (v: unknown): unknown[] => {
  if (!Array.isArray(v)) throw new PainelInesperado("lista");
  return v;
};
const txt = (v: unknown): string => {
  if (typeof v !== "string") throw new PainelInesperado("texto");
  return v;
};
const txtOuNulo = (v: unknown): string | null => (v === null || v === undefined ? null : txt(v));
const inteiro = (v: unknown): number => {
  if (typeof v !== "number" || !Number.isSafeInteger(v) || v < 0) throw new PainelInesperado("número");
  return v;
};
const canal = (v: unknown): CanalDeMarketplace => {
  if (!CANAIS_DE_MARKETPLACE.includes(v as CanalDeMarketplace)) throw new PainelInesperado("canal");
  return v as CanalDeMarketplace;
};
const SITUACOES_DO_ANUNCIO = ["a_sincronizar", "sincronizado", "a_encerrar", "encerrado", "erro", "conferir"] as const;

/** O painel lido com rigor: fora do formato, PainelInesperado (a tela diz que o serviço falhou, sem mostrar meio painel). */
export function lerPainelDasContas(dados: unknown): PainelDasContas {
  const p = obj(dados);
  return {
    contas: lista(p.contas).map((v) => {
      const c = obj(v);
      const situacao = txt(c.situacao);
      if (situacao !== "conectada" && situacao !== "reautorizar") throw new PainelInesperado("situação da conta");
      return {
        id: txt(c.id), canal: canal(c.canal), contaExterna: txt(c.conta_externa), nome: txtOuNulo(c.nome), situacao, motivo: txtOuNulo(c.motivo),
        acessoVenceEm: txt(c.acesso_vence_em), conectadaEm: txt(c.conectada_em), consultadoAte: txtOuNulo(c.consultado_ate),
      };
    }),
    anuncios: lista(p.anuncios).map((v) => {
      const a = obj(v);
      const situacao = txt(a.situacao) as AnuncioNoPainel["situacao"];
      if (!SITUACOES_DO_ANUNCIO.includes(situacao)) throw new PainelInesperado("situação do anúncio");
      return {
        id: txt(a.id), canal: canal(a.canal), contaId: txt(a.conta_id), sku: txt(a.sku), produto: txt(a.produto), loja: txt(a.loja),
        idExterno: txt(a.id_externo), variacaoExterna: txtOuNulo(a.variacao_externa), precoCentavos: inteiro(a.preco_centavos),
        quantidadeDesejada: inteiro(a.quantidade_desejada), quantidadePublicada: a.quantidade_publicada === null ? null : inteiro(a.quantidade_publicada),
        noAnuncio: inteiro(a.no_anuncio), emPedidos: inteiro(a.em_pedidos), situacao, motivo: txtOuNulo(a.motivo), sincronizadoEm: txtOuNulo(a.sincronizado_em),
      };
    }),
    autorizacoes: lista(p.autorizacoes).map((v) => {
      const a = obj(v);
      return { canal: canal(a.canal), situacao: txt(a.situacao), motivo: txtOuNulo(a.motivo), criadaEm: txt(a.criada_em) };
    }),
    avisos: lista(p.avisos).map((v) => {
      const a = obj(v);
      return { canal: canal(a.canal), pendentes: inteiro(a.pendentes), falhas: inteiro(a.falhas) };
    }),
    eventos: lista(p.eventos).map((v) => {
      const e = obj(v);
      return { canal: canal(e.canal), pedido: txt(e.pedido), evento: txt(e.evento), aplicadoEm: txt(e.aplicado_em) };
    }),
  };
}

// --- O formulário do anúncio ---
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ID_NO_CANAL = /^[A-Za-z0-9_-]{1,80}$/;
export type AnuncioParaSalvar = { conta: string; sku: string; unidade: string; idExterno: string; variacaoExterna: string | null; precoCentavos: number; quantidade: number };

/** O preço digitado (1.599,90 ou 1599.90 ou 1599) em centavos; fora disso, nulo. */
export function centavosDoPreco(texto: string): number | null {
  const limpo = texto.trim().replace(/^R\$\s*/, "");
  const m = /^(\d{1,3}(?:\.\d{3})+|\d{1,9})(?:[,.](\d{1,2}))?$/.exec(limpo);
  if (!m) return null;
  const reais = Number((m[1] as string).replace(/\./g, ""));
  const centavos = m[2] ? Number(m[2].padEnd(2, "0")) : 0;
  const total = reais * 100 + centavos;
  return Number.isSafeInteger(total) && total >= 1 && total <= 100_000_000_000 ? total : null;
}

/** O formulário do anúncio conferido (o banco confere de novo). */
export function validarAnuncio(dados: FormData): { ok: true; anuncio: AnuncioParaSalvar } | { ok: false; erro: ErroDasContas } {
  const campo = (n: string) => { const v = dados.get(n); return typeof v === "string" ? v.trim() : ""; };
  const conta = campo("conta");
  const unidade = campo("unidade");
  const sku = campo("sku");
  const idExterno = campo("id_externo");
  const variacao = campo("variacao_externa");
  const precoCentavos = centavosDoPreco(campo("preco"));
  const quantidade = Number(campo("quantidade"));
  if (!UUID.test(conta) || !UUID.test(unidade) || sku.length < 1 || sku.length > 80) return { ok: false, erro: "produto" };
  if (!ID_NO_CANAL.test(idExterno) || (variacao !== "" && !ID_NO_CANAL.test(variacao)) || precoCentavos === null
      || campo("quantidade") === "" || !Number.isSafeInteger(quantidade) || quantidade < 0 || quantidade > 500) {
    return { ok: false, erro: "anuncio" };
  }
  return { ok: true, anuncio: { conta, sku, unidade, idExterno, variacaoExterna: variacao || null, precoCentavos, quantidade } };
}
