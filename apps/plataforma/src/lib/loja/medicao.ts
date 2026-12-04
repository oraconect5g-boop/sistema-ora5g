// A medição dos anúncios na loja online (lote INTEG-MG; ORA-META-005; ADR-026). O site não fala com a Meta nem com o
// Google: com o sim do visitante, ele registra no banco o que aconteceu (a visita ao produto, o carrinho e o início da
// compra; a compra o banco gera sozinho), e o worker manda. Sem o sim, nada é registrado e nenhum identificador é criado.
//
// A decisão fica num cookie da loja online (ora_medicao), fora do alcance do JavaScript da página, com a versão do texto
// do aviso: mudou o texto, o aviso volta. Com o sim, o cookie leva também o identificador aleatório do navegador (o
// "visitante": o mesmo que o banco usa para guardar a decisão) e as partes do fbp que a Meta pede (o horário de criação e
// um número aleatório; https://developers.facebook.com/docs/marketing-api/conversions-api/parameters/fbp-and-fbc, lida em
// 03/12/2026: gerado no servidor, sem o cookie _fbp, o índice do domínio é 1).
import { medicaoNoSite as googleNoSite } from "@ora5g/dominio/integracoes/google-ga4/descricao";
import { medicaoNoSite as metaNoSite } from "@ora5g/dominio/integracoes/meta-conversoes/descricao";

/** A versão do texto do aviso (a data em que ele foi escrito). Mudar o texto pede uma versão nova. */
export const VERSAO_DA_MEDICAO = "2026-12-03";
export const COOKIE_DA_MEDICAO = "ora_medicao";
/** O fbclid do link do anúncio em que o visitante tocou, guardado pelo proxy só durante a sessão do navegador. */
export const COOKIE_DO_CLIQUE = "ora_fbclid";
/** A sessão do navegador na loja (o horário em que começou, em segundos): o session_id do Google Analytics. */
export const COOKIE_DA_SESSAO = "ora_sessao";
const SEIS_MESES = 180 * 86_400;
export const OPCOES_DO_COOKIE_DA_MEDICAO = { httpOnly: true, sameSite: "lax", path: "/loja", maxAge: SEIS_MESES } as const;
export const OPCOES_DOS_COOKIES_DA_SESSAO = { httpOnly: true, sameSite: "lax", path: "/loja" } as const;

/** O texto do aviso (o mesmo do banco: a versão acima). */
export const TEXTO_DO_AVISO = "Com o seu sim, a Ora 5G manda à Meta (Facebook e Instagram) e ao Google o que você vê e compra nesta loja, "
  + "com o endereço de internet e o tipo de aparelho, para medir os anúncios e mostrar anúncios da Ora 5G a você. "
  + "Não vai o seu nome nem o seu WhatsApp. Você muda a escolha quando quiser, no rodapé da loja.";

export type DestinoDaMedicao = "meta" | "google";
export type DecisaoDaMedicao =
  | { situacao: "sim"; visitante: string; fbp: string }
  | { situacao: "nao" };

const SIM = /^sim\.(\d{4}-\d{2}-\d{2})\.([0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12})\.(\d{13})\.(\d{1,20})$/;
const NAO = /^nao\.(\d{4}-\d{2}-\d{2})$/;

/** A decisão em vigor (a da versão atual do aviso); sem cookie, cookie estranho ou de outra versão, nenhuma. */
export function lerDecisao(valor: string | undefined): DecisaoDaMedicao | null {
  const sim = valor ? SIM.exec(valor) : null;
  if (sim) return sim[1] === VERSAO_DA_MEDICAO ? { situacao: "sim", visitante: sim[2] as string, fbp: `fb.1.${sim[3]}.${sim[4]}` } : null;
  const nao = valor ? NAO.exec(valor) : null;
  return nao && nao[1] === VERSAO_DA_MEDICAO ? { situacao: "nao" } : null;
}

/** O cookie do sim: a versão, o visitante e as partes do fbp (o horário em milissegundos e um número aleatório). */
export function escreverSim(visitante: string, criadoEmMs: number, aleatorio: number): string {
  return `sim.${VERSAO_DA_MEDICAO}.${visitante}.${Math.trunc(criadoEmMs)}.${Math.trunc(Math.abs(aleatorio))}`;
}
export const escreverNao = (): string => `nao.${VERSAO_DA_MEDICAO}`;

/** Os destinos que o site anota no evento: os que têm a medição configurada (o ID do pixel, o ID da métrica do GA4). */
export function destinosLigados(ler: (nome: string) => string | undefined = (nome) => process.env[nome]): DestinoDaMedicao[] {
  return [...(metaNoSite(ler) ? ["meta" as const] : []), ...(googleNoSite(ler) ? ["google" as const] : [])];
}

const FBCLID = /^[A-Za-z0-9_-]{1,300}$/;
/** O cookie do clique: o horário em que o fbclid chegou e o fbclid, como veio (a Meta pede o valor sem mudar maiúsculas). */
export function cliqueDoLink(fbclid: string | null, agoraMs: number): string | null {
  return fbclid && FBCLID.test(fbclid) ? `${Math.trunc(agoraMs)}.${fbclid}` : null;
}
/** O fbc da Meta a partir do cookie do clique: fb.1.<horário em ms>.<fbclid>. */
export function fbcDoClique(valor: string | undefined): string | null {
  const m = valor ? /^(\d{13})\.([A-Za-z0-9_-]{1,300})$/.exec(valor) : null;
  return m ? `fb.1.${m[1]}.${m[2]}` : null;
}
/** A sessão: o cookie guardado, ou nenhuma. */
export function lerSessao(valor: string | undefined): number | null {
  return valor && /^[1-9]\d{8,11}$/.test(valor) ? Number(valor) : null;
}

export type EventoDoSite =
  | { tipo: "visita_produto"; produto: string }
  | { tipo: "carrinho"; produto: string; variante: string; loja: string }
  | { tipo: "inicio_compra"; pedidoChave: string };

/** O caminho da página em que o evento aconteceu (o endereço vai inteiro, do NEXT_PUBLIC_APP_URL, nunca do pedido). */
export function paginaDoEvento(evento: EventoDoSite): string {
  return evento.tipo === "inicio_compra" ? "/loja/carrinho" : `/loja/${evento.produto}`;
}

/** O endereço público do site (https), sem a barra do fim; fora disso, nenhum (a medição e os feeds pedem https). */
export function enderecoDoSite(ler: (nome: string) => string | undefined = (nome) => process.env[nome]): string | null {
  const valor = ler("NEXT_PUBLIC_APP_URL")?.trim().replace(/\/+$/, "") ?? "";
  return /^https:\/\/[a-z0-9.-]+(:\d{2,5})?$/i.test(valor) ? valor : null;
}

/** O evento como o banco recebe (public.loja_medicao_registrar); valores e itens o banco tira dele mesmo. */
export function eventoParaOBanco(evento: EventoDoSite, contexto: {
  id: string; site: string; destinos: DestinoDaMedicao[]; ip: string | null; navegador: string | null; fbp: string; fbc: string | null; sessao: number | null;
}): Record<string, unknown> {
  const base: Record<string, unknown> = {
    id: contexto.id, tipo: evento.tipo, url: `${contexto.site}${paginaDoEvento(evento)}`, destinos: contexto.destinos, fbp: contexto.fbp,
    ...(contexto.ip ? { ip: contexto.ip } : {}), ...(contexto.navegador ? { navegador: contexto.navegador.slice(0, 400) } : {}),
    ...(contexto.fbc ? { fbc: contexto.fbc } : {}), ...(contexto.sessao ? { sessao: String(contexto.sessao) } : {}),
  };
  if (evento.tipo === "inicio_compra") return { ...base, pedido_chave: evento.pedidoChave };
  if (evento.tipo === "carrinho") return { ...base, produto: evento.produto, variante: evento.variante, loja: evento.loja };
  return { ...base, produto: evento.produto };
}
