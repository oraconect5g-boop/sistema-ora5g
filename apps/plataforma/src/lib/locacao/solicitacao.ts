import { createHash, randomBytes } from "node:crypto";

export const ROTA_SOLICITACAO="/solicitacao-locacao";
export const AVISO_SOLICITACAO="canal-sem-coleta-v1";
export const COOKIE_SOLICITACAO="__Secure-ora_locacao_sessao";
export const habilitadaSolicitacao=()=>process.env.ORA_LOCACAO_SOLICITACAO==="1";
export const tokenValido=(x:unknown):x is string=>typeof x==="string"&&/^[A-Za-z0-9_-]{43}$/.test(x);
export const gerarToken=()=>randomBytes(32).toString("base64url");
export const hashToken=(x:string)=>createHash("sha256").update(x).digest("hex");
export function ttlSolicitacao(valor=process.env.ORA_LOCACAO_SOLICITACAO_TTL):number|null {
 const n=valor===undefined||valor===""?15:Number(valor);
 return Number.isInteger(n)&&n>=5&&n<=30?n:null;
}
export function origemSolicitacao(valor=process.env.NEXT_PUBLIC_APP_URL):string|null{
 try {const u=new URL(valor??"");return u.protocol==="https:"&&u.pathname==="/"&&!u.search&&!u.hash&&!u.username&&!u.password?u.origin:null;}catch{return null;}
}
export function lerCookieSolicitacao(cookies:string|null){
 const v=cookies?.split(";").map(s=>s.trim()).filter(s=>s.startsWith(COOKIE_SOLICITACAO+"="))??[];
 const token=v.length===1?v[0]!.slice(COOKIE_SOLICITACAO.length+1):null;
 return tokenValido(token)?token:null;
}
