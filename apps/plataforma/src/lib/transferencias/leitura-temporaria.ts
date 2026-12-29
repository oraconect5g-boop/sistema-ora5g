// Somente texto de busca, não imagem, localização, URL externa nem ação de estoque.
export const PRAZO_LEITURA_MS = 120_000;
const HEX64 = /^[0-9a-f]{64}$/;
const hex = (b: Uint8Array) => Array.from(b, x => x.toString(16).padStart(2,"0")).join("");
const bytes = (s: string) => new Uint8Array(s.match(/../g)?.map(x => Number.parseInt(x,16)) ?? []);
export const segredoDaLeitura = () => hex(crypto.getRandomValues(new Uint8Array(32)));
export const impressaoDoRascunho = async (s: string) => hex(new Uint8Array(await crypto.subtle.digest("SHA-256",new TextEncoder().encode(s))));
export type ChavesDaLeitura = { enviar: string; receber: string; cifrar: string };
export const novasChaves = (): ChavesDaLeitura => ({enviar:segredoDaLeitura(),receber:segredoDaLeitura(),cifrar:segredoDaLeitura()});
export const codigoDePareamento = (c: ChavesDaLeitura) => `ORA-LEITURA.${c.enviar}.${c.cifrar}`;
export function lerPareamento(codigo: string): {enviar:string;cifrar:string}|null {
  const [prefixo,enviar,cifrar,...resto]=codigo.trim().split(".");
  return prefixo==="ORA-LEITURA" && enviar && cifrar && HEX64.test(enviar) && HEX64.test(cifrar) && !resto.length
    ? {enviar,cifrar} : null;
}
export function termoDaLeitura(s: string): string|null {
  const termo=s.trim();
  return /^[\p{L}\p{N}][\p{L}\p{N} .\-/]{0,59}$/u.test(termo) ? termo : null;
}
export async function cifrarLeitura(chaves: {enviar:string;cifrar:string}, termo:string): Promise<string> {
  const t=termoDaLeitura(termo);
  if(!t || !HEX64.test(chaves.enviar) || !HEX64.test(chaves.cifrar)) throw new Error("Leitura inválida");
  const iv=crypto.getRandomValues(new Uint8Array(12));
  const k=await crypto.subtle.importKey("raw",bytes(chaves.cifrar),"AES-GCM",false,["encrypt"]);
  const cifra=await crypto.subtle.encrypt({name:"AES-GCM",iv,additionalData:new TextEncoder().encode(chaves.enviar)},k,new TextEncoder().encode(t));
  return `${hex(iv)}.${hex(new Uint8Array(cifra))}`;
}
export async function abrirLeitura(chaves: {enviar:string;cifrar:string}, cifra:string): Promise<string> {
  if(!HEX64.test(chaves.enviar) || !HEX64.test(chaves.cifrar) || !/^[0-9a-f]{24}\.(?:[0-9a-f]{2}){17,256}$/.test(cifra)) throw new Error("Leitura inválida");
  const [iv,c]=cifra.split(".");
  const k=await crypto.subtle.importKey("raw",bytes(chaves.cifrar),"AES-GCM",false,["decrypt"]);
  const texto=new TextDecoder("utf-8",{fatal:true}).decode(await crypto.subtle.decrypt({name:"AES-GCM",iv:bytes(iv!),additionalData:new TextEncoder().encode(chaves.enviar)},k,bytes(c!)));
  const t=termoDaLeitura(texto);
  if(t===null || texto!==t) throw new Error("Leitura inválida");
  return t;
}
