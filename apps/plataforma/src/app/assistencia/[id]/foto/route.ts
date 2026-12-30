import { createHash } from "node:crypto";
import { ehUuid } from "../../../../lib/acesso/regras";
import { permite } from "../../../../lib/acesso/molde";
import { obterSessao } from "../../../../lib/acesso/sessao";
import { caminhoDaFotoDaOs, erroDaOs, LIMITE_DA_FOTO, tipoDaImagem, type ErroDaOs } from "../../../../lib/assistencia/regras";

export const dynamic="force-dynamic";
const erro=(e:ErroDaOs,status=400)=>Response.json({ok:false,erro:e},{status,headers:{"Cache-Control":"no-store"}});
function mesmaOrigem(req:Request){
  const origin=req.headers.get("origin"), host=req.headers.get("x-forwarded-host")??req.headers.get("host");
  try{const u=origin?new URL(origin):null;return Boolean(u&&host&&u.host===host&&(u.protocol==="https:"||u.hostname==="localhost"||u.hostname==="127.0.0.1"));}catch{return false;}
}
async function dadosLimitados(req:Request):Promise<FormData|null>{
  const limite=LIMITE_DA_FOTO+64*1024, tamanho=req.headers.get("content-length"),tipo=req.headers.get("content-type");
  if(!req.body||!tipo?.toLowerCase().startsWith("multipart/form-data;")||(tamanho!==null&&(!/^\d+$/.test(tamanho)||Number(tamanho)>limite)))return null;
  const leitor=req.body.getReader(),partes:Uint8Array<ArrayBuffer>[]=[];let total=0;
  try{
    for(;;){const r=await leitor.read();if(r.done)break;total+=r.value.byteLength;if(total>limite){await leitor.cancel();return null;}partes.push(new Uint8Array(r.value));}
    return await new Response(new Blob(partes),{headers:{"Content-Type":tipo}}).formData();
  }catch{return null;}finally{leitor.releaseLock();}
}
export async function POST(req:Request,{params}:{params:Promise<{id:string}>}){
  const {id}=await params;
  if(!ehUuid(id)||!mesmaOrigem(req))return erro("sem_permissao",403);
  const sessao=await obterSessao({exigirLoja:true}),{supabase,situacao}=sessao;
  if(!permite(sessao,"os.abrir")||!ehUuid(situacao.unidade_id))return erro("sem_permissao",403);
  const dados=await dadosLimitados(req);
  if(!dados)return erro("foto");
  const unico=(k:string)=>dados.getAll(k).length===1?dados.get(k):null;
  const unidade=unico("unidade"),evento=unico("evento"),lado=unico("lado"),chave=unico("chave"),arquivo=unico("arquivo");
  if(!ehUuid(unidade)||unidade!==situacao.unidade_id||!ehUuid(chave)||typeof evento!=="string"||!/^\d+$/.test(evento)
    ||!Number.isSafeInteger(Number(evento))||Number(evento)<1||(lado!=="frente"&&lado!=="verso"&&lado!=="outro"))return erro("dados");
  if(!(arquivo instanceof File)||arquivo.size>LIMITE_DA_FOTO||arquivo.size<12)return erro("foto");
  const bytes=new Uint8Array(await arquivo.arrayBuffer()),tipo=tipoDaImagem(bytes);
  if(!tipo||arquivo.type!==tipo)return erro("foto");
  const os=await supabase.from("ordens_servico").select("id,organizacao_id,unidade_id,situacao,local").eq("id",id).maybeSingle();
  if(os.error||!os.data||os.data.id!==id||os.data.unidade_id!==unidade||!ehUuid(os.data.organizacao_id))return erro("nao_encontrada",404);
  const caminho=caminhoDaFotoDaOs(os.data.organizacao_id,unidade,id,chave,tipo),sha=createHash("sha256").update(bytes).digest("hex");
  const argumentos={p_os:id,p_caminho:caminho,p_sha256:sha,p_lado:lado,p_evento_esperado:Number(evento),p_unidade_esperada:unidade};
  // Somente um vínculo existente permite retry. O órfão nunca é lido nem usado como prova de bytes.
  const anterior=await supabase.from("os_fotos").select("id,os_id,caminho").eq("caminho",caminho).maybeSingle();
  if(anterior.error)return erro("falha",503);
  if(!anterior.data){
    if(os.data.situacao!=="aberta"||os.data.local!=="loja")return erro("fora_de_ordem");
    const upload=await supabase.storage.from("os").upload(caminho,bytes,{contentType:tipo,upsert:false});
    if(upload.error)return erro("foto_nao_confirmada",409);
  }else if(anterior.data.os_id!==id||anterior.data.caminho!==caminho)return erro("sem_permissao",403);
  const r=await supabase.rpc("os_anexar_foto_classificada",argumentos);
  if(r.error)return erro(erroDaOs(r.error),409);
  if(!ehUuid(r.data))return erro("foto_nao_confirmada",409);
  return Response.json({ok:true},{headers:{"Cache-Control":"no-store"}});
}
