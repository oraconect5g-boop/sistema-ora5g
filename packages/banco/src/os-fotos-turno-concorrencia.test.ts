import type pg from "pg";
import {randomUUID} from "node:crypto";
import {afterAll,beforeAll,expect,it} from "vitest";
import {amrDaSenha,cpf} from "./banco-de-teste";
import {ids,montarCenario} from "./cenario";
import {executor,iniciarPostgresReal,type PostgresReal} from "./postgres-real";
let servidor:PostgresReal,admin:pg.Client,a:pg.Client,b:pg.Client,os:string,entrada:string;
const sessao=randomUUID();
async function entrar(c:pg.Client){await c.query("begin");await c.query("select set_config('request.jwt.claims',$1,true)",[JSON.stringify({sub:ids.dono,session_id:sessao,role:"authenticated",amr:amrDaSenha()})]);await c.query("set local role authenticated");}
async function turno(c:pg.Client,u:string){await c.query("select public.selecionar_unidade($1)",[u]);}
const rpc="select public.os_anexar_foto_classificada($1,$2,$3,'frente',$4,$5) v";
const passo="select public.os_custodia($1,$2,$3,$4) v";
async function evento(){return (await admin.query<{id:string}>("select id::text id from public.os_eventos where os_id=$1 and tipo in('aberta','recebida_na_loja') order by os_eventos.id desc limit 1",[os])).rows[0]!.id;}
async function carregar(){const caminho=`${ids.organizacao}/${ids.lojaA}/${os}/${randomUUID()}.jpg`;await entrar(admin);await turno(admin,ids.lojaA);
 await admin.query("insert into storage.objects(bucket_id,name,metadata) values('os',$1,$2)",[caminho,JSON.stringify({mimetype:"image/jpeg",size:800})]);await admin.query("commit");return caminho;}
async function espera(){const pid=(await admin.query<{pid:number}>("select pid from pg_stat_activity where datname=current_database() and application_name='ora5g-os-foto-b'")).rows[0]?.pid;expect(pid).toBeTruthy();await expect.poll(async()=>(await admin.query("select wait_event_type from pg_stat_activity where pid=$1",[pid])).rows[0]?.wait_event_type,{timeout:5000}).toBe("Lock");}
beforeAll(async()=>{
 servidor=await iniciarPostgresReal();admin=await servidor.conectar();a=await servidor.conectar();b=await servidor.conectar();
 await montarCenario(executor(admin));await admin.query("insert into auth.sessions(id,user_id) values($1,$2)",[sessao,ids.dono]);
 await entrar(admin);await turno(admin,ids.lojaA);
 const c=(await admin.query<{v:{id:string}}>("select public.cliente_salvar(null,$1::jsonb,null,$2) v",[JSON.stringify({tipo:"pessoa_fisica",nome:"Cliente ficticio",documento:cpf("100000001"),telefone:"41987650001"}),randomUUID()])).rows[0]!.v.id;
 os=(await admin.query<{v:{id:string}}>("select public.os_abrir($1::jsonb,$2) v",[JSON.stringify({cliente:c,aparelho:"Aparelho ficticio",serie:"TESTE-001",defeito:"Tela nao liga",estado:"Tampa riscada",acessorios:[]}),randomUUID()])).rows[0]!.v.id;
 await admin.query("commit");entrada=await evento();await b.query("set application_name='ora5g-os-foto-b'");
},120000);
afterAll(async()=>{for(const c of [a,b,admin])await c?.end().catch(()=>{});await servidor?.parar();});
it("mudança de custódia primeiro: vínculo espera e não registra foto fora da loja",async()=>{
 const caminho=await carregar();await entrar(a);await a.query(passo,[os,"enviar_ao_tecnico",ids.assistencia,null]);await entrar(b);
 const r=b.query(rpc,[os,caminho,"a".repeat(64),entrada,ids.lojaA]).then(x=>({v:x.rows[0]?.v}),(e:{code:string})=>({erro:e.code}));
 try{await espera();await a.query("commit");expect(await r).toEqual({erro:"22023"});}finally{await a.query("rollback");await r;await b.query("rollback");}
 await entrar(admin);expect((await admin.query("select name from storage.objects where name=$1",[caminho])).rows).toEqual([]);await admin.query("commit");
});
it("retorno real, evento anterior não autoriza; vínculo primeiro segura novo encaminhamento",async()=>{
 await entrar(admin);await admin.query(passo,[os,"tecnico_recebeu",null,"Recebeu"]);await admin.query(passo,[os,"tecnico_devolveu",null,"Devolveu"]);await admin.query(passo,[os,"loja_recebeu",null,null]);await admin.query("commit");
 const retorno=await evento(),caminho=await carregar();
 await entrar(a);const f=(await a.query<{v:string}>(rpc,[os,caminho,"b".repeat(64),retorno,ids.lojaA])).rows[0]!.v;
 await entrar(b);const r=b.query(passo,[os,"enviar_ao_tecnico",ids.assistencia,null]);
 try{await espera();await a.query("commit");await r;await b.query("commit");}finally{await a.query("rollback");await r.catch(()=>{});await b.query("rollback");}
 expect((await admin.query("select fase,custodia_evento_id::text e from public.os_fotos where id=$1",[f])).rows).toEqual([{fase:"retorno",e:retorno}]);
 // Volta à loja para próximo cenário.
 await entrar(admin);await admin.query(passo,[os,"tecnico_recebeu",null,"Recebeu"]);await admin.query(passo,[os,"tecnico_devolveu",null,"Devolveu"]);await admin.query(passo,[os,"loja_recebeu",null,null]);await admin.query("commit");
});
it("troca da loja com foto já enviada espera contexto e recusa sem vínculo",async()=>{
 const retorno=await evento(),caminho=await carregar();
 await entrar(a);await turno(a,ids.lojaB);await entrar(b);
 const r=b.query(rpc,[os,caminho,"c".repeat(64),retorno,ids.lojaA]).then(x=>({v:x.rows[0]?.v}),(e:{code:string})=>({erro:e.code}));
 try{await espera();await a.query("commit");expect(await r).toEqual({erro:"P0002"});}finally{await a.query("rollback");await r;await b.query("rollback");}
 expect((await admin.query("select count(*)::int n from public.os_fotos where caminho=$1",[caminho])).rows).toEqual([{n:0}]);
});

it("duas oitavas fotos concorrem: uma vincula, outra recusa e replay exato não duplica",async()=>{
 const retorno=await evento();
 // O teste anterior preservou exatamente uma foto vinculada.
 expect((await admin.query("select count(*)::int n from public.os_fotos where os_id=$1",[os])).rows).toEqual([{n:1}]);
 for(let i=0;i<6;i++){
   const caminho=await carregar();await entrar(admin);await admin.query(rpc,[os,caminho,"a".repeat(64),retorno,ids.lojaA]);await admin.query("commit");
 }
 const primeira=await carregar(),segunda=await carregar();
 await entrar(a);const f=(await a.query<{v:string}>(rpc,[os,primeira,"d".repeat(64),retorno,ids.lojaA])).rows[0]!.v;
 await entrar(b);const r=b.query(rpc,[os,segunda,"e".repeat(64),retorno,ids.lojaA]).then(x=>({v:x.rows[0]?.v}),(e:{code:string})=>({erro:e.code}));
 try{await espera();await a.query("commit");expect(await r).toEqual({erro:"22023"});}finally{await a.query("rollback");await r;await b.query("rollback");}
 await entrar(admin);expect((await admin.query<{v:string}>(rpc,[os,primeira,"d".repeat(64),retorno,ids.lojaA])).rows[0]?.v).toBe(f);await admin.query("commit");
 expect((await admin.query("select count(*)::int n from public.os_fotos where os_id=$1",[os])).rows).toEqual([{n:8}]);
});
