import { describe, expect, it, vi } from "vitest";
import { consultarInventarioManageEngine, type ConfigInventarioManageEngine } from "./manageengine-inventario.ts";

const BASE = "https://mdm.manageengine.com", PATH = "/api/v1/mdm/devices";
const ID1 = "9007199254741000", ID2 = "9007199254741001";
const CONFIG: ConfigInventarioManageEngine = { habilitado: true, contaExclusivamenteCorporativaConfirmada: true,
  escopoInventarioReadConfirmado: true, privacidadeDaRespostaConfirmada: true,
  referenciasCorporativasPermitidas: [ID1, ID2], tokenDeAcesso: "token-ficticio-somente-testes" };
const item = (id: string, extra: Record<string, unknown> = {}) => ({ device_id: id, owned_by: "1", platform_type: "android",
  platform_type_id: "2", is_removed: "false", model: "SM-G935F", os_version: "8.0.0", ...extra });
const lista = (ids: string[], total: number | string = ids.length, next?: string) => ({
  devices: ids.map(id => item(id)), metadata: { total_record_count: total }, ...(next === undefined ? {} : { paging: { next } }),
});
const resposta = (dados: unknown, status = 200) => new Response(JSON.stringify(dados), { status, headers: { "content-type": "application/json" } });
const bruto = (dados: string) => new Response(dados, { headers: { "content-type": "application/json" } });
function fake(...respostas: Response[]) {
  const f = vi.fn<typeof fetch>();
  respostas.forEach(r => f.mockResolvedValueOnce(r));
  return f;
}
const esperado = (id: string) => ({ referenciaPrivada: id, modelo: "SM-G935F", plataforma: "android", versaoOs: "8.0.0", inscricaoReportada: true });

describe("ManageEngine F2 Android: inventário corporativo privado GET-only", () => {
  it("desligado por padrão e sem cada confirmação, token e allowlist válidos", async () => {
    const f = fake();
    for (const c of [{}, { ...CONFIG, habilitado: false }, { ...CONFIG, contaExclusivamenteCorporativaConfirmada: false },
      { ...CONFIG, escopoInventarioReadConfirmado: false }, { ...CONFIG, privacidadeDaRespostaConfirmada: false }])
      expect(await consultarInventarioManageEngine(c, f)).toEqual({ estado: "desligado" });
    for (const c of [{ ...CONFIG, tokenDeAcesso: "" }, { ...CONFIG, tokenDeAcesso: "a\r\nb" }, { ...CONFIG, referenciasCorporativasPermitidas: undefined },
      { ...CONFIG, referenciasCorporativasPermitidas: ["01"] }, { ...CONFIG, referenciasCorporativasPermitidas: [ID1, ID1] }])
      expect(await consultarInventarioManageEngine(c, f)).toEqual({ estado: "falha", codigo: "configuracao" });
    expect(f).not.toHaveBeenCalled();
  });
  it("IDs numéricos adjacentes além de 2^53 não colapsam; somente campos autorizados sobrevivem", async () => {
    const info = { device_name: "NOME-PRIVADO", user: { user_email: "privado@example.invalid" },
      serial_number: "SERIAL-PRIVADO", imei: "IMEI-PRIVADO", udid: "UDID-PRIVADO", location: { lat: 10 }, apps: ["APP-PRIVADO"] };
    const raw = JSON.stringify({ devices: [item(ID1, { ...info, owned_by: 1, platform_type_id: 2, is_removed: false }),
      item(ID2, info)], metadata: { total_record_count: 2 } })
      .replace('"device_id":"' + ID1 + '"', '"device_id":' + ID1).replace('"device_id":"' + ID2 + '"', '"device_id":' + ID2);
    expect(Number(ID1)).toBe(Number(ID2)); // Prova que Number seria incorreto.
    const f = fake(bruto(raw));
    expect(await consultarInventarioManageEngine(CONFIG, f)).toEqual({ estado: "ok", ativos: [esperado(ID1), esperado(ID2)] });
    const [u, init] = f.mock.calls[0]!;
    const url = new URL(String(u));
    expect(url.origin).toBe(BASE);
    expect(url.pathname).toBe(PATH);
    expect(Object.fromEntries(url.searchParams)).toEqual({ platform: "2", owned_by: "1", device_type: "1",
      exclude_removed: "true", summary: "true", limit: "50", offset: "0" });
    expect(init).toMatchObject({ method: "GET", redirect: "manual", cache: "no-store",
      headers: { Accept: "application/json", Authorization: "Zoho-oauthtoken token-ficticio-somente-testes" } });
    expect(init?.body).toBeUndefined();
    expect(f).toHaveBeenCalledTimes(1);
  });
  it("aceita IDs textuais, envelope vazio comprovado e campos opcionais ausentes", async () => {
    const f = fake(resposta(lista([],"0")));
    expect(await consultarInventarioManageEngine({ ...CONFIG, referenciasCorporativasPermitidas: [] }, f)).toEqual({ estado: "ok", ativos: [] });
    const g = fake(resposta({ devices: [item(ID1, { model: undefined, os_version: undefined })], metadata: { total_record_count: "1" } }));
    expect(await consultarInventarioManageEngine({ ...CONFIG, referenciasCorporativasPermitidas: [ID1] }, g)).toEqual({ estado: "ok", ativos: [{ ...esperado(ID1), modelo: null, versaoOs: null }] });
  });
  it("chave escapada uma vez e texto com : e escapes não causam falso positivo", async () => {
    const r = JSON.stringify({ devices: [item(ID1, { user: { user_name: 'texto:"aspa"\\e dois:pontos', nested: [{ x: 1 }] } })],
      metadata: { total_record_count: 1 } }).replace('"device_id"', '"devic\\u0065_id"');
    expect(await consultarInventarioManageEngine({ ...CONFIG, referenciasCorporativasPermitidas: [ID1] }, fake(bruto(r)))).toEqual({ estado: "ok", ativos: [esperado(ID1)] });
  });
  it.each([
    '"device_id":1e1', '"device_id":-1', '"device_id":0', '"device_id":1.0', '"device_id":9007199254741000.1',
    '"device_id":"01"', '"device_id":"1e1"', '"device_id":"../x"', '"device_id":"123456789012345678901234567890123"',
    '"device_id":"' + ID1 + '","device_id":"' + ID2 + '"',
    '"device_id":"' + ID1 + '","devic\\u0065_id":"' + ID2 + '"',
    '"device_id":"' + ID1 + '","user":{"x":1,"x":2}',
    '"device_id":"' + ID1 + '","user":{"x":{"a":1},"x":{}}',
  ])("nega ID/JSON ambíguo sem reproduzir dados (%#)", async (fragmento) => {
    const raw = '{"devices":[{' + fragmento + ',"owned_by":"1","platform_type":"android","platform_type_id":"2","is_removed":false}],"metadata":{"total_record_count":1}}';
    expect(await consultarInventarioManageEngine(CONFIG, fake(bruto(raw)))).toEqual({ estado: "falha", codigo: "resposta_invalida" });
  });
  it("nega duplicata de envelopes e metadados, inclusive se objeto anterior desaparece", async () => {
    for (const raw of ['{"devices":[],"devices":[],"metadata":{"total_record_count":0}}',
      '{"devices":[],"metadata":{"total_record_count":1,"total_record_count":0}}',
      '{"devices":[],"metadata":{"x":{"a":1},"total_record_count":0},"metadata":{"total_record_count":0}}'])
      expect(await consultarInventarioManageEngine(CONFIG, fake(bruto(raw)))).toEqual({ estado: "falha", codigo: "resposta_invalida" });
  });
  it.each([
    { owned_by: "2" }, { owned_by: undefined }, { owned_by: "01" }, { owned_by: true },
    { platform_type: "ios" }, { platform_type: undefined }, { platform_type_id: "1" }, { platform_type_id: undefined },
    { is_removed: true }, { is_removed: "true" }, { is_removed: undefined }, { is_removed: 0 },
    { model: "nome@dominio.invalid" }, { os_version: "Android: nome" },
  ])("nega propriedade/plataforma/remoção ou campo de projeção inválido (%#)", async (extra) => {
    const f = fake(resposta({ devices: [item(ID1, extra)], metadata: { total_record_count: 1 } }));
    expect(await consultarInventarioManageEngine(CONFIG, f)).toEqual({ estado: "falha", codigo: "resposta_invalida" });
    expect(f).toHaveBeenCalledTimes(1);
  });
  it("nega flag numérica arredondada para valor permitido", async () => {
    const raw = JSON.stringify(lista([ID1])).replace('"owned_by":"1"', '"owned_by":1.00000000000000001');
    expect(await consultarInventarioManageEngine(CONFIG, fake(bruto(raw)))).toEqual({ estado: "falha", codigo: "resposta_invalida" });
  });
  it("registro não vinculado ao patrimônio bloqueia lote inclusive depois de item válido", async () => {
    const f = fake(resposta(lista([ID1, ID2])));
    expect(await consultarInventarioManageEngine({ ...CONFIG, referenciasCorporativasPermitidas: [ID1] }, f)).toEqual({ estado: "falha", codigo: "nao_autorizado" });
  });
  it("paginação via offset ou skip-token: reconstrói filtros e só segue lista", async () => {
    for (const next of [BASE + PATH + "?offset=1&limit=50", PATH + "?skip-token=abc%3D%3D"]) {
      const f = fake(resposta(lista([ID1], 2, next)), resposta(lista([ID2], "2")));
      expect(await consultarInventarioManageEngine(CONFIG, f)).toEqual({ estado: "ok", ativos: [esperado(ID1), esperado(ID2)] });
      const q = new URL(String(f.mock.calls[1]?.[0]));
      expect(q.origin).toBe(BASE);
      expect(q.pathname).toBe(PATH);
      expect(q.searchParams.get("owned_by")).toBe("1");
      expect(q.searchParams.get("platform")).toBe("2");
      expect(q.searchParams.get("exclude_removed")).toBe("true");
      expect(q.searchParams.get("device_type")).toBe("1");
      expect(q.searchParams.get("summary")).toBe("true");
      expect(q.searchParams.get(next.includes("offset") ? "offset" : "skip-token")).toBe(next.includes("offset") ? "1" : "abc==");
      expect(f.mock.calls[1]?.[1]?.method).toBe("GET");
      expect(f).toHaveBeenCalledTimes(2);
    }
  });
  it.each([
    "https://malicioso.invalid/api/v1/mdm/devices?offset=1",
    "https://mdm.manageengine.com.evil.invalid/api/v1/mdm/devices?offset=1",
    "https://usuario@mdm.manageengine.com/api/v1/mdm/devices?offset=1",
    BASE + PATH + "/123/locations?offset=1",
    BASE + PATH + "?offset=1&owned_by=2",
    BASE + PATH + "?offset=1&platform=1",
    BASE + PATH + "?offset=1&include_all=true",
    BASE + PATH + "?offset=1&customer_ids=X",
    BASE + PATH + "?offset=1&skip-token=x",
    BASE + PATH + "?offset=1&offset=2",
    BASE + PATH + "?offset=1&delta-token=x",
    BASE + PATH + "?offset=1#x",
    BASE + PATH + "?limit=50",
    BASE + PATH + "?offset=1&limit=500",
  ])("nega next não autorizado (%#)", async (next) => {
    const f = fake(resposta(lista([ID1], 2, next)));
    expect(await consultarInventarioManageEngine(CONFIG, f)).toEqual({ estado: "falha", codigo: "resposta_invalida" });
    expect(f).toHaveBeenCalledTimes(1);
  });
  it("não comprova truncamento, duplicação, mudança do total nem página vazia intermediária", async () => {
    for (const paginas of [
      [lista([ID1], 2)], [lista([ID1], 2, PATH + "?offset=2")], [lista([ID1], 2, PATH + "?offset=0")],
      [lista([ID1], 2, PATH + "?offset=1"), lista([ID2], 3)],
      [lista([ID1], 2, PATH + "?offset=1"), lista([ID1], 2)],
      [lista([ID1], 3, PATH + "?skip-token=x"), lista([ID2], 3, PATH + "?skip-token=x")],
      [lista([], 1, PATH + "?skip-token=x")], [lista([ID1], 1, PATH + "?offset=1")], [lista([], 501)],
    ]) expect(await consultarInventarioManageEngine(CONFIG, fake(...paginas.map(d => resposta(d))))).toEqual({ estado: "falha", codigo: "inventario_incompleto" });
    const dup = JSON.stringify(lista([ID1, ID1])).replace('"device_id":"' + ID1 + '"', '"device_id":' + ID1);
    expect(await consultarInventarioManageEngine(CONFIG, fake(bruto(dup)))).toEqual({ estado: "falha", codigo: "inventario_incompleto" });
  });
  it("total ausente não comprova vazio; total fracionário/ambíguo e excessivo não são aceitos", async () => {
    for (const raw of ['{"devices":[]}', '{"devices":[],"metadata":{}}'])
      expect(await consultarInventarioManageEngine(CONFIG, fake(bruto(raw)))).toEqual({ estado: "falha", codigo: "inventario_incompleto" });
    for (const total of ["1e0", "0.0", "0.0000000000000000000000000000001", "-1"])
      expect(await consultarInventarioManageEngine(CONFIG, fake(bruto('{"devices":[],"metadata":{"total_record_count":' + total + '}}')))).toEqual({ estado: "falha", codigo: "resposta_invalida" });
  });
  it("máximo de 20 páginas não retorna lote parcial; não troca mecanismo de paginação", async () => {
    const ids = Array.from({ length: 22 }, (_, n) => String(n + 1));
    const f = fake(...ids.slice(0, 20).map((id, i) => resposta(lista([id], 22, PATH + "?skip-token=x" + i))));
    expect(await consultarInventarioManageEngine({ ...CONFIG, referenciasCorporativasPermitidas: ids }, f)).toEqual({ estado: "falha", codigo: "inventario_incompleto" });
    expect(f).toHaveBeenCalledTimes(20);
    const g = fake(resposta(lista([ID1], 3, PATH + "?skip-token=x")), resposta(lista([ID2], 3, PATH + "?offset=2")));
    expect(await consultarInventarioManageEngine(CONFIG, g)).toEqual({ estado: "falha", codigo: "resposta_invalida" });
  });
  it.each([[401,"nao_autorizado"],[403,"nao_autorizado"],[404,"nao_encontrado"],[429,"limite"],[500,"indisponivel"]] as const)
    ("erro %s após primeira página nega parcial, sem corpo bruto nem retry", async (status,codigo) => {
      const f = fake(resposta(lista([ID1],2,PATH+"?offset=1")),resposta({ erro: "token-ficticio-e-ID-nao-devem-sair" },status));
      expect(await consultarInventarioManageEngine(CONFIG,f)).toEqual({estado:"falha",codigo});
      expect(f).toHaveBeenCalledTimes(2);
    });
  it("redirect HTTP não segue, rede falha sem retornar erro bruto", async () => {
    const f = fake(new Response(null,{status:302,headers:{location:"https://malicioso.invalid/"}}));
    expect(await consultarInventarioManageEngine(CONFIG,f)).toEqual({estado:"falha",codigo:"redirecionamento"});
    expect(f).toHaveBeenCalledTimes(1);
    const g = vi.fn<typeof fetch>().mockRejectedValue(new Error("token-ficticio ID"));
    expect(await consultarInventarioManageEngine(CONFIG,g)).toEqual({estado:"falha",codigo:"indisponivel"});
  });
  it("recusa UTF8 inválido, tipo, JSON truncado, corpo grande, profundidade ou nós",async()=>{
    const casos = [new Response("{}",{headers:{"content-type":"text/plain"}}),
      new Response(new Uint8Array([0xff]),{headers:{"content-type":"application/json"}}),
      bruto('{"devices":['), bruto("x".repeat(1_000_001)), bruto("[".repeat(65)+"0"+"]".repeat(65)),
      bruto(JSON.stringify({devices:[],metadata:{total_record_count:0},x:Array(50_001).fill(0)}))];
    for(const r of casos)expect(await consultarInventarioManageEngine(CONFIG,fake(r))).toEqual({estado:"falha",codigo:"resposta_invalida"});
  });
  it("GET sem headers tem 10s, aborta sem retry",async()=>{
    vi.useFakeTimers();
    try{
      const f=vi.fn<typeof fetch>().mockImplementation(()=>new Promise<Response>(()=>{}));
      const resultado=consultarInventarioManageEngine(CONFIG,f);
      await vi.advanceTimersByTimeAsync(10_000);
      expect(await resultado).toEqual({estado:"falha",codigo:"prazo_excedido"});
      expect(f.mock.calls[0]?.[1]?.signal?.aborted).toBe(true);
      expect(f).toHaveBeenCalledTimes(1);
    }finally{vi.useRealTimers();}
  });
  it("corpo pendente após página válida é cancelado e nega todo o lote",async()=>{
    vi.useFakeTimers();
    try{
      const cancelar=vi.fn();
      const corpo=new ReadableStream<Uint8Array>({
        start(c){c.enqueue(new TextEncoder().encode('{"devices":'));},cancel:cancelar,
      });
      const f=fake(resposta(lista([ID1],2,PATH+"?offset=1")),new Response(corpo,{headers:{"content-type":"application/json"}}));
      const resultado=consultarInventarioManageEngine(CONFIG,f);
      await vi.advanceTimersByTimeAsync(10_000);
      expect(await resultado).toEqual({estado:"falha",codigo:"prazo_excedido"});
      expect(cancelar).toHaveBeenCalledTimes(1);
      expect(f.mock.calls[1]?.[1]?.signal?.aborted).toBe(true);
      expect(f).toHaveBeenCalledTimes(2);
    }finally{vi.useRealTimers();}
  });
  it("lote inteiro tem 60s ainda que cada GET leve 9s",async()=>{
    vi.useFakeTimers();
    try{
      const ids=Array.from({length:8},(_,i)=>String(i+1));
      let chamado=0;
      const f=vi.fn<typeof fetch>().mockImplementation(()=>new Promise<Response>(resolve=>{
        const i=chamado++;
        setTimeout(()=>resolve(resposta(lista([ids[i]!],8,PATH+"?offset="+(i+1)))),9_000);
      }));
      const resultado=consultarInventarioManageEngine({...CONFIG,referenciasCorporativasPermitidas:ids},f);
      await vi.advanceTimersByTimeAsync(60_000);
      expect(await resultado).toEqual({estado:"falha",codigo:"prazo_excedido"});
      expect(f).toHaveBeenCalledTimes(7);
      expect(f.mock.calls[6]?.[1]?.signal?.aborted).toBe(true);
      await vi.advanceTimersByTimeAsync(10_000);
      expect(f).toHaveBeenCalledTimes(7);
    }finally{vi.useRealTimers();}
  });
});
