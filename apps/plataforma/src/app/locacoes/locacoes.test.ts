// Sessão e RPC simuladas, componentes reais; sem credenciais e sem rede.
import { isValidElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach,describe,expect,it,vi } from "vitest";
const C="00000000-0000-4000-8000-0000000000cc",P="00000000-0000-4000-8000-0000000000aa";
const cenario=vi.hoisted(()=>({permissoes:new Set<string>(),dados:null as unknown,erro:null as null|{code:string},chamadas:[] as [string,unknown][]}));
vi.mock("next/headers",()=>({cookies:async()=>({getAll:()=>[],set:()=>undefined})}));
vi.mock("next/navigation",()=>({notFound:()=>{throw new Error("não encontrado");},redirect:()=>{throw new Error("redirecionou");}}));
vi.mock("../../lib/acesso/sessao",()=>({FalhaDoServico:class extends Error{},obterSessao:async()=>({
  situacao:{unidade_nome:"Loja fictícia",unidade_id:"00000000-0000-4000-8000-0000000000aa"},molde:{permissoes:cenario.permissoes},
  supabase:{rpc:async(nome:string,args:unknown)=>{cenario.chamadas.push([nome,args]);return {data:cenario.dados,error:cenario.erro};}}
})}));
import Locacoes from "./page";
import Contrato from "./[id]/page";
import Condicoes from "./[id]/condicoes/page";
import NovaLocacao from "./nova/page";
import Minuta from "./minuta/page";
import Credito from "./credito/page";
import { MinutaLocacao } from "./minuta/MinutaLocacao";
import { calcularMinuta, EXEMPLO_MINUTA, MARCA_MINUTA } from "../../lib/locacao/minuta";
import Planos from "./planos/page";
import CarteiraLocacoes from "./carteira/page";
import { lerCarteira } from "../../lib/locacao/carteira";
import { lerContratos,lerFicha,lerPaginaContratos } from "../../lib/locacao/consulta";
function texto(v:unknown):string{
  if(Array.isArray(v))return v.map(texto).join(" ");
  if(typeof v==="string"||typeof v==="number")return String(v);
  if(isValidElement<Record<string,unknown>>(v))return Object.values(v.props).map(texto).join(" ");
  if(v&&typeof v==="object")return Object.values(v).map(texto).join(" ");
  return "";
}
const lista=()=>[{id:C,numero:1,situacao:"ativo",cliente_nome:"Cliente fictício",variante_nome:"Aparelho fictício",valor_mensal_centavos:9990,proximo_vencimento:"2027-01-10",parcelas_em_atraso:0,em_atraso_centavos:0}];
const ficha=()=>({id:C,numero:1,situacao:"ativo",cliente_nome:"Cliente fictício",variante_nome:"Aparelho fictício",imei:"000000000000001",valor_mensal_centavos:9990,caucao_centavos:20000,prazo_meses:3,dia_vencimento:10,multa_bp:200,juros_mes_bp:100,versao_contrato:"v1",entregue_em:"2026-12-22T01:30:00.000001+00:00",
  opcao_compra:{modalidade:"incluido_na_ultima",valor_centavos:2000,transferencia_automatica:false},
  parcelas:[{id:P,tipo:"mensalidade",numero:1,vencimento:"2026-12-16",situacao:"paga",valor_centavos:9990,valor_pago_centavos:9990}],
  recebimentos:[],caucao_restituicoes:[],
  preparacao_transferencia:{mensalidades_previstas:3,mensalidades_registradas_pagas:1,mensalidades_com_alocacao_coerente:1,mensalidades_com_valor_a_conferir:0,
    caucao_sem_destinacao_centavos:20000,pedido_registrado:false,posicao_aparelho_coerente:true,bloqueios:["mensalidades_pendentes","conciliacao_externa_pendente"],transferencia_autorizada:false}});
const tela=async(situacao?:string,credito?:string,antes?:string)=>texto(await Locacoes({searchParams:Promise.resolve({situacao,credito,antes})}));
const pagina=()=>({autoridade:false,proximo:null,linhas:lista().map(l=>({...l,numero:String(l.numero),credito:"historico_sem_decisao",pode_decidir:false}))});
const detalhe=async(id=C)=>texto(await Contrato({params:Promise.resolve({id})}));
beforeEach(()=>{cenario.permissoes=new Set();cenario.dados=pagina();cenario.erro=null;cenario.chamadas=[];});
describe("lista e ficha de locação",()=>{
  it("sem permissão não consulta nem lista nem ficha",async()=>{
    expect(await tela()).toContain("Seu papel não consulta locações");expect(await detalhe()).toContain("Seu papel não consulta locações");expect(cenario.chamadas).toEqual([]);
  });
  it("vendedor consulta a loja e filtro válido, sem exibir valores inventados",async()=>{
    cenario.permissoes.add("locacao.vender");
    expect(await tela("ativo")).toContain("Cliente fictício");
    expect(cenario.chamadas).toEqual([["locacao_contratos_pagina",{p_situacao:"ativo",p_limite:50}]]);
    expect(await tela("qualquer")).toContain("Filtro ou página inválida");expect(cenario.chamadas).toHaveLength(1);
  });
  it("vazio é diferente de indisponível ou resposta inválida",async()=>{
    cenario.permissoes.add("locacao.gerir");cenario.dados={autoridade:true,linhas:[],proximo:null};
    expect(await tela()).toContain("Nenhum contrato neste filtro");
    cenario.erro={code:"PGRST202"};expect(await tela()).toContain("Consulta indisponível");
    cenario.erro=null;cenario.dados=[{id:C}];expect(await tela()).toContain("Consulta indisponível");
    expect(await tela()).not.toContain("Nenhum contrato neste filtro");
  });
  it("fila por crédito distingue propostas do mesmo modelo, apenas autoridade tem CTA",async()=>{
    const a={...pagina().linhas[0],numero:"9007199254740993",situacao:"proposta",credito:"aguardando",pode_decidir:true};
    const b={...a,id:P,numero:"9007199254740992",credito:"reprovada",pode_decidir:false};
    cenario.permissoes.add("locacao.gerir");cenario.dados={autoridade:true,proximo:null,linhas:[a,b]};
    let t=await tela("proposta");expect(t).toContain("Aguardando análise humana");expect(t).toContain("Crédito reprovado");expect(t).toContain("Conferir e decidir");expect(t).toContain("9007199254740993");
    cenario.dados={autoridade:true,proximo:null,linhas:[a]};expect(await tela("proposta","aguardando")).toContain("Conferir e decidir");
    expect(cenario.chamadas.at(-1)).toEqual(["locacao_contratos_pagina",{p_situacao:"proposta",p_credito:"aguardando",p_limite:50}]);
    cenario.permissoes=new Set(["locacao.vender"]);cenario.dados={autoridade:false,proximo:null,linhas:[{...a,pode_decidir:false}]};
    t=await tela("proposta","aguardando");expect(t).toContain("Aguardando análise humana");expect(t).not.toContain("Conferir e decidir");
  });
  it("cursor preciso, próximo preserva filtros e resposta inválida não é vazio",async()=>{
    const a={...pagina().linhas[0],numero:"9007199254740993",situacao:"proposta",credito:"aguardando"};
    const rows=Array.from({length:50},(_,i)=>({...a,id:"00000000-0000-4000-8000-"+String(i+1).padStart(12,"0"),numero:(9007199254740993n-BigInt(i)).toString()}));
    cenario.permissoes.add("locacao.vender");cenario.dados={autoridade:false,proximo:rows.at(-1)!.numero,linhas:rows};
    const t=await tela("proposta","aguardando");expect(t).toContain("Mais contratos");expect(t).toContain("situacao=proposta&credito=aguardando&antes="+rows.at(-1)!.numero);
    expect(()=>lerPaginaContratos({autoridade:false,proximo:"2",linhas:[a]},{},50)).toThrow();
    expect(()=>lerPaginaContratos({autoridade:false,proximo:null,linhas:[{...a,numero:9007199254740992}]},{})).toThrow();
    expect(()=>lerPaginaContratos({autoridade:false,proximo:null,linhas:[{...a,pode_decidir:true}]},{})).toThrow();
    expect(await tela("proposta","aguardando","9223372036854775808")).toContain("Filtro ou página inválida");
    cenario.dados={autoridade:false,proximo:null,linhas:[{...a,numero:"9007199254740991"}]};
    expect(await tela("proposta","aguardando","9007199254740992")).toContain("Primeira página");
    expect(cenario.chamadas.at(-1)).toEqual(["locacao_contratos_pagina",{p_situacao:"proposta",p_credito:"aguardando",p_antes_numero:"9007199254740992",p_limite:50}]);
  });
  it("cobrança usa os encargos do banco e não soma as pagas nem exibe totais parciais",async()=>{
    const f=ficha();
    const aberta={...f.parcelas[0],id:"00000000-0000-4000-8000-0000000000b2",numero:2,situacao:"aberta",valor_pago_centavos:null,dias_atraso:20,valor_atualizado_centavos:10257};
    cenario.permissoes.add("locacao.gerir");
    cenario.dados={...f,parcelas:[...f.parcelas,aberta]};
    const t=(await detalhe()).replaceAll("\u00a0"," ");
    expect(t).toContain("Encargos R$ 2,67");
    expect(t).toContain("Total vencido atualizado R$ 102,57");
    cenario.dados={...f,parcelas:[{...aberta,valor_atualizado_centavos:null}]};
    expect(await detalhe()).toContain("Total a conferir");
    cenario.permissoes=new Set(["locacao.vender"]);
    cenario.dados={...f,parcelas:[aberta],preparacao_transferencia:null};
    expect(await detalhe()).not.toContain("Cobrança de mensalidades vencidas");
  });
  it("mostra a data local do registro da referência manual, sem reproduzir o documento",async()=>{
    cenario.permissoes.add("locacao.vender");
    cenario.dados={...ficha(),preparacao_transferencia:null,assinatura_referencia:"DOCUMENTO-FICTICIO"};
    const t=await detalhe();
    expect(t).toContain("Referência do contrato assinado");
    expect(t).toContain("Registrada na entrega em 21/12/2026");
    expect(t).not.toContain("DOCUMENTO-FICTICIO");
    cenario.dados={...ficha(),situacao:"proposta",entregue_em:null,preparacao_transferencia:null};
    expect(await detalhe()).toContain("Sem entrega registrada");
  });
  it("rejeita data inválida ou incompatível com o estado do contrato",()=>{
    const f=ficha();
    for(const entregue_em of [undefined,null,"2026-02-30T12:00:00Z","sem-data","2026-12-22T01:30:00"])
      expect(()=>lerFicha({...f,entregue_em},C,true)).toThrow();
    expect(()=>lerFicha({...f,situacao:"cancelado"},C,true)).toThrow();
  });
  it("gerência vê parcelas e impedimentos, nunca um botão de transferir",async()=>{
    cenario.permissoes.add("locacao.gerir");cenario.dados=ficha();
    const t=await detalhe();for(const x of ["Locação nº 1","Transferência ainda não autorizada","Mensalidades pendentes","Conciliação externa pendente","R$ 99,90"])expect(t).toContain(x);
    expect(cenario.chamadas).toEqual([["locacao_contrato",{p_contrato:C}]]);
  });
  it("vendedor não recebe o recorte de conferência gerencial",async()=>{
    cenario.permissoes.add("locacao.vender");cenario.dados={...ficha(),preparacao_transferencia:null};
    expect(await detalhe()).toContain("Locação nº 1");expect(await detalhe()).not.toContain("Conferência para transferência");
    cenario.dados=ficha();expect(await detalhe()).toContain("Não foi possível consultar o contrato");
  });
  it("identificador inválido ou contrato alheio não revela a ficha",async()=>{
    cenario.permissoes.add("locacao.gerir");await expect(detalhe("ruim")).rejects.toThrow("não encontrado");expect(cenario.chamadas).toEqual([]);
    cenario.erro={code:"P0002"};await expect(detalhe()).rejects.toThrow("não encontrado");
  });
  it("parser recusa duplicidade, valores ausentes, data inválida e autorização inesperada",()=>{
    expect(()=>lerContratos([...lista(),...lista()])).toThrow();
    expect(()=>lerContratos([{...lista()[0],valor_mensal_centavos:undefined}])).toThrow();
    expect(()=>lerContratos([{...lista()[0],proximo_vencimento:"2027-02-30"}])).toThrow();
    const f=ficha();expect(()=>lerFicha({...f,preparacao_transferencia:{...f.preparacao_transferencia,transferencia_autorizada:true}},C,true)).toThrow();
  });
});

describe("entrada nas operações de locação",()=>{
  it("atalhos e páginas respeitam permissões distintas",async()=>{
    cenario.permissoes.add("locacao.vender");
    expect(await tela()).toContain("/locacoes/nova");
    expect(await tela()).not.toContain("/locacoes/planos");
    expect(texto(await Planos({searchParams:Promise.resolve({})}))).toContain("Seu papel não gerencia planos");
    cenario.permissoes=new Set(["locacao.gerir"]);
    expect(texto(await NovaLocacao())).toContain("Seu papel não cria propostas");
    cenario.permissoes.add("locacao.planos");expect(await tela()).toContain("/locacoes/planos");
  });
  it("nova proposta não apresenta formulário quando planos estão ausentes ou ilegíveis",async()=>{
    cenario.permissoes.add("locacao.vender");cenario.dados=[];
    expect(texto(await NovaLocacao())).toContain("Nenhum plano ativo");
    cenario.dados=[{id:C}];expect(texto(await NovaLocacao())).toContain("Consulta de planos indisponível");
  });
  it("entrega somente na proposta e recebimento somente para gerência com mensalidades abertas",async()=>{
    cenario.permissoes.add("locacao.vender");
    cenario.dados={...ficha(),situacao:"proposta",entregue_em:null,parcelas:[],preparacao_transferencia:null};
    expect(await detalhe()).not.toContain("Registrar entrega");
    expect(await detalhe()).toContain("Entrega bloqueada");
    cenario.dados={...(cenario.dados as object),credito:{estado:"aprovada",pode_decidir:false,etag:null,motivo:null}};
    expect(await detalhe()).toContain("Registrar entrega");
    expect(await detalhe()).toContain("Cancelar proposta");
    expect(await detalhe()).not.toContain("Registrar recebimento");
    cenario.dados={...ficha(),preparacao_transferencia:null};
    expect(await detalhe()).not.toContain("Registrar entrega");
    expect(await detalhe()).not.toContain("Cancelar proposta");
    cenario.permissoes=new Set(["locacao.gerir"]);
    const f=ficha();cenario.dados={...f,parcelas:[{...f.parcelas[0],situacao:"aberta",valor_pago_centavos:null}]};
    expect(await detalhe()).toContain("Registrar recebimento");
    expect(await detalhe()).not.toContain("Registrar entrega");
  });
});

it("manifestação só na última mensalidade, com opção contratada e gerência; não repete pedido existente",async()=>{
  cenario.permissoes.add("locacao.gerir");
  const f=ficha();
  cenario.dados=f;
  expect(await detalhe()).not.toContain("Manifestação de compra");
  const mens=[1,2,3].map(n=>({...f.parcelas[0],id:"00000000-0000-4000-8000-0000000000b"+n,numero:n,situacao:n===3?"aberta":"paga",valor_pago_centavos:n===3?null:9990}));
  const habilitada={...f,parcelas:mens,preparacao_transferencia:{...f.preparacao_transferencia,mensalidades_registradas_pagas:2,mensalidades_com_alocacao_coerente:2}};
  cenario.dados=habilitada;
  expect(await detalhe()).toContain("Manifestação de compra");
  cenario.dados={...habilitada,prazo_meses:4};
  expect(await detalhe()).not.toContain("Manifestação de compra");
  cenario.dados={...habilitada,preparacao_transferencia:{...habilitada.preparacao_transferencia,pedido_registrado:true}};
  expect(await detalhe()).not.toContain("Manifestação de compra");
  cenario.dados={...habilitada,opcao_compra:{modalidade:null,valor_centavos:null,transferencia_automatica:false}};
  expect(await detalhe()).not.toContain("Manifestação de compra");
  cenario.permissoes=new Set(["locacao.vender"]);cenario.dados={...habilitada,preparacao_transferencia:null};
  expect(await detalhe()).not.toContain("Manifestação de compra");
});

describe("histórico financeiro e operações inversas",()=>{
  const R="00000000-0000-4000-8000-0000000000dd";
  const recibo={id:R,meio:"pix",origem:"parcela",valor_centavos:9990,pago_em:"2026-12-16",referencia:"REC-FICTICIO",desfeito:false,tipo_compensacao:null,comprovante_compensacao:null,alocacoes:[{parcela_id:P,valor_centavos:9990}]};
  it("gerência vê a alocação e compensa só mensalidade ativa não desfeita; vendedor não vê histórico",async()=>{
    cenario.permissoes.add("locacao.gerir");
    const f=ficha();cenario.dados={...f,recebimentos:[recibo]};
    const t=await detalhe();expect(t).toContain("Histórico de recebimentos");expect(t).toContain("REC-FICTICIO");expect(t).toContain("Compensar recebimento");
    cenario.dados={...f,recebimentos:[{...recibo,desfeito:true,tipo_compensacao:"correcao_registro",comprovante_compensacao:"PROVA-FICTICIA"}]};
    expect(await detalhe()).toContain("Registro corrigido");expect(await detalhe()).not.toContain("Compensar recebimento");
    cenario.dados={...f,recebimentos:[{...recibo,meio:"dinheiro"}]};expect(await detalhe()).not.toContain("Compensar recebimento");
    cenario.permissoes.add("caixa.conferir");expect(await detalhe()).toContain("Compensar recebimento");
    cenario.permissoes=new Set(["locacao.vender"]);cenario.dados={...f,preparacao_transferencia:null};expect(await detalhe()).not.toContain("Histórico de recebimentos");
  });
  it("restituição só após retorno, com saldo registrado e permissão do proprietário",async()=>{
    cenario.permissoes=new Set(["locacao.gerir","locacao.planos"]);const f=ficha();
    cenario.dados=f;expect(await detalhe()).not.toContain("Registrar restituição de caução");
    cenario.dados={...f,situacao:"encerrado"};expect(await detalhe()).toContain("Registrar restituição de caução");
    cenario.permissoes.delete("locacao.planos");expect(await detalhe()).not.toContain("Registrar restituição de caução");
    cenario.permissoes.add("locacao.planos");cenario.dados={...f,situacao:"encerrado",preparacao_transferencia:{...f.preparacao_transferencia,caucao_sem_destinacao_centavos:0}};
    expect(await detalhe()).not.toContain("Registrar restituição de caução");
  });
  it("histórico incompleto, alocação divergente e exposição ao vendedor falham, não viram zero",()=>{
    const f=ficha();expect(()=>lerFicha({...f,recebimentos:undefined},C,true)).toThrow();
    expect(()=>lerFicha({...f,recebimentos:[{...recibo,valor_centavos:1}]},C,true)).toThrow();
    expect(()=>lerFicha({...f,preparacao_transferencia:null,recebimentos:[recibo]},C,false)).toThrow();
  });
});

describe("carteira de locação",()=>{
  const A="00000000-0000-4000-8000-0000000000a1",B="00000000-0000-4000-8000-0000000000b1";
  const linha=(grupo:string,valor:number,quantidade=1,id=A,nome="Loja A")=>({unidade_id:id,unidade_nome:nome,grupo,quantidade,valor_centavos:valor});
  const dados=()=>[linha("vencido_ate_5_dias",9990),linha("vencido_mais_de_30_dias",19980,2,B,"Loja B"),linha("recebido_no_mes",29990),linha("a_vencer_30_dias",9990)];
  it("apenas gerência consulta; vendedor não vê atalho nem chama RPC",async()=>{
    cenario.permissoes.add("locacao.vender");expect(await tela()).not.toContain("/locacoes/carteira");
    cenario.chamadas=[];expect(texto(await CarteiraLocacoes())).toContain("Seu papel não consulta a carteira");expect(cenario.chamadas).toEqual([]);
    cenario.permissoes.add("locacao.gerir");expect(await tela()).toContain("/locacoes/carteira");
  });
  it("soma principais vencidos por faixa e loja sem tratar recebido como receita",async()=>{
    cenario.permissoes.add("locacao.gerir");cenario.dados=dados();
    const t=texto(await CarteiraLocacoes());
    expect(t).toContain("Principal vencido");expect(t).toContain("R$ 299,70");expect(t).toContain("Loja B");expect(t).toContain("não representam receita");
    expect(cenario.chamadas).toEqual([["locacao_carteira",{}]]);
    expect(lerCarteira(dados()).atraso).toEqual({quantidade:3,valor:29970});
  });
  it("vazio legítimo e falha de leitura são diferentes",async()=>{
    cenario.permissoes.add("locacao.gerir");cenario.dados=[];expect(texto(await CarteiraLocacoes())).toContain("Nenhuma parcela no escopo");
    cenario.erro={code:"PGRST202"};expect(texto(await CarteiraLocacoes())).toContain("Carteira indisponível");
    cenario.erro=null;cenario.dados=[linha("inexistente",10)];expect(texto(await CarteiraLocacoes())).toContain("Carteira indisponível");
  });
  it("rejeita duplicidade, loja alheia ao filtro, valores inválidos e grupos desconhecidos",()=>{
    const a=dados();expect(()=>lerCarteira([...a,a[0]])).toThrow();expect(()=>lerCarteira(a,A)).toThrow();
    expect(()=>lerCarteira([linha("recebido_no_mes",-1)])).toThrow();expect(()=>lerCarteira([linha("recebido_no_mes",1,0)])).toThrow();
    expect(()=>lerCarteira([linha("desconhecido",10)])).toThrow();
  });
});

it("ficha apresenta condições congeladas e falha se prazo, versão ou encargos não forem válidos",async()=>{
  cenario.permissoes.add("locacao.vender");
  const f={...ficha(),situacao:"proposta",entregue_em:null,parcelas:[],preparacao_transferencia:null};
  cenario.dados=f;
  const t=await detalhe();
  for(const v of ["Prazo","3 meses","Dia de vencimento","Multa por atraso","2,00%","Juros mensais","1,00%","Versão do contrato","v1"])expect(t).toContain(v);
  const invalidos=[{prazo_meses:0},{dia_vencimento:31},{multa_bp:201},{juros_mes_bp:101},{versao_contrato:""},{valor_mensal_centavos:undefined}];
  for(const invalido of invalidos)expect(()=>lerFicha({...f,...invalido},C,false)).toThrow();
  cenario.dados={...f,versao_contrato:""};expect(await detalhe()).toContain("Não foi possível consultar o contrato");expect(await detalhe()).not.toContain("Registrar entrega");
});

describe("minuta fictícia, não contrato", () => {
  it("somente permissões atuais da locação; sem RPC ou formulário de entrega/assinatura", async () => {
    expect(texto(await Minuta())).toContain("Seu papel não consulta locações");
    expect(cenario.chamadas).toEqual([]);
    for (const permissao of ["locacao.vender", "locacao.gerir"]) {
      cenario.permissoes = new Set([permissao]);
      cenario.chamadas = [];
      const a = await Minuta();
      expect(texto(a)).not.toContain("Seu papel não consulta locações");
      expect(cenario.chamadas).toEqual([]);
      expect(await tela()).toContain("Minuta fictícia");
    }
  });
  it("imprimível, aviso permanente e sem assinatura, cliente real ou captura", () => {
    const html = renderToStaticMarkup(MinutaLocacao());
    expect(html.split(MARCA_MINUTA).length).toBe(3);
    expect(html).toContain("Imprimir ou salvar minuta em PDF");
    for (const s of ["minuta-ficticia-v1", "Não definido", "Segunda verificação de identidade", "sem números reais", "não somar novamente", "não transfere propriedade automaticamente"]) expect(html).toContain(s);
    expect(html).not.toContain("<form");
    expect(html).not.toContain("<input");
  });
  it("reaproveita as condições congeladas, total sem dupla contagem e caução/entrada separadas", () => {
    const c = EXEMPLO_MINUTA;
    expect(calcularMinuta(c)).toEqual({ mensalidades: 119880, entradaSugerida: 44970, primeiraMaisCaucao: 29990, totalDevolver: 119880, totalExercer: 119880, residualSeparado: 0 });
    expect(calcularMinuta({ ...c, modalidade: "residual_separado", preco: 25000, caucao: 0 })).toMatchObject({ totalDevolver: 119880, totalExercer: 144880, primeiraMaisCaucao: 9990 });
    expect(calcularMinuta({ ...c, modalidade: null, preco: null }).totalExercer).toBeNull();
    for (const x of [{ ...c, prazo: 2 }, { ...c, modalidade: "residual_separado", preco: 0 }, { ...c, mensalidade: 9990.1 }, { ...c, juros: 101 }, { ...c, preco: 10000 }]) expect(() => calcularMinuta(x)).toThrow();
  });
});

it("só servidor sinaliza alçada; vendedor acompanha, proposta reprovada ou pendente não entrega",async()=>{
  const base={...ficha(),situacao:"proposta",entregue_em:null,parcelas:[],preparacao_transferencia:null};
  cenario.permissoes.add("locacao.vender");
  cenario.dados={...base,credito:{estado:"aguardando",pode_decidir:false,etag:null,motivo:null}};
  expect(await detalhe()).toContain("Aguardando análise humana");
  expect(await detalhe()).not.toContain("Registrar entrega");
  cenario.dados={...base,credito:{estado:"reprovada",pode_decidir:false,etag:null,motivo:null}};
  expect(await detalhe()).toContain("Crédito reprovado");
  expect(await detalhe()).not.toContain("Registrar entrega");
});

it("lista de alçadas só pelo Dono, resposta do banco sem acesso não mostra gerente",async()=>{
  cenario.permissoes.add("locacao.gerir");
  expect(texto(await Credito())).toContain("Somente o Dono");
  expect(cenario.chamadas).toEqual([]);
  cenario.permissoes.add("locacao.planos");
  cenario.dados=[{vinculo:P,nome:"Gerente fictício",ativo:false}];
  expect(texto(await Credito())).toContain("Gerente fictício");
  expect(cenario.chamadas).toEqual([["locacao_credito_alcadas",undefined]]);
  cenario.erro={code:"42501"};
  expect(texto(await Credito())).not.toContain("Gerente fictício");
});


describe("resumo não contratual de condições aprovadas", () => {
  const proposta = () => ({...ficha(), situacao:"proposta", entregue_em:null, parcelas:[], preparacao_transferencia:null,
    credito:{estado:"aprovada",pode_decidir:false,etag:null,motivo:null}});
  const imprimir = (id=C) => Condicoes({params:Promise.resolve({id})});
  it("nega sem papel e ID inválido antes da leitura", async () => {
    await expect(imprimir()).rejects.toThrow("não encontrado");
    cenario.permissoes.add("locacao.vender");
    await expect(imprimir("inválido")).rejects.toThrow("não encontrado");
    expect(cenario.chamadas).toEqual([]);
  });
  it("lê a proposta novamente, sem expor cliente, IMEI ou valores de outro registro; só aprovada", async () => {
    cenario.permissoes.add("locacao.vender");
    cenario.dados=proposta();
    const t=texto(await imprimir());
    expect(cenario.chamadas).toEqual([["locacao_contrato",{p_contrato:C}]]);
    expect(t).toContain("RESUMO NÃO CONTRATUAL");
    expect(t).toContain("Imprimir condições aprovadas");
    expect(t).toContain("299,70");
    expect(t).toContain("299,90");
    expect(t).not.toContain("Cliente fictício");
    expect(t).not.toContain("000000000000001");
    expect(await detalhe()).toContain("Ver condições aprovadas para impressão");
    for(const estado of ["aguardando","reprovada","desatualizada"]){
      cenario.dados={...proposta(),credito:{estado,pode_decidir:false,etag:null,motivo:null}};
      await expect(imprimir()).rejects.toThrow("não encontrado");
      expect(await detalhe()).not.toContain("Ver condições aprovadas para impressão");
    }
    cenario.dados=ficha();
    await expect(imprimir()).rejects.toThrow("não encontrado");
    cenario.dados={...proposta(),id:P};
    await expect(imprimir()).rejects.toThrow("não encontrado");
    cenario.erro={code:"P0002"};
    await expect(imprimir()).rejects.toThrow("não encontrado");
  });
  it("residual separado soma uma vez; opção não contratada não inventa valor", async () => {
    cenario.permissoes.add("locacao.gerir");
    // A RPC da gerência inclui o diagnóstico de transferência mesmo em proposta.
    // Resposta incompleta deve continuar recusada, nunca contornar lerFicha.
    cenario.dados=proposta();
    await expect(imprimir()).rejects.toThrow("não encontrado");
    const gerencial={...proposta(),preparacao_transferencia:{
      mensalidades_previstas:3,mensalidades_registradas_pagas:0,mensalidades_com_alocacao_coerente:0,mensalidades_com_valor_a_conferir:0,
      caucao_sem_destinacao_centavos:0,pedido_registrado:false,posicao_aparelho_coerente:false,
      bloqueios:["contrato_nao_ativo","mensalidades_pendentes","posicao_aparelho_divergente","conciliacao_externa_pendente"],transferencia_autorizada:false
    }};
    cenario.dados={...gerencial,opcao_compra:{modalidade:"residual_separado",valor_centavos:2000,transferencia_automatica:false}};
    expect(texto(await imprimir())).toContain("319,70");
    cenario.dados={...gerencial,opcao_compra:{modalidade:null,valor_centavos:null,transferencia_automatica:false}};
    expect(texto(await imprimir())).toContain("Não contratado");
  });
});
