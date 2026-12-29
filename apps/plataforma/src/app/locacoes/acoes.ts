"use server";
import { redirect } from "next/navigation";
import { obterSessao } from "../../lib/acesso/sessao";
import { permite } from "../../lib/acesso/molde";
import { ehUuid } from "../../lib/acesso/regras";
import { enderecoDaConfirmacao,precisaConfirmar } from "../../lib/acesso/confirmacao";
import { ehObjeto } from "../../lib/leitura-do-banco";
import { campo,uuid,lerDevolucao,lerPlano,lerProposta,lerEntrega,lerRecebimento,lerCancelamento,lerManifestacaoCompra,lerCompensacao,lerRestituicao,erroLocacao,falhar,type EstadoLocacao } from "../../lib/locacao/formularios";
import { consultarFicha } from "../../lib/locacao/consulta";
import { gerarToken,hashToken,habilitadaSolicitacao,origemSolicitacao,ttlSolicitacao,ROTA_SOLICITACAO } from "../../lib/locacao/solicitacao";
const PLANO=["nome","sku","mensalidade","prazo","caucao","multa","juros","versao","modalidade","compra","ativo","motivo"];
export async function salvarPlanoLocacao(_e:EstadoLocacao,f:FormData):Promise<EstadoLocacao>{
  const sessao=await obterSessao({exigirLoja:true});
  const erro=(msg:string)=>falhar(f,msg,PLANO);
  if(!permite(sessao,"locacao.planos"))return erro(erroLocacao("42501"));
  let l:ReturnType<typeof lerPlano>;try{l=lerPlano(f);}catch{return erro(erroLocacao("22023"));}
  const {supabase}=sessao;
  let consulta=supabase.from("variantes").select("id, produtos!inner(tipo)").eq("sku",l.sku).eq("produtos.tipo","aparelho");
  if(!l.plano||l.dados.ativo)consulta=consulta.eq("ativa",true).eq("produtos.ativo",true);
  // O banco permite manter inativo somente o vínculo existente; não autoriza trocar para SKU inativo.
  const v=await consulta.limit(2);
  if(v.error||v.data?.length!==1||!ehUuid(v.data[0]?.id))return erro("SKU de aparelho ativo não encontrado ou ambíguo. Confira o catálogo.");
  const r=await supabase.rpc("locacao_plano_salvar",{p_plano:l.plano as string,p_dados:{...l.dados,variante_id:v.data[0]!.id},p_motivo:l.motivo});
  if(r.error)return erro(erroLocacao(r.error.code));
  if(!ehUuid(r.data))return erro(erroLocacao());
  redirect("/locacoes/planos?plano="+r.data+"&ok=salvo");
}
export async function criarPropostaLocacao(_e:EstadoLocacao,f:FormData):Promise<EstadoLocacao>{
  const sessao=await obterSessao({exigirLoja:true});
  const erro=(msg:string)=>falhar(f,msg,["plano","imei","dia"]);
  if(!permite(sessao,"locacao.vender"))return erro(erroLocacao("42501"));
  let l:ReturnType<typeof lerProposta>;try{l=lerProposta(f);}catch{return erro("Escolha um cliente e plano, informe IMEI completo e dia de vencimento.");
  }
  // A consulta é somente na loja do turno, por IMEI exato (inclusive o segundo).
  // O banco decide disponibilidade, vínculo ao plano, cliente e replay.
  const {supabase,situacao}=sessao;
  const v=await supabase.from("itens_serializados").select("id").eq("unidade_id",situacao.unidade_id as string).or("imei.eq."+l.imei+",imei2.eq."+l.imei).limit(2);
  if(v.error||v.data?.length!==1||!ehUuid(v.data[0]?.id))return erro("IMEI não encontrado nesta loja ou ambíguo. Confira o estoque.");
  const r=await supabase.rpc("locacao_contrato_criar",{p_cliente:l.cliente,p_plano:l.plano,p_item:v.data[0]!.id,p_dia_vencimento:l.dia,p_chave:l.chave});
  if(r.error)return erro(erroLocacao(r.error.code));
  if(!ehObjeto(r.data)||!ehUuid(r.data.id))return erro(erroLocacao());
  redirect("/locacoes/"+r.data.id);
}
export async function decidirCreditoLocacao(_e:EstadoLocacao,f:FormData):Promise<EstadoLocacao>{
  const sessao=await obterSessao({exigirLoja:true});
  const erro=(msg:string)=>falhar(f,msg,["decisao","motivo"]);
  // Esta permissão só controla a tela. O banco verifica Dono ou alçada individual de gerente vigente.
  if(!permite(sessao,"locacao.gerir"))return erro(erroLocacao("42501"));
  let contrato:string,decisao:string,motivo:string,etag:string;
  try{
    contrato=uuid(f,"contrato");decisao=campo(f,"decisao",8,9,/^(aprovada|reprovada)$/);
    motivo=campo(f,"motivo",3,200);etag=campo(f,"etag",32,32,/^[0-9a-f]{32}$/);
    if(campo(f,"confirmacao",3,3)!=="sim")throw new Error("Confirme");
  }catch{return erro("Confira as condições, a decisão e o motivo sem dados pessoais.");}
  const r=await sessao.supabase.rpc("locacao_credito_decidir",{p_contrato:contrato,p_decisao:decisao,p_motivo:motivo,p_etag:etag});
  if(precisaConfirmar(r.error))redirect(enderecoDaConfirmacao("/locacoes/"+contrato));
  if(r.error)return erro(erroLocacao(r.error.code));
  if(r.data!==decisao)return erro(erroLocacao());
  redirect("/locacoes/"+contrato);
}
export async function definirAlcadaLocacao(_e:EstadoLocacao,f:FormData):Promise<EstadoLocacao>{
  const sessao=await obterSessao({exigirLoja:true});
  const erro=(msg:string)=>falhar(f,msg,["motivo"]);
  if(!permite(sessao,"locacao.planos"))return erro(erroLocacao("42501"));
  let vinculo:string,unidade:string,ativo:boolean,motivo:string;
  try{
    vinculo=uuid(f,"vinculo");unidade=uuid(f,"unidade");const estado=campo(f,"ativo",3,3,/^(sim|nao)$/);ativo=estado==="sim";
    motivo=campo(f,"motivo",3,200);
    if(campo(f,"confirmacao",3,3)!=="sim")throw new Error("Confirme");
  }catch{return erro("Confirme a alçada e informe motivo sem dados pessoais.");}
  if(unidade!==sessao.situacao.unidade_id)return erro("A loja do turno mudou. Reabra as autorizações antes de confirmar.");
  const r=await sessao.supabase.rpc("locacao_credito_alcada_definir",{p_vinculo:vinculo,p_unidade:unidade,p_ativo:ativo,p_motivo:motivo});
  if(precisaConfirmar(r.error))redirect(enderecoDaConfirmacao("/locacoes/credito"));
  if(r.error)return erro(erroLocacao(r.error.code));
  if(r.data!==ativo)return erro(erroLocacao());
  redirect("/locacoes/credito");
}
export async function entregarLocacao(_e:EstadoLocacao,f:FormData):Promise<EstadoLocacao>{
  const sessao=await obterSessao({exigirLoja:true});
  const erro=(msg:string)=>falhar(f,msg,["assinatura","meio","referencia","valor"]);
  if(!permite(sessao,"locacao.vender"))return erro(erroLocacao("42501"));
  let l:ReturnType<typeof lerEntrega>;try{l=lerEntrega(f);}catch{return erro("Informe o contrato assinado, a entrada recebida e confirme a conferência.");}
  const r=await sessao.supabase.rpc("locacao_contrato_entregar",{p_contrato:l.contrato,p_assinatura_referencia:l.assinatura,p_pagamento:l.pagamento});
  if(r.error)return erro(r.error.code==="OR092"?"Confira o estado da proposta e a aprovação de crédito antes de entregar.":erroLocacao(r.error.code));
  if(!ehObjeto(r.data)||r.data.id!==l.contrato||r.data.situacao!=="ativo")return erro(erroLocacao());
  redirect("/locacoes/"+l.contrato);
}

export async function receberLocacao(_e:EstadoLocacao,f:FormData):Promise<EstadoLocacao>{
  const sessao=await obterSessao({exigirLoja:true});
  const erro=(msg:string)=>falhar(f,msg,["meio","referencia","valor","pago_em"]);
  if(!permite(sessao,"locacao.gerir"))return erro(erroLocacao("42501"));
  let l:ReturnType<typeof lerRecebimento>;try{l=lerRecebimento(f);}catch{return erro("Escolha mensalidades distintas e confira a data, o valor e o comprovante.");}
  // A leitura confirma que todos os identificadores enviados pertencem a este contrato.
  // A RPC volta a conferir estado, permissão, alocação e idempotência sob trava.
  const ficha=await consultarFicha(sessao.supabase,l.contrato,true);
  if(ficha.estado!=="ok")return erro("Não foi possível conferir o contrato. Nenhum recebimento foi enviado.");
  if(!l.parcelas.every(id=>ficha.dados.parcelas.some(p=>p.id===id&&p.tipo==="mensalidade")))return erro("Seleção de mensalidades não corresponde ao contrato.");
  const comum={p_meio:l.meio,p_referencia:l.referencia,p_valor_centavos:l.valor,p_pago_em:l.dia};
  if(l.parcelas.length===1){
    const r=await sessao.supabase.rpc("locacao_parcela_baixar",{...comum,p_parcela:l.parcelas[0]!});
    if(r.error)return erro(erroLocacao(r.error.code));
    if(r.data!=="paga")return erro(erroLocacao());
  }else{
    const r=await sessao.supabase.rpc("locacao_recebimento_agrupado",{...comum,p_contrato:l.contrato,p_parcelas:l.parcelas});
    if(r.error)return erro(erroLocacao(r.error.code));
    if(!ehObjeto(r.data)||!ehUuid(r.data.id)||r.data.parcelas!==l.parcelas.length||r.data.valor_centavos!==l.valor)return erro(erroLocacao());
  }
  redirect("/locacoes/"+l.contrato);
}

export async function cancelarPropostaLocacao(_e:EstadoLocacao,f:FormData):Promise<EstadoLocacao>{
  const sessao=await obterSessao({exigirLoja:true});
  const erro=(msg:string)=>falhar(f,msg,["motivo"]);
  if(!permite(sessao,"locacao.vender")&&!permite(sessao,"locacao.gerir"))return erro(erroLocacao("42501"));
  let l:ReturnType<typeof lerCancelamento>;try{l=lerCancelamento(f);}catch{return erro("Informe o motivo e confirme o cancelamento da proposta.");}
  // A RPC confere autoria/gerência, loja, estado e trava do contrato.
  // Não cancela contrato entregue, não estorna nem altera estoque.
  const r=await sessao.supabase.rpc("locacao_contrato_cancelar",{p_contrato:l.contrato,p_motivo:l.motivo});
  if(r.error)return erro(erroLocacao(r.error.code));
  if(r.data!=="cancelado")return erro(erroLocacao());
  redirect("/locacoes/"+l.contrato);
}

export async function solicitarCompraLocacao(_e:EstadoLocacao,f:FormData):Promise<EstadoLocacao>{
  const sessao=await obterSessao({exigirLoja:true});
  const erro=(msg:string)=>falhar(f,msg,["manifestacao"]);
  if(!permite(sessao,"locacao.gerir"))return erro(erroLocacao("42501"));
  let l:ReturnType<typeof lerManifestacaoCompra>;try{l=lerManifestacaoCompra(f);}catch{return erro("Informe a referência da manifestação expressa do cliente e confirme a conferência.");}
  // RPC valida o estado atual e idempotência. Nunca cobra nem transfere.
  const r=await sessao.supabase.rpc("locacao_compra_solicitar",{p_contrato:l.contrato,p_manifestacao:l.manifestacao});
  if(r.error)return erro(erroLocacao(r.error.code));
  if(!ehObjeto(r.data)||!ehUuid(r.data.id)||r.data.situacao!=="aguardando_conferencia"||typeof r.data.repetida!=="boolean")return erro(erroLocacao());
  redirect("/locacoes/"+l.contrato);
}

export async function compensarRecebimentoLocacao(_e:EstadoLocacao,f:FormData):Promise<EstadoLocacao>{
  const sessao=await obterSessao({exigirLoja:true});
  const erro=(msg:string)=>falhar(f,msg,["recebimento","tipo","motivo","comprovante"]);
  if(!permite(sessao,"locacao.gerir"))return erro(erroLocacao("42501"));
  let l:ReturnType<typeof lerCompensacao>;try{l=lerCompensacao(f);}catch{return erro("Selecione o recebimento, informe tipo, motivo, prova e confirme.");}
  const ficha=await consultarFicha(sessao.supabase,l.contrato,true);
  if(ficha.estado!=="ok")return erro("Não foi possível conferir o recebimento.");
  const alvo=ficha.dados.recebimentos.find(r=>r.id===l.recebimento);
  if(!alvo||!["parcela","agrupado"].includes(alvo.origem))return erro("Recebimento não pertence às mensalidades deste contrato.");
  if(alvo.meio==="dinheiro"&&!permite(sessao,"caixa.conferir"))return erro(erroLocacao("42501"));
  const r=await sessao.supabase.rpc("locacao_recebimento_compensar",{p_contrato:l.contrato,p_recebimento:l.recebimento,p_tipo:l.tipo,p_motivo:l.motivo,p_comprovante:l.comprovante});
  if(r.error)return erro(erroLocacao(r.error.code));
  if(!ehObjeto(r.data)||r.data.id!==alvo.id||r.data.tipo!==l.tipo||r.data.valor_centavos!==alvo.valor||typeof r.data.repetida!=="boolean")return erro(erroLocacao());
  redirect("/locacoes/"+l.contrato);
}
export async function restituirCaucaoLocacao(_e:EstadoLocacao,f:FormData):Promise<EstadoLocacao>{
  const sessao=await obterSessao({exigirLoja:true});
  const erro=(msg:string)=>falhar(f,msg,["valor","meio","referencia","restituido_em","motivo","autorizacao"]);
  if(!permite(sessao,"locacao.gerir")||!permite(sessao,"locacao.planos"))return erro(erroLocacao("42501"));
  let l:ReturnType<typeof lerRestituicao>;try{l=lerRestituicao(f);}catch{return erro("Confira valor, data, comprovante, autorização e motivo da restituição.");}
  if(l.meio==="dinheiro"&&!permite(sessao,"caixa.conferir"))return erro(erroLocacao("42501"));
  // A RPC confere saldo de caução, estado do contrato, loja, autorização e replay sob trava.
  // Não envia ordem de pagamento nem estorno a terceiros.
  const r=await sessao.supabase.rpc("locacao_caucao_restituir",{p_contrato:l.contrato,p_valor_centavos:l.valor,p_meio:l.meio,p_referencia:l.referencia,p_restituido_em:l.dia,p_motivo:l.motivo,p_autorizacao:l.autorizacao,p_chave:l.chave});
  if(r.error)return erro(erroLocacao(r.error.code));
  if(!ehObjeto(r.data)||!ehUuid(r.data.id)||r.data.valor_centavos!==l.valor||typeof r.data.repetida!=="boolean")return erro(erroLocacao());
  redirect("/locacoes/"+l.contrato);
}

export async function devolverLocacao(_e: EstadoLocacao, f: FormData): Promise<EstadoLocacao> {
  const sessao = await obterSessao({ exigirLoja: true });
  const erro = (msg: string) => falhar(f, msg, ["condicao", "motivo"]);
  if (!permite(sessao, "locacao.gerir")) return erro(erroLocacao("42501"));
  let l: ReturnType<typeof lerDevolucao>;
  try { l = lerDevolucao(f); } catch { return erro("Confira o IMEI, a condição, o motivo e a confirmação."); }
  const ficha = await consultarFicha(sessao.supabase, l.contrato, true);
  if (ficha.estado !== "ok" || ficha.dados.situacao !== "ativo") return erro("Confira se o contrato continua ativo.");
  if (ficha.dados.imei !== l.imei) {
    const unidade = sessao.situacao.unidade_id;
    if (!unidade) return erro("Confira a loja do turno antes de receber o aparelho.");
    // O IMEI principal da ficha identifica o item do contrato. Os dois números
    // precisam pertencer à mesma linha na loja, inclusive enquanto o item está locado.
    const item = await sessao.supabase.from("itens_serializados").select("id")
      .eq("unidade_id", unidade).eq("imei", ficha.dados.imei).eq("imei2", l.imei).limit(1);
    if (item.error) return erro("Não foi possível conferir o IMEI. Tente novamente.");
    if (!ehUuid(item.data?.[0]?.id)) return erro("O IMEI informado não corresponde ao contrato.");
  }
  const r = await sessao.supabase.rpc("locacao_contrato_devolver", {
    p_contrato: l.contrato, p_condicao: l.condicao, p_motivo: l.motivo,
  });
  if (r.error) return erro(erroLocacao(r.error.code));
  if (!ehObjeto(r.data) || r.data.id !== l.contrato || r.data.situacao !== "encerrado") return erro(erroLocacao());
  redirect("/locacoes/" + l.contrato);
}


// B1: o link é revelado uma vez, no fragmento; nenhuma mensagem externa ou dado de cliente.
export async function gerenciarSolicitacaoLocacao(_e:{erro:string;link:string},f:FormData):Promise<{erro:string;link:string}>{
 const sessao=await obterSessao({exigirLoja:true});
 const erro={erro:"Solicitação indisponível. Confira a proposta e a autorização.",link:""};
 if(!permite(sessao,"locacao.gerir"))return erro;
 let contrato:string,unidade:string,operacao:string;
 try{contrato=uuid(f,"contrato");unidade=uuid(f,"unidade");operacao=campo(f,"operacao",5,7,/^(criar|revogar)$/);}catch{return erro;}
 if(unidade!==sessao.situacao.unidade_id)return erro;
 if(operacao==="revogar"){
  const r=await sessao.supabase.rpc("locacao_solicitacao_revogar",{p_contrato:contrato,p_unidade:unidade});
  if(precisaConfirmar(r.error))redirect(enderecoDaConfirmacao("/locacoes/"+contrato));
  return !r.error&&r.data===true?{erro:"",link:""}:erro;
 }
 const ttl=ttlSolicitacao(),origem=origemSolicitacao();
 if(!habilitadaSolicitacao()||!ttl||!origem)return erro;
 let etag:string;try{etag=campo(f,"etag",32,32,/^[0-9a-f]{32}$/);}catch{return erro;}
 const token=gerarToken();
 const r=await sessao.supabase.rpc("locacao_solicitacao_criar",{p_contrato:contrato,p_unidade:unidade,p_etag:etag,p_token_hash:hashToken(token),p_ttl:ttl});
 if(precisaConfirmar(r.error))redirect(enderecoDaConfirmacao("/locacoes/"+contrato));
 return !r.error&&r.data===true?{erro:"",link:origem+ROTA_SOLICITACAO+"#"+token}:erro;
}
