// Rota isolada, sem layout/analytics, sem dados pessoais, upload ou validação de identidade.
import { createClient } from "@supabase/supabase-js";
import { configuracaoSupabase } from "../../lib/supabase/configuracao";
import type { Database } from "../../lib/supabase/tipos-banco";
import { criarLimitador,enderecoDeQuemPede } from "../../lib/loja/reserva";
import { AVISO_SOLICITACAO,COOKIE_SOLICITACAO,ROTA_SOLICITACAO,gerarToken,hashToken,habilitadaSolicitacao,lerCookieSolicitacao,origemSolicitacao,tokenValido } from "../../lib/locacao/solicitacao";

export const dynamic="force-dynamic";
const comum={"Cache-Control":"private, no-store, max-age=0","Referrer-Policy":"no-referrer","X-Robots-Tag":"noindex, nofollow, noarchive","X-Content-Type-Options":"nosniff","X-Frame-Options":"DENY","Permissions-Policy":"camera=(), microphone=(), geolocation=()"};
const limitar=criarLimitador(12,60_000);
function anonimo(){
 const c=configuracaoSupabase();
 return c?createClient<Database>(c.url,c.chavePublica,{auth:{persistSession:false,autoRefreshToken:false,detectSessionInUrl:false}}):null;
}
const resposta=(status:number,ok=false,mais?:Record<string,string>)=>Response.json({ok},{status,headers:{...comum,"Content-Security-Policy":"default-src 'none'; frame-ancestors 'none'; base-uri 'none'",...mais}});
async function corpo(p:Request):Promise<unknown>{
 const leitor=p.body?.getReader();if(!leitor)return null;
 const partes:Uint8Array[]=[];let n=0;
 try{while(true){const x=await leitor.read();if(x.done)break;n+=x.value.length;if(n>512){await leitor.cancel();return null;}partes.push(x.value);}
 const bytes=new Uint8Array(n);let i=0;for(const b of partes){bytes.set(b,i);i+=b.length;}return JSON.parse(new TextDecoder("utf-8",{fatal:true}).decode(bytes));}catch{return null;}finally{leitor.releaseLock();}
}
export async function POST(p:Request){
 const origem=origemSolicitacao();
 if(!habilitadaSolicitacao()||!origem||p.headers.get("origin")!==origem)return resposta(404);
 const host=new URL(origem).host;
 if((p.headers.get("host")??new URL(p.url).host)!==host||
 (p.headers.has("x-forwarded-host")&&p.headers.get("x-forwarded-host")!==host))return resposta(404);
 if(p.headers.get("content-type")!=="application/json"||Number(p.headers.get("content-length")??0)>512||!limitar(enderecoDeQuemPede(p.headers)))return resposta(404);
 const d=await corpo(p);if(!d||typeof d!=="object"||Array.isArray(d))return resposta(404);
 const r=d as Record<string,unknown>;
 if(Object.keys(r).sort().join(",")!=="aviso,token"||r.aviso!==AVISO_SOLICITACAO||!tokenValido(r.token))return resposta(404);
 const supabase=anonimo();if(!supabase)return resposta(404);
 const sessao=gerarToken();
 try{
 const q=await supabase.rpc("locacao_solicitacao_abrir",{p_token_hash:hashToken(r.token),p_sessao_hash:hashToken(sessao),p_aviso:AVISO_SOLICITACAO});
 if(q.error||q.data!==true)return resposta(404);
 // A validade real, nunca estendida, é conferida pelo banco a cada leitura.
 return resposta(200,true,{"Set-Cookie":COOKIE_SOLICITACAO+"="+sessao+"; Path="+ROTA_SOLICITACAO+"; Secure; HttpOnly; SameSite=Strict; Max-Age=1800"});
 }catch{return resposta(404);}
}
export async function GET(p:Request){
 const nonce=gerarToken();
 let aceita=false;
 const ligada=habilitadaSolicitacao()&&!!origemSolicitacao();
 const token=ligada?lerCookieSolicitacao(p.headers.get("cookie")):null;
 if(token){try{const q=await anonimo()?.rpc("locacao_solicitacao_sessao",{p_sessao_hash:hashToken(token)});aceita=!q?.error&&q?.data===true;}catch{/* indisponível */}}
 const texto=aceita?"Acesso informativo confirmado. Não foi enviada documentação e sua identidade não foi confirmada.":"Acesso informativo de uso único. A coleta de documentos ainda depende de revisão.";
 const html='<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex,nofollow"><title>Solicitação de locação · Ora 5G</title><style nonce="'+nonce+'">body{font:1rem system-ui;max-width:36rem;margin:3rem auto;padding:1rem;line-height:1.6;color:#15233c;background:#fff}button{padding:.7rem 1rem;cursor:pointer}label{display:block;margin:1rem 0}</style></head><body><main><h1>Solicitação de locação</h1><p>'+texto+'</p><p>Não preencha nem envie documentos, fotos, localização ou outros dados. Este canal não é aprovação de crédito, contrato ou assinatura.</p><p id="estado" role="status">'+(ligada?"":"Canal ainda desabilitado.")+'</p>'+(ligada?'<form id="entrada" hidden><label><input id="ciencia" type="checkbox" required> Li as informações sobre a finalidade deste acesso informativo, sem coleta de documentos.</label><button type="submit">Continuar</button></form>':'')+'</main><script nonce="'+nonce+'">(()=>{const token=location.hash.slice(1);history.replaceState(null,"",location.pathname);const f=document.getElementById("entrada");if(!f||!/^[A-Za-z0-9_-]{43}$/.test(token))return;f.hidden=false;f.addEventListener("submit",async e=>{e.preventDefault();const b=f.querySelector("button");b.disabled=true;try{const r=await fetch(location.pathname,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({token,aviso:"'+AVISO_SOLICITACAO+'"})});if(r.ok){location.replace(location.pathname);return;}}catch{}document.getElementById("estado").textContent="Link indisponível. Peça outro à loja.";f.hidden=true;});})();</script></body></html>';
 return new Response(html,{status:200,headers:{...comum,"Content-Type":"text/html; charset=utf-8","Content-Security-Policy":"default-src 'none'; script-src 'nonce-"+nonce+"'; style-src 'nonce-"+nonce+"'; connect-src 'self'; form-action 'none'; frame-ancestors 'none'; base-uri 'none'"}});
}
