import { beforeEach,describe,expect,it,vi } from "vitest";
const ID="00000000-0000-4000-8000-000000000001",ITEM="00000000-0000-4000-8000-000000000002",LOJA="00000000-0000-4000-8000-000000000003",PLANO="00000000-0000-4000-8000-000000000004";
const c=vi.hoisted(()=>({unidade:"00000000-0000-4000-8000-000000000003",permissoes:new Set<string>(),linhas:[] as unknown[],erroConsulta:null as null|{code:string},resultado:null as unknown,ficha:null as unknown,erroRPC:null as null|{code:string},consultas:[] as unknown[][],rpc:[] as unknown[][]}));
class Consulta implements PromiseLike<unknown>{
  select(...a:unknown[]){c.consultas.push(["select",...a]);return this;}
  eq(...a:unknown[]){c.consultas.push(["eq",...a]);return this;}
  or(...a:unknown[]){c.consultas.push(["or",...a]);return this;}
  limit(...a:unknown[]){c.consultas.push(["limit",...a]);return this;}
  then<TResult1=unknown,TResult2=never>(resolve?:((value:unknown)=>TResult1|PromiseLike<TResult1>)|null,reject?:((reason:unknown)=>TResult2|PromiseLike<TResult2>)|null){return Promise.resolve({data:c.linhas,error:c.erroConsulta}).then(resolve,reject);}
}
vi.mock("next/navigation",()=>({redirect:(url:string)=>{throw new Error("redirect:"+url);}}));
vi.mock("../../lib/acesso/sessao",()=>({obterSessao:async()=>({situacao:{unidade_id:c.unidade},molde:{permissoes:c.permissoes},supabase:{
  from:(nome:string)=>{c.consultas.push(["from",nome]);return new Consulta();},
  rpc:async(nome:string,args:unknown)=>{c.rpc.push([nome,args]);return {data:nome==="locacao_contrato"?c.ficha:c.resultado,error:c.erroRPC};}
}})}));
import { gerenciarSolicitacaoLocacao,decidirCreditoLocacao,definirAlcadaLocacao,devolverLocacao, salvarPlanoLocacao,criarPropostaLocacao,entregarLocacao,receberLocacao,cancelarPropostaLocacao,solicitarCompraLocacao,compensarRecebimentoLocacao,restituirCaucaoLocacao } from "./acoes";
import { INICIAL,lerPlano,lerProposta,lerEntrega,lerRecebimento } from "../../lib/locacao/formularios";
const form=(campos:Record<string,string>)=>{const f=new FormData();for(const [k,v] of Object.entries(campos))f.set(k,v);return f;};
const plano=(extra:Record<string,string>={})=>form({plano:"",sku:"TESTE-001",nome:"Plano de teste",mensalidade:"99,90",prazo:"12",caucao:"200,00",multa:"0",juros:"0",versao:"v1",modalidade:"incluido_na_ultima",compra:"20,00",ativo:"nao",motivo:"Cadastro de teste",...extra});
const proposta=(extra:Record<string,string>={})=>form({cliente_id:ID,plano:PLANO,imei:"352099001700010",dia:"10",chave:"locp:"+ID,...extra});
const entrega=(extra:Record<string,string>={})=>form({contrato:ID,assinatura:"TERMO-FICTICIO",meio:"pix",referencia:"REC-FICTICIO",valor:"299,90",confirmacao:"sim",...extra});
beforeEach(()=>{c.unidade=LOJA;c.permissoes=new Set();c.linhas=[{id:ITEM}];c.erroConsulta=null;c.resultado=null;c.ficha=null;c.erroRPC=null;c.consultas=[];c.rpc=[];});
describe("formulários locação: valores, permissões e RPC",()=>{
  it("converte reais em centavos sem arredondar ou preencher encargos omitidos",()=>{
    expect(lerPlano(plano()).dados).toMatchObject({valor_mensal_centavos:9990,caucao_centavos:20000,compra_centavos:2000,multa_bp:0,juros_mes_bp:0,ativo:false});
    const invalidos:Record<string,string>[]=[{mensalidade:"9,99"},{prazo:"37"},{juros:"101"},{multa:""},{compra:"100,00"},{modalidade:"residual_separado",compra:"0"},{modalidade:"",compra:"1"},{compra:"0,001"},{ativo:"talvez"}];
    for(const x of invalidos)expect(()=>lerPlano(plano(x))).toThrow();
    const f=plano();f.append("mensalidade","1");expect(()=>lerPlano(f)).toThrow();
    expect(lerPlano(plano({modalidade:"",compra:""})).dados).toMatchObject({compra_modalidade:null,compra_centavos:null});
  });
  it("rejeita proposta sem cliente, IMEI inteiro, chave ou vencimento",()=>{
    const invalidos:Record<string,string>[]=[{cliente_id:""},{imei:"1234"},{chave:"ruim"},{dia:"29"}];
    for(const x of invalidos)expect(()=>lerProposta(proposta(x))).toThrow();
  });
  it("entrega precisa de manifestação expressa e valor válido",()=>{
    expect(lerEntrega(entrega()).pagamento).toEqual({meio:"pix",referencia:"REC-FICTICIO",valor_centavos:29990});
    const invalidos:Record<string,string>[]=[{confirmacao:"nao"},{assinatura:""},{meio:"automatico"},{valor:"0"},{referencia:"<script>"}];
    for(const x of invalidos)expect(()=>lerEntrega(entrega(x))).toThrow();
  });
  it("sem autorização nenhuma ação consulta ou altera",async()=>{
    for(const [acao,f] of [[salvarPlanoLocacao,plano()],[criarPropostaLocacao,proposta()],[entregarLocacao,entrega()]] as const)expect((await acao(INICIAL,f)).erro).toContain("não autorizada");
    expect(c.consultas).toEqual([]);expect(c.rpc).toEqual([]);
  });
  it("só o dono usa plano: consulta SKU ativo e envia centavos exatos",async()=>{
    c.permissoes.add("locacao.planos");c.resultado=PLANO;
    await expect(salvarPlanoLocacao(INICIAL,plano())).rejects.toThrow("redirect:/locacoes/planos?plano="+PLANO+"&ok=salvo");
    expect(c.consultas).toEqual(expect.arrayContaining([["eq","sku","TESTE-001"],["eq","produtos.tipo","aparelho"],["eq","ativa",true]]));
    expect(c.rpc).toEqual([["locacao_plano_salvar",{p_plano:null,p_dados:{...lerPlano(plano()).dados,variante_id:ITEM},p_motivo:"Cadastro de teste"}]]);
    c.rpc=[];await expect(salvarPlanoLocacao(INICIAL,plano({plano:PLANO}))).rejects.toThrow("redirect:");
    expect(c.rpc[0]?.[1]).toMatchObject({p_plano:PLANO});
  });
  it("SKU ausente ou ambíguo não registra plano",async()=>{
    c.permissoes.add("locacao.planos");c.linhas=[];
    expect((await salvarPlanoLocacao(INICIAL,plano())).erro).toContain("não encontrado");
    c.linhas=[{id:ITEM},{id:ID}];expect((await salvarPlanoLocacao(INICIAL,plano())).erro).toContain("ambíguo");expect(c.rpc).toEqual([]);
  });
  it("proposta consulta os dois IMEIs somente da loja e reaproveita chave",async()=>{
    c.permissoes.add("locacao.vender");c.resultado={id:ID,situacao:"proposta"};
    for(let i=0;i<2;i++)await expect(criarPropostaLocacao(INICIAL,proposta())).rejects.toThrow("redirect:/locacoes/"+ID);
    expect(c.consultas).toEqual(expect.arrayContaining([["eq","unidade_id",LOJA],["or","imei.eq.352099001700010,imei2.eq.352099001700010"]]));
    expect(c.rpc[0]).toEqual(["locacao_contrato_criar",{p_cliente:ID,p_plano:PLANO,p_item:ITEM,p_dia_vencimento:10,p_chave:"locp:"+ID}]);expect(c.rpc[1]).toEqual(c.rpc[0]);
  });
  it("gerência sem vender não entrega; confirmação ausente não chama RPC",async()=>{
    c.permissoes.add("locacao.gerir");expect((await entregarLocacao(INICIAL,entrega())).erro).toContain("não autorizada");
    c.permissoes.add("locacao.vender");expect((await entregarLocacao(INICIAL,entrega({confirmacao:""}))).erro).toContain("confirme");expect(c.rpc).toEqual([]);
  });
  it("entrega usa uma RPC, não uma cobrança; recusa caixa fechado e não repete automaticamente",async()=>{
    c.permissoes.add("locacao.vender");c.erroRPC={code:"OR008"};
    const e=await entregarLocacao(INICIAL,entrega());expect(e.erro).toContain("caixa");expect(e.valores.valor).toBe("299,90");
    expect(c.rpc).toEqual([["locacao_contrato_entregar",{p_contrato:ID,p_assinatura_referencia:"TERMO-FICTICIO",p_pagamento:{meio:"pix",referencia:"REC-FICTICIO",valor_centavos:29990}}]]);
    c.erroRPC=null;c.resultado={id:ID,situacao:"ativo"};await expect(entregarLocacao(e,entrega())).rejects.toThrow("redirect:/locacoes/"+ID);
    expect(c.rpc[1]).toEqual(c.rpc[0]);
  });
  it("não informa sucesso com resultado inesperado e não repete após erro incerto",async()=>{
    c.permissoes.add("locacao.vender");c.resultado={id:ITEM,situacao:"ativo"};
    expect((await entregarLocacao(INICIAL,entrega())).erro).toContain("Não foi possível confirmar");
    expect(c.rpc).toHaveLength(1);
  });
});

const P2="00000000-0000-4000-8000-000000000005",P3="00000000-0000-4000-8000-000000000006";
const recebimento=(ids:string[]=[P2],extra:Record<string,string>={})=>{
  const f=form({contrato:ID,meio:"pix",referencia:"REC-MENSAL",valor:"99,90",pago_em:"2026-12-16",confirmacao:"sim",...extra});ids.forEach(id=>f.append("parcelas",id));return f;
};
const ficha=()=>({id:ID,numero:1,situacao:"ativo",entregue_em:"2026-12-01T10:00:00-03:00",cliente_nome:"Cliente fictício",variante_nome:"Aparelho fictício",imei:"000000000000001",valor_mensal_centavos:9990,caucao_centavos:20000,prazo_meses:3,dia_vencimento:10,multa_bp:200,juros_mes_bp:100,versao_contrato:"v1",
  opcao_compra:{modalidade:null,valor_centavos:null,transferencia_automatica:false},
  parcelas:[P2,P3].map((id,i)=>({id,tipo:"mensalidade",numero:i+2,vencimento:"2027-01-10",situacao:"aberta",valor_centavos:9990,valor_pago_centavos:null})),
  recebimentos:[],caucao_restituicoes:[],
  preparacao_transferencia:{mensalidades_previstas:3,mensalidades_registradas_pagas:1,mensalidades_com_alocacao_coerente:1,mensalidades_com_valor_a_conferir:0,caucao_sem_destinacao_centavos:20000,pedido_registrado:false,posicao_aparelho_coerente:true,bloqueios:["mensalidades_pendentes"],transferencia_autorizada:false}});
describe("registro manual das mensalidades",()=>{
  it("recusa lista vazia, repetida, id inválido, data inexistente ou falta de confirmação",()=>{
    for(const f of [recebimento([]),recebimento([P2,P2]),recebimento(["ruim"]),recebimento([P2],{pago_em:"2026-02-30"}),recebimento([P2],{confirmacao:"nao"})])expect(()=>lerRecebimento(f)).toThrow();
  });
  it("vendedor não recebe mensalidades por acesso direto",async()=>{
    c.permissoes.add("locacao.vender");expect((await receberLocacao(INICIAL,recebimento())).erro).toContain("não autorizada");expect(c.rpc).toEqual([]);
  });
  it("recusa parcela alheia antes de chamar baixa",async()=>{
    c.permissoes.add("locacao.gerir");c.ficha=ficha();
    expect((await receberLocacao(INICIAL,recebimento([ITEM]))).erro).toContain("não corresponde");
    expect(c.rpc).toEqual([["locacao_contrato",{p_contrato:ID}]]);
  });
  it("uma mensalidade: somente a baixa individual após conferir o contrato",async()=>{
    c.permissoes.add("locacao.gerir");c.ficha=ficha();c.resultado="paga";
    await expect(receberLocacao(INICIAL,recebimento())).rejects.toThrow("redirect:/locacoes/"+ID);
    expect(c.rpc).toEqual([["locacao_contrato",{p_contrato:ID}],["locacao_parcela_baixar",{p_meio:"pix",p_referencia:"REC-MENSAL",p_valor_centavos:9990,p_pago_em:"2026-12-16",p_parcela:P2}]]);
  });
  it("duas mensalidades: uma única baixa agrupada e valor exato",async()=>{
    c.permissoes.add("locacao.gerir");c.ficha=ficha();c.resultado={id:ITEM,parcelas:2,valor_centavos:19980,repetida:false};
    await expect(receberLocacao(INICIAL,recebimento([P2,P3],{valor:"199,80"}))).rejects.toThrow("redirect:/locacoes/"+ID);
    expect(c.rpc).toEqual([["locacao_contrato",{p_contrato:ID}],["locacao_recebimento_agrupado",{p_meio:"pix",p_referencia:"REC-MENSAL",p_valor_centavos:19980,p_pago_em:"2026-12-16",p_contrato:ID,p_parcelas:[P2,P3]}]]);
  });
  it("resultado divergente não apresenta sucesso nem repete a operação",async()=>{
    c.permissoes.add("locacao.gerir");c.ficha=ficha();c.resultado={id:ITEM,parcelas:1,valor_centavos:19980};
    expect((await receberLocacao(INICIAL,recebimento([P2,P3],{valor:"199,80"}))).erro).toContain("Não foi possível confirmar");expect(c.rpc).toHaveLength(2);
  });
});

describe("cancelamento de proposta",()=>{
  const cancelamento=(extra:Record<string,string>={})=>form({contrato:ID,motivo:"Desistência fictícia",confirmacao:"sim",...extra});
  it("sem permissão, motivo ou confirmação não chama o banco",async()=>{
    expect((await cancelarPropostaLocacao(INICIAL,cancelamento())).erro).toContain("não autorizada");
    c.permissoes.add("locacao.vender");
    expect((await cancelarPropostaLocacao(INICIAL,cancelamento({motivo:""}))).erro).toContain("motivo");
    expect((await cancelarPropostaLocacao(INICIAL,cancelamento({confirmacao:"nao"}))).erro).toContain("confirme");
    expect(c.rpc).toEqual([]);
  });
  it("vendedor e gerência enviam somente a RPC de cancelamento, sob autorização do banco",async()=>{
    c.permissoes.add("locacao.vender");c.resultado="cancelado";
    await expect(cancelarPropostaLocacao(INICIAL,cancelamento())).rejects.toThrow("redirect:/locacoes/"+ID);
    c.permissoes=new Set(["locacao.gerir"]);
    await expect(cancelarPropostaLocacao(INICIAL,cancelamento())).rejects.toThrow("redirect:/locacoes/"+ID);
    expect(c.rpc).toEqual(Array(2).fill(["locacao_contrato_cancelar",{p_contrato:ID,p_motivo:"Desistência fictícia"}]));
  });
  it("recusa contrato entregue, não repete nem inventa sucesso",async()=>{
    c.permissoes.add("locacao.gerir");c.erroRPC={code:"OR092"};
    expect((await cancelarPropostaLocacao(INICIAL,cancelamento())).erro).toContain("estado atual");
    expect(c.rpc).toHaveLength(1);
    c.erroRPC=null;c.resultado="ativo";
    expect((await cancelarPropostaLocacao(INICIAL,cancelamento())).erro).toContain("Não foi possível confirmar");
    expect(c.rpc).toHaveLength(2);
  });
});

describe("manifestação de compra",()=>{
  const pedido=(extra:Record<string,string>={})=>form({contrato:ID,manifestacao:"TERMO-FICTICIO",confirmacao:"sim",...extra});
  it("não envia sem gerência, referência ou confirmação",async()=>{
    c.permissoes.add("locacao.vender");
    expect((await solicitarCompraLocacao(INICIAL,pedido())).erro).toContain("não autorizada");
    c.permissoes.add("locacao.gerir");
    expect((await solicitarCompraLocacao(INICIAL,pedido({manifestacao:""}))).erro).toContain("referência");
    expect((await solicitarCompraLocacao(INICIAL,pedido({confirmacao:"nao"}))).erro).toContain("confirme");
    expect(c.rpc).toEqual([]);
  });
  it("registra só a manifestação e confirma reenvio, sem cobrança ou transferência",async()=>{
    c.permissoes.add("locacao.gerir");c.resultado={id:ITEM,situacao:"aguardando_conferencia",repetida:false};
    await expect(solicitarCompraLocacao(INICIAL,pedido())).rejects.toThrow("redirect:/locacoes/"+ID);
    c.resultado={id:ITEM,situacao:"aguardando_conferencia",repetida:true};
    await expect(solicitarCompraLocacao(INICIAL,pedido())).rejects.toThrow("redirect:/locacoes/"+ID);
    expect(c.rpc).toEqual(Array(2).fill(["locacao_compra_solicitar",{p_contrato:ID,p_manifestacao:"TERMO-FICTICIO"}]));
  });
  it("recusa estado inelegível ou resultado inesperado sem retry automático",async()=>{
    c.permissoes.add("locacao.gerir");c.erroRPC={code:"OR092"};
    expect((await solicitarCompraLocacao(INICIAL,pedido())).erro).toContain("estado atual");
    c.erroRPC=null;c.resultado={id:ITEM,situacao:"transferida",repetida:false};
    expect((await solicitarCompraLocacao(INICIAL,pedido())).erro).toContain("Não foi possível confirmar");
    expect(c.rpc).toHaveLength(2);
  });
});

describe("compensação e restituição de caução",()=>{
  const comp=(extra:Record<string,string>={})=>form({contrato:ID,recebimento:ITEM,tipo:"correcao_registro",motivo:"Correção de teste",comprovante:"PROVA-FICTICIA",confirmacao:"sim",...extra});
  const rest=(extra:Record<string,string>={})=>form({contrato:ID,meio:"pix",valor:"120,00",referencia:"REC-FICTICIO",restituido_em:"2026-12-16",motivo:"Restituição fictícia",autorizacao:"AUT-FICTICIA",chave:"locc:"+ID,confirmacao:"sim",...extra});
  const comRecebimento=(meio="pix",origem="agrupado")=>({...ficha(),recebimentos:[{id:ITEM,meio,origem,valor_centavos:19980,pago_em:"2026-12-16",referencia:"REC-MENSAL",desfeito:false,tipo_compensacao:null,comprovante_compensacao:null,alocacoes:[{parcela_id:P2,valor_centavos:9990},{parcela_id:P3,valor_centavos:9990}]}]});
  it("sem gerência e confirmação não consulta nem compensa",async()=>{
    expect((await compensarRecebimentoLocacao(INICIAL,comp())).erro).toContain("não autorizada");
    c.permissoes.add("locacao.gerir");
    expect((await compensarRecebimentoLocacao(INICIAL,comp({confirmacao:"nao"}))).erro).toContain("confirme");
    expect((await compensarRecebimentoLocacao(INICIAL,comp({tipo:"automatico"}))).erro).toContain("confirme");
    expect(c.rpc).toEqual([]);
  });
  it("recusa recebimento alheio, entrada e dinheiro sem conferência de caixa",async()=>{
    c.permissoes.add("locacao.gerir");c.ficha=comRecebimento();
    expect((await compensarRecebimentoLocacao(INICIAL,comp({recebimento:PLANO}))).erro).toContain("não pertence");
    c.ficha=comRecebimento("pix","entrega");
    expect((await compensarRecebimentoLocacao(INICIAL,comp())).erro).toContain("não pertence");
    c.ficha=comRecebimento("dinheiro");
    expect((await compensarRecebimentoLocacao(INICIAL,comp())).erro).toContain("não autorizada");
    expect(c.rpc.every(r=>r[0]==="locacao_contrato")).toBe(true);
  });
  it("compensação integral chama a RPC uma vez, confere id, tipo e valor, aceita replay",async()=>{
    c.permissoes.add("locacao.gerir");c.ficha=comRecebimento();c.resultado={id:ITEM,tipo:"correcao_registro",valor_centavos:19980,repetida:false};
    await expect(compensarRecebimentoLocacao(INICIAL,comp())).rejects.toThrow("redirect:/locacoes/"+ID);
    const args=["locacao_recebimento_compensar",{p_contrato:ID,p_recebimento:ITEM,p_tipo:"correcao_registro",p_motivo:"Correção de teste",p_comprovante:"PROVA-FICTICIA"}];
    expect(c.rpc).toEqual([["locacao_contrato",{p_contrato:ID}],args]);
    c.resultado={id:ITEM,tipo:"correcao_registro",valor_centavos:19980,repetida:true};
    await expect(compensarRecebimentoLocacao(INICIAL,comp())).rejects.toThrow("redirect:/locacoes/"+ID);expect(c.rpc.at(-1)).toEqual(args);
    c.resultado={id:ITEM,tipo:"correcao_registro",valor_centavos:1,repetida:false};
    expect((await compensarRecebimentoLocacao(INICIAL,comp())).erro).toContain("Não foi possível confirmar");
  });
  it("restituição exige proprietário, dados válidos e autorização de caixa para dinheiro",async()=>{
    c.permissoes.add("locacao.gerir");
    expect((await restituirCaucaoLocacao(INICIAL,rest())).erro).toContain("não autorizada");
    c.permissoes.add("locacao.planos");
    for(const f of [rest({autorizacao:""}),rest({valor:"0"}),rest({restituido_em:"2026-02-30"}),rest({chave:"ruim"}),rest({confirmacao:"nao"})])expect((await restituirCaucaoLocacao(INICIAL,f)).erro).toContain("Confira");
    expect((await restituirCaucaoLocacao(INICIAL,rest({meio:"dinheiro"}))).erro).toContain("não autorizada");expect(c.rpc).toEqual([]);
  });
  it("restituição mantém chave no reenvio e não dispara pagamento externo",async()=>{
    c.permissoes=new Set(["locacao.gerir","locacao.planos"]);c.resultado={id:ITEM,valor_centavos:12000,repetida:false};
    await expect(restituirCaucaoLocacao(INICIAL,rest())).rejects.toThrow("redirect:/locacoes/"+ID);
    c.resultado={id:ITEM,valor_centavos:12000,repetida:true};await expect(restituirCaucaoLocacao(INICIAL,rest())).rejects.toThrow("redirect:/locacoes/"+ID);
    expect(c.rpc).toEqual(Array(2).fill(["locacao_caucao_restituir",{p_contrato:ID,p_valor_centavos:12000,p_meio:"pix",p_referencia:"REC-FICTICIO",p_restituido_em:"2026-12-16",p_motivo:"Restituição fictícia",p_autorizacao:"AUT-FICTICIA",p_chave:"locc:"+ID}]));
    c.resultado={id:ITEM,valor_centavos:12001,repetida:false};expect((await restituirCaucaoLocacao(INICIAL,rest())).erro).toContain("Não foi possível confirmar");
    c.erroRPC={code:"23514"};expect((await restituirCaucaoLocacao(INICIAL,rest())).erro).toContain("Saldo");
  });
});

it("edição para inativar preserva o acesso ao SKU desativado; novo ou ativo exige catálogo ativo",async()=>{
  c.permissoes.add("locacao.planos");c.resultado=PLANO;
  await expect(salvarPlanoLocacao(INICIAL,plano({plano:PLANO,ativo:"nao"}))).rejects.toThrow("redirect:");
  expect(c.consultas).not.toContainEqual(["eq","ativa",true]);
  expect(c.rpc[0]?.[1]).toMatchObject({p_plano:PLANO,p_dados:{ativo:false,variante_id:ITEM}});
  c.consultas=[];await expect(salvarPlanoLocacao(INICIAL,plano({plano:PLANO,ativo:"sim"}))).rejects.toThrow("redirect:");
  expect(c.consultas).toContainEqual(["eq","ativa",true]);expect(c.consultas).toContainEqual(["eq","produtos.ativo",true]);
});

describe("devolução física da locação", () => {
  const dados = (extra: Record<string, string> = {}) => form({ contrato: ID, imei: "000000000000001", condicao: "avariado", motivo: "Tela trincada", confirmacao: "sim", ...extra });
  it("exige gerência, condição válida, confirmação e o IMEI do contrato", async () => {
    c.permissoes.add("locacao.vender");
    expect((await devolverLocacao(INICIAL, dados())).erro).toBeTruthy();
    c.permissoes.add("locacao.gerir");
    c.ficha = ficha();
    for (const f of [dados({ condicao: "novo" }), dados({ confirmacao: "" })]) expect((await devolverLocacao(INICIAL, f)).erro).toBeTruthy();
    expect(c.rpc).toEqual([]);
    c.linhas = [];
    expect((await devolverLocacao(INICIAL, dados({ imei: "000000000000002" }))).erro).toContain("IMEI");
    expect(c.rpc).toEqual([["locacao_contrato", { p_contrato: ID }]]);
  });
  it("aceita o segundo IMEI apenas se ele corresponder ao mesmo item da loja", async () => {
    c.permissoes.add("locacao.gerir");
    c.ficha = ficha();
    c.resultado = { id: ID, situacao: "encerrado" };
    const segundo = "000000000000003";
    await expect(devolverLocacao(INICIAL, dados({ imei: segundo }))).rejects.toThrow("redirect:/locacoes/" + ID);
    expect(c.consultas).toEqual([
      ["from", "itens_serializados"], ["select", "id"], ["eq", "unidade_id", LOJA],
      ["eq", "imei", ficha().imei], ["eq", "imei2", segundo], ["limit", 1],
    ]);
    expect(c.rpc.at(-1)).toEqual(["locacao_contrato_devolver", { p_contrato: ID, p_condicao: "avariado", p_motivo: "Tela trincada" }]);
  });
  it("uma falha ao conferir o segundo IMEI impede a devolução", async () => {
    c.permissoes.add("locacao.gerir");
    c.ficha = ficha();
    c.erroConsulta = { code: "503" };
    expect((await devolverLocacao(INICIAL, dados({ imei: "000000000000003" }))).erro).toContain("Não foi possível conferir");
    expect(c.rpc).toEqual([["locacao_contrato", { p_contrato: ID }]]);
  });
  it.each(["avariado", "seminovo"])("confere e registra %s pela função existente", async (condicao) => {
    c.permissoes.add("locacao.gerir");
    c.ficha = ficha();
    c.resultado = { id: ID, situacao: "encerrado" };
    await expect(devolverLocacao(INICIAL, dados({ condicao }))).rejects.toThrow("redirect:/locacoes/" + ID);
    expect(c.rpc.at(-1)).toEqual(["locacao_contrato_devolver", { p_contrato: ID, p_condicao: condicao, p_motivo: "Tela trincada" }]);
  });
});

describe("decisão humana e autorização individual",()=>{
  const decisao=(extra:Record<string,string>={})=>form({contrato:ID,decisao:"aprovada",motivo:"Conferência de exemplo",etag:"a".repeat(32),confirmacao:"sim",...extra});
  const alcada=(extra:Record<string,string>={})=>form({vinculo:ITEM,unidade:LOJA,ativo:"sim",motivo:"Autorização de exemplo",confirmacao:"sim",...extra});
  it("vendedor só solicita; gerente comum não altera alçada e decisão depende da recusa do banco",async()=>{
    c.permissoes.add("locacao.vender");
    expect((await decidirCreditoLocacao(INICIAL,decisao())).erro).toContain("não autorizada");
    expect((await definirAlcadaLocacao(INICIAL,alcada())).erro).toContain("não autorizada");
    c.permissoes.add("locacao.gerir");
    expect((await definirAlcadaLocacao(INICIAL,alcada())).erro).toContain("não autorizada");
    expect(c.rpc).toEqual([]);
    c.erroRPC={code:"42501"};
    expect((await decidirCreditoLocacao(INICIAL,decisao())).erro).toContain("não autorizada");
    expect(c.rpc).toEqual([["locacao_credito_decidir",{p_contrato:ID,p_decisao:"aprovada",p_motivo:"Conferência de exemplo",p_etag:"a".repeat(32)}]]);
  });
  it("autoridade confirmada pelo banco registra decisão exata e alçada de loja do turno; sem confirmação não envia",async()=>{
    c.permissoes=new Set(["locacao.gerir","locacao.planos"]);
    expect((await decidirCreditoLocacao(INICIAL,decisao({confirmacao:"nao"}))).erro).toContain("Confira");
    expect((await decidirCreditoLocacao(INICIAL,decisao({etag:"ruim"}))).erro).toContain("Confira");
    expect((await definirAlcadaLocacao(INICIAL,alcada({confirmacao:"nao"}))).erro).toContain("Confirme");
    expect(c.rpc).toEqual([]);
    c.unidade=ITEM;
    expect((await definirAlcadaLocacao(INICIAL,alcada())).erro).toContain("loja do turno mudou");
    c.unidade=LOJA;
    for(const f of [alcada({unidade:"ruim"}),alcada()]) { if(f.get("unidade")===LOJA)f.append("unidade",ITEM); expect((await definirAlcadaLocacao(INICIAL,f)).erro).toContain("Confirme"); }
    const ausente=alcada();ausente.delete("unidade");expect((await definirAlcadaLocacao(INICIAL,ausente)).erro).toContain("Confirme");
    expect(c.rpc).toEqual([]);
    c.resultado="aprovada";
    await expect(decidirCreditoLocacao(INICIAL,decisao())).rejects.toThrow("redirect:/locacoes/"+ID);
    c.resultado=true;
    await expect(definirAlcadaLocacao(INICIAL,alcada())).rejects.toThrow("redirect:/locacoes/credito");
    expect(c.rpc.at(-1)).toEqual(["locacao_credito_alcada_definir",{p_vinculo:ITEM,p_unidade:LOJA,p_ativo:true,p_motivo:"Autorização de exemplo"}]);
    c.erroRPC={code:"OR033"};
    await expect(decidirCreditoLocacao(INICIAL,decisao())).rejects.toThrow("redirect:/conta/confirmar?volta=%2Flocacoes%2F"+ID);
    await expect(definirAlcadaLocacao(INICIAL,alcada())).rejects.toThrow("redirect:/conta/confirmar?volta=%2Flocacoes%2Fcredito");
  });
});


it("B1 flag fechada não emite link; emissão autorizada entrega fragmento e somente hash ao banco",async()=>{
 vi.stubEnv("NEXT_PUBLIC_APP_URL","https://ora.example");
 vi.stubEnv("ORA_LOCACAO_SOLICITACAO","");
 c.permissoes.add("locacao.gerir");c.resultado=true;
 const dados=form({contrato:ID,unidade:LOJA,etag:"a".repeat(32),operacao:"criar"});
 try{
 expect((await gerenciarSolicitacaoLocacao({erro:"",link:""},dados)).link).toBe("");expect(c.rpc).toEqual([]);
 vi.stubEnv("ORA_LOCACAO_SOLICITACAO","1");
 const r=await gerenciarSolicitacaoLocacao({erro:"",link:""},dados);
 expect(r.link).toMatch(/^https:\/\/ora\.example\/solicitacao-locacao#[A-Za-z0-9_-]{43}$/);
 expect(c.rpc[0]).toEqual(["locacao_solicitacao_criar",{p_contrato:ID,p_unidade:LOJA,p_etag:"a".repeat(32),p_token_hash:expect.stringMatching(/^[0-9a-f]{64}$/),p_ttl:15}]);
 expect(JSON.stringify(c.rpc)).not.toContain(r.link.split("#")[1]);
 expect((await gerenciarSolicitacaoLocacao(r,form({contrato:ID,unidade:LOJA,operacao:"revogar"}))).link).toBe("");
 expect(c.rpc[1]).toEqual(["locacao_solicitacao_revogar",{p_contrato:ID,p_unidade:LOJA}]);
 }finally{vi.unstubAllEnvs();}
});
