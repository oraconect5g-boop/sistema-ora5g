import { describe, expect, it, vi } from "vitest";
import { createHash } from "node:crypto";
import { contabilizarReconsulta, leitorRestritoRecargas, conferirLoteRecargas, ehConsultaExataDaRecarga, modoConnect, reservarReconsultaRestrita, reconsultarRecargasReservadas, requisitosReconsultaRecargas } from "./modo.ts";
import type { OperacaoParaConsultar, PedidoNogle } from "@ora5g/dominio/nogle";
import { ClienteNogle } from "./cliente-nogle.ts";
import type { Transporte, RespostaHttp } from "./transporte.ts";
import type { Cofre } from "../integracoes/cofre.ts";
import type { BancoConnect, Nogle } from "./processar.ts";

describe("opções do processador da Nogle", () => {
  it("somente a rotina sem parâmetros faz envio normal", () => {
    expect(modoConnect([])).toBe("normal");
    for (const chave of ["--listas", "--estoque", "--transferencias", "--consultas", "--acoes", "--somente-reconsulta", "--conciliar"]) {
      expect(modoConnect([chave])).toBe(chave);
      expect(modoConnect([chave, "--somente-reconsulta"])).toBeNull();
    }
  });
  it("recusa opções erradas e datas inválidas sem cair no envio", () => {
    for (const args of [["--somente-reconsultar"], ["--de", "2026-12-15"], ["--conciliar", "--ate"], ["--conciliar", "--de", "2026-02-30"], ["--conciliar", "--de", "2026-01-01", "--de", "2026-01-02"]]) {
      expect(modoConnect(args)).toBeNull();
    }
    expect(modoConnect(["--conciliar", "--de", "2026-12-01", "--ate", "2026-12-15"])).toBe("--conciliar");
  });
});

it("reconsulta limitada exige quantidade e a mesma lista de recargas",()=>{
  const modo="--reconsultar-recargas";
  const lote=createHash("sha256").update("a,b").digest("hex");
  expect(modoConnect([modo,"2",lote])).toBe(modo);
  for(const args of [[],["1"],["0",lote],["51",lote],["2","x"],["2",lote,"--acoes"]]){
    expect(modoConnect([modo,...args])).toBeNull();
  }
  expect(conferirLoteRecargas(["b","a"],2,lote)).toBe(true);
  expect(conferirLoteRecargas(["a","b"],1,lote)).toBe(false);
  expect(conferirLoteRecargas(["a","a"],2,lote)).toBe(false);
  expect(conferirLoteRecargas(["a","c"],2,lote)).toBe(false);
});

describe("reconsulta restrita das recargas por UUID", () => {
  const lotes = Array.from({ length: 9 }, (_, i): OperacaoParaConsultar => ({
    operacao_id: `10000000-0000-4000-8000-${String(i + 1).padStart(12, "0")}`,
    tipo: "recarga", situacao: "aguardando_operadora", iccid: null, linha: null,
    linha_doadora: null, id_externo: null, data_cadastro_externa: null, metodo_pagamento: null,
    uuid_externo: `abcdefab-0000-4000-8000-${String(i + 1).padStart(12, "0")}`,
  }));
  const hash = createHash("sha256").update(lotes.map(op => op.operacao_id).sort().join(",")).digest("hex");
  function falsos() {
    const chamar = vi.fn<Nogle["chamar"]>(async pedido => ({
      tipo: "resposta", status: 200, corpo: { status: true, uuid: pedido.corpo.uuid, data_pagamento: "2026-12-27 12:00:00" },
    }));
    const registrarConsulta = vi.fn<BancoConnect["registrarConsulta"]>(async () => "confirmada");
    const reivindicarEnvios = vi.fn(async () => { throw new Error("envio não permitido"); });
    const registrarEnvio = vi.fn(async () => { throw new Error("envio não permitido"); });
    const operacoesAConsultar = vi.fn(async () => { throw new Error("nova reserva não permitida"); });
    // As outras funções não são necessárias ao modo restrito e não são chamadas.
    const banco = { registrarConsulta, reivindicarEnvios, registrarEnvio, operacoesAConsultar, registrarMaterialEsim: vi.fn() } as unknown as BancoConnect;
    return { banco, chamar, registrarConsulta, reivindicarEnvios, registrarEnvio, operacoesAConsultar };
  }
  it("recusa qualquer configuração incompleta antes de reservar", () => {
    expect(requisitosReconsultaRecargas(["recarga"], "documentado", "habilitada")).toEqual([]);
    expect(requisitosReconsultaRecargas(["ativacao"], "documentado", "habilitada")).toContain("recarga não habilitada");
    expect(requisitosReconsultaRecargas(["recarga"], "", "habilitada")).toContain("GET com corpo não habilitado");
    for (const flag of ["", "desligada", "HABILITADA", "true"]) {
      expect(requisitosReconsultaRecargas(["recarga"], "documentado", flag)).toContain("consulta de pagamento não habilitada");
    }
  });
  it("admite somente GET de pagamento, tipo ATIVREC e UUID exato; não admite histórico nem POST", () => {
    const uuid = lotes[0]!.uuid_externo!;
    const pedido: PedidoNogle = { metodo: "GET", caminho: "/consultaPagamento", corpo: { tipo: "ATIVREC", uuid } };
    expect(ehConsultaExataDaRecarga(pedido, uuid)).toBe(true);
    for (const outro of [
      { ...pedido, metodo: "POST" as const }, { ...pedido, caminho: "/linhas/historico" },
      { ...pedido, corpo: { tipo: "OUTRO", uuid } }, { ...pedido, corpo: { tipo: "ATIVREC", uuid: lotes[1]!.uuid_externo } },
      { ...pedido, corpo: { tipo: "ATIVREC", uuid, outro: true } }, null,
    ]) expect(ehConsultaExataDaRecarga(outro, uuid)).toBe(false);
  });
  it("consulta nove UUIDs distintos uma vez, somente GET, sem reservar de novo ou enviar recarga", async () => {
    const s = falsos();
    const resumo = await reconsultarRecargasReservadas(s.banco, { chamar: s.chamar }, lotes, 9, hash);
    expect(resumo).toMatchObject({ reservadas: 9, examinadas: 9, confirmadas: 9, bloqueadas: 0, falhas: 0, sem_prova:0, nao_examinadas:0 });
    expect(s.chamar.mock.calls.map(([p]) => p)).toEqual(lotes.map(op => ({
      metodo: "GET", caminho: "/consultaPagamento", corpo: { tipo: "ATIVREC", uuid: op.uuid_externo },
    })));
    expect(s.registrarConsulta).toHaveBeenCalledTimes(9);
    expect(s.reivindicarEnvios).not.toHaveBeenCalled();
    expect(s.registrarEnvio).not.toHaveBeenCalled();
    expect(s.operacoesAConsultar).not.toHaveBeenCalled();
  });
  it.each([
    {tipo:"resposta",status:401,corpo:{}}, {tipo:"resposta",status:403,corpo:{}},
    {tipo:"resposta",status:429,corpo:{}}, {tipo:"falha",enviada:true,motivo:"tempo esgotado"},
    {tipo:"falha",enviada:false,motivo:"sem conexão"},
    {tipo:"resposta",status:200,corpo:{status:false,mensagem:"MARCADOR_PRIVADO_FICTICIO"}},
    {tipo:"resposta",status:200,corpo:{status:true}},
  ] as RespostaHttp[])("para na primeira prova ausente via ClienteNogle real: %j",async resposta=>{
    const s=falsos();
    const http=vi.fn<Transporte>(async pedido=>pedido.caminho==="/auth/token"
      ? {tipo:"resposta",status:200,corpo:{retorno:true,mensagem:"",token:"ficticio"}} : resposta);
    const medicao=contabilizarReconsulta(http);
    const cliente=new ClienteNogle({tipo:"marca",chaveAcesso:"ficticia"},medicao.chamar,{getComCorpo:true,renovarEm401:false});
    const resumo=await reconsultarRecargasReservadas(s.banco,cliente,lotes,9,hash);
    expect(resumo).toMatchObject({reservadas:9,examinadas:1,confirmadas:0,sem_prova:1,nao_examinadas:8});
    expect(http.mock.calls.map(([p])=>[p.metodo,p.caminho])).toEqual([["POST","/auth/token"],["GET","/consultaPagamento"]]);
    expect(medicao.contadores).toEqual({
      get_com_resposta: resposta.tipo==="resposta"?1:0,
      get_possivelmente_enviado: resposta.tipo==="falha"&&resposta.enviada?1:0,
      get_sem_conexao: resposta.tipo==="falha"&&!resposta.enviada?1:0,
    });
    expect(s.registrarConsulta).toHaveBeenCalledTimes(1);
    expect(s.registrarConsulta.mock.calls[0]?.[1].mensagem).toBe("Reconsulta restrita sem confirmação suficiente. Confira antes de prosseguir.");
    expect(JSON.stringify(s.registrarConsulta.mock.calls)).not.toContain("MARCADOR_PRIVADO_FICTICIO");
    expect(JSON.stringify(resumo)).not.toContain("MARCADOR_PRIVADO_FICTICIO");
    expect(s.reivindicarEnvios).not.toHaveBeenCalled();
  });
  it("sem acesso no login: não confunde exame com transmissão GET",async()=>{
    const s=falsos();
    const http=vi.fn<Transporte>(async()=>({tipo:"resposta",status:401,corpo:{}}));
    const medicao=contabilizarReconsulta(http);
    const cliente=new ClienteNogle({tipo:"marca",chaveAcesso:"ficticia"},medicao.chamar,{getComCorpo:true,renovarEm401:false});
    expect(await reconsultarRecargasReservadas(s.banco,cliente,lotes,9,hash)).toMatchObject({examinadas:1,confirmadas:0,nao_examinadas:8});
    expect(http.mock.calls.map(([p])=>p.caminho)).toEqual(["/auth/token"]);
    expect(medicao.contadores).toEqual({get_com_resposta:0,get_possivelmente_enviado:0,get_sem_conexao:0});
  });
  it("exige credencial marca proveniente do cofre e recusa fallback",()=>{
    const ler=(nome:string)=>nome==="NOGLE_AUTH_KEY_TYPE"?"marca":"ficticia";
    const cofre:Cofre={situacao:"lido",ler,doCofre:new Set(["NOGLE_AUTH_KEY_TYPE","NOGLE_ACCESS_KEY"])};
    expect(leitorRestritoRecargas(cofre)).toBe(ler);
    for(const outro of [
      {...cofre,situacao:"sem_migration" as const},{...cofre,situacao:"sem_organizacao" as const},
      {...cofre,doCofre:new Set(["NOGLE_AUTH_KEY_TYPE"])},{...cofre,doCofre:new Set(["NOGLE_ACCESS_KEY"])},
      {...cofre,ler:(nome:string)=>nome==="NOGLE_AUTH_KEY_TYPE"?"pdv":"ficticia"},
      {...cofre,ler:(nome:string)=>nome==="NOGLE_AUTH_KEY_TYPE"?"marca":""},
    ])expect(()=>leitorRestritoRecargas(outro)).toThrow("cofre");
  });
  it("recusa o lote inteiro antes de qualquer chamada se qualquer UUID, ID, estado ou tipo divergir", async () => {
    const ruins: Partial<OperacaoParaConsultar>[] = [
      { uuid_externo: null }, { uuid_externo: "" }, { uuid_externo: "invalido" },
      { uuid_externo: lotes[0]!.uuid_externo!.toUpperCase() },
      { operacao_id: lotes[0]!.operacao_id }, { operacao_id: "10000000-0000-4000-8000-000000000010" },
      { situacao: "resultado_desconhecido" }, { tipo: "ativacao" },
    ];
    for (const ruim of ruins) {
      const s = falsos();
      const invalido = [...lotes.slice(0, 8), { ...lotes[8]!, ...ruim }];
      await expect(reconsultarRecargasReservadas(s.banco, { chamar: s.chamar }, invalido, 9, hash)).rejects.toThrow();
      expect(s.chamar).not.toHaveBeenCalled();
      expect(s.registrarConsulta).not.toHaveBeenCalled();
      expect(s.reivindicarEnvios).not.toHaveBeenCalled();
    }
  });
});

it("a prévia valida estado, organização, prazo e pares antes de chamar a reserva; retorna só os pares exatos",async()=>{
  const org="11111111-0000-4000-8000-000000000001";
  const previa=[1,2].map(i=>({id:`10000000-0000-4000-8000-00000000000${i}`,uuid_externo:`abcdefab-0000-4000-8000-00000000000${i}`,
    organizacao_id:org,tipo:"recarga",situacao:"aguardando_operadora",proxima_consulta_em:"2026-12-01T12:00:00Z"}));
  const hash=createHash("sha256").update(previa.map(op=>op.id).join(",")).digest("hex");
  const agora=Date.parse("2026-12-02T12:00:00Z");
  const reserva=vi.fn(async (ids:string[],uuids:string[])=>ids.map((id,i)=>({operacao_id:id,uuid_externo:uuids[i]!})));
  for(const ruim of [{situacao:"resultado_desconhecido"},{tipo:"ativacao"},{organizacao_id:"outra"},{uuid_externo:null},
      {uuid_externo:previa[0]!.uuid_externo.toUpperCase()},{uuid_externo:"invalido"},{proxima_consulta_em:"2026-12-03T12:00:00Z"},
      {proxima_consulta_em:null},{proxima_consulta_em:"invalido"}]){
    await expect(reservarReconsultaRestrita([previa[0]!,{...previa[1]!,...ruim}],org,2,hash,reserva,agora)).rejects.toThrow("Prévia");
  }
  expect(reserva).not.toHaveBeenCalled();
  const operacoes=await reservarReconsultaRestrita(previa,org,2,hash,reserva,agora);
  expect(reserva).toHaveBeenCalledExactlyOnceWith(previa.map(op=>op.id),previa.map(op=>op.uuid_externo));
  expect(operacoes).toEqual(previa.map(op=>({operacao_id:op.id,uuid_externo:op.uuid_externo,tipo:"recarga",situacao:"aguardando_operadora",
    iccid:null,linha:null,linha_doadora:null,id_externo:null,data_cadastro_externa:null,metodo_pagamento:null})));
  await expect(reservarReconsultaRestrita(previa,org,2,hash,async()=>[
    {operacao_id:previa[0]!.id,uuid_externo:previa[1]!.uuid_externo},
    {operacao_id:previa[1]!.id,uuid_externo:previa[0]!.uuid_externo}],agora)).rejects.toThrow("Reserva inconsistente");
});
