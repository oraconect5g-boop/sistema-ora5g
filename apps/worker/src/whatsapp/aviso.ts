// O aviso da Meta (webhook do WhatsApp) lido pelo worker (lote WHATS-b, 03/12/2026), sem confiar nele: o site já
// conferiu a assinatura e guardou o corpo; aqui a assinatura é conferida de novo e o corpo vira a lista de eventos que o
// banco aplica (public.whatsapp_worker_aviso_aplicar). Os campos são os da documentação oficial, lida em 03/12/2026
// (as URLs estão no cabeçalho de meta.ts): object "whatsapp_business_account"; entry[].changes[] com field "messages" e
// value com metadata (phone_number_id, display_phone_number), contacts[] (profile.name, wa_id, user_id), messages[]
// (id, from, from_user_id, timestamp em segundos, type, text.body, as legendas, referral do anúncio) e statuses[] (id,
// status sent/delivered/read/failed/played, errors[].code). Campos novos são ignorados; nada daqui vai para o log.
import { motivoDoCodigo } from "./meta.ts";

export type TipoDaMensagem =
  | "texto" | "imagem" | "audio" | "video" | "documento" | "figurinha" | "localizacao" | "contato" | "reacao" | "botao" | "interativo" | "pedido" | "outro";
export type Anuncio = Partial<Record<
  "source_id" | "source_type" | "source_url" | "headline" | "body" | "ctwa_clid" | "utm_source" | "utm_medium" | "utm_campaign" | "utm_content" | "utm_term",
  string
>>;
export type EventoDoAviso =
  | {
    tipo: "mensagem"; numero: string; numero_exibicao: string | null; id: string; usuario: string | null; wa_id: string | null; nome: string | null;
    ocorrido_em: string | null; tipo_mensagem: TipoDaMensagem; texto: string | null; anuncio: Anuncio | null;
  }
  | { tipo: "situacao"; numero: string; id: string; situacao: string; erro: string | null };

const TIPOS: Record<string, TipoDaMensagem> = {
  text: "texto", image: "imagem", audio: "audio", video: "video", document: "documento", sticker: "figurinha", location: "localizacao",
  contacts: "contato", reaction: "reacao", button: "botao", interactive: "interativo", order: "pedido",
};
const SITUACOES = new Set(["sent", "delivered", "read", "failed", "played"]);
const objeto = (v: unknown): Record<string, unknown> | null => (v && typeof v === "object" && !Array.isArray(v) ? v as Record<string, unknown> : null);
const lista = (v: unknown): Record<string, unknown>[] => (Array.isArray(v) ? v.map(objeto).filter((x): x is Record<string, unknown> => x !== null) : []);
const texto = (v: unknown, maximo: number): string | null => (typeof v === "string" && v.trim() !== "" ? v.slice(0, maximo) : null);

/** O que o cliente escreveu: o texto, a legenda da mídia, o botão ou a opção escolhida, a reação. */
function textoDaMensagem(m: Record<string, unknown>): string | null {
  const tipo = typeof m.type === "string" ? m.type : "";
  const conteudo = objeto(m[tipo]);
  if (tipo === "text") return texto(conteudo?.body, 4096);
  if (tipo === "image" || tipo === "video" || tipo === "document") return texto(conteudo?.caption, 4096);
  if (tipo === "button") return texto(conteudo?.text, 4096);
  if (tipo === "interactive") return texto(objeto(conteudo?.button_reply)?.title, 4096) ?? texto(objeto(conteudo?.list_reply)?.title, 4096);
  if (tipo === "reaction") return texto(conteudo?.emoji, 20);
  return null;
}

/** O anúncio de onde o cliente veio (referral, ORA-WHATS-003), com os utm_* do endereço quando houver. */
function anuncioDaMensagem(m: Record<string, unknown>): Anuncio | null {
  const r = objeto(m.referral);
  if (!r) return null;
  const anuncio: Anuncio = {};
  for (const campo of ["source_id", "source_type", "source_url", "headline", "body", "ctwa_clid"] as const) {
    const valor = texto(r[campo], 300);
    if (valor) anuncio[campo] = valor;
  }
  if (anuncio.source_url) {
    try {
      const consulta = new URL(anuncio.source_url).searchParams;
      for (const campo of ["utm_source", "utm_medium", "utm_campaign", "utm_content", "utm_term"] as const) {
        const valor = texto(consulta.get(campo), 300);
        if (valor) anuncio[campo] = valor;
      }
    } catch {
      // endereço que não é URL: fica só o que veio
    }
  }
  return Object.keys(anuncio).length ? anuncio : null;
}

/**
 * Os eventos do aviso. O que não é do WhatsApp, a mudança que não é de mensagens e o item sem o id ou sem o número da
 * empresa são contados em "ignorados" e não viram evento. O contato de cada mensagem é o de mesmo wa_id ou user_id
 * (ou o único da lista).
 */
export function eventosDoAviso(corpo: unknown): { eventos: EventoDoAviso[]; ignorados: number } {
  const eventos: EventoDoAviso[] = [];
  let ignorados = 0;
  const c = objeto(corpo);
  if (c?.object !== "whatsapp_business_account") return { eventos, ignorados: 1 };
  for (const entrada of lista(c.entry)) {
    for (const mudanca of lista(entrada.changes)) {
      const valor = objeto(mudanca.value);
      if (mudanca.field !== "messages" || !valor) {
        ignorados += 1;
        continue;
      }
      const metadados = objeto(valor.metadata);
      const numero = typeof metadados?.phone_number_id === "string" && /^[0-9]{5,30}$/.test(metadados.phone_number_id) ? metadados.phone_number_id : null;
      const exibicao = texto(metadados?.display_phone_number, 30);
      const contatos = lista(valor.contacts);
      for (const m of lista(valor.messages)) {
        if (!numero || typeof m.id !== "string" || !m.id) {
          ignorados += 1;
          continue;
        }
        const de = typeof m.from === "string" ? m.from : null;
        const deUsuario = typeof m.from_user_id === "string" ? m.from_user_id : null;
        const contato = contatos.find((k) => (de !== null && k.wa_id === de) || (deUsuario !== null && k.user_id === deUsuario))
          ?? (contatos.length === 1 ? contatos[0] : undefined);
        eventos.push({
          tipo: "mensagem", numero, numero_exibicao: exibicao, id: m.id,
          usuario: texto(contato?.user_id, 100) ?? texto(deUsuario, 100),
          wa_id: texto(contato?.wa_id, 20) ?? texto(de, 20),
          nome: texto(objeto(contato?.profile)?.name, 120),
          ocorrido_em: typeof m.timestamp === "string" && /^[0-9]{9,11}$/.test(m.timestamp) ? m.timestamp : null,
          tipo_mensagem: (typeof m.type === "string" && TIPOS[m.type]) || "outro",
          texto: textoDaMensagem(m),
          anuncio: anuncioDaMensagem(m),
        });
      }
      for (const s of lista(valor.statuses)) {
        if (!numero || typeof s.id !== "string" || !s.id || typeof s.status !== "string" || !SITUACOES.has(s.status)) {
          ignorados += 1;
          continue;
        }
        const codigo = lista(s.errors)[0]?.code;
        eventos.push({
          tipo: "situacao", numero, id: s.id, situacao: s.status,
          erro: s.status === "failed" ? motivoDoCodigo(typeof codigo === "number" && Number.isSafeInteger(codigo) ? codigo : null) : null,
        });
      }
    }
  }
  return { eventos, ignorados };
}
