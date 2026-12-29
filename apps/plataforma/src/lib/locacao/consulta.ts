import type { obterSessao } from "../acesso/sessao";
import { ehUuid } from "../acesso/regras";
import { booleano, contagem, ehObjeto, inteiro, inteiroOuNulo, lista, objeto, texto, textoOuNulo, type Linha, type Leitura } from "../leitura-do-banco";
import { MEIOS } from "./formularios";
import { RespostaInesperada } from "../financeiro/painel";

type Cliente=Awaited<ReturnType<typeof obterSessao>>["supabase"];
export const SITUACOES={proposta:"Proposta",ativo:"Ativo",encerrado:"Devolvido",cancelado:"Cancelado"} as const;
type Situacao=keyof typeof SITUACOES;
const situacao=(l:Linha):Situacao=>{
  const s=texto(l,"situacao");
  if(!Object.hasOwn(SITUACOES,s)) throw new RespostaInesperada("situacao");
  return s as Situacao;
};
const id=(l:Linha,campo:string)=>{
  const v=texto(l,campo);if(!ehUuid(v)) throw new RespostaInesperada(campo);return v;
};
const valor=(l:Linha,campo:string)=>{
  const v=inteiro(l,campo);if(v<0)throw new RespostaInesperada(campo);return v;
};
const data=(l:Linha,campo:string)=>{
  const v=textoOuNulo(l,campo);
  if(v!==null && (!/^\d{4}-\d{2}-\d{2}$/.test(v)||!Number.isFinite(Date.parse(v))||new Date(v).toISOString().slice(0,10)!==v)) throw new RespostaInesperada(campo);
  return v;
};
export const dataLocacao=(d:string|null)=>d?d.split("-").reverse().join("/"):"—";
export function lerContratos(dado:unknown){
  if(!Array.isArray(dado)||!dado.every(ehObjeto))throw new RespostaInesperada("locacao_contratos");
  const r=dado.map(l=>({id:id(l,"id"),numero:valor(l,"numero"),situacao:situacao(l),cliente:texto(l,"cliente_nome"),
    aparelho:texto(l,"variante_nome"),mensalidade:valor(l,"valor_mensal_centavos"),vencimento:data(l,"proximo_vencimento"),
    atrasadas:contagem(l,"parcelas_em_atraso"),emAtraso:valor(l,"em_atraso_centavos")}));
  if(new Set(r.map(l=>l.id)).size!==r.length)throw new RespostaInesperada("contrato_duplicado");
  return r;
}
export const ESTADOS_CREDITO = {
  aguardando:"Aguardando análise humana", aprovada:"Crédito aprovado", reprovada:"Crédito reprovado",
  desatualizada:"Condições alteradas: refaça a proposta", historico_sem_decisao:"Histórico sem decisão registrada",
} as const;
export function lerCredito(dado:unknown) {
  if(dado===undefined)return null; // versão anterior: leitura possível, entrega bloqueada.
  if(!ehObjeto(dado))throw new RespostaInesperada("credito");
  const estado=texto(dado,"estado"),podeDecidir=booleano(dado,"pode_decidir"),etag=textoOuNulo(dado,"etag"),motivo=textoOuNulo(dado,"motivo");
  if(!Object.hasOwn(ESTADOS_CREDITO,estado)||etag!==null&&!/^[0-9a-f]{32}$/.test(etag)
    ||podeDecidir&&(estado!=="aguardando"||etag===null)||motivo!==null&&(motivo.length<3||motivo.length>200))
    throw new RespostaInesperada("credito");
  return {estado:estado as keyof typeof ESTADOS_CREDITO,podeDecidir,etag,motivo};
}
export function lerFicha(dado:unknown,contrato:string,gerencia:boolean){
  if(!ehObjeto(dado)||id(dado,"id")!==contrato)throw new RespostaInesperada("locacao_contrato");
  const estado = situacao(dado);
  const entregueEm = textoOuNulo(dado, "entregue_em");
  if ((estado === "ativo" || estado === "encerrado") !== (entregueEm !== null))
    throw new RespostaInesperada("entregue_em");
  if (entregueEm !== null) {
    if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/.test(entregueEm) ||
        !Number.isFinite(Date.parse(entregueEm))) throw new RespostaInesperada("entregue_em");
    data({ dia: entregueEm.slice(0, 10) }, "dia");
  }
  const prazo=inteiro(dado,"prazo_meses"),diaVencimento=inteiro(dado,"dia_vencimento"),multa=inteiro(dado,"multa_bp"),juros=inteiro(dado,"juros_mes_bp"),versao=texto(dado,"versao_contrato");
  const mensalidade=valor(dado,"valor_mensal_centavos"),caucao=valor(dado,"caucao_centavos");
  if(prazo<3||prazo>36||diaVencimento<1||diaVencimento>28||multa<0||multa>200||juros<0||juros>100||
     !/^[A-Za-z0-9._ -]{2,40}$/.test(versao)||mensalidade<1000||mensalidade>2000000||caucao>2000000)throw new RespostaInesperada("condicoes_contrato");
  const op=objeto(dado,"opcao_compra"),modalidade=textoOuNulo(op,"modalidade"),preco=inteiroOuNulo(op,"valor_centavos");
  if((modalidade===null)!==(preco===null)||preco!==null&&preco<0||
    modalidade!==null&&!["incluido_na_ultima","residual_separado"].includes(modalidade)||preco!==null&&(preco>2000000||modalidade==="residual_separado"&&preco===0||modalidade==="incluido_na_ultima"&&preco>mensalidade)||booleano(op,"transferencia_automatica"))throw new RespostaInesperada("opcao_compra");
  const parcelas=lista(dado,"parcelas").map(p=>{
    const tipo=texto(p,"tipo"),estado=texto(p,"situacao"),pago=inteiroOuNulo(p,"valor_pago_centavos");
    if(!["caucao","mensalidade"].includes(tipo)||!["aberta","paga","cancelada"].includes(estado)||
       (estado==="paga")!==(pago!==null)||pago!==null&&pago<=0)throw new RespostaInesperada("parcela");
    const dias=p.dias_atraso===undefined?null:contagem(p,"dias_atraso");
    const atualizado=p.valor_atualizado_centavos===undefined?null:inteiroOuNulo(p,"valor_atualizado_centavos");
    if(estado!=="aberta"&&((dias??0)>0||atualizado!==null)||atualizado!==null&&atualizado<valor(p,"valor_centavos"))
      throw new RespostaInesperada("encargos");
    return {id:id(p,"id"),tipo,dias,atualizado,numero:contagem(p,"numero"),vencimento:data(p,"vencimento"),situacao:estado,valor:valor(p,"valor_centavos"),pago};
  });
  if(new Set(parcelas.map(p=>p.id)).size!==parcelas.length)throw new RespostaInesperada("parcela_duplicada");
  const raw=dado.preparacao_transferencia;
  if(gerencia?!ehObjeto(raw):raw!==null)throw new RespostaInesperada("preparacao_transferencia");
  let preparacao:null|{previstas:number;pagas:number;coerentes:number;valoresAConferir:number;caucaoPendente:number;pedido:boolean;posicao:boolean;bloqueios:string[]}=null;
  if(gerencia&&ehObjeto(raw)){
    const bloqueios=raw.bloqueios;
    if(!Array.isArray(bloqueios)||!bloqueios.every((x):x is string=>typeof x==="string"&&x.length>0)||
        booleano(raw,"transferencia_autorizada"))throw new RespostaInesperada("bloqueios");
    preparacao={previstas:contagem(raw,"mensalidades_previstas"),pagas:contagem(raw,"mensalidades_registradas_pagas"),
      coerentes:contagem(raw,"mensalidades_com_alocacao_coerente"),valoresAConferir:contagem(raw,"mensalidades_com_valor_a_conferir"),
      caucaoPendente:inteiro(raw,"caucao_sem_destinacao_centavos"),pedido:booleano(raw,"pedido_registrado"),
      posicao:booleano(raw,"posicao_aparelho_coerente"),bloqueios};
  }
  const recebimentos=lista(dado,"recebimentos").map(r=>{
    const meio=texto(r,"meio"),origem=texto(r,"origem"),desfeito=booleano(r,"desfeito"),tipo=textoOuNulo(r,"tipo_compensacao"),prova=textoOuNulo(r,"comprovante_compensacao");
    const total=valor(r,"valor_centavos"),dia=data(r,"pago_em");
    const alocacoes=lista(r,"alocacoes").map(a=>({parcela:id(a,"parcela_id"),valor:valor(a,"valor_centavos")}));
    if(!Object.hasOwn(MEIOS,meio)||!["entrega","parcela","agrupado"].includes(origem)||total<=0||!dia||
      desfeito!==(tipo!==null)||tipo!==null&&!["correcao_registro","devolucao_confirmada"].includes(tipo)||
      !desfeito&&prova!==null||tipo==="devolucao_confirmada"&&!prova||
      !alocacoes.length||new Set(alocacoes.map(a=>a.parcela)).size!==alocacoes.length||
      alocacoes.some(a=>a.valor<=0||!parcelas.some(p=>p.id===a.parcela))||alocacoes.reduce((v,a)=>v+a.valor,0)!==total)throw new RespostaInesperada("recebimento");
    return {id:id(r,"id"),meio:meio as keyof typeof MEIOS,origem,desfeito,tipo,prova,referencia:texto(r,"referencia"),valor:total,dia,alocacoes};
  });
  const restituicoes=lista(dado,"caucao_restituicoes").map(r=>{
    const meio=texto(r,"meio"),total=valor(r,"valor_centavos"),dia=data(r,"restituido_em");
    if(!Object.hasOwn(MEIOS,meio)||total<=0||!dia)throw new RespostaInesperada("restituicao");
    return {id:id(r,"id"),meio:meio as keyof typeof MEIOS,valor:total,dia,referencia:texto(r,"referencia"),motivo:texto(r,"motivo"),autorizacao:texto(r,"autorizacao")};
  });
  if(!gerencia&&(recebimentos.length||restituicoes.length)||new Set(recebimentos.map(r=>r.id)).size!==recebimentos.length||
    new Set(restituicoes.map(r=>r.id)).size!==restituicoes.length)throw new RespostaInesperada("historico_financeiro");
  return {id:contrato,numero:valor(dado,"numero"),situacao:estado,credito:lerCredito(dado.credito),entregueEm,cliente:texto(dado,"cliente_nome"),
    aparelho:texto(dado,"variante_nome"),imei:texto(dado,"imei"),mensalidade,caucao,prazo,diaVencimento,multa,juros,versao,modalidade,preco,parcelas,preparacao,recebimentos,restituicoes};
}
export type Contratos=ReturnType<typeof lerContratos>;
export type FichaLocacao=ReturnType<typeof lerFicha>;
// Apenas habilita o formulário; a RPC revalida o contrato e as parcelas sob trava.
export function podeSolicitarCompra(f:FichaLocacao):boolean{
  const p=f.preparacao;
  if(!p||p.pedido||f.situacao!=="ativo"||f.modalidade===null||p.previstas!==f.prazo||p.previstas<3||p.previstas>36)return false;
  const mensalidades=f.parcelas.filter(m=>m.tipo==="mensalidade");
  if(mensalidades.length!==p.previstas)return false;
  for(let n=1;n<=p.previstas;n++){
    const ps=mensalidades.filter(m=>m.numero===n);
    if(ps.length!==1)return false;
    if(n<p.previstas?ps[0]!.situacao!=="paga":!["aberta","paga"].includes(ps[0]!.situacao))return false;
  }
  return true;
}

function erro(codigo:string|undefined):Leitura<never>{
  return {estado:codigo==="PGRST202"||codigo==="42883"?"indisponivel":"falha"};
}
export async function consultarContratos(supabase:Cliente,filtro?:Situacao):Promise<Leitura<Contratos>>{
  const r=await supabase.rpc("locacao_contratos",filtro?{p_situacao:filtro}:{});
  if(r.error)return erro(r.error.code);
  try{const dados=lerContratos(r.data);if(filtro&&dados.some(l=>l.situacao!==filtro))throw new RespostaInesperada("filtro");return {estado:"ok",dados};}
  catch{return {estado:"falha"};}
}
// A representação decimal do bigint é canônica e nunca passa por Number.
export const numeroLocacaoValido=(v:unknown):v is string=>typeof v==="string"&&/^[1-9][0-9]{0,18}$/.test(v)&&(v.length<19||v<="9223372036854775807");
export type FiltroCredito=keyof typeof ESTADOS_CREDITO;
export type FiltrosPaginaLocacao={situacao?:Situacao;credito?:FiltroCredito;antes?:string};
export function lerPaginaContratos(dado:unknown,filtros:FiltrosPaginaLocacao,limite=50){
  if(!ehObjeto(dado)||!Array.isArray(dado.linhas)||dado.linhas.length>limite)throw new RespostaInesperada("locacao_contratos_pagina");
  const autoridade=booleano(dado,"autoridade"),proximo=textoOuNulo(dado,"proximo");
  const linhas=dado.linhas.map(l=>{
    if(!ehObjeto(l)||!numeroLocacaoValido(l.numero))throw new RespostaInesperada("numero");
    const estado=situacao(l),credito=texto(l,"credito"),podeDecidir=booleano(l,"pode_decidir");
    if(!Object.hasOwn(ESTADOS_CREDITO,credito)||podeDecidir!==(autoridade&&estado==="proposta"&&credito==="aguardando")||
       (credito==="aguardando"&&estado!=="proposta")||(credito==="historico_sem_decisao"&&estado==="proposta")||
       (filtros.situacao&&estado!==filtros.situacao)||(filtros.credito&&credito!==filtros.credito)||
       (filtros.antes&&BigInt(l.numero)>=BigInt(filtros.antes)))throw new RespostaInesperada("credito/filtro");
    return {id:id(l,"id"),numero:l.numero,situacao:estado,credito:credito as FiltroCredito,podeDecidir,cliente:texto(l,"cliente_nome"),
      aparelho:texto(l,"variante_nome"),mensalidade:valor(l,"valor_mensal_centavos"),vencimento:data(l,"proximo_vencimento"),
      atrasadas:contagem(l,"parcelas_em_atraso"),emAtraso:valor(l,"em_atraso_centavos")};
  });
  if(new Set(linhas.map(l=>l.id)).size!==linhas.length||linhas.some((l,i)=>i>0&&BigInt(l.numero)>=BigInt(linhas[i-1]!.numero))||
     (proximo!==null&&(!numeroLocacaoValido(proximo)||linhas.length!==limite||proximo!==linhas.at(-1)?.numero)))throw new RespostaInesperada("cursor");
  return {autoridade,linhas,proximo};
}
export type PaginaContratos=ReturnType<typeof lerPaginaContratos>;
export async function consultarPaginaContratos(supabase:Cliente,filtros:FiltrosPaginaLocacao):Promise<Leitura<PaginaContratos>>{
  const r=await supabase.rpc("locacao_contratos_pagina",{...(filtros.situacao?{p_situacao:filtros.situacao}:{}),...(filtros.credito?{p_credito:filtros.credito}:{}),...(filtros.antes?{p_antes_numero:filtros.antes}:{}),p_limite:50});
  if(r.error)return erro(r.error.code);
  try{return {estado:"ok",dados:lerPaginaContratos(r.data,filtros)};}catch{return {estado:"falha"};}
}
export async function consultarFicha(supabase:Cliente,contrato:string,gerencia:boolean):Promise<Leitura<FichaLocacao>|{estado:"nao_encontrado"}>{
  const r=await supabase.rpc("locacao_contrato",{p_contrato:contrato});
  if(r.error?.code==="P0002")return {estado:"nao_encontrado"};
  if(r.error)return erro(r.error.code);
  try{return {estado:"ok",dados:lerFicha(r.data,contrato,gerencia)};}catch{return {estado:"falha"};}
}
