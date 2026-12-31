import type { PGlite } from "@electric-sql/pglite";
import { afterAll, afterEach, beforeAll, beforeEach, expect, it } from "vitest";
import { criarBanco, reversao } from "./banco-de-teste";
import { ids, montarCenario } from "./cenario";

const nome = "20261230220000_connect_reconsulta_restrita.sql";
const rpc = "select * from public.connect_worker_reservar_recargas_exatas($1,$2::uuid[],$3::text[])";
let db:PGlite;
const a="10000000-0000-4000-8000-000000000001", b="10000000-0000-4000-8000-000000000002",
  c="10000000-0000-4000-8000-000000000003", d="10000000-0000-4000-8000-000000000004";
const ua="abcdefab-0000-4000-8000-000000000001", ub="abcdefab-0000-4000-8000-000000000002",
  uc="abcdefab-0000-4000-8000-000000000003", ud="abcdefab-0000-4000-8000-000000000004";
const snapshot=async()=> (await db.query("select id, situacao, uuid_externo, proxima_consulta_em, tentativas_consulta from public.connect_operacoes order by id")).rows;
async function reserva(org:string, operacoes:string[], uuids:string[], role="service_role"){
  await db.exec("savepoint tentativa");
  try {
    await db.exec("set local role "+role);
    const r=await db.query(rpc,[org,operacoes,uuids]);
    await db.exec("reset role; release savepoint tentativa");
    return r.rows;
  } catch(e) {
    await db.exec("rollback to savepoint tentativa; release savepoint tentativa");
    return (e as {code:string}).code;
  }
}
beforeAll(async()=>{db=await criarBanco();await montarCenario(db);},120000);
beforeEach(async()=>{
  await db.exec("begin");
  for (const [id,uuid,org,loja,linha] of [[a,ua,ids.organizacao,ids.lojaA,"41999990001"],[b,ub,ids.organizacao,ids.lojaB,"41999990002"],[c,uc,ids.organizacao,ids.lojaA,"41999990003"],[d,ud,ids.outraOrganizacao,ids.lojaOutraOrg,"41999990004"]]){
    await db.query(`insert into public.connect_operacoes(id,organizacao_id,unidade_id,vendedor_id,tipo,chave,conteudo,situacao,metodo_pagamento,linha,plano_id,valor_face_centavos,uuid_externo,proxima_consulta_em)
      values($1,$2,$3,$4,'recarga',$1::uuid::text,'teste','aguardando_operadora','LINK',$5,1,5490,$6,now()-interval '1 minute')`,[id,org,loja,ids.vendedorA,linha,uuid]);
  }
});
afterEach(async()=>{await db.exec("rollback");});
afterAll(async()=>{await db?.close();});

it("reserva somente o conjunto exato, sem PII, e não altera outros",async()=>{
  const antes=await snapshot();
  expect(await reserva(ids.organizacao,[b,a],[ub,ua])).toEqual([{operacao_id:b,uuid_externo:ub},{operacao_id:a,uuid_externo:ua}]);
  const depois=await snapshot();
  expect(depois.slice(2)).toEqual(antes.slice(2));
  for(let i=0;i<2;i++){
    expect(depois[i]).toMatchObject({situacao:"aguardando_operadora",tentativas_consulta:0});
    expect(depois[i]).not.toEqual(antes[i]);
  }
  expect(await reserva(ids.organizacao,[a,b],[ua,ub])).toBe("22023");
  expect(await snapshot()).toEqual(depois);
});
it("recusa lotes vazios, incompletos, pares trocados, UUID duplicado ou malformado e outra organização sem tocar prazo",async()=>{
  const antes=await snapshot();
  for(const [lista,uuids] of [[[],[]],[[a,b],[ua]],[[a,a],[ua,ua]],[[a,b],[ub,ua]],[[a,b],[ua,ua.toUpperCase()]],[[a,b],[ua,"errado"]],[[a,d],[ua,ud]]]){
    expect(await reserva(ids.organizacao,lista!,uuids!)).toBe("22023");
    expect(await snapshot()).toEqual(antes);
  }
});
it("recusa estado ou UUID alterado e prazo futuro sem reservar a outra recarga",async()=>{
  for(const [campo,valor] of [["situacao","resultado_desconhecido"],["uuid_externo","abcdefab-0000-4000-8000-000000000099"],["proxima_consulta_em",null],["proxima_consulta_em","2099-01-01T00:00:00Z"]]){
    await db.exec("savepoint cenario");
    await db.query("update public.connect_operacoes set "+campo+"=$1 where id=$2",[valor,b]);
    const antes=await snapshot();
    expect(await reserva(ids.organizacao,[a,b],[ua,ub])).toBe("22023");
    expect(await snapshot()).toEqual(antes);
    await db.exec("rollback to savepoint cenario; release savepoint cenario");
  }
});
it("nega anon e autenticado; reversão remove somente RPC nova",async()=>{
  for(const role of ["anon","authenticated"])expect(await reserva(ids.organizacao,[a],[ua],role)).toBe("42501");
  const antigo="public.connect_worker_operacoes_a_consultar(uuid,text[],integer)";
  const antes=(await db.query("select pg_get_functiondef($1::regprocedure) v",[antigo])).rows;
  await db.exec(reversao(nome));
  expect((await db.query("select to_regprocedure('public.connect_worker_reservar_recargas_exatas(uuid,uuid[],text[])') v")).rows).toEqual([{v:null}]);
  expect((await db.query("select pg_get_functiondef($1::regprocedure) v",[antigo])).rows).toEqual(antes);
});

it("reproduz a reserva legada antes da validação: desconhecida também tem prazo alterado",async()=>{
  await db.query("update public.connect_operacoes set situacao='resultado_desconhecido',proxima_consulta_em=now()-interval '2 minutes' where id=$1",[b]);
  const antes=await snapshot();
  await db.exec("set local role service_role");
  const r=await db.query("select operacao_id,situacao from public.connect_worker_operacoes_a_consultar($1,ARRAY['recarga'],1)",[ids.organizacao]);
  await db.exec("reset role");
  expect(r.rows).toEqual([{operacao_id:b,situacao:"resultado_desconhecido"}]);
  expect((await snapshot())[1]).not.toEqual(antes[1]);
});

it("UUID homônimo fora do lote na mesma org bloqueia, outra org não interfere",async()=>{
  await db.query("update public.connect_operacoes set uuid_externo=$1 where id=$2",[ua.toUpperCase(),d]);
  await db.query("update public.connect_operacoes set uuid_externo=$1 where id=$2",[ua.toUpperCase(),c]);
  const antes=await snapshot();
  expect(await reserva(ids.organizacao,[a,b],[ua,ub])).toBe("22023");
  expect(await snapshot()).toEqual(antes);
  await db.query("update public.connect_operacoes set uuid_externo=$1 where id=$2",[uc,c]);
  expect(await reserva(ids.organizacao,[a,b],[ua,ub])).toEqual([{operacao_id:a,uuid_externo:ua},{operacao_id:b,uuid_externo:ub}]);
  expect((await snapshot())[3]).toEqual(antes[3]);
});
