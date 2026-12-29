// MDM-F2 (PLAN-07/J11/J15): somente inventário de iPhones corporativos já inscritos
// no serviço de gestão integrado do Apple Business. Não é um executor, nem está ligado ao cofre/filas.
// Documentação: https://developer.apple.com/documentation/applebusinessapi/get-apple-mdm-enrolled-devices
// https://developer.apple.com/documentation/applebusinessapi/get-the-details-for-apple-mdm-enrolled-device
// A habilitação exige confirmação independente do escopo corporativo e dos privilégios da conta API;
// um token válido não comprova autorização. Não usar em locações/financiamento ou contas mistas.
const ORIGEM = "https://api-business.apple.com";
const LISTA = "/v1/mdmDevices";
const TAMANHO = 100;
const MAX_ATIVOS = 500;
const MAX_PAGINAS = 20;
const MAX_BYTES = 1_000_000;
const PRAZO_MS = 10_000;
const FAMILIA = "PRODUCT_FAMILY_IPHONE";
const CAMPOS_LISTA = "productFamily,model";
const CAMPOS_DETALHE = "deviceModel,osVersion,platform,lastCheckInDateTime,isSupervised";

export type ConfigInventarioApple = {
  habilitado?: boolean;
  contaExclusivamenteCorporativaConfirmada?: boolean;
  privilegioDeConsultaConfirmado?: boolean;
  // Apenas no worker autorizado, nunca em browser, log, fixture real ou relatório.
  tokenDeAcesso?: string;
};
export type IphoneInventarioApple = {
  /** Identificador externo sensível (pode coincidir com serial); interno ao worker, nunca exibir ou registrar. */
  referenciaPrivada: string;
  modelo: string | null;
  plataforma: "ios";
  versaoOs: string | null;
  supervisionado: boolean | null;
  ultimoContato: string | null;
  /** Listagem do serviço integrado, não prova vínculo patrimonial Ora nem contato recente. */
  inscricaoReportada: true;
};
type Codigo = "configuracao" | "nao_autorizado" | "limite" | "nao_encontrado" | "indisponivel" | "redirecionamento" | "resposta_invalida" | "inventario_incompleto";
export type ResultadoInventarioApple =
  | { estado: "desligado" }
  | { estado: "falha"; codigo: Codigo }
  | { estado: "ok"; ativos: IphoneInventarioApple[] };
class Falha extends Error {
  readonly codigo: Codigo;
  constructor(codigo: Codigo) { super(codigo); this.codigo = codigo; }
}
const falhar = (codigo: Codigo): never => { throw new Falha(codigo); };
const objeto = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const idValido = (v: unknown): v is string => typeof v === "string" && /^[A-Za-z0-9_-]{1,128}$/.test(v);
const cursorValido = (v: unknown): v is string => typeof v === "string" && v.length >= 1 && v.length <= 2048 && /^[!-~]+$/.test(v);
const textoOpcional = (v: unknown): string | null => {
  if (v === undefined || v === null) return null;
  if (typeof v !== "string" || v.length < 1 || v.length > 128 || /[\u0000-\u001f\u007f]/.test(v)) return falhar("resposta_invalida");
  return v;
};
function contato(v: unknown): string | null {
  if (v === undefined || v === null) return null;
  if (typeof v !== "string" || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,9})?(?:Z|[+-]\d{2}:\d{2})$/.test(v) || !Number.isFinite(Date.parse(v)))
    return falhar("resposta_invalida");
  return new Date(v).toISOString();
}
function urlLista(cursor?: string): URL {
  const url = new URL(LISTA, ORIGEM);
  url.searchParams.set("filter[productFamily]", FAMILIA);
  url.searchParams.set("fields[mdmDevices]", CAMPOS_LISTA);
  url.searchParams.set("limit", String(TAMANHO));
  if (cursor !== undefined) url.searchParams.set("cursor", cursor);
  return url;
}
function urlDetalhe(id: string): URL {
  if (!idValido(id)) return falhar("resposta_invalida");
  const url = new URL(`${LISTA}/${id}/details`, ORIGEM);
  url.searchParams.set("fields[mdmDeviceDetails]", CAMPOS_DETALHE);
  return url;
}
// Nunca segue o link entregue pelo servidor. Confere a origem/caminho/query e extrai apenas o cursor.
function conferirLink(v: unknown, espera: URL, permitirCursor: boolean): URL {
  if (typeof v !== "string" || v.length > 8192) return falhar("resposta_invalida");
  let u: URL;
  try { u = new URL(v, ORIGEM); } catch { return falhar("resposta_invalida"); }
  if (u.origin !== ORIGEM || u.pathname !== espera.pathname || u.username || u.password || u.hash)
    return falhar("resposta_invalida");
  for (const k of u.searchParams.keys()) {
    if (u.searchParams.getAll(k).length !== 1) return falhar("resposta_invalida");
    if (k === "cursor" && permitirCursor) {
      if (!cursorValido(u.searchParams.get(k))) return falhar("resposta_invalida");
    } else if (!espera.searchParams.has(k) || u.searchParams.get(k) !== espera.searchParams.get(k)) {
      return falhar("resposta_invalida");
    }
  }
  return u;
}
async function lerJson(resposta: Response): Promise<unknown> {
  if (resposta.headers.get("content-type")?.split(";")[0]?.trim().toLowerCase() !== "application/json" || !resposta.body)
    return falhar("resposta_invalida");
  const leitor = resposta.body.getReader();
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let texto = "", tamanho = 0;
  try {
    for (;;) {
      const r = await leitor.read();
      if (r.done) break;
      tamanho += r.value.byteLength;
      if (tamanho > MAX_BYTES) { await leitor.cancel(); return falhar("resposta_invalida"); }
      texto += decoder.decode(r.value, { stream: true });
    }
    return JSON.parse(texto + decoder.decode()) as unknown;
  } catch {
    return falhar("resposta_invalida");
  } finally { leitor.releaseLock(); }
}
async function getApple(url: URL, token: string, buscar: typeof fetch): Promise<unknown> {
  if (url.origin !== ORIGEM || url.username || url.password || url.hash ||
      (url.pathname !== LISTA && !/^\/v1\/mdmDevices\/[A-Za-z0-9_-]{1,128}\/details$/.test(url.pathname)))
    return falhar("resposta_invalida");
  const resposta = await buscar(url, { method: "GET", redirect: "manual", cache: "no-store",
    headers: { Accept: "application/json", Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(PRAZO_MS) });
  if (resposta.redirected || (resposta.status >= 300 && resposta.status < 400)) return falhar("redirecionamento");
  if (resposta.status === 401 || resposta.status === 403) return falhar("nao_autorizado");
  if (resposta.status === 429) return falhar("limite");
  if (resposta.status === 404) return falhar("nao_encontrado");
  if (resposta.status !== 200) return falhar("indisponivel");
  return lerJson(resposta);
}
/** Não há leitura sem todas as confirmações; não há configuração, chamadas automáticas ou integração de escrita. */
export async function consultarInventarioApple(config: ConfigInventarioApple = {}, buscar: typeof fetch = fetch): Promise<ResultadoInventarioApple> {
  if (config.habilitado !== true || config.contaExclusivamenteCorporativaConfirmada !== true || config.privilegioDeConsultaConfirmado !== true)
    return { estado: "desligado" };
  const token = config.tokenDeAcesso;
  if (typeof token !== "string" || !/^[!-~]{1,8192}$/.test(token)) return { estado: "falha", codigo: "configuracao" };
  try {
    const listados = new Map<string, string | null>();
    const cursores = new Set<string>();
    let cursor: string | undefined, total: number | undefined;
    for (let pagina = 0; ; pagina++) {
      if (pagina >= MAX_PAGINAS) return falhar("inventario_incompleto");
      const url = urlLista(cursor);
      const r = await getApple(url, token, buscar);
      if (!objeto(r) || !Array.isArray(r.data) || r.data.length > TAMANHO || !objeto(r.links) || !objeto(r.meta) || !objeto(r.meta.paging))
        return falhar("resposta_invalida");
      conferirLink(r.links.self, url, false);
      const t = r.meta.paging.total;
      if (typeof t !== "number" || !Number.isSafeInteger(t) || t < 0) return falhar("resposta_invalida");
      if (t > MAX_ATIVOS || (total !== undefined && t !== total)) return falhar("inventario_incompleto");
      total = t;
      for (const item of r.data as unknown[]) {
        if (!objeto(item) || item.type !== "mdmDevices" || !idValido(item.id) || !objeto(item.attributes) || item.attributes.productFamily !== FAMILIA)
          return falhar("resposta_invalida");
        if (listados.has(item.id)) return falhar("inventario_incompleto");
        listados.set(item.id, textoOpcional(item.attributes.model));
      }
      if (listados.size > total) return falhar("inventario_incompleto");
      const deMeta = r.meta.paging.nextCursor;
      if (deMeta !== undefined && deMeta !== null && !cursorValido(deMeta)) return falhar("resposta_invalida");
      const deLink = r.links.next === undefined || r.links.next === null ? undefined :
        conferirLink(r.links.next, url, true).searchParams.get("cursor");
      if (deLink === null || (deMeta && deLink && deMeta !== deLink)) return falhar("resposta_invalida");
      const proximo = deMeta ?? deLink;
      if (!proximo) {
        if (listados.size !== total) return falhar("inventario_incompleto");
        break;
      }
      if (!cursorValido(proximo) || cursores.has(proximo) || r.data.length === 0 || listados.size >= total)
        return falhar("inventario_incompleto");
      cursores.add(proximo);
      cursor = proximo;
    }
    const ativos: IphoneInventarioApple[] = [];
    for (const [id, modelo] of listados) {
      const url = urlDetalhe(id);
      const r = await getApple(url, token, buscar);
      if (!objeto(r) || !objeto(r.data) || !objeto(r.links) || r.data.type !== "mdmDeviceDetails" ||
          r.data.id !== id || !objeto(r.data.attributes) || r.data.attributes.platform !== "PLATFORM_IOS")
        return falhar("resposta_invalida");
      conferirLink(r.links.self, url, false);
      const a = r.data.attributes;
      if (a.isSupervised !== undefined && a.isSupervised !== null && typeof a.isSupervised !== "boolean")
        return falhar("resposta_invalida");
      ativos.push({ referenciaPrivada: id, modelo: textoOpcional(a.deviceModel) ?? modelo, plataforma: "ios",
        versaoOs: textoOpcional(a.osVersion), supervisionado: typeof a.isSupervised === "boolean" ? a.isSupervised : null,
        ultimoContato: contato(a.lastCheckInDateTime), inscricaoReportada: true });
    }
    return { estado: "ok", ativos };
  } catch (erro) {
    // Nenhum erro bruto, corpo, token, URL/cursor ou ID de aparelho sai para log ou mensagem.
    return { estado: "falha", codigo: erro instanceof Falha ? erro.codigo : "indisponivel" };
  }
}
