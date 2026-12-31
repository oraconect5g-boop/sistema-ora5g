import type pg from "pg";
import { afterAll, beforeAll, expect, it } from "vitest";
import { ids, montarCenario } from "./cenario";
import { executor, iniciarPostgresReal, type PostgresReal } from "./postgres-real";
let servidor:PostgresReal,admin:pg.Client,a:pg.Client,b:pg.Client;
const idA="10000000-0000-4000-8000-000000000001",idB="10000000-0000-4000-8000-000000000002";
const uuidA="abcdefab-0000-4000-8000-000000000001",uuidB="abcdefab-0000-4000-8000-000000000002";
const rpc="select * from public.connect_worker_reservar_recargas_exatas($1,$2::uuid[],$3::text[])";
const args=[ids.organizacao,[idA,idB],[uuidA,uuidB]];
const snapshot=async()=> (await admin.query("select id,situacao,uuid_externo,proxima_consulta_em from public.connect_operacoes order by id")).rows;
const reset=async()=>admin.query("update public.connect_operacoes set situacao='aguardando_operadora',uuid_externo=case when id=$1 then $2 else $3 end,proxima_consulta_em=now()-interval '1 minute'",[idA,uuidA,uuidB]);
beforeAll(async()=>{
  servidor=await iniciarPostgresReal();admin=await servidor.conectar();a=await servidor.conectar();b=await servidor.conectar();
  await montarCenario(executor(admin));
  for(const [id,uuid,linha] of [[idA,uuidA,"41999990001"],[idB,uuidB,"41999990002"]]){
    await admin.query(`insert into public.connect_operacoes(id,organizacao_id,unidade_id,vendedor_id,tipo,chave,conteudo,situacao,metodo_pagamento,linha,plano_id,valor_face_centavos,uuid_externo,proxima_consulta_em)
      values($1,$2,$3,$4,'recarga',$1::uuid::text,'teste','aguardando_operadora','LINK',$5,1,5490,$6,now()-interval '1 minute')`,[id,ids.organizacao,ids.lojaA,ids.vendedorA,linha,uuid]);
  }
},120000);
afterAll(async()=>{for(const c of [a,b,admin])await c?.end().catch(()=>{});await servidor?.parar();});
it("disputa real: alteração concorrente de estado/UUID e reserva concorrente não modificam prazo da outra recarga",async()=>{
  for(const [coluna,valor] of [["situacao","resultado_desconhecido"],["uuid_externo","abcdefab-0000-4000-8000-000000000099"]]){
    await reset();const antes=await snapshot();
    await a.query("begin");
    await a.query("update public.connect_operacoes set "+coluna+"=$1 where id=$2",[valor,idB]);
    try{
      await b.query("set role service_role");
      await expect(b.query(rpc,args)).rejects.toMatchObject({code:"55P03"});
      await a.query("commit");
      const depois=await snapshot();
      expect(depois[0]).toEqual(antes[0]);
      expect(depois[1].proxima_consulta_em).toEqual(antes[1].proxima_consulta_em);
      await expect(b.query(rpc,args)).rejects.toMatchObject({code:"22023"});
      expect(await snapshot()).toEqual(depois);
    }finally{await a.query("rollback");await b.query("reset role");}
  }
  await reset();await a.query("begin");await a.query("set local role service_role");
  try{
    expect((await a.query(rpc,args)).rows).toHaveLength(2);
    await b.query("set role service_role");
    await expect(b.query(rpc,args)).rejects.toMatchObject({code:"55P03"});
    await a.query("commit");
    const reservado=await snapshot();
    await expect(b.query(rpc,args)).rejects.toMatchObject({code:"22023"});
    expect(await snapshot()).toEqual(reservado);
  }finally{await a.query("rollback");await b.query("reset role");}
});
