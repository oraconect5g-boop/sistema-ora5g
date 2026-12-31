// A central de integrações do Dono no site (INTEG-CENTRAL, 03/12/2026; ADR-026). A lista é a da matriz das APIs
// (docs/integracoes/MATRIZ_DAS_APIS.json, em @ora5g/dominio/integracoes) e, na junção, os descricao.ts das integrações
// escritas à parte, no formato { id, nome, variaveis, documentacao }. Aqui ficam a leitura estrita da resposta de
// public.integracoes_central (forma inesperada é erro, nunca "sem chave"), a conferência da chave colada antes de ir ao
// banco e as mensagens da tela. O valor colado vai ao banco uma vez, pela função que grava no cofre (Supabase Vault), e
// não volta: a resposta só traz o nome, os 4 últimos caracteres e quando. O site não tem a chave secreta (ADR-002 §2.5).
import {
  ambienteDaChaveDaAsaas, ehEmailDosAvisosDaAsaas, ehNomeDaCentral, ehTipoDaChaveDaNogle, juntarCentral, nomesDaCentral, type ChaveGravada, type CartaoDaCentral, type Descricao, type ItemDaCentral,
  type RelatoDaIntegracao, type RelatoDoWorker, type Situacao,
} from "@ora5g/dominio/integracoes";

import { proximaLeitura, situacaoDaLeitura } from "../connect/chips";
import { RespostaInesperada } from "../financeiro/painel";
import { dataCurta, diaMes, numero } from "../formato";
import { booleano, ehObjeto, lista, texto, textoOuNulo, type Linha } from "../leitura-do-banco";

/**
 * Os descricao.ts das integrações escritas em paralelo (marketplaces, WhatsApp, Meta e Google, PicPay). Entram aqui na
 * junção, cada um com a mesma forma; o de mesmo id da matriz substitui o item dela. No worker, a mesma lista leva também a
 * regra estaLigada(ler) (apps/worker/src/integracoes/registro.ts).
 */
export const DESCRICOES_DA_JUNCAO: readonly Descricao[] = [];

/** A central inteira, na ordem da matriz (as integrações novas da junção entram no fim). */
export const CENTRAL: readonly ItemDaCentral[] = juntarCentral(DESCRICOES_DA_JUNCAO);
/** Os nomes que a tela aceita colar: os das integrações da central, nunca a infraestrutura. */
export const NOMES_DA_CENTRAL: ReadonlySet<string> = new Set(nomesDaCentral(CENTRAL));

/** O id de uma integração da central (o cartão para onde a tela volta depois de gravar). */
export const idDaCentral = (valor: unknown): string | null => (typeof valor === "string" && CENTRAL.some((i) => i.id === valor) ? valor : null);

/** As outras integrações que usam a mesma variável (o token da Meta serve aos anúncios e à conversão). */
export const outrasQueUsam = (nome: string, id: string): string[] => CENTRAL.filter((i) => i.id !== id && i.variaveis.includes(nome)).map((i) => i.nome);

// ---------------------------------------------------------------------------------------------------------------------
// A leitura da resposta de public.integracoes_central
// ---------------------------------------------------------------------------------------------------------------------

export type CentralLida = { chaves: ChaveGravada[]; relato: RelatoDoWorker | null };

const instante = (l: Linha, campo: string) => {
  const v = texto(l, campo);
  if (Number.isNaN(Date.parse(v))) throw new RespostaInesperada(campo);
  return v;
};

function lerChave(l: Linha): ChaveGravada {
  const nome = texto(l, "nome");
  if (!ehNomeDaCentral(nome)) throw new RespostaInesperada("chaves.nome");
  const final = textoOuNulo(l, "final");
  if (final !== null && final.length !== 4) throw new RespostaInesperada("chaves.final");
  return { nome, final, gravada_em: instante(l, "gravada_em"), gravada_por: textoOuNulo(l, "gravada_por") };
}

function lerRelatoDaIntegracao(l: Linha): RelatoDaIntegracao {
  const id = texto(l, "id");
  const presentes = l["presentes"];
  if (!Array.isArray(presentes) || !presentes.every((n): n is string => typeof n === "string" && /^[A-Z][A-Z0-9_]{1,62}$/.test(n))) {
    throw new RespostaInesperada("relato.presentes");
  }
  const erro = textoOuNulo(l, "erro");
  if (erro !== null && !/^[a-z_]{3,30}$/.test(erro)) throw new RespostaInesperada("relato.erro");
  return { id, ligada: booleano(l, "ligada"), presentes, erro };
}

/** Lê a resposta de public.integracoes_central. Lança RespostaInesperada quando a forma não é a combinada. */
export function lerCentral(dado: unknown): CentralLida {
  if (!ehObjeto(dado)) throw new RespostaInesperada("integracoes_central");
  const r = dado["relato"];
  if (r !== null && !ehObjeto(r)) throw new RespostaInesperada("relato");
  return {
    chaves: lista(dado, "chaves").map(lerChave),
    relato: r === null ? null : { relatado_em: instante(r, "relatado_em"), integracoes: lista(r, "integracoes").map(lerRelatoDaIntegracao) },
  };
}

// ---------------------------------------------------------------------------------------------------------------------
// A chave colada: conferida aqui antes de ir ao banco (que confere de novo)
// ---------------------------------------------------------------------------------------------------------------------

/** O tamanho máximo de uma chave (o mesmo do banco). */
export const TAMANHO_MAXIMO = 8192;

export type ChaveColada = { ok: true; nome: string; valor: string } | { ok: false; erro: ErroDaCentral; nome: string | null };

/** Confere o nome (só os da central) e o valor (sem espaço nas pontas, numa linha, até 8.192 caracteres). */
export function validarChave(nome: unknown, valor: unknown): ChaveColada {
  if (typeof nome !== "string" || !NOMES_DA_CENTRAL.has(nome)) return { ok: false, erro: "nome", nome: null };
  const v = typeof valor === "string" ? valor.trim() : "";
  if (v === "") return { ok: false, erro: "vazia", nome };
  if (v.length > TAMANHO_MAXIMO) return { ok: false, erro: "longa", nome };
  if (temControle(v)) return { ok: false, erro: "linha", nome };
  // Asaas (14/12/2026): o ambiente sai do começo da chave e o e-mail dos avisos sai do cartão depois de gravado; os dois
  // passam aqui pela regra do worker, para nada fora do formato chegar ao cofre.
  if (nome === "ASAAS_API_KEY" && !ambienteDaChaveDaAsaas(v)) return { ok: false, erro: "prefixo", nome };
  if (nome === "ASAAS_EMAIL_DOS_AVISOS" && !ehEmailDosAvisosDaAsaas(v)) return { ok: false, erro: "email", nome };
  // Nogle (15/12/2026): o tipo da chave só marca, franquia ou pdv, exatos (a regra do worker; sem trocar maiúsculas).
  if (nome === "NOGLE_AUTH_KEY_TYPE" && !ehTipoDaChaveDaNogle(v)) return { ok: false, erro: "tipo", nome };
  return { ok: true, nome, valor: v };
}

/** Quebra de linha, tabulação ou outro caractere de controle (o banco recusa os mesmos). */
const temControle = (v: string) => [...v].some((c) => {
  const n = c.charCodeAt(0);
  return n < 32 || (n >= 127 && n < 160);
});

// ---------------------------------------------------------------------------------------------------------------------
// As mensagens da tela
// ---------------------------------------------------------------------------------------------------------------------

export const ERROS_DA_CENTRAL = {
  nome: "Essa variável não é da central de integrações.",
  vazia: "Cole a chave antes de gravar.",
  longa: "A chave passa de 8.192 caracteres: confira se colou só ela.",
  linha: "A chave tem quebra de linha ou tabulação: cole só a chave, numa linha.",
  prefixo: "A chave da Asaas começa com $aact_prod_ (produção) ou $aact_hmlg_ (sandbox), sem espaços: confira se copiou a chave inteira, com o $ do começo.",
  email: "Confira o e-mail de avisos: ele precisa do @ e do domínio completo, como nome@empresa.com.br.",
  tipo: "O tipo da chave da Nogle é marca, franquia ou pdv. Escolha na lista: o da Ora é marca.",
  permissao: "Só o Dono cola e troca as chaves das integrações.",
  valor: "O banco recusou a chave: confira o que foi colado.",
  falha: "Não deu para gravar agora. Confira a situação da chave abaixo e tente de novo.",
} as const;
export type ErroDaCentral = keyof typeof ERROS_DA_CENTRAL;

/** O erro do banco ao gravar → a mensagem (a confirmação da senha, OR033, a ação trata antes). */
export function erroAoGravar(erro: { code?: string } | null | undefined): ErroDaCentral {
  if (erro?.code === "42501") return "permissao";
  if (erro?.code === "22023") return "valor";
  return "falha";
}

export const OK_DA_CENTRAL = {
  gravada: "Chave gravada no cofre. Ela não volta à tela: daqui em diante, só o final e a data.",
  trocada: "Chave trocada no cofre. Os workers leem a nova na próxima vez que rodarem.",
  confirmada: "Senha confirmada. Cole a chave de novo: ela não fica guardada enquanto você confirma.",
  // O tipo da chave da Nogle não se cola: é a escolha fechada, que volta em marca depois da confirmação.
  confirmada_tipo: "Senha confirmada. Confira o tipo e toque em “Gravar o tipo” de novo: a escolha não fica guardada enquanto você confirma.",
  email: "E-mail de avisos gravado. É um contato técnico, não uma segunda chave de API.",
  tipo: "Tipo gravado. A chave de acesso existente não foi alterada. A conexão e a consulta de pagamento ainda precisam de conferência; gravar o tipo não liga a fila.",
  tipo_secundaria:
    "Tipo gravado. Franquia e pdv exigem chave secundária em Configuração avançada; marca não exige. Nenhuma fila foi ligada.",
} as const;

export const SITUACOES: Readonly<Record<Situacao, { texto: string; tom: "aviso" | "sucesso" | "perigo" }>> = {
  aguardando_chave: { texto: "Aguardando chave", tom: "aviso" },
  ligada: { texto: "Ligada", tom: "sucesso" },
  com_erro: { texto: "Com erro", tom: "perigo" },
};

/** O que o worker quer dizer com cada código de erro do relato (só códigos curtos passam pelo banco: nunca valores). */
export const ERROS_DO_WORKER: Readonly<Record<string, string>> = {
  formato: "Uma das chaves está fora do formato que a integração espera: confira o tipo, o endereço e se a chave é do ambiente certo.",
  nao_liga: "A integração não liga com as chaves que tem: confira cada uma.",
};
/** A Asaas em erro (14/12/2026): só a chave e o e-mail dos avisos podem estar fora do formato; o ambiente sai da chave. */
export const ERRO_DA_ASAAS =
  "A chave de API ou o e-mail de avisos está fora do formato: a chave começa com $aact_prod_ (produção) ou $aact_hmlg_ (sandbox), e o e-mail precisa do @ e do domínio completo (abra \"Trocar e-mail de avisos\").";
export const erroDoWorker = (codigo: string | null) => (codigo && Object.hasOwn(ERROS_DO_WORKER, codigo) ? ERROS_DO_WORKER[codigo] : ERROS_DO_WORKER.nao_liga);

/** "03/12/2026 20:33", no fuso de São Paulo. */
export const momento = (iso: string) =>
  new Intl.DateTimeFormat("pt-BR", { timeZone: "America/Sao_Paulo", dateStyle: "short", timeStyle: "short" }).format(new Date(iso)).replace(",", "");

// ---------------------------------------------------------------------------------------------------------------------
// A Nogle funcionando (15/12/2026): a última leitura do estoque que o servidor gravou, sem segredo
// ---------------------------------------------------------------------------------------------------------------------

/** A última leitura do estoque da Nogle (public.connect_leituras_nogle, a mesma da /connect/chips); sem hora: nenhuma ainda. */
export type LeituraDaNogle = { lida_em: string | null; falhas: number };

/**
 * A resposta da consulta da última leitura (a linha mais nova). Erro ou forma inesperada voltam nulo, "não deu para ler":
 * a central abre do mesmo jeito, porque é nela que se conserta a chave.
 */
export function ultimaLeituraDaNogle(resposta: { data: unknown; error: unknown }): LeituraDaNogle | null {
  if (resposta.error || !Array.isArray(resposta.data)) return null;
  const linha: unknown = resposta.data[0];
  if (linha === undefined) return { lida_em: null, falhas: 0 };
  if (!ehObjeto(linha)) return null;
  const lidaEm = linha["lida_em"];
  const falhas = linha["falhas"];
  if (typeof lidaEm !== "string" || Number.isNaN(Date.parse(lidaEm))) return null;
  if (typeof falhas !== "number" || !Number.isSafeInteger(falhas) || falhas < 0) return null;
  return { lida_em: lidaEm, falhas };
}

export type SituacaoDaNogle = { tom: "sucesso" | "aviso" | "info" | "neutro"; titulo: string; texto: string };

/** "às 17:00" (hoje) ou "em 14/12 às 22:00", no fuso de São Paulo. */
function quando(instante: string | Date, agora: Date) {
  const d = new Date(instante);
  const hora = new Intl.DateTimeFormat("pt-BR", { timeZone: "America/Sao_Paulo", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(d);
  return dataCurta(d) === dataCurta(agora) ? `às ${hora}` : `em ${diaMes(d)} às ${hora}`;
}

/** As variáveis do cartão da Nogle (o endereço, o tipo, a chave de acesso e a secundária): trocar qualquer uma muda o login. */
const VARIAVEIS_DA_NOGLE: readonly string[] = CENTRAL.find((i) => i.id === "nogle")?.variaveis ?? [];
/** A folga depois da hora de cada leitura, a mesma de situacaoDaLeitura (15 minutos). */
const FOLGA_DA_LEITURA = 15 * 60_000;

/**
 * A situação da Nogle no cartão dela, pela regra da /connect/chips (situacaoDaLeitura). O texto diz "leitura do estoque"
 * porque é isso que ela prova (o login e a lista dos PDVs), não as ativações nem as recargas. `chaves` são as do cofre
 * (integracoes_central): uma da Nogle gravada depois da última leitura só se prova na leitura seguinte.
 */
export function situacaoDaNogle(leitura: LeituraDaNogle | null, agora: Date, chaves: readonly ChaveGravada[]): SituacaoDaNogle {
  if (leitura === null) return { tom: "neutro", titulo: "Situação da Nogle", texto: "Não deu para ler a situação da Nogle agora." };
  if (leitura.lida_em === null) return { tom: "aviso", titulo: "Sem leitura do estoque", texto: "O servidor ainda não fez a leitura do estoque da Nogle." };
  const lida = quando(leitura.lida_em, agora);
  const falhas = leitura.falhas > 0
    ? ` Na última leitura, ${numero(leitura.falhas)} ${leitura.falhas === 1 ? "parte não respondeu" : "partes não responderam"}.`
    : "";
  const atrasada: SituacaoDaNogle = {
    tom: "aviso", titulo: "Leitura do estoque atrasada",
    texto: `A última leitura do estoque da Nogle foi ${lida}; não há leitura posterior comprovada. A rotina pode estar pausada; confira antes de trocar a chave de acesso.${falhas}`,
  };
  // Revisão de 15/12/2026: a chave (ou o tipo) gravada depois da última leitura. Até a leitura seguinte, com a folga, o cartão
  // espera: nem "respondendo" (a última leitura foi com o valor antigo) nem "confira o tipo" (logo depois de gravar o certo).
  // Passada a leitura seguinte sem linha nova, a chave nova também não leu: atrasada.
  const colada = chaves.filter((c) => VARIAVEIS_DA_NOGLE.includes(c.nome))
    .reduce<ChaveGravada | null>((maisNova, c) => (maisNova === null || Date.parse(c.gravada_em) > Date.parse(maisNova.gravada_em) ? c : maisNova), null);
  if (colada && Date.parse(colada.gravada_em) > Date.parse(leitura.lida_em)) {
    const proxima = proximaLeitura(new Date(colada.gravada_em));
    if (agora.getTime() > proxima.getTime() + FOLGA_DA_LEITURA) return atrasada;
    const oQue = colada.nome === "NOGLE_AUTH_KEY_TYPE" ? "O tipo da chave foi gravado" : `A chave ${colada.nome} foi gravada`;
    return {
      tom: "info", titulo: "Esperando a próxima leitura",
      texto: `${oQue} ${quando(colada.gravada_em, agora)}, depois da última leitura do estoque (${lida}). Uma nova leitura autorizada poderá confirmar se a Nogle responde; a fila pode estar pausada.`,
    };
  }
  if (situacaoDaLeitura(leitura.lida_em, agora) === "em_dia") {
    if (leitura.falhas > 0) {
      return {
        tom: "aviso", titulo: "Leitura do estoque com falhas",
        texto: `Última leitura do estoque ${lida}.${falhas} O estoque pode estar incompleto. Isso não prova chave errada; não troque a chave de acesso só por este aviso.`,
      };
    }
    return { tom: "sucesso", titulo: "Nogle respondendo", texto: `Última leitura do estoque ${lida}.` };
  }
  return atrasada;
}

/** Metadados de cadastro não provam conferência e jamais provam resposta do provedor. */
export function situacaoDaConfiguracao(cartao: CartaoDaCentral) {
  if (cartao.item.id === "fiscal" && cartao.situacao === "ligada" && (!cartao.conferidaEm || cartao.aConferir)) return "sem_conferencia" as const;
  if (cartao.item.id !== "nogle" && cartao.item.id !== "pagamento_online") return cartao.situacao;
  if (!cartao.conferidaEm || cartao.aConferir) return "sem_conferencia" as const;
  return cartao.situacao;
}
