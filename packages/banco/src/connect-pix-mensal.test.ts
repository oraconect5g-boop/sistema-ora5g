import { createHash } from "node:crypto";
import type { PGlite } from "@electric-sql/pglite";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { comoUsuario, criarBanco, reversao, type Sessao } from "./banco-de-teste";
import { ids, montarCenario } from "./cenario";
import { montarCatalogo } from "./cenario-catalogo";
let db:PGlite;let vendedor:Sessao, outra:Sessao;let seq=0;
const cliente="72000000-0000-4000-8000-000000000001", chave="72000000-0000-4000-8000-000000000002";
const documento="52998224725", plano="99999", conta="conta_ficticia";
const uuid=()=>"73000000-0000-4000-8000-"+String(++seq).padStart(12,"0");
const entrar=async(usuario:string,unidade:string)=>{const s={usuario,sessao:uuid()};await comoUsuario(db,s,()=>db.query("select public.selecionar_unidade($1)",[unidade]));return s;};
const como=async(s:Sessao,q:string,p:unknown[]=[])=>comoUsuario(db,s,async()=>{await db.exec("savepoint chamada");try{const r=await db.query<{v:unknown}>(q,p);await db.exec("release savepoint chamada");return r.rows[0]?.v;}catch(e){await db.exec("rollback to savepoint chamada;release savepoint chamada");throw e;}});
const rpc=async(q:string,p:unknown[]=[])=>{await db.exec("set role service_role");try{return (await db.query<{v:unknown}>(q,p)).rows[0]?.v;}finally{await db.exec("reset role");}};
const habilitar=()=>db.query("insert into privado.connect_pix_contas(unidade_id,organizacao_id,conta,ambiente,habilitada,elegibilidade_verificada_em,elegibilidade_valida_ate,elegibilidade_evidencia) values($1,$2,$3,'sandbox',true,now(),now()+interval '1 day','Elegibilidade fictícia em teste')",[ids.lojaA,ids.organizacao,conta]);
const pedir=(s=vendedor,k=chave,valor=5490,loja=ids.lojaA)=>como(s,"select public.connect_pix_mensal_pedir($1,$2,$3,'41999990000',$4,'connect-mensal-pix-v1',$5) v",[loja,plano,cliente,valor,k]);
const cotar=(s=vendedor,loja=ids.lojaA)=>como(s,"select public.connect_pix_mensal_cotacao($1,$2) v",[loja,plano]);
const reservar=(id:unknown,ct=conta,doc=documento,valor=5490)=>rpc("select public.connect_pix_mensal_reservar($1,$2,$3,$4,'sandbox','cus_42',$5,$6,(now() at time zone 'America/Sao_Paulo')::date) v",[id,ids.lojaA,cliente,ct,doc,valor]);
const responder=(id:unknown,estado="CREATED",a:string|null="aut_1")=>rpc("select public.connect_pix_mensal_responder($1,$2,'sandbox',$3,$4,null,'tx_1',null) v",[id,conta,estado,a]);
const estado=(id:unknown,s=vendedor)=>como(s,"select public.connect_pix_mensal_estado($1) v",[id]);
const conferir=(id:unknown,est:string,pag:string|null=null,st:string|null=null,ct=conta)=>rpc("select public.connect_pix_mensal_conferir($1,$2,'sandbox','aut_1',$3,null,'tx_1',$4,case when $4::text is null then null else (now() at time zone 'America/Sao_Paulo')::date end,case when $4::text is null then null else 5490 end,$5) v",[id,ct,est,pag,st]);
beforeAll(async()=>{db=await criarBanco();await montarCenario(db);await montarCatalogo(db);
 await db.query("insert into public.connect_referencias(organizacao_id,tipo,codigo,nome,valor_centavos) values($1,'plano',$2,'10 GB fictício',5490)",[ids.organizacao,plano]);
 await db.query("select public.connect_worker_planos_no_caixa($1)",[ids.organizacao]);
 await db.query("insert into public.clientes(id,organizacao_id,tipo,nome,documento_resumo,chave_criacao,conteudo_criacao,criado_por) values($1,$2,'pessoa_fisica','Cliente fictício','resumo','fixture-pix-connect','fixture',$3)",[cliente,ids.organizacao,ids.dono]);
 await db.query("insert into privado.cliente_dados(cliente_id,documento) values($1,$2)",[cliente,documento]);
 await db.query("insert into privado.connect_pix_clientes(organizacao_id,cliente_id,conta,ambiente,cliente_asaas) values($1,$2,$3,'sandbox','cus_42')",[ids.organizacao,cliente,conta]);
});
beforeEach(async()=>{await db.exec("begin");vendedor=await entrar(ids.vendedorA,ids.lojaA);outra=await entrar(ids.gerenteB,ids.lojaB);});
afterEach(async()=>db.exec("rollback"));afterAll(async()=>db?.close());
describe("Pix mensal Connect separado de carteira e recarga",()=>{
 it("cotação correta sem habilitação não grava pedido",async()=>{expect(await cotar()).toEqual({valor_centavos:5490,habilitada:false});await expect(pedir()).rejects.toMatchObject({code:"55000"});expect((await db.query("select * from privado.connect_pix_mensal")).rows).toHaveLength(0);});
 it("conta exata, preço vigente, cliente e replay; outra loja e serviço indevidos recusados",async()=>{await habilitar();expect(await cotar()).toEqual({valor_centavos:5490,habilitada:true});await expect(pedir(vendedor,chave,4990)).rejects.toMatchObject({code:"22023"});await expect(pedir(outra)).rejects.toMatchObject({code:"42501"});const id=await pedir();expect(await pedir()).toBe(id);expect(await estado(id,outra)).toBeNull();expect(await reservar(id,"outra")).toBe(false);expect(await reservar(id,conta,"00000000000")).toBe(false);expect(await reservar(id,conta,documento,4990)).toBe(false);expect(await reservar(id)).toBe(true);expect(await reservar(id)).toBe(false);expect(await responder(id,"conferir",null)).toBe(true);expect(await reservar(id)).toBe(false);});
 it("autorização e pagamento se separam, replay e evento regressivo não alteram ciclos",async()=>{await habilitar();const id=await pedir();expect(await reservar(id)).toBe(true);expect(await responder(id)).toBe(true);expect(await conferir(id,"ACTIVE")).toBe(true);expect(await estado(id)).toMatchObject({estado:"ACTIVE",pagamentos:[]});expect(await conferir(id,"CREATED")).toBe(false);expect(await conferir(id,"CANCELLED","pay_1","pago")).toBe(true);expect(await conferir(id,"CANCELLED","pay_1","pago")).toBe(true);expect(await conferir(id,"CANCELLED","pay_2","pago")).toBe(false);expect(await conferir(id,"CANCELLED","pay_1","pendente")).toBe(false);expect(await conferir(id,"ACTIVE")).toBe(false);expect(await conferir(id,"CANCELLED",null,null,"outra")).toBe(false);expect(await estado(id)).toMatchObject({estado:"CANCELLED",pagamentos:[{situacao:"pago",valor_centavos:5490}]});expect((await db.query("select * from public.connect_operacoes")).rows).toHaveLength(0);});
 it("pagamento inicial recebido e autorização recusada ficam separados; contestação posterior preserva prova",async()=>{await habilitar();const id=await pedir();expect(await reservar(id)).toBe(true);expect(await responder(id)).toBe(true);expect(await conferir(id,"REFUSED","pay_1","pago")).toBe(true);expect(await estado(id)).toMatchObject({estado:"REFUSED",pagamentos:[{situacao:"pago",valor_centavos:5490}]});expect(await conferir(id,"REFUSED","pay_1","desconhecida")).toBe(true);expect(await estado(id)).toMatchObject({estado:"REFUSED",pagamentos:[{situacao:"desconhecida"}]});expect((await db.query("select 1 from privado.connect_pix_ciclos where pago_confirmado_em is not null")).rows).toHaveLength(1);expect(await conferir(id,"ACTIVE")).toBe(false);await expect(pedir(vendedor,uuid())).rejects.toMatchObject({code:"55000"});});
 it("cancelamento de autorização ativa não apaga ciclo pendente ou cria nova recarga",async()=>{await habilitar();const id=await pedir();expect(await reservar(id)).toBe(true);expect(await responder(id,"ACTIVE")).toBe(true);expect(await conferir(id,"ACTIVE","pay_1","pendente")).toBe(true);expect(await como(vendedor,"select public.connect_pix_mensal_cancelar($1) v",[id])).toBe(true);expect(await estado(id)).toMatchObject({estado:"ACTIVE",cancelamento_solicitado:true,pagamentos:[{situacao:"pendente"}]});expect(await conferir(id,"CANCELLED")).toBe(true);expect(await estado(id)).toMatchObject({estado:"CANCELLED",pagamentos:[{situacao:"pendente"}]});expect((await db.query("select * from public.connect_operacoes")).rows).toHaveLength(0);});
 it("o prazo do QR nasce na reserva, nunca no retorno tardio",async()=>{await habilitar();const id=await pedir();expect(await reservar(id)).toBe(true);await db.query("update privado.connect_pix_mensal set reservado_em=now()-interval '6 minutes' where id=$1",[id]);expect(await rpc("select public.connect_pix_mensal_responder($1,$2,'sandbox','CREATED','aut_1',null,'tx_1','000201FICTICIO') v",[id,conta])).toBe(true);expect(await estado(id)).toMatchObject({estado:"CREATED",codigo:null});});
 it("cancelamento antes de enviar bloqueia reserva; não apaga histórico",async()=>{await habilitar();const id=await pedir();expect(await como(vendedor,"select public.connect_pix_mensal_cancelar($1) v",[id])).toBe(true);expect(await reservar(id)).toBe(false);expect(await estado(id)).toMatchObject({estado:"CANCELLED",cancelamento_solicitado:true});});
 it("sem ID reserva reconsulta espaçada e não libera outro pedido/POST",async()=>{await habilitar();const id=await pedir();expect(await reservar(id)).toBe(true);expect(await responder(id,"conferir",null)).toBe(true);await db.query("update privado.connect_pix_mensal set reservado_em=now()-interval '3 minutes' where id=$1",[id]);const buscar=()=>rpc("select public.connect_pix_mensal_sem_id($1,'sandbox') v",[conta]);expect(await buscar()).toMatchObject([{id}]);expect(await buscar()).toEqual([]);expect(await reservar(id)).toBe(false);expect(await responder(id,"CREATED","aut_1")).toBe(true);expect(await buscar()).toEqual([]);});
 it("cancelamento reserva DELETE uma vez; nova leitura só confirma, sem apagar pagamento",async()=>{await habilitar();const id=await pedir();expect(await reservar(id)).toBe(true);expect(await responder(id,"ACTIVE")).toBe(true);expect(await como(vendedor,"select public.connect_pix_mensal_cancelar($1) v",[id])).toBe(true);const cancelar=()=>rpc("select public.connect_pix_mensal_cancelamentos($1,'sandbox') v",[conta]);expect(await cancelar()).toMatchObject([{id,jaEnviado:false}]);expect(await cancelar()).toEqual([]);await db.query("update privado.connect_pix_mensal set cancelamento_reconsulta_ate=clock_timestamp()-interval '1 second' where id=$1",[id]);expect(await cancelar()).toMatchObject([{id,jaEnviado:true}]);expect(await conferir(id,"CANCELLED")).toBe(true);expect(await cancelar()).toEqual([]);});
 it("cancelamento A incerto não bloqueia novo B; só reconsulta A depois do prazo",async()=>{
  await habilitar();const a=await pedir();expect(await reservar(a)).toBe(true);expect(await responder(a,"ACTIVE","aut_1")).toBe(true);
  expect(await como(vendedor,"select public.connect_pix_mensal_cancelar($1) v",[a])).toBe(true);
  const cancelar=()=>rpc("select public.connect_pix_mensal_cancelamentos($1,'sandbox') v",[conta]);
  expect(await cancelar()).toMatchObject([{id:a,jaEnviado:false}]);expect(await cancelar()).toEqual([]);
  const b=await como(vendedor,"select public.connect_pix_mensal_pedir($1,$2,$3,'41999990001',5490,'connect-mensal-pix-v1',$4) v",[ids.lojaA,plano,cliente,uuid()]);
  expect(await reservar(b)).toBe(true);expect(await responder(b,"ACTIVE","aut_2")).toBe(true);
  expect(await como(vendedor,"select public.connect_pix_mensal_cancelar($1) v",[b])).toBe(true);
  await db.query("update privado.connect_pix_mensal set cancelamento_reconsulta_ate=clock_timestamp()-interval '1 second' where id=$1",[a]);
  expect(await cancelar()).toMatchObject([{id:b,jaEnviado:false}]);
  expect(await cancelar()).toMatchObject([{id:a,jaEnviado:true}]);expect(await cancelar()).toEqual([]);
  expect(await estado(a)).toMatchObject({estado:"ACTIVE",cancelamento_solicitado:true});expect(await estado(b)).toMatchObject({estado:"ACTIVE",cancelamento_solicitado:true});
  expect((await db.query("select 1 from public.connect_operacoes")).rows).toHaveLength(0);
 });
 it("webhook legado mantém recibo e nova fila usa conta, autorização e id; flag off não perde aviso vinculado",async()=>{
  await habilitar();const id=await pedir();expect(await reservar(id)).toBe(true);expect(await responder(id)).toBe(true);
  const token="token-ficticio-connect-0123456789abcdef",impressao=createHash("sha256").update(token).digest("hex");
  await rpc("select public.pagamento_ligar('sandbox','wh_ficticio',$1) v",[impressao]);
  const evento={id:"evt_connect_1",evento:"PIX_AUTOMATIC_RECURRING_AUTHORIZATION_ACTIVATED",conta,autorizacao:"aut_1",connect_mensal:true,connect_conta:conta};
  const receber=(e:object)=>comoUsuario(db,null,async()=>(await db.query<{v:string}>("select public.pagamento_aviso_receber($1,$2::jsonb) v",[token,JSON.stringify(e)])).rows[0]?.v);
  expect(await receber(evento)).toBe("guardado");expect(await receber(evento)).toBe("repetido");
  const claim=(ct=conta)=>rpc("select public.connect_pix_mensal_avisos_a_processar($1,'sandbox',10) v",[ct]);
  expect(await claim("outra")).toEqual([]);expect(await claim()).toMatchObject([{id:evento.id,autorizacao:"aut_1"}]);expect(await claim()).toEqual([]);
  expect(await rpc("select public.connect_pix_mensal_aviso_concluir($1,'outra','sandbox',1,'registrado') v",[evento.id])).toBe(false);
  expect(await rpc("select public.connect_pix_mensal_aviso_concluir($1,$2,'sandbox',1,'registrado') v",[evento.id,conta])).toBe(true);
  await db.query("update privado.connect_pix_contas set habilitada=false where unidade_id=$1",[ids.lojaA]);
  expect(await receber({id:"evt_connect_pay",evento:"PAYMENT_RECEIVED",pagamento:"pay_1",link:null,connect_mensal:true,connect_conta:conta,connect_cliente:"cus_42"})).toBe("guardado");
  expect(await claim()).toEqual([]);expect((await db.query("select 1 from privado.connect_pix_avisos where id='evt_connect_pay' and concluido_em is null")).rows).toHaveLength(1);
  await db.query("update privado.connect_pix_contas set habilitada=true where unidade_id=$1",[ids.lojaA]);expect(await claim()).toMatchObject([{id:"evt_connect_pay",cliente:"cus_42",pagamento:"pay_1"}]);
  expect((await db.query("select 1 from public.connect_operacoes")).rows).toHaveLength(0);
 });
 it("Dono e vendedor veem próprias adesões; outro vendedor e cliente alheio não",async()=>{
  await habilitar();const id=await pedir();
  const dono=await entrar(ids.dono,ids.lojaA),outroVendedor=await entrar(ids.vendedorAB,ids.lojaA),outroCliente=uuid();
  const idDono=await como(dono,"select public.connect_pix_mensal_pedir($1,$2,$3,'41999990002',5490,'connect-mensal-pix-v1',$4) v",[ids.lojaA,plano,cliente,uuid()]);
  expect(await estado(idDono,dono)).toMatchObject({estado:"solicitada"});expect(await estado(idDono,vendedor)).toBeNull();expect(await estado(id,vendedor)).toMatchObject({estado:"solicitada"});expect(await estado(id,outroVendedor)).toBeNull();
  await db.query("insert into public.clientes(id,organizacao_id,tipo,nome,documento_resumo,chave_criacao,conteudo_criacao,criado_por) values($1,$2,'pessoa_fisica','Outra rede fictícia','resumo','fixture-pix-outra','fixture',$3)",[outroCliente,ids.outraOrganizacao,ids.donoOutraOrg]);
  await expect(como(vendedor,"select public.connect_pix_mensal_pedir($1,$2,$3,'41999990001',5490,'connect-mensal-pix-v1',$4) v",[ids.lojaA,plano,outroCliente,uuid()])).rejects.toMatchObject({code:"22023"});
  expect(await rpc("select public.connect_pix_mensal_reservar($1,$2,$3,$4,'sandbox','cus_42',$5,5490,(now() at time zone 'America/Sao_Paulo')::date) v",[id,ids.lojaA,outroCliente,conta,documento])).toBe(false);
  expect(await reservar(id)).toBe(true);
 });
 it("elegibilidade vencida impede pedido/reserva mas preserva adesão existente",async()=>{
  await habilitar();const id=await pedir();
  await db.query("update privado.connect_pix_contas set elegibilidade_verificada_em=now()-interval '2 days',elegibilidade_valida_ate=now()-interval '1 day' where unidade_id=$1",[ids.lojaA]);
  expect(await cotar()).toMatchObject({habilitada:false});expect(await reservar(id)).toBe(false);expect(await estado(id)).toMatchObject({estado:"solicitada"});
 });
 it("site global OFF recebe aviso exato de autorização, instrução e pagamento sem despacho; lease antigo não conclui",async()=>{
  await habilitar();const id=await pedir();expect(await reservar(id)).toBe(true);expect(await responder(id)).toBe(true);
  const token="token-ficticio-connect-0123456789abcdef",impressao=createHash("sha256").update(token).digest("hex");
  await rpc("select public.pagamento_ligar('sandbox','wh_ficticio',$1) v",[impressao]);
  await db.exec("update privado.pagamento_pelo_site set ligado=false where provedor='asaas'");
  const base={conta,autorizacao:"aut_1",connect_mensal:true,connect_conta:conta};
  const receber=(e:object,t=token)=>comoUsuario(db,null,async()=>{await db.exec("savepoint aviso");try{const r=await db.query<{v:string}>("select public.pagamento_aviso_receber($1,$2::jsonb) v",[t,JSON.stringify(e)]);await db.exec("release savepoint aviso");return r.rows[0]?.v;}catch(e){await db.exec("rollback to savepoint aviso;release savepoint aviso");throw e;}});
  const aut={...base,id:"evt_off_1",evento:"PIX_AUTOMATIC_RECURRING_AUTHORIZATION_ACTIVATED"};
  const inst={...base,id:"evt_off_2",evento:"PIX_AUTOMATIC_RECURRING_PAYMENT_INSTRUCTION_SCHEDULED",instrucao:"inst_1",cobranca:"pay_1"};
  await expect(receber(aut,"token-invalido")).rejects.toMatchObject({code:"42501"});
  expect(await receber(aut)).toBe("guardado");expect(await receber(aut)).toBe("repetido");
  expect(await receber(inst)).toBe("instrucao_guardada");expect(await receber(inst)).toBe("instrucao_repetida");
  expect(await receber({id:"evt_off_3",evento:"PAYMENT_RECEIVED",pagamento:"pay_1",link:null,connect_mensal:true,connect_conta:conta,connect_cliente:"cus_42"})).toBe("guardado");
  const claim=()=>rpc("select public.connect_pix_mensal_avisos_a_processar($1,'sandbox',10) v",[conta]);
  expect(await claim()).toEqual([]);expect((await db.query("select id from privado.connect_pix_avisos where concluido_em is null")).rows).toHaveLength(3);
  await db.exec("update privado.pagamento_pelo_site set ligado=true where provedor='asaas'");
  expect(await claim()).toMatchObject([{id:"evt_off_1",tentativa:1},{id:"evt_off_2",tentativa:1},{id:"evt_off_3",tentativa:1}]);
  const concluir=(tentativa:number)=>rpc("select public.connect_pix_mensal_aviso_concluir('evt_off_1',$1,'sandbox',$2,'registrado') v",[conta,tentativa]);
  await db.exec("update privado.connect_pix_avisos set reservado_ate=clock_timestamp()-interval '1 second' where id='evt_off_1'");
  expect(await concluir(1)).toBe(false);expect(await claim()).toMatchObject([{id:"evt_off_1",tentativa:2}]);expect(await concluir(1)).toBe(false);expect(await concluir(2)).toBe(true);expect(await concluir(2)).toBe(false);
  await db.exec("update privado.connect_pix_avisos set tentativas=20,reservado_ate=clock_timestamp()-interval '3 minutes' where id='evt_off_3'");
  expect(await claim()).toEqual([]);
  await db.exec("update privado.connect_pix_avisos set reservado_ate=clock_timestamp()-interval '31 minutes' where id='evt_off_3'");
  expect(await claim()).toMatchObject([{id:"evt_off_3",tentativa:21}]);

  expect((await db.query("select id from public.connect_operacoes")).rows).toHaveLength(0);
 });
 it("reversão não apaga configurações nem adesões",async()=>{await habilitar();await db.exec("savepoint reversao");await expect(db.exec(reversao("20261229140000_connect_pix_mensal.sql"))).rejects.toMatchObject({code:"55000"});await db.exec("rollback to savepoint reversao;release savepoint reversao");});
});

describe("descoberta de adesões pessoais sem checkout habilitado",()=>{
 type Pagina={itens:{id:string;solicitado_em:string;plano:string;estado:string;linha_final:string;valor_centavos:number;inicio:string;cancelamento_solicitado:boolean}[];proximo:{id:string;em:string}|null;detalhe:{id:string;plano:string;linha_final:string}|null};
 const listar=async(s=vendedor,loja=ids.lojaA,cursor:Pagina["proximo"]=null,detalhe:string|null=null)=>await como(s,"select public.connect_pix_mensal_minhas($1,$2,$3,$4) v",[loja,cursor?.em??null,cursor?.id??null,detalhe]) as Pagina;
 const inserir=async(n:number,autor=ids.vendedorA,loja=ids.lojaA,org=ids.organizacao,cli=cliente,base=1000)=>{
  await db.query(`insert into privado.connect_pix_mensal(chave,organizacao_id,unidade_id,cliente_id,plano,linha,valor_centavos,inicio,termos,solicitado_por,solicitado_em,conta,ambiente,estado,codigo,cancelamento_solicitado_em)
   select gen_random_uuid(),$1,$2,$3,$4,'419'||lpad(($5::int+g)::text,8,'0'),5490,'2026-12-29','connect-mensal-pix-v1',$6,'2026-12-29 12:00:00.123456+00',$7,'sandbox',
   case when g%2=0 then 'ACTIVE' else 'CANCELLED' end,'QR-PRIVADO-FICTICIO',case when g%2=1 then now() end from generate_series(1,$8::int) g`,[org,loja,cli,plano,base,autor,conta,n]);
 };
 it.each([51,501])("percorre %i próprias por cursor exato mesmo no mesmo microssegundo, não depende de plano/conta",async n=>{
  await inserir(n);
  await inserir(1,ids.vendedorAB,ids.lojaA,ids.organizacao,cliente,5000);
  await inserir(1,ids.vendedorAB,ids.lojaB,ids.organizacao,cliente,6000);
  await db.query("update public.connect_referencias set ativo=false where organizacao_id=$1 and tipo='plano' and codigo=$2",[ids.organizacao,plano]);
  const esperado=(await db.query<{id:string}>("select id from privado.connect_pix_mensal where solicitado_por=$1 and unidade_id=$2 order by solicitado_em desc,id desc",[ids.vendedorA,ids.lojaA])).rows.map(a=>a.id);
  let cursor:Pagina["proximo"]=null;const vistos:string[]=[];
  do{
    const p=await listar(vendedor,ids.lojaA,cursor);
    expect(p.itens.length).toBeLessThanOrEqual(50);
    for(const a of p.itens){
      expect(Object.keys(a).sort()).toEqual(["cancelamento_solicitado","estado","id","inicio","linha_final","plano","solicitado_em","valor_centavos"]);
      expect(a.linha_final).toMatch(/^\*{4}\d{4}$/);expect(a.plano).toBe(plano);expect(a.valor_centavos).toBe(5490);
    }
    vistos.push(...p.itens.map(a=>a.id));cursor=p.proximo;
    expect(vistos.length).toBeLessThanOrEqual(n);
  }while(cursor);
  expect(vistos).toEqual(esperado);expect(new Set(vistos).size).toBe(n);
  const b=await entrar(ids.vendedorAB,ids.lojaA);const pb=await listar(b);
  expect(pb.itens).toHaveLength(1);expect(vistos).not.toContain(pb.itens[0]!.id);
  await expect(listar(b,ids.lojaA,{id:esperado[0]!,em:"2026-12-29T12:00:00.123456+00:00"})).rejects.toMatchObject({code:"42501"});
  await expect(listar(outra,ids.lojaA)).rejects.toMatchObject({code:"42501"});
  await expect(listar(vendedor,ids.lojaB)).rejects.toMatchObject({code:"42501"});
  const dono=await entrar(ids.dono,ids.lojaA);
  expect(await listar(dono)).toEqual({itens:[],proximo:null,detalhe:null});
  const externo=await entrar(ids.donoOutraOrg,ids.lojaOutraOrg);
  await expect(listar(externo,ids.lojaA)).rejects.toMatchObject({code:"42501"});
  expect(await listar(externo,ids.lojaOutraOrg)).toEqual({itens:[],proximo:null,detalhe:null});
  expect(await estado(esperado[0]!)).not.toBeNull();
  expect((await db.query("select id from public.connect_operacoes")).rows).toHaveLength(0);
 });
 it("identidade direta ou em outra página é própria e não duplica dados do provedor",async()=>{
  await inserir(51);
  await inserir(1,ids.vendedorAB,ids.lojaA,ids.organizacao,cliente,5000);
  const primeira=await listar();const segunda=await listar(vendedor,ids.lojaA,primeira.proximo);
  const alvo=segunda.itens[0]!;
  const direta=await listar(vendedor,ids.lojaA,null,alvo.id);
  expect(direta.itens.map(a=>a.id)).not.toContain(alvo.id);
  expect(direta.detalhe).toEqual({id:alvo.id,plano:alvo.plano,linha_final:alvo.linha_final});
  expect((await listar(vendedor,ids.lojaA,primeira.proximo,alvo.id)).detalhe).toEqual(direta.detalhe);
  const outro=await entrar(ids.vendedorAB,ids.lojaA);
  expect((await listar(outro,ids.lojaA,null,alvo.id)).detalhe).toBeNull();
  expect(await estado(alvo.id,outro)).toBeNull();
  await expect(como(outro,"select public.connect_pix_mensal_cancelar($1) v",[alvo.id])).rejects.toMatchObject({code:"42501"});
 });
 it("cursor incompleto/falsificado falha e role privilegiada de serviço não executa",async()=>{
  await inserir(1);
  const p=await listar();expect(p.itens).toHaveLength(1);expect(p.proximo).toBeNull();
  await expect(como(vendedor,"select public.connect_pix_mensal_minhas($1,null,$2) v",[ids.lojaA,p.itens[0]!.id])).rejects.toMatchObject({code:"22023"});
  await expect(listar(vendedor,ids.lojaA,{em:"2026-12-29T12:00:00Z",id:p.itens[0]!.id})).rejects.toMatchObject({code:"42501"});
  const acl=(await db.query<{anon:boolean;servico:boolean;autenticado:boolean}>(`select
   has_function_privilege('anon','public.connect_pix_mensal_minhas(uuid,timestamptz,uuid,uuid)','EXECUTE') anon,
   has_function_privilege('service_role','public.connect_pix_mensal_minhas(uuid,timestamptz,uuid,uuid)','EXECUTE') servico,
   has_function_privilege('authenticated','public.connect_pix_mensal_minhas(uuid,timestamptz,uuid,uuid)','EXECUTE') autenticado`)).rows[0];
  expect(acl).toEqual({anon:false,servico:false,autenticado:true});
 });
});
