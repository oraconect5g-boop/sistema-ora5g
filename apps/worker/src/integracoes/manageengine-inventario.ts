// MDM-F2 Android (PLAN-07/J11/J15): inventário corporativo, somente consulta.
// https://www.manageengine.com/mobile-device-management/help/api/cloud/get-device-list.html
// https://www.manageengine.com/mobile-device-management/api/devices/
// https://www.manageengine.com/ca/mobile-device-management/api/pagination/
// https://download.manageengine.com/mobile-device-management/api/oauth/
// Não é um executor. Não ligar sem conta exclusivamente corporativa, escopo READ,
// verificação de privacidade e associação patrimonial autorizada. Nunca usar para locados/clientes.
const ORIGEM = "https://mdm.manageengine.com";
const LISTA = "/api/v1/mdm/devices";
const TAMANHO = 50, MAX_ATIVOS = 500, MAX_PAGINAS = 20, MAX_BYTES = 1_000_000;
const MAX_PROFUNDIDADE = 64, MAX_NOS = 50_000;
const PRAZO_MS = 10_000, PRAZO_LOTE_MS = 60_000;
const FILTROS = { platform: "2", owned_by: "1", device_type: "1", exclude_removed: "true", summary: "true", limit: String(TAMANHO) };
const CAMPOS_DECIMAIS = new Set(["device_id", "owned_by", "platform_type_id", "total_record_count"]);
export type ConfigInventarioManageEngine = {
  habilitado?: boolean;
  contaExclusivamenteCorporativaConfirmada?: boolean;
  escopoInventarioReadConfirmado?: boolean;
  privacidadeDaRespostaConfirmada?: boolean;
  // Caller futuro autorizado: somente dispositivos corporativos vinculados ao patrimônio Ora.
  referenciasCorporativasPermitidas?: readonly string[];
  // Nunca obter aqui, exibir, persistir ou logar.
  tokenDeAcesso?: string;
};
type AndroidInventario = {
  /** Sensível: uso exclusivamente privado, sem persistência ou exibição. */
  referenciaPrivada: string;
  modelo: string | null;
  plataforma: "android";
  versaoOs: string | null;
  /** Listagem do provedor, não comprova titularidade, controle ou estado online. */
  inscricaoReportada: true;
};
type Codigo = "configuracao" | "nao_autorizado" | "limite" | "nao_encontrado" | "indisponivel" | "redirecionamento" | "resposta_invalida" | "inventario_incompleto" | "prazo_excedido";
export type ResultadoInventarioManageEngine =
  | { estado: "desligado" }
  | { estado: "falha"; codigo: Codigo }
  | { estado: "ok"; ativos: AndroidInventario[] };
class Falha extends Error {
  readonly codigo: Codigo;
  constructor(codigo: Codigo) { super(codigo); this.codigo = codigo; }
}
const falhar = (codigo: Codigo): never => { throw new Falha(codigo); };
const objeto = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const decimal = (v: unknown): v is string => typeof v === "string" && /^(0|[1-9][0-9]{0,31})$/.test(v);
const idValido = (v: unknown): v is string => decimal(v) && v !== "0";
const cursorValido = (v: unknown): v is string => typeof v === "string" && /^[!-~]{1,2048}$/.test(v);
const textoOpcional = (v: unknown, formato: RegExp): string | null => {
  if (v === undefined || v === null) return null;
  if (typeof v !== "string" || !formato.test(v)) return falhar("resposta_invalida");
  return v;
};
// JSON.parse nativo valida toda a gramática. O source ES2025 conserva o lexema numérico
// original, inclusive acima de 2^53. Nunca derivar IDs da representação Number.
// A contagem lexical de ':' fora de strings e das chaves próprias parseadas detecta
// chaves repetidas (inclusive com escapes Unicode) sem reimplementar a gramática JSON.
function jsonSemAmbiguidade(raw: string): unknown {
  let separadores = 0, profundidade = 0, emString = false, escapado = false;
  for (const c of raw) {
    if (emString) {
      if (escapado) escapado = false;
      else if (c === "\\") escapado = true;
      else if (c === '"') emString = false;
    } else if (c === '"') emString = true;
    else if (c === ":" && ++separadores > MAX_NOS) return falhar("resposta_invalida");
    else if (c === "{" || c === "[") {
      if (++profundidade > MAX_PROFUNDIDADE) return falhar("resposta_invalida");
    } else if (c === "}" || c === "]") profundidade--;
  }
  const parse = JSON.parse as (texto: string, reviver: (chave: string, valor: unknown, contexto?: { source?: unknown }) => unknown) => unknown;
  const valor = parse(raw, (chave, v, contexto) => {
    if (CAMPOS_DECIMAIS.has(chave) && typeof v === "number") {
      if (!decimal(contexto?.source)) return falhar("resposta_invalida");
      return contexto.source;
    }
    return v;
  });
  let chaves = 0, nos = 0;
  const pilha = [valor];
  while (pilha.length) {
    const atual = pilha.pop();
    if (++nos > MAX_NOS) return falhar("resposta_invalida");
    if (atual === null || typeof atual !== "object") continue;
    if (!Array.isArray(atual)) chaves += Object.keys(atual).length;
    for (const filho of Object.values(atual)) pilha.push(filho);
  }
  if (separadores !== chaves) return falhar("resposta_invalida");
  return valor;
}
type Pagina = { tipo: "offset"; valor: number } | { tipo: "cursor"; valor: string };
function urlLista(pagina: Pagina): URL {
  const url = new URL(LISTA, ORIGEM);
  for (const [k, v] of Object.entries(FILTROS)) url.searchParams.set(k, v);
  if (pagina.tipo === "offset") url.searchParams.set("offset", String(pagina.valor));
  else url.searchParams.set("skip-token", pagina.valor);
  return url;
}
function proximaPagina(v: unknown, atual: Pagina, quantidade: number, modo: Pagina["tipo"] | undefined): Pagina | null {
  if (v === undefined || v === null) return null;
  if (typeof v !== "string" || v.length > 8192 || /[\u0000-\u0020\u007f]/.test(v)) return falhar("resposta_invalida");
  let u: URL;
  try { u = new URL(v, ORIGEM); } catch { return falhar("resposta_invalida"); }
  if (u.origin !== ORIGEM || u.pathname !== LISTA || u.username || u.password || u.hash)
    return falhar("resposta_invalida");
  const fixos = new URLSearchParams(FILTROS);
  for (const k of u.searchParams.keys()) {
    if (u.searchParams.getAll(k).length !== 1) return falhar("resposta_invalida");
    if (k !== "offset" && k !== "skip-token" && (!fixos.has(k) || u.searchParams.get(k) !== fixos.get(k)))
      return falhar("resposta_invalida");
  }
  const offset = u.searchParams.get("offset"), cursor = u.searchParams.get("skip-token");
  if ((offset === null) === (cursor === null)) return falhar("resposta_invalida");
  if (offset !== null) {
    if (modo === "cursor" || atual.tipo !== "offset" || !decimal(offset)) return falhar("resposta_invalida");
    const n = Number(offset);
    if (!Number.isSafeInteger(n) || n !== atual.valor + quantidade || n > MAX_ATIVOS)
      return falhar("inventario_incompleto");
    return { tipo: "offset", valor: n };
  }
  if (modo === "offset" || !cursorValido(cursor)) return falhar("resposta_invalida");
  return { tipo: "cursor", valor: cursor };
}
function comPrazo<T>(operacao: Promise<T>, sinal: AbortSignal): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const abortar = () => reject(new Falha("prazo_excedido"));
    sinal.addEventListener("abort", abortar, { once: true });
    operacao.then(
      (valor) => { sinal.removeEventListener("abort", abortar); resolve(valor); },
      (erro: unknown) => { sinal.removeEventListener("abort", abortar); reject(erro); },
    );
    if (sinal.aborted) abortar();
  });
}
async function lerJson(resposta: Response, sinal: AbortSignal): Promise<unknown> {
  if (resposta.headers.get("content-type")?.split(";")[0]?.trim().toLowerCase() !== "application/json" || !resposta.body)
    return falhar("resposta_invalida");
  const leitor = resposta.body.getReader(), decoder = new TextDecoder("utf-8", { fatal: true });
  let texto = "", tamanho = 0;
  const cancelar = () => { void leitor.cancel().catch(() => undefined); };
  sinal.addEventListener("abort", cancelar, { once: true });
  try {
    for (;;) {
      const r = await comPrazo(leitor.read(), sinal);
      if (sinal.aborted) return falhar("prazo_excedido");
      if (r.done) break;
      tamanho += r.value.byteLength;
      if (tamanho > MAX_BYTES) return falhar("resposta_invalida");
      texto += decoder.decode(r.value, { stream: true });
    }
    return jsonSemAmbiguidade(texto + decoder.decode());
  } catch (erro) {
    cancelar();
    if (sinal.aborted || (erro instanceof Falha && erro.codigo === "prazo_excedido")) return falhar("prazo_excedido");
    return falhar("resposta_invalida");
  } finally {
    sinal.removeEventListener("abort", cancelar);
    leitor.releaseLock();
  }
}
async function getLista(pagina: Pagina, token: string, buscar: typeof fetch, limite: number): Promise<unknown> {
  const url = urlLista(pagina);
  const restante = limite - performance.now();
  if (restante <= 0) return falhar("prazo_excedido");
  const controlador = new AbortController();
  const timer = setTimeout(() => controlador.abort(), Math.min(PRAZO_MS, restante));
  const sinal = controlador.signal;
  try {
    const resposta = await comPrazo(buscar(url, { method: "GET", redirect: "manual", cache: "no-store",
      headers: { Accept: "application/json", Authorization: "Zoho-oauthtoken " + token }, signal: sinal }), sinal);
    if (sinal.aborted) return falhar("prazo_excedido");
    if (resposta.redirected || (resposta.status >= 300 && resposta.status < 400)) return falhar("redirecionamento");
    if (resposta.status === 401 || resposta.status === 403) return falhar("nao_autorizado");
    if (resposta.status === 429) return falhar("limite");
    if (resposta.status === 404) return falhar("nao_encontrado");
    if (resposta.status !== 200) return falhar("indisponivel");
    return await lerJson(resposta, sinal);
  } catch (erro) {
    if (sinal.aborted) return falhar("prazo_excedido");
    throw erro;
  } finally {
    clearTimeout(timer);
    controlador.abort();
  }
}
/** Nenhuma chamada automática; o caller futuro precisa confirmar a conta e cada vínculo. */
export async function consultarInventarioManageEngine(config: ConfigInventarioManageEngine = {}, buscar: typeof fetch = fetch): Promise<ResultadoInventarioManageEngine> {
  if (config.habilitado !== true || config.contaExclusivamenteCorporativaConfirmada !== true ||
      config.escopoInventarioReadConfirmado !== true || config.privacidadeDaRespostaConfirmada !== true)
    return { estado: "desligado" };
  const token = config.tokenDeAcesso, refs = config.referenciasCorporativasPermitidas;
  if (typeof token !== "string" || !/^[!-~]{1,8192}$/.test(token) || !Array.isArray(refs) ||
      refs.length > MAX_ATIVOS || Array.from(refs).some(r => !idValido(r)) || new Set(refs).size !== refs.length)
    return { estado: "falha", codigo: "configuracao" };
  const autorizados = new Set(refs);
  try {
    const limite = performance.now() + PRAZO_LOTE_MS;
    const ativos: AndroidInventario[] = [], vistos = new Set<string>(), cursores = new Set<string>();
    let pagina: Pagina = { tipo: "offset", valor: 0 }, modo: Pagina["tipo"] | undefined, total: number | undefined;
    for (let i = 0; ; i++) {
      if (i >= MAX_PAGINAS) return falhar("inventario_incompleto");
      const r = await getLista(pagina, token, buscar, limite);
      if (!objeto(r) || !Array.isArray(r.devices) || r.devices.length > TAMANHO)
        return falhar("resposta_invalida");
      // Exemplos oficiais omitem metadata: sem total filtrado não há prova de completude.
      if (!objeto(r.metadata) || r.metadata.total_record_count === undefined) return falhar("inventario_incompleto");
      if (!decimal(r.metadata.total_record_count)) return falhar("resposta_invalida");
      const t = Number(r.metadata.total_record_count);
      if (!Number.isSafeInteger(t) || t > MAX_ATIVOS || (total !== undefined && total !== t))
        return falhar("inventario_incompleto");
      total = t;
      for (const item of r.devices as unknown[]) {
        // Documentos anteriores usam números/bool, atuais texto; reviver preserva números canônicos.
        // is_removed está deprecated: falta de substituto comprovado => falhar, não presumir ativo.
        if (!objeto(item) || !idValido(item.device_id) || item.owned_by !== "1" ||
            item.platform_type !== "android" || item.platform_type_id !== "2" ||
            (item.is_removed !== false && item.is_removed !== "false")) return falhar("resposta_invalida");
        if (!autorizados.has(item.device_id)) return falhar("nao_autorizado");
        if (vistos.has(item.device_id)) return falhar("inventario_incompleto");
        vistos.add(item.device_id);
        // Não retornar nome do dispositivo, usuário, IMEI, serial, UDID, localização ou apps.
        ativos.push({ referenciaPrivada: item.device_id, modelo: textoOpcional(item.model, /^[A-Za-z0-9][A-Za-z0-9 ._+()-]{0,127}$/),
          plataforma: "android", versaoOs: textoOpcional(item.os_version, /^[0-9]{1,3}(?:\.[0-9]{1,3}){0,4}$/), inscricaoReportada: true });
      }
      if (ativos.length > total) return falhar("inventario_incompleto");
      if (r.paging !== undefined && r.paging !== null && !objeto(r.paging)) return falhar("resposta_invalida");
      const proxima = proximaPagina(objeto(r.paging) ? r.paging.next : undefined, pagina, r.devices.length, modo);
      if (!proxima) {
        if (ativos.length !== total || vistos.size !== autorizados.size) return falhar("inventario_incompleto");
        break;
      }
      if (r.devices.length === 0 || ativos.length >= total) return falhar("inventario_incompleto");
      if (proxima.tipo === "cursor") {
        if (cursores.has(proxima.valor)) return falhar("inventario_incompleto");
        cursores.add(proxima.valor);
      }
      modo = proxima.tipo;
      pagina = proxima;
    }
    if (performance.now() >= limite) return falhar("prazo_excedido");
    return { estado: "ok", ativos };
  } catch (erro) {
    // Nenhum erro bruto, corpo, token, identificação ou cursor em log/relatório.
    return { estado: "falha", codigo: erro instanceof Falha ? erro.codigo : "indisponivel" };
  }
}
