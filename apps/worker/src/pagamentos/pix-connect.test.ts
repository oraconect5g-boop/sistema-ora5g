import { createHash, randomUUID } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { comoUsuario, criarBanco, type Sessao } from "@ora5g/banco/src/banco-de-teste.ts";
import { ids, montarCenario } from "@ora5g/banco/src/cenario.ts";
import { montarCatalogo } from "@ora5g/banco/src/cenario-catalogo.ts";
import { bancoPixMensalConnect } from "../supabase.ts";
import { ClienteAsaas } from "./asaas.ts";
import type { Transporte } from "../connect/transporte.ts";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { iniciarPixMensal, conferirPixMensal, rodadaPixMensalConnect, cancelarPixMensalConnect, processarAvisoPixConnect, rodadaCompletaPixConnect, recuperarPixMensalConnect, orcamentoPixConnect, type AdesaoConnect } from "./pix-connect";
const adesao: AdesaoConnect = {id:"01234567-89ab-4def-8123-456789abcdef",unidade:"loja-a",clienteLocal:"cli-a",cliente:"cus_42",conta:"conta_1",ambiente:"sandbox",inicio:"2026-12-29",centavos:5490};
const autorizacao={tipo:"autorizacao" as const,id:"aut_1",estado:"ACTIVE" as const,codigo:null,assinatura:"sub_1",conciliacao:"tx_1"};
function cenario(){
 const banco={reservar:vi.fn(async()=>true),responder:vi.fn(async()=>true),registrar:vi.fn(async()=>true)};
 const asaas={contaDoPix:vi.fn(async()=>"conta_1"),documentoPix:vi.fn(async()=>"52998224725"),criarPixAutomatico:vi.fn(async()=>autorizacao),consultarPixAutomatico:vi.fn(async()=>autorizacao),pagamentoPixCarteira:vi.fn(async()=>({valor:5490,dia:"2026-12-29",cliente:"cus_42",situacao:"pago" as const,assinatura:null as string|null,transacao:"tx_p" as string|null})),conciliacaoPixInicial:vi.fn(async()=>"tx_1"),procurarAutorizacaoConnect:vi.fn(async()=>autorizacao),pedirCancelamentoPixAutomatico:vi.fn(async()=>autorizacao),instrucaoPix:vi.fn(async()=>({id:"inst_1",autorizacao:"aut_1",cobranca:"pay_1",cliente:"cus_42",data:"2026-12-29",estado:"DONE",retentativa:null,motivo:null}))};
 return {banco,asaas};
}
describe("adesão Connect mensal separada da carteira",()=>{
 it("rodada isolada não entra na fila com provider off ou produção",async()=>{const {banco,asaas}=cenario();const fila={...banco,proximo:vi.fn(async()=>adesao)};expect(await rodadaPixMensalConnect(fila,asaas,false,"sandbox")).toBe("desligado");expect(await rodadaPixMensalConnect(fila,asaas,true,"producao")).toBe("desligado");expect(fila.proximo).not.toHaveBeenCalled();expect(asaas.contaDoPix).not.toHaveBeenCalled();});
 it("cancelamento só terminal e por intenção explícita; não altera pagamento",async()=>{const {banco,asaas}=cenario();const api={...asaas,pedirCancelamentoPixAutomatico:vi.fn(async()=>autorizacao)};expect(await cancelarPixMensalConnect(banco,api,{...adesao,autorizacao:"aut_1",cancelamentoSolicitado:false},true,"sandbox")).toBe("desligado");expect(api.pedirCancelamentoPixAutomatico).not.toHaveBeenCalled();expect(await cancelarPixMensalConnect(banco,api,{...adesao,autorizacao:"aut_1",cancelamentoSolicitado:true},true,"sandbox")).toBe("conferir");expect(banco.registrar).not.toHaveBeenCalled();api.pedirCancelamentoPixAutomatico.mockResolvedValueOnce({...autorizacao,estado:"CANCELLED"} as never);expect(await cancelarPixMensalConnect(banco,api,{...adesao,autorizacao:"aut_1",cancelamentoSolicitado:true},true,"sandbox")).toBe("cancelado");expect(banco.registrar).toHaveBeenCalledWith(adesao.id,expect.objectContaining({estado:"CANCELLED"}),null);});
 it("A inconclusivo só GET; B novo tem um DELETE sem repetir",async()=>{
  const {banco,asaas}=cenario();const a={...adesao,autorizacao:"aut_1",cancelamentoSolicitado:true};
  const b={...adesao,id:"11234567-89ab-4def-8123-456789abcdef",autorizacao:"aut_2",cancelamentoSolicitado:true};
  expect(await cancelarPixMensalConnect(banco,asaas,{...a,jaEnviado:false},true,"sandbox")).toBe("conferir");
  asaas.pedirCancelamentoPixAutomatico.mockResolvedValueOnce({...autorizacao,id:"aut_2",estado:"CANCELLED"} as never);
  expect(await cancelarPixMensalConnect(banco,asaas,{...b,jaEnviado:false},true,"sandbox")).toBe("cancelado");
  expect(await cancelarPixMensalConnect(banco,asaas,{...a,jaEnviado:true},true,"sandbox")).toBe("conferir");
  expect(asaas.pedirCancelamentoPixAutomatico.mock.calls).toHaveLength(2);expect(asaas.pedirCancelamentoPixAutomatico).toHaveBeenNthCalledWith(1,"aut_1",expect.anything());expect(asaas.pedirCancelamentoPixAutomatico).toHaveBeenNthCalledWith(2,"aut_2",expect.anything());
  expect(asaas.consultarPixAutomatico).toHaveBeenCalledTimes(1);expect(banco.registrar).toHaveBeenCalledTimes(1);
  expect(banco.registrar).toHaveBeenCalledWith(b.id,expect.objectContaining({estado:"CANCELLED"}),null);expect(asaas.criarPixAutomatico).not.toHaveBeenCalled();
 });
 it("webhook de instrução DONE consulta pagamento; pendente não é pago e nenhum POST de ciclo",async()=>{const {banco,asaas}=cenario();const v={...adesao,autorizacao:"aut_1"};const fila={...banco,proximo:vi.fn(async()=>null),avisos:vi.fn(async()=>[]),candidatos:vi.fn(async()=>[v]),concluir:vi.fn(async()=>true),semId:vi.fn(async()=>[]),cancelamentos:vi.fn(async()=>[])};asaas.pagamentoPixCarteira.mockResolvedValueOnce({valor:5490,dia:"2026-12-29",cliente:"cus_42",situacao:"pendente",assinatura:null,transacao:"tx_p"} as never);expect(await processarAvisoPixConnect(fila,asaas,{id:"evt_inst",tentativa:1,evento:"PIX_AUTOMATIC_RECURRING_PAYMENT_INSTRUCTION_SCHEDULED",autorizacao:"aut_1",instrucao:"inst_1",pagamento:"pay_1",cliente:null},adesao.conta,"sandbox",true)).toBe("registrado");expect(banco.registrar).toHaveBeenCalledWith(adesao.id,expect.anything(),expect.objectContaining({situacao:"pendente"}));expect(asaas.criarPixAutomatico).not.toHaveBeenCalled();});
 it("conta desligada preserva fila; falta de cobertura impede novas solicitações",async()=>{const {banco,asaas}=cenario();const fila={...banco,proximo:vi.fn(async()=>adesao),avisos:vi.fn(async()=>[]),candidatos:vi.fn(async()=>[]),concluir:vi.fn(async()=>true),semId:vi.fn(async()=>[]),cancelamentos:vi.fn(async()=>[])};await rodadaCompletaPixConnect(fila,asaas,adesao.conta,"sandbox",false,true);expect(fila.avisos).not.toHaveBeenCalled();await rodadaCompletaPixConnect(fila,asaas,adesao.conta,"sandbox",true,false);expect(fila.avisos).toHaveBeenCalled();expect(fila.proximo).not.toHaveBeenCalled();expect(asaas.criarPixAutomatico).not.toHaveBeenCalled();});
 it("aviso de outra linha do mesmo cliente permanece até recuperar o ID; depois só um ciclo",async()=>{
  const {banco,asaas}=cenario();const a={...adesao,autorizacao:"aut_1",conciliacao:"tx_1"},b={...adesao,id:"11234567-89ab-4def-8123-456789abcdef",autorizacao:"aut_2",conciliacao:"tx_2"};
  const fila={...banco,proximo:vi.fn(async()=>null),avisos:vi.fn(async()=>[]),candidatos:vi.fn(async()=>[a]),concluir:vi.fn(async()=>true),semId:vi.fn(async()=>[]),cancelamentos:vi.fn(async()=>[])};
  const aviso={id:"evt_pay_b",tentativa:1,evento:"PAYMENT_RECEIVED",autorizacao:null,instrucao:null,pagamento:"pay_2",cliente:"cus_42"};
  asaas.conciliacaoPixInicial.mockResolvedValue("tx_2");
  expect(await processarAvisoPixConnect(fila,asaas,aviso,adesao.conta,"sandbox",true)).toBe("conferir");expect(fila.concluir).not.toHaveBeenCalled();expect(banco.registrar).not.toHaveBeenCalled();
  asaas.procurarAutorizacaoConnect.mockResolvedValue({...autorizacao,id:"aut_2",conciliacao:"tx_2"});
  expect(await recuperarPixMensalConnect(banco,asaas,b,true,"sandbox")).toBe("registrado");
  fila.candidatos.mockResolvedValue([a,b]);
  asaas.consultarPixAutomatico.mockResolvedValueOnce(autorizacao).mockResolvedValue({...autorizacao,id:"aut_2",conciliacao:"tx_2"});
  expect(await processarAvisoPixConnect(fila,asaas,{...aviso,tentativa:2},adesao.conta,"sandbox",true)).toBe("registrado");
  expect(banco.registrar).toHaveBeenCalledTimes(1);expect(banco.registrar).toHaveBeenCalledWith(b.id,expect.anything(),expect.objectContaining({id:"pay_2"}));expect(fila.concluir).toHaveBeenCalledWith(aviso.id,2,"registrado");expect(asaas.criarPixAutomatico).not.toHaveBeenCalled();
 });
 it("orçamento monotônico esgotado impede novos claims e POST mesmo após uma recuperação lenta",async()=>{
  const {banco,asaas}=cenario();let t=100;const prazo=orcamentoPixConnect(2000,()=>t);const fila={...banco,proximo:vi.fn(async()=>adesao),avisos:vi.fn(async()=>[]),candidatos:vi.fn(async()=>[]),concluir:vi.fn(async()=>true),semId:vi.fn(async()=>{t=2000;return [adesao];}),cancelamentos:vi.fn(async()=>[])};
  await rodadaCompletaPixConnect(fila,asaas,adesao.conta,"sandbox",true,true,prazo.temTempo);
  expect(fila.semId).toHaveBeenCalledTimes(1);expect(fila.avisos).not.toHaveBeenCalled();expect(fila.cancelamentos).not.toHaveBeenCalled();expect(fila.proximo).not.toHaveBeenCalled();expect(asaas.criarPixAutomatico).not.toHaveBeenCalled();
 });
 it("resultado sem ID só recupera por consulta, nunca uma nova criação",async()=>{const {banco,asaas}=cenario();expect(await recuperarPixMensalConnect(banco,asaas,adesao,true,"sandbox")).toBe("registrado");expect(asaas.procurarAutorizacaoConnect).toHaveBeenCalledTimes(1);expect(asaas.criarPixAutomatico).not.toHaveBeenCalled();});
 it("ligação terminal omitida usa só o vínculo anterior; divergência não grava",async()=>{const {banco,asaas}=cenario();const v={...adesao,autorizacao:"aut_1",assinatura:"sub_1",conciliacao:"tx_1"};asaas.consultarPixAutomatico.mockResolvedValueOnce({...autorizacao,estado:"CANCELLED",assinatura:null,conciliacao:undefined} as never);expect(await conferirPixMensal(banco,asaas,v,"pay_1",true,"sandbox")).toBe("registrado");asaas.consultarPixAutomatico.mockResolvedValueOnce({...autorizacao,conciliacao:"outra"});expect(await conferirPixMensal(banco,asaas,v,"pay_1",true,"sandbox")).toBe("conferir");expect(banco.registrar).toHaveBeenCalledTimes(1);});
 it("provider off não lê conta nem reserva nem envia",async()=>{const {banco,asaas}=cenario();expect(await iniciarPixMensal(banco,asaas,adesao,false,"sandbox")).toBe("desligado");expect(asaas.contaDoPix).not.toHaveBeenCalled();expect(banco.reservar).not.toHaveBeenCalled();});
 it("conta ou ambiente divergente não autoriza",async()=>{const {banco,asaas}=cenario();expect(await iniciarPixMensal(banco,asaas,adesao,true,"producao")).toBe("desligado");asaas.contaDoPix.mockResolvedValueOnce("outra");expect(await iniciarPixMensal(banco,asaas,adesao,true,"sandbox")).toBe("conferir");expect(banco.reservar).not.toHaveBeenCalled();expect(asaas.criarPixAutomatico).not.toHaveBeenCalled();});
 it("reserva única por cliente/loja/conta impede novo POST após resposta desconhecida",async()=>{const {banco,asaas}=cenario();banco.reservar.mockResolvedValueOnce(true).mockResolvedValueOnce(false);asaas.criarPixAutomatico.mockRejectedValueOnce(new Error("timeout"));expect(await iniciarPixMensal(banco,asaas,adesao,true,"sandbox")).toBe("conferir");expect(await iniciarPixMensal(banco,asaas,adesao,true,"sandbox")).toBe("conferir");expect(asaas.criarPixAutomatico).toHaveBeenCalledTimes(1);expect(banco.responder).toHaveBeenCalledWith(adesao,{tipo:"desconhecido"});});
 it("autorização ativa sem pagamento não vira confirmação financeira",async()=>{const {banco,asaas}=cenario();expect(await conferirPixMensal(banco,asaas,{...adesao,autorizacao:"aut_1"},null,true,"sandbox")).toBe("registrado");expect(banco.registrar).toHaveBeenCalledWith(adesao.id,autorizacao,null);expect(asaas.pagamentoPixCarteira).not.toHaveBeenCalled();});
 it("primeira cobrança paga e recusa conservam ambos os estados sem recarga",async()=>{const {banco,asaas}=cenario();asaas.consultarPixAutomatico.mockResolvedValueOnce({...autorizacao,estado:"REFUSED",assinatura:null} as never);expect(await conferirPixMensal(banco,asaas,{...adesao,autorizacao:"aut_1"},"pay_1",true,"sandbox")).toBe("registrado");expect(banco.registrar).toHaveBeenCalledWith(adesao.id,expect.objectContaining({estado:"REFUSED"}),expect.objectContaining({id:"pay_1",dia:adesao.inicio,situacao:"pago"}));});
 it("só registra ciclos com conta, cliente, valor, data e assinatura exatos",async()=>{const {banco,asaas}=cenario();asaas.pagamentoPixCarteira.mockResolvedValueOnce({valor:5490,dia:"2027-01-29",cliente:"cus_42",situacao:"pago",assinatura:"sub_1",transacao:null});expect(await conferirPixMensal(banco,asaas,{...adesao,autorizacao:"aut_1"},"pay_2",true,"sandbox")).toBe("registrado");asaas.pagamentoPixCarteira.mockResolvedValueOnce({valor:5490,dia:"2027-01-29",cliente:"cus_42",situacao:"pago",assinatura:"sub_outra",transacao:null});expect(await conferirPixMensal(banco,asaas,{...adesao,autorizacao:"aut_1"},"pay_3",true,"sandbox")).toBe("conferir");expect(banco.registrar).toHaveBeenCalledTimes(1);});
});

describe("cancelamento externo do pagador com instrução agendada e recebimento tardio",()=>{
 let db: Awaited<ReturnType<typeof criarBanco>>;
 // Aplicar todas as migrations e semear a fixture é bootstrap, não tempo do cenário de integração.
 // Mesmo limite de setup dos demais ponta-a-ponta; a asserção mantém o timeout padrão de 5s.
 beforeAll(async()=>{
  db=await criarBanco();
  await montarCenario(db);await montarCatalogo(db);
 },120_000);
 afterAll(async()=>{await db?.close();});
 it("webhook autenticado, GET de conta/autorização/instrução/pagamento e ciclo único independem da sessão do vendedor",async()=>{
   const clienteLocal=randomUUID(),conta="conta_ficticia",plano="99999",documento="52998224725";
   const vendedor:Sessao={usuario:ids.vendedorA,sessao:randomUUID()},outro:Sessao={usuario:ids.vendedorAB,sessao:randomUUID()},outraLoja:Sessao={usuario:ids.gerenteB,sessao:randomUUID()};
   const como=async(s:Sessao|null,q:string,p:unknown[]=[])=>comoUsuario(db,s,async()=>(await db.query<{v:unknown}>(q,p)).rows[0]?.v);
   const servico=async(q:string,p:unknown[]=[])=>{await db.exec("set role service_role");try{return (await db.query<{v:unknown}>(q,p)).rows[0]?.v;}finally{await db.exec("reset role");}};
   for(const [sessao,loja] of [[vendedor,ids.lojaA],[outro,ids.lojaA],[outraLoja,ids.lojaB]] as const)await como(sessao,"select public.selecionar_unidade($1) v",[loja]);
   await db.query("insert into public.connect_referencias(organizacao_id,tipo,codigo,nome,valor_centavos) values($1,'plano',$2,'10 GB fictício',5490)",[ids.organizacao,plano]);
   await db.query("select public.connect_worker_planos_no_caixa($1)",[ids.organizacao]);
   await db.query("insert into public.clientes(id,organizacao_id,tipo,nome,documento_resumo,chave_criacao,conteudo_criacao,criado_por) values($1,$2,'pessoa_fisica','Cliente fictício','resumo','fixture-pix-cancel-externo','fixture',$3)",[clienteLocal,ids.organizacao,ids.dono]);
   await db.query("insert into privado.cliente_dados(cliente_id,documento) values($1,$2)",[clienteLocal,documento]);
   await db.query("insert into privado.connect_pix_clientes(organizacao_id,cliente_id,conta,ambiente,cliente_asaas) values($1,$2,$3,'sandbox','cus_42')",[ids.organizacao,clienteLocal,conta]);
   await db.query("insert into privado.connect_pix_contas(unidade_id,organizacao_id,conta,ambiente,habilitada,elegibilidade_verificada_em,elegibilidade_valida_ate,elegibilidade_evidencia) values($1,$2,$3,'sandbox',true,now(),now()+interval '1 day','Elegibilidade fictícia em teste')",[ids.lojaA,ids.organizacao,conta]);
   const id=await como(vendedor,"select public.connect_pix_mensal_pedir($1,$2,$3,'41999990000',5490,'connect-mensal-pix-v1',$4) v",[ids.lojaA,plano,clienteLocal,randomUUID()]) as string;
   const inicio=(await db.query<{inicio:string}>("select inicio::text from privado.connect_pix_mensal where id=$1",[id])).rows[0]!.inicio;
   expect(await servico("select public.connect_pix_mensal_reservar($1,$2,$3,$4,'sandbox','cus_42',$5,5490,$6::date) v",[id,ids.lojaA,clienteLocal,conta,documento,inicio])).toBe(true);
   expect(await servico("select public.connect_pix_mensal_responder($1,$2,'sandbox','ACTIVE','aut_1','sub_1','tx_1',null) v",[id,conta])).toBe(true);
   // Exercita adaptador de RPC real do worker: SupabaseClient fictício mapeia nomes/argumentos diretamente ao PGlite.
   const cliente={rpc:async(nome:string,args:Record<string,unknown>)=>{
    if(!/^connect_pix_mensal_[a-z_]+$/.test(nome)||!Object.keys(args).every(k=>/^p_[a-z_]+$/.test(k)))throw new Error("RPC fora da fixture");
    const parametros=Object.keys(args).map((k,i)=>k+"=>$"+(i+1)).join(",");
    return {data:await servico("select public."+nome+"("+parametros+") v",Object.values(args)),error:null};
   }} as unknown as SupabaseClient;
   const banco=bancoPixMensalConnect(cliente,conta,"sandbox");
   let autStatus="ACTIVE",payStatus="PENDING";
   const http=vi.fn<Transporte>(async pedido=>{
    expect(pedido.metodo).toBe("GET");
    expect(pedido.corpo).toBeUndefined();
    let corpo:unknown;
    switch(pedido.caminho){
     case "/myAccount/status/": corpo={id:conta};break;
     case "/pix/automatic/authorizations/aut_1": corpo={id:"aut_1",customerId:"cus_42",contractId:"O"+id.replaceAll("-",""),frequency:"MONTHLY",startDate:inicio,finishDate:null,paymentCreationMode:"SUBSCRIPTION",value:54.9,status:autStatus,subscriptionId:"sub_1",immediateQrCode:{conciliationIdentifier:"tx_1"}};break;
     case "/pix/automatic/paymentInstructions/inst_1": corpo={id:"inst_1",status:"SCHEDULED",paymentId:"pay_1",authorization:{id:"aut_1",customerId:"cus_42"},dueDate:inicio,purpose:"SCHEDULE"};break;
     case "/payments/pay_1":case "/payments/pay_2": corpo={id:pedido.caminho.split("/").at(-1),billingType:"PIX",customer:"cus_42",value:54.9,dueDate:inicio,status:payStatus,pixTransaction:"tx_pag"};break;
     case "/pix/transactions/tx_pag":corpo={id:"tx_pag",conciliationIdentifier:"tx_1"};break;
     default:throw new Error("rota fictícia não autorizada");
    }
    return {tipo:"resposta",status:200,corpo};
   });
   const asaas=new ClienteAsaas(http,"chave-ficticia");
   const fatos=async()=> (await db.query(`select
    (select count(*) from public.connect_operacoes) operacoes,
    (select count(*) from public.vendas) vendas,
    (select count(*) from public.venda_pagamentos) pagamentos,
    (select count(*) from public.caixa_movimentos) caixa,
    (select count(*) from public.estornos_externos) estornos,
    (select count(*) from public.loja_pagamentos) loja,
    (select count(*) from public.assinatura_cobrancas) cobrancas`)).rows[0];
   const fatosAntes=await fatos();
   const token="token-ficticio-connect-0123456789abcdef";
   await servico("select public.pagamento_ligar('sandbox','wh_ficticio',$1) v",[createHash("sha256").update(token).digest("hex")]);
   const receber=(e:object,t=token)=>como(null,"select public.pagamento_aviso_receber($1,$2::jsonb) v",[t,JSON.stringify(e)]);
   const base={conta,connect_mensal:true,connect_conta:conta};
   const processar=async(eventoId:string,esperado:string)=>{
    const a=(await banco.avisos(10)).find(x=>x.id===eventoId);expect(a).toBeDefined();
    expect(await processarAvisoPixConnect(banco,asaas,a!,conta,"sandbox",true)).toBe(esperado);
   };
   const instrucao={...base,id:"evt_inst",evento:"PIX_AUTOMATIC_RECURRING_PAYMENT_INSTRUCTION_SCHEDULED",autorizacao:"aut_1",instrucao:"inst_1",cobranca:"pay_1"};
   expect(await receber(instrucao)).toBe("instrucao_guardada");
   expect(await receber(instrucao)).toBe("instrucao_repetida");
   await processar(instrucao.id,"registrado");
   const ciclos=()=>db.query("select pagamento,situacao,valor_centavos from privado.connect_pix_ciclos where adesao_id=$1",[id]);
   expect((await ciclos()).rows).toEqual([{pagamento:"pay_1",situacao:"pendente",valor_centavos:5490}]);
   // Sessão do autor não pode ser usada; outro vendedor/loja continuam sem ler ou cancelar.
   await db.query("update auth.sessions set not_after=clock_timestamp()-interval '1 minute' where id=$1",[vendedor.sessao]);
   await expect(como(vendedor,"select public.connect_pix_mensal_estado($1) v",[id])).rejects.toMatchObject({code:"42501"});
   for(const s of [outro,outraLoja]){
    expect(await como(s,"select public.connect_pix_mensal_estado($1) v",[id])).toBeNull();
    await expect(como(s,"select public.connect_pix_mensal_cancelar($1) v",[id])).rejects.toMatchObject({code:"42501"});
   }
   autStatus="CANCELLED";
   const cancelado={...base,id:"evt_cancel",evento:"PIX_AUTOMATIC_RECURRING_AUTHORIZATION_CANCELLED",autorizacao:"aut_1"};
   await db.exec("update privado.pagamento_pelo_site set ligado=false where provedor='asaas'");
   await expect(receber(cancelado,"token-errado")).rejects.toMatchObject({code:"42501"});
   expect(await receber(cancelado)).toBe("guardado");expect(await receber(cancelado)).toBe("repetido");
   const antesOff=http.mock.calls.length;
   expect(await banco.avisos(10)).toEqual([]);
   await rodadaCompletaPixConnect(banco,asaas,conta,"sandbox",false,false);
   expect(http.mock.calls).toHaveLength(antesOff);
   // Gate fictício reaberto APENAS neste banco isolado para consumir os avisos guardados.
   await db.exec("update privado.pagamento_pelo_site set ligado=true where provedor='asaas'");
   await processar(cancelado.id,"registrado");
   expect((await ciclos()).rows).toEqual([{pagamento:"pay_1",situacao:"pendente",valor_centavos:5490}]);
   payStatus="RECEIVED";
   const recebido={...base,id:"evt_pay",evento:"PAYMENT_RECEIVED",pagamento:"pay_1",link:null,connect_cliente:"cus_42"};
   expect(await receber(recebido)).toBe("guardado");expect(await receber(recebido)).toBe("repetido");
   await processar(recebido.id,"registrado");
   expect(await receber({...recebido,id:"evt_pay_replay"})).toBe("guardado");
   await processar("evt_pay_replay","registrado");
   expect((await ciclos()).rows).toEqual([{pagamento:"pay_1",situacao:"pago",valor_centavos:5490}]);
   expect(await receber({...recebido,id:"evt_pay_outra",pagamento:"pay_2"})).toBe("guardado");
   await processar("evt_pay_outra","conferir");
   autStatus="ACTIVE";expect(await receber({...cancelado,id:"evt_active_tardio",evento:"PIX_AUTOMATIC_RECURRING_AUTHORIZATION_ACTIVATED"})).toBe("guardado");
   await processar("evt_active_tardio","conferir");
   expect((await ciclos()).rows).toEqual([{pagamento:"pay_1",situacao:"pago",valor_centavos:5490}]);
   const final=(await db.query("select estado,cancelamento_solicitado_em,cancelamento_enviado_em,liberada_em from privado.connect_pix_mensal where id=$1",[id])).rows[0];
   expect(final).toEqual({estado:"CANCELLED",cancelamento_solicitado_em:null,cancelamento_enviado_em:null,liberada_em:null});
   expect((await db.query("select id from public.connect_operacoes")).rows).toHaveLength(0);
   expect(await fatos()).toEqual(fatosAntes);
   expect((await db.query("select id from privado.connect_pix_mensal")).rows).toHaveLength(1);
   expect(http.mock.calls.every(([p])=>p.metodo==="GET")).toBe(true);
   expect(http.mock.calls.some(([p])=>p.caminho==="/pix/automatic/paymentInstructions/inst_1")).toBe(true);
 });
});
