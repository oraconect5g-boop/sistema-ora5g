// O adaptador da WhatsApp Business Platform (Cloud API, da Meta) do worker (lote WHATS-b, 03/12/2026). Só o que a
// documentação oficial diz, lida em 03/12/2026:
// - o envio (POST /<versão>/<Phone Number ID>/messages, com o token no cabeçalho Authorization: Bearer; o corpo com
//   messaging_product "whatsapp", recipient_type "individual", "to" (o número) ou "recipient" (o identificador do
//   usuário, BSUID), "type" e o objeto do tipo; a resposta com contacts[].wa_id ou contacts[].user_id e messages[].id):
//   https://developers.facebook.com/documentation/business-messaging/whatsapp/messages/send-messages
//   https://developers.facebook.com/documentation/business-messaging/whatsapp/messages/text-messages
//   https://developers.facebook.com/documentation/business-messaging/whatsapp/messages/document-messages
// - os modelos (type "template": name, language.code e components; os campos do corpo com type "text" e, no formato
//   por nome, parameter_name; o documento no cabeçalho com link e filename; as categorias utilidade, marketing e
//   autenticação; a lista da conta em GET /<versão>/<WABA ID>/message_templates, com fields, limit e paginação pelo
//   cursor "after"):
//   https://developers.facebook.com/documentation/business-messaging/whatsapp/templates/overview
//   https://developers.facebook.com/documentation/business-messaging/whatsapp/templates/utility-templates/utility-templates
//   https://developers.facebook.com/documentation/business-messaging/whatsapp/templates/template-management
// - a janela de 24 horas (fora dela, só modelo) e o consentimento antes de mandar:
//   https://developers.facebook.com/documentation/business-messaging/whatsapp/getting-opt-in
// - os códigos de erro (os que pedem nova tentativa, a janela fechada, o número que não recebe, o token, os modelos e a
//   conta bloqueada):
//   https://developers.facebook.com/documentation/business-messaging/whatsapp/support/error-codes
// - o aviso (webhook): a assinatura X-Hub-Signature-256 = "sha256=" + HMAC-SHA256 do corpo com o segredo do app; o
//   corpo de até 3 MB; as novas tentativas por até 7 dias; os campos das mensagens e das situações:
//   https://developers.facebook.com/documentation/business-messaging/whatsapp/webhooks/create-webhook-endpoint
//   https://developers.facebook.com/documentation/business-messaging/whatsapp/webhooks/reference/messages/text
//   https://developers.facebook.com/documentation/business-messaging/whatsapp/webhooks/reference/messages/status
//   https://developers.facebook.com/docs/graph-api/webhooks/getting-started
// O token, o segredo do app, os números e os textos nunca vão para o log nem para a mensagem de erro: o que se grava é o
// código da Meta e o motivo em português, escrito aqui.
import { createHash, createHmac, timingSafeEqual } from "node:crypto";

import type { RespostaHttp, Transporte } from "../connect/transporte.ts";

/** O endereço da Graph API; a versão vem da chave (WHATSAPP_GRAPH_API_VERSION). */
export const ENDERECO_DA_META = "https://graph.facebook.com";

// --- O segredo do aviso ---------------------------------------------------------------------------------------------
// O site confere a assinatura da Meta e repassa o aviso ao banco com um segredo derivado do segredo do app (o banco
// guarda só a impressão digital, gravada pelo worker). O MESMO cálculo está em apps/plataforma/src/lib/whatsapp/aviso.ts:
// os dois testes conferem o mesmo vetor.
export const ROTULO_DO_SEGREDO_DO_AVISO = "ora5g/whatsapp/aviso-v1";

/** O segredo que o site manda ao banco com o aviso: HMAC-SHA256 do rótulo com o segredo do app, em hexadecimal (64). */
export const segredoDoAviso = (segredoDoApp: string) => createHmac("sha256", segredoDoApp).update(ROTULO_DO_SEGREDO_DO_AVISO).digest("hex");
/** A impressão digital que o banco guarda (sha256 do segredo em UTF-8, em hexadecimal). */
export const impressaoDoSegredo = (segredo: string) => createHash("sha256").update(segredo, "utf8").digest("hex");

/** A assinatura do aviso confere? "sha256=" + 64 hexadecimais, comparada em tempo constante. */
export function assinaturaConfere(corpo: Buffer, cabecalho: string | null | undefined, segredoDoApp: string): boolean {
  if (typeof cabecalho !== "string" || !/^sha256=[0-9a-f]{64}$/.test(cabecalho) || !segredoDoApp) return false;
  const esperada = createHmac("sha256", segredoDoApp).update(corpo).digest();
  return timingSafeEqual(esperada, Buffer.from(cabecalho.slice("sha256=".length), "hex"));
}

// --- O envio ---------------------------------------------------------------------------------------------------------
/** Para quem vai: o número (wa_id) quando a Meta o deu; senão, o identificador do usuário (BSUID). */
export type Destino = { waId: string | null; usuario: string | null };
/** O modelo como o banco guarda: o nome, o idioma, o formato dos campos e os nomes dos campos do corpo, na ordem. */
export type ModeloParaEnviar = { nome: string; idioma: string; formato: "POSITIONAL" | "NAMED"; parametros: readonly string[] };
export type DocumentoDoCabecalho = { link: string; nomeDoArquivo: string };

/**
 * O que a Meta respondeu, no formato do worker:
 * - aceita: a Meta aceitou (o id da mensagem; o wa_id ou o user_id que ela devolveu);
 * - recusada: a Meta disse que não manda (nada saiu; não adianta tentar igual);
 * - nada_saiu: não chegou à Meta, ou ela pediu para tentar depois (volta para a fila);
 * - sem_resposta: pode ter saído (nunca reenviar às cegas).
 * pararRodada: o token ou a conta não servem; refazerModelos: o modelo mudou na Meta (ler a lista de novo).
 */
export type ResultadoDaMeta =
  | { tipo: "aceita"; id: string; waId: string | null; usuario: string | null }
  | { tipo: "recusada"; motivo: string; codigo: number | null; refazerModelos: boolean; pararRodada: boolean }
  | { tipo: "nada_saiu"; motivo: string; codigo: number | null; pararRodada: boolean }
  | { tipo: "sem_resposta"; motivo: string };

const TENTAR_DEPOIS = new Map<number, string>([
  [4, "A Meta pediu para esperar (limite de chamadas do app)"],
  [80007, "A Meta pediu para esperar (limite da conta do WhatsApp)"],
  [130429, "A Meta pediu para esperar (limite de envio do número)"],
  [131056, "A Meta pediu para esperar (muitas mensagens para o mesmo cliente)"],
  [131000, "A Meta não conseguiu mandar agora (erro desconhecido)"],
  [131016, "A Meta está fora do ar agora"],
  [131057, "A conta do WhatsApp está em manutenção na Meta"],
]);
const TOKEN = new Map<number, string>([
  [0, "A chave do WhatsApp não foi aceita pela Meta (token)"],
  [190, "A chave do WhatsApp venceu ou foi trocada (token)"],
]);
const MODELO = new Map<number, string>([
  [132000, "O número de campos não bate com o modelo aprovado na Meta"],
  [132001, "O modelo não existe na Meta neste idioma (ou não foi aprovado)"],
  [132012, "O formato dos campos não bate com o modelo aprovado na Meta"],
  [132015, "O modelo está pausado na Meta"],
  [132016, "O modelo foi desativado na Meta"],
]);
const CONTA = new Map<number, string>([
  [368, "A conta está bloqueada temporariamente pela Meta (política)"],
  [131031, "A conta do WhatsApp está bloqueada na Meta"],
]);
const RECUSA = new Map<number, string>([
  [131047, "A janela de 24 horas fechou: só um modelo aprovado pode ir agora"],
  [131026, "A Meta não consegue entregar a este número"],
  [131050, "O cliente pediu para não receber mais mensagens desta empresa"],
]);

/** O motivo em português de um código da Meta (para o aviso de situação "failed" e para os envios). */
export function motivoDoCodigo(codigo: number | null): string {
  if (codigo === null) return "A Meta recusou a mensagem";
  return TENTAR_DEPOIS.get(codigo) ?? TOKEN.get(codigo) ?? MODELO.get(codigo) ?? CONTA.get(codigo) ?? RECUSA.get(codigo)
    ?? `A Meta recusou a mensagem (código ${codigo})`;
}

const objeto = (v: unknown): Record<string, unknown> | null => (v && typeof v === "object" && !Array.isArray(v) ? v as Record<string, unknown> : null);
const ID_DA_META = /^[!-~]{1,200}$/;
const WA_ID = /^[0-9]{8,15}$/;
const USUARIO = /^[!-~]{3,100}$/;

/** O código do erro da Meta ({"error": {"code": n}}), ou nulo. */
export function codigoDoErro(corpo: unknown): number | null {
  const codigo = objeto(objeto(corpo)?.error)?.code;
  return typeof codigo === "number" && Number.isSafeInteger(codigo) ? codigo : null;
}

/** A resposta do envio no formato do worker (ver ResultadoDaMeta). */
export function resultadoDoEnvio(r: RespostaHttp): ResultadoDaMeta {
  if (r.tipo === "falha") {
    return r.enviada ? { tipo: "sem_resposta", motivo: "Sem resposta da Meta depois do envio: conferir antes de mandar de novo" }
      : { tipo: "nada_saiu", motivo: "Sem conexão com a Meta: nada saiu", codigo: null, pararRodada: false };
  }
  if (r.status >= 200 && r.status < 300) {
    const c = objeto(r.corpo);
    const mensagem = objeto(Array.isArray(c?.messages) ? c.messages[0] : null);
    const contato = objeto(Array.isArray(c?.contacts) ? c.contacts[0] : null);
    if (typeof mensagem?.id !== "string" || !ID_DA_META.test(mensagem.id)) {
      return { tipo: "sem_resposta", motivo: "A Meta respondeu sem o id da mensagem: conferir antes de mandar de novo" };
    }
    return {
      tipo: "aceita", id: mensagem.id,
      waId: typeof contato?.wa_id === "string" && WA_ID.test(contato.wa_id) ? contato.wa_id : null,
      usuario: typeof contato?.user_id === "string" && USUARIO.test(contato.user_id) ? contato.user_id : null,
    };
  }
  const codigo = codigoDoErro(r.corpo);
  if (codigo !== null && TENTAR_DEPOIS.has(codigo)) return { tipo: "nada_saiu", motivo: motivoDoCodigo(codigo), codigo, pararRodada: false };
  if (codigo !== null && TOKEN.has(codigo)) return { tipo: "nada_saiu", motivo: motivoDoCodigo(codigo), codigo, pararRodada: true };
  if (codigo !== null && (MODELO.has(codigo) || CONTA.has(codigo) || RECUSA.has(codigo))) {
    return { tipo: "recusada", motivo: motivoDoCodigo(codigo), codigo, refazerModelos: MODELO.has(codigo), pararRodada: CONTA.has(codigo) };
  }
  // 5xx sem um código conhecido: a Meta recebeu o pedido e não disse o que fez. Pode ter saído.
  if (r.status >= 500) return { tipo: "sem_resposta", motivo: `A Meta respondeu com erro ${r.status}: conferir antes de mandar de novo` };
  if (r.status === 429) return { tipo: "nada_saiu", motivo: "A Meta pediu para esperar", codigo, pararRodada: false };
  return { tipo: "recusada", motivo: motivoDoCodigo(codigo), codigo, refazerModelos: false, pararRodada: false };
}

/** O destinatário no corpo do envio: "to" com o número; sem número, "recipient" com o BSUID. */
function destinatario(d: Destino): Record<string, string> | null {
  if (d.waId && WA_ID.test(d.waId)) return { to: d.waId };
  if (d.usuario && USUARIO.test(d.usuario)) return { recipient: d.usuario };
  return null;
}

/** O corpo do envio de texto (dentro da janela de 24 horas); sem a prévia do link. */
export function corpoDoTexto(d: Destino, texto: string): Record<string, unknown> | null {
  const para = destinatario(d);
  if (!para || !texto.trim() || texto.length > 4096) return null;
  return { messaging_product: "whatsapp", recipient_type: "individual", ...para, type: "text", text: { preview_url: false, body: texto } };
}

/** O corpo do envio de modelo: os campos do corpo na ordem do modelo (por posição ou por nome) e, se houver, o documento no cabeçalho. */
export function corpoDoModelo(d: Destino, modelo: ModeloParaEnviar, valores: readonly string[], documento?: DocumentoDoCabecalho): Record<string, unknown> | null {
  const para = destinatario(d);
  if (!para || valores.length !== modelo.parametros.length || valores.some((v) => !v.trim())) return null;
  const componentes: Record<string, unknown>[] = [];
  if (documento) {
    componentes.push({ type: "header", parameters: [{ type: "document", document: { link: documento.link, filename: documento.nomeDoArquivo } }] });
  }
  if (valores.length > 0) {
    componentes.push({
      type: "body",
      parameters: valores.map((texto, i) => (modelo.formato === "NAMED" ? { type: "text", parameter_name: modelo.parametros[i], text: texto } : { type: "text", text: texto })),
    });
  }
  return {
    messaging_product: "whatsapp", recipient_type: "individual", ...para, type: "template",
    template: { name: modelo.nome, language: { code: modelo.idioma }, ...(componentes.length ? { components: componentes } : {}) },
  };
}

// --- Os modelos da conta -----------------------------------------------------------------------------------------------
/** O modelo lido da Meta no formato do banco (public.whatsapp_worker_modelos). */
export type ModeloDaMeta = {
  nome: string; idioma: string; id: string; categoria: string; situacao: string; formato: "POSITIONAL" | "NAMED"; corpo: string | null;
  parametros: string[]; cabecalho: "nenhum" | "texto" | "documento" | "imagem" | "video" | "outro"; extras_com_variavel: boolean;
};

const VARIAVEL = /\{\{\s*([A-Za-z0-9_]{1,60})\s*\}\}/g;
const temVariavel = (texto: unknown) => typeof texto === "string" && /\{\{\s*[A-Za-z0-9_]{1,60}\s*\}\}/.test(texto);
const CABECALHOS: Record<string, ModeloDaMeta["cabecalho"]> = { TEXT: "texto", DOCUMENT: "documento", IMAGE: "imagem", VIDEO: "video" };

/**
 * Um modelo da lista da Meta no formato do banco, ou nulo quando não dá para guardar (nome, idioma, id, categoria ou
 * situação fora do formato; mais de 20 campos). Os campos do corpo, na ordem em que aparecem; extras_com_variavel: o
 * cabeçalho de texto, os botões ou outro componente pedem um valor que o sistema não preenche.
 */
export function modeloDaMeta(bruto: unknown): ModeloDaMeta | null {
  const m = objeto(bruto);
  if (!m) return null;
  const { name: nome, language: idioma, id, category: categoria, status: situacao } = m;
  if (typeof nome !== "string" || nome.length > 512 || !/^[a-z0-9_]+$/.test(nome)) return null;
  if (typeof idioma !== "string" || !/^[a-z]{2,3}(_[A-Za-z]{2,4})?$/.test(idioma)) return null;
  if (typeof id !== "string" || !/^[0-9]{1,30}$/.test(id)) return null;
  if (typeof categoria !== "string" || !/^[A-Z_]{3,30}$/.test(categoria) || typeof situacao !== "string" || !/^[A-Z_]{3,30}$/.test(situacao)) return null;
  const componentes = Array.isArray(m.components) ? m.components.map(objeto).filter((c): c is Record<string, unknown> => c !== null) : [];
  const corpo = componentes.find((c) => c.type === "BODY");
  const texto = typeof corpo?.text === "string" ? corpo.text : null;
  const parametros: string[] = [];
  for (const [, nomeDoCampo] of (texto ?? "").matchAll(VARIAVEL)) if (nomeDoCampo && !parametros.includes(nomeDoCampo)) parametros.push(nomeDoCampo);
  if (parametros.length > 20) return null;
  const topo = componentes.find((c) => c.type === "HEADER");
  const cabecalho: ModeloDaMeta["cabecalho"] = !topo ? "nenhum" : (typeof topo.format === "string" && CABECALHOS[topo.format]) || "outro";
  const extras = componentes.some((c) => {
    if (c.type === "BODY" || c.type === "FOOTER") return false;
    if (c.type === "HEADER") return topo?.format === "TEXT" && temVariavel(c.text);
    if (c.type === "BUTTONS") {
      return (Array.isArray(c.buttons) ? c.buttons : []).some((b) => {
        const botao = objeto(b);
        return temVariavel(botao?.url) || botao?.type === "COPY_CODE" || botao?.type === "OTP" || botao?.type === "FLOW";
      });
    }
    return true; // carrossel, oferta por tempo limitado e outros: pedem valores que o sistema não manda
  });
  return {
    nome, idioma, id, categoria, situacao, formato: m.parameter_format === "NAMED" ? "NAMED" : "POSITIONAL",
    corpo: texto === null ? null : texto.slice(0, 1024), parametros, cabecalho, extras_com_variavel: extras,
  };
}

export type ListaDeModelos =
  | { tipo: "lista"; modelos: ModeloDaMeta[]; ignorados: number }
  | { tipo: "falha"; motivo: string; pararRodada: boolean };

const CAMPOS_DOS_MODELOS = "name,language,status,category,components,parameter_format,id";
const POR_PAGINA = 100;
const PAGINAS = 5; // até 500 modelos (o banco aceita 500 de uma vez)

export type ConfiguracaoDoCliente = { contaId: string; numeroId: string; token: string };

/** O cliente da Meta: o envio pelo número da chave e a lista dos modelos da conta. Nada aqui decide se pode mandar. */
export function clienteDaMeta(transporte: Transporte, cfg: ConfiguracaoDoCliente) {
  const enviar = async (corpo: Record<string, unknown> | null): Promise<ResultadoDaMeta> => {
    if (!corpo) return { tipo: "recusada", motivo: "Mensagem sem destinatário ou sem conteúdo: nada foi enviado", codigo: null, refazerModelos: false, pararRodada: false };
    return resultadoDoEnvio(await transporte({ metodo: "POST", caminho: `/${cfg.numeroId}/messages`, corpo, token: cfg.token }));
  };
  return {
    enviarTexto: (d: Destino, texto: string) => enviar(corpoDoTexto(d, texto)),
    enviarModelo: (d: Destino, modelo: ModeloParaEnviar, valores: readonly string[], documento?: DocumentoDoCabecalho) =>
      enviar(corpoDoModelo(d, modelo, valores, documento)),
    async listarModelos(): Promise<ListaDeModelos> {
      const modelos: ModeloDaMeta[] = [];
      let ignorados = 0;
      let depois: string | null = null;
      for (let pagina = 0; pagina < PAGINAS; pagina++) {
        const consulta = new URLSearchParams({ fields: CAMPOS_DOS_MODELOS, limit: String(POR_PAGINA), ...(depois ? { after: depois } : {}) });
        const r = await transporte({ metodo: "GET", caminho: `/${cfg.contaId}/message_templates?${consulta.toString()}`, token: cfg.token });
        if (r.tipo === "falha") return { tipo: "falha", motivo: "Sem conexão com a Meta para ler os modelos", pararRodada: false };
        if (r.status < 200 || r.status >= 300) {
          const codigo = codigoDoErro(r.corpo);
          return { tipo: "falha", motivo: motivoDoCodigo(codigo), pararRodada: codigo !== null && (TOKEN.has(codigo) || CONTA.has(codigo)) };
        }
        const c = objeto(r.corpo);
        if (!Array.isArray(c?.data)) return { tipo: "falha", motivo: "A lista dos modelos veio fora do formato", pararRodada: false };
        for (const bruto of c.data) {
          const modelo = modeloDaMeta(bruto);
          if (modelo) modelos.push(modelo);
          else ignorados += 1;
        }
        const cursor = objeto(objeto(c.paging)?.cursors)?.after;
        if (typeof objeto(c.paging)?.next !== "string" || typeof cursor !== "string" || !cursor) return { tipo: "lista", modelos, ignorados };
        depois = cursor;
      }
      // A lista incompleta não vai para o banco: o que faltasse nela deixaria de servir ("NAO_LISTADO").
      return { tipo: "falha", motivo: `A conta tem mais de ${PAGINAS * POR_PAGINA} modelos: a lista não foi gravada`, pararRodada: false };
    },
  };
}
export type ClienteDaMeta = ReturnType<typeof clienteDaMeta>;
