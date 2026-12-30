// A central de integrações do Dono (INTEG-CENTRAL; ADR-026) montada com a sessão e o Supabase SIMULADOS: nenhuma
// credencial, nenhuma rede, valores FICTÍCIOS. Confere quem abre, o que a tela mostra (a situação, o que falta, a
// documentação, o final da chave e nunca o valor) e o que a ação manda ao banco. As regras do banco (o cofre, a
// auditoria sem o valor, os papéis) estão provadas em packages/banco/src/central-de-integracoes.test.ts.
import { isValidElement, type ReactElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const LOJA = "00000000-0000-4000-8000-0000000000cc";
const DONO = "00000000-0000-4000-8000-0000000000aa";
/** A rede da loja do turno e outra rede do mesmo Dono (a RLS deixa ler as leituras das duas). */
const REDE = "00000000-0000-4000-8000-0000000000d1";
const OUTRA_REDE = "00000000-0000-4000-8000-0000000000d2";
const COLADA = "chave-ficticia-colada-9876";

type Resposta = { data: unknown; error: unknown };
const cenario = vi.hoisted(() => ({
  permissoes: new Set<string>(),
  vinculos: [] as { papel: string; escopo: string; unidade_id: string | null }[],
  chamadas: [] as { nome: string; argumentos: Record<string, unknown> }[],
  respostas: {} as Record<string, { data: unknown; error: null | { code: string; message?: string } }>,
  /**
   * As tabelas lidas pela sessão (15/12: a rede da loja do turno e a última leitura do estoque da Nogle dela) e a resposta de
   * cada uma, com as linhas na ordem da consulta; o eq() filtra como o banco. "lanca": a consulta lança.
   */
  consultas: [] as string[],
  unidades: { data: [], error: null } as Resposta | "lanca",
  leituras: { data: [], error: null } as Resposta | "lanca",
}));

vi.mock("next/headers", () => ({ cookies: async () => ({ getAll: () => [], set: () => undefined }) }));
vi.mock("next/navigation", () => ({ redirect: (destino: string) => { throw new Error(`redirecionou para ${destino}`); } }));

type Consulta = {
  select: () => Consulta; order: () => Consulta; eq: (campo: string, valor: unknown) => Consulta;
  limit: (quantas: number) => Promise<Resposta>; maybeSingle: () => Promise<Resposta>;
};
const sessaoFicticia = {
  get molde() { return { permissoes: { has: (p: string) => cenario.permissoes.has(p) }, nome: "Dono de teste", vinculos: cenario.vinculos, pendencias: { aprovacoes: 0, notas: 0 } }; },
  usuario: { id: DONO },
  situacao: { usuario_ativo: true, sessao_no_turno: true, unidade_id: LOJA, unidade_nome: "Santa Cândida (teste)", turno_termina_em: "2026-12-03T23:00:00Z" },
  supabase: {
    rpc: async (nome: string, argumentos: Record<string, unknown> = {}) => {
      cenario.chamadas.push({ nome, argumentos });
      return cenario.respostas[nome] ?? { data: null, error: null };
    },
    from: (tabela: string) => {
      cenario.consultas.push(tabela);
      const resposta = tabela === "unidades" ? cenario.unidades : cenario.leituras;
      const filtros: [string, unknown][] = [];
      const responder = (): Promise<Resposta> => {
        if (resposta === "lanca") return Promise.reject(new Error("rede fora do ar"));
        if (!Array.isArray(resposta.data)) return Promise.resolve(resposta);
        const linhas = resposta.data.filter((l: Record<string, unknown>) => filtros.every(([campo, valor]) => l[campo] === valor));
        return Promise.resolve({ ...resposta, data: linhas });
      };
      const consulta: Consulta = {
        select: () => consulta, order: () => consulta,
        eq: (campo, valor) => { filtros.push([campo, valor]); return consulta; },
        limit: (quantas) => responder().then((r) => (Array.isArray(r.data) ? { ...r, data: r.data.slice(0, quantas) } : r)),
        maybeSingle: () => responder().then((r) => (Array.isArray(r.data) ? { ...r, data: r.data[0] ?? null } : r)),
      };
      return consulta;
    },
  },
};
vi.mock("../../lib/acesso/sessao", () => ({
  FalhaDoServico: class extends Error { constructor(etapa: string) { super(`Falha ao consultar o serviço (${etapa})`); } },
  obterSessao: async () => sessaoFicticia,
}));

import { RespostaInesperada } from "../../lib/financeiro/painel";
import { gravarChave, gravarTipoDaNogle } from "./acoes";
import CentralDeIntegracoes from "./page";

/** Os componentes da própria tela, que os ajudantes abaixo chamam para ver o que eles mostram. */
const DA_TELA = ["CartaoNfse", "CartaoDaIntegracao", "LinhaDaVariavel", "ConfigurarAsaas", "ConfigurarTipoDaNogle", "ConfigurarNogle"];
/** O texto da árvore; os componentes da própria tela são chamados para ver o que eles mostram. */
function texto(v: unknown): string {
  if (Array.isArray(v)) return v.map(texto).join(" ");
  if (typeof v === "string" || typeof v === "number") return String(v);
  if (isValidElement<Record<string, unknown>>(v)) {
    if (typeof v.type === "function" && DA_TELA.includes(v.type.name)) return texto((v.type as (p: unknown) => unknown)(v.props));
    return Object.values(v.props).map(texto).join(" ");
  }
  if (v && typeof v === "object") return Object.values(v).map(texto).join(" ");
  return "";
}
/** Os elementos da árvore que passam no filtro (com os componentes da tela abertos). */
function elementos(v: unknown, filtro: (e: ReactElement<Record<string, unknown>>) => boolean): ReactElement<Record<string, unknown>>[] {
  if (Array.isArray(v)) return v.flatMap((x) => elementos(x, filtro));
  if (!isValidElement<Record<string, unknown>>(v)) return [];
  if (typeof v.type === "function" && DA_TELA.includes(v.type.name)) return elementos((v.type as (p: unknown) => unknown)(v.props), filtro);
  return [...(filtro(v) ? [v] : []), ...Object.values(v.props).flatMap((p) => elementos(p, filtro))];
}
const arvore = async (parametros: Record<string, string> = {}) => await CentralDeIntegracoes({ searchParams: Promise.resolve(parametros) }) as ReactElement;
const tela = async (parametros: Record<string, string> = {}) => texto(await arvore(parametros));
const destinoDe = async (acao: Promise<unknown>) => {
  try { await acao; } catch (e) { return (e as Error).message.replace("redirecionou para ", ""); }
  throw new Error("a ação não redirecionou");
};
const formulario = (campos: Record<string, string>) => {
  const f = new FormData();
  for (const [k, v] of Object.entries(campos)) f.set(k, v);
  return f;
};

const CENTRAL_VAZIA = { data: { chaves: [], relato: null }, error: null };
const comoDono = () => {
  cenario.permissoes = new Set(["integracoes.chaves"]);
  cenario.vinculos = [{ papel: "dono", escopo: "organizacao", unidade_id: null }];
};
/** Uma linha de connect_leituras_nogle (por padrão, da rede da loja do turno). */
const leitura = (lidaEm: string, falhas = 0, organizacao = REDE) => ({ organizacao_id: organizacao, lida_em: lidaEm, falhas });

beforeEach(() => {
  cenario.permissoes = new Set();
  cenario.vinculos = [{ papel: "gerente", escopo: "unidade", unidade_id: LOJA }];
  cenario.chamadas = [];
  cenario.respostas = { integracoes_central: CENTRAL_VAZIA };
  cenario.consultas = [];
  cenario.unidades = { data: [{ id: LOJA, organizacao_id: REDE }], error: null };
  cenario.leituras = { data: [], error: null };
});
afterEach(() => { vi.useRealTimers(); });

describe("quem abre a central", () => {
  it("gerente (e qualquer papel sem a permissão): o aviso, sem perguntar nada ao banco", async () => {
    const t = await tela();
    expect(t).toContain("Sem permissão");
    expect(t).toContain("Só o Dono cola e troca as chaves das integrações.");
    expect(t).not.toContain("O banco desta instalação");
    expect(cenario.chamadas).toEqual([]);
    expect(cenario.consultas).toEqual([]);
  });

  it("o Dono num banco ainda sem a central (sem a permissão): o aviso diz que as chaves continuam no servidor", async () => {
    cenario.vinculos = [{ papel: "dono", escopo: "organizacao", unidade_id: null }];
    const t = await tela();
    expect(t).toContain("Sem permissão");
    expect(t).toContain("O banco desta instalação ainda não tem a central de integrações");
    expect(cenario.chamadas).toEqual([]);
    expect(cenario.consultas).toEqual([]);
  });

  it("o Dono: a central, um cartão por integração da matriz", async () => {
    comoDono();
    const t = await tela();
    expect(cenario.chamadas).toEqual([{ nome: "integracoes_central", argumentos: {} }]);
    expect(cenario.consultas).toEqual(["unidades", "connect_leituras_nogle"]);
    for (const nome of ["Nogle (Ora Connect)", "Asaas (Pix, cartão e link de pagamento)", "WhatsApp Business Platform (Cloud API)", "Mercado Livre", "Emissor fiscal de mercadorias (Base ERP)"]) {
      expect(t).toContain(nome);
    }
    expect(t).not.toContain("Sem permissão");
  });

  it("falha do banco é erro da tela (nunca \"sem chave\"); resposta fora da forma também", async () => {
    comoDono();
    cenario.respostas.integracoes_central = { data: null, error: { code: "57014" } };
    await expect(tela()).rejects.toThrow(/integracoes/);
    cenario.respostas.integracoes_central = { data: { chaves: [{ nome: "NOGLE_ACCESS_KEY" }], relato: null }, error: null };
    await expect(tela()).rejects.toThrow(RespostaInesperada);
  });
});

describe("o que a central mostra", () => {
  beforeEach(comoDono);

  it("sem chave nem conferência: todas aguardando chave, o que falta, a documentação oficial e o aviso da conferência", async () => {
    const t = await tela();
    expect(t).toContain("O servidor ainda não conferiu as integrações");
    expect(t).toContain("Aguardando chave");
    expect(t).not.toContain("Ligada ");
    expect(t).toContain("Não conferida");
    expect(t).not.toContain("Falta: NOGLE_API_BASE_URL");
    expect(t).toContain("NF-e modelo 55 de mercadorias: Base ERP");
    expect(t).toContain("NFS-e de serviços: Asaas");
    const links = elementos(await arvore(), (e) => e.type === "a").map((e) => [e.props.href, e.props.target, e.props.rel]);
    expect(links).toContainEqual(["https://docs.nogle.tech/", "_blank", "noopener noreferrer"]);
    expect(links).toContainEqual(["https://docs.asaas.com/", "_blank", "noopener noreferrer"]);
  });

  it("a chave colada aparece só pelo final e pela data; o formulário manda o valor por POST, num campo de senha", async () => {
    cenario.respostas.integracoes_central = {
      data: { chaves: [{ nome: "NOGLE_ACCESS_KEY", final: "9876", gravada_em: "2026-12-03T20:33:49Z", gravada_por: "Dono de teste" }], relato: null }, error: null,
    };
    const raiz = await arvore();
    const t = texto(raiz);
    expect(t).toContain("••••9876");
    expect(t).toContain("colada em 03/12/2026 17:33");
    expect(t).toContain("por Dono de teste");
    expect(t).toContain("Trocar chave de acesso (opcional)");
    const formularios = elementos(raiz, (e) => e.type === "form");
    // Um formulário por integração da central (12 desde a IA pela API da Claude, 04/12; ADR-031); a Asaas tem dois enquanto
    // falta o e-mail dos avisos (14/12: o ambiente sai da chave, sem campo): a chave de API e o e-mail; a Nogle tem dois desde
    // 15/12: o tipo da chave (a escolha fechada) e as outras chaves.
    expect(formularios.length).toBe(16);
    expect(formularios.filter(f => f.props.action === gravarTipoDaNogle)).toHaveLength(1);
    expect(formularios.every(f => f.props.action === gravarChave || f.props.action === gravarTipoDaNogle)).toBe(true);
    const campos = elementos(raiz, (e) => e.type === "input" && e.props.name === "valor");
    // Toda chave vai num campo de senha; o e-mail dos avisos da Asaas não é segredo, nem o tipo da chave da Nogle (três rádios
    // com o valor fixo da lista).
    expect(campos.map((c) => c.props.type).sort()).toEqual(["email", ...Array<string>(13).fill("password"), "radio", "radio", "radio", "url"]);
    const digitados = campos.filter((c) => c.props.type !== "radio");
    expect(digitados.every((c) => c.props.autoComplete === "off" && c.props.defaultValue === undefined && c.props.value === undefined)).toBe(true);
    expect(campos.filter((c) => c.props.type === "radio").map((c) => c.props.value)).toEqual(["marca", "franquia", "pdv"]);
  });

  it("com a conferência do servidor: ligada, com erro e o que já está no servidor", async () => {
    cenario.respostas.integracoes_central = {
      data: {
        chaves: [],
        relato: {
          relatado_em: "2026-12-03T21:00:00Z",
          integracoes: [
            { id: "nogle", ligada: true, presentes: ["NOGLE_API_BASE_URL", "NOGLE_AUTH_KEY_TYPE", "NOGLE_ACCESS_KEY"], erro: null },
            { id: "pagamento_online", ligada: false, presentes: ["ASAAS_API_KEY", "ASAAS_EMAIL_DOS_AVISOS"], erro: "formato" },
          ],
        },
      },
      error: null,
    };
    const t = await tela();
    expect(t).not.toContain("O servidor ainda não conferiu as integrações");
    expect(t).toContain("Última conferência do servidor: 03/12/2026 18:00");
    expect(t).toContain("Configuração conferida");
    expect(t).toContain("Com erro");
    expect(t).toContain("fora do formato");
    expect(t).toContain("no servidor");
    expect(t).toContain("1 de 12");
  });

  it("NFS-e somente referencia a chave Asaas existente, sem novo campo nem prontidão",async()=>{
    cenario.respostas.integracoes_central = {data:{chaves:[{nome:"ASAAS_API_KEY",final:"9876",gravada_em:"2026-12-04T16:47:30Z",gravada_por:"Dono"}],relato:null},error:null};
    const raiz=await arvore();
    const nfse=elementos(raiz,e=>e.props.id==="integracao-nfse-asaas")[0]!;
    expect(texto(nfse)).toContain("Chave de API Asaas cadastrada no cofre");
    expect(texto(nfse)).toContain("Emissão não habilitada");
    expect(texto(nfse)).not.toContain("9876");
    expect(elementos(nfse,e=>e.type==="form")).toHaveLength(0);
    expect(elementos(nfse,e=>e.type==="input")).toHaveLength(0);
    expect(elementos(nfse,e=>typeof e.props.href==="string").map(e=>e.props.href)).toContain("/integracoes#integracao-pagamento_online");
  });

  it("o relato de configuração fiscal não afirma habilitação nem emissão de notas", async () => {
    cenario.respostas.integracoes_central = { data: { chaves: [], relato: {
      relatado_em: "2026-12-03T21:00:00Z",
      integracoes: [{id:"fiscal",ligada:true,presentes:["FISCAL_PROVIDER", "FISCAL_API_BASE_URL", "FISCAL_API_TOKEN", "FISCAL_ENVIRONMENT"],erro:null}],
    } }, error: null };
    const t = await tela();
    expect(t).toContain("Configuração conferida");
    expect(t).toContain("dependem de adaptador e habilitação do estabelecimento");
    expect(t).toContain("Abrir fila de notas");
  });

  it("a volta da ação: a mensagem e o cartão da variável em foco; parâmetro desconhecido não aparece", async () => {
    const raiz = await arvore({ ok: "gravada", nome: "ASAAS_API_KEY" });
    expect(texto(raiz)).toContain("Chave gravada no cofre");
    const abertos = elementos(raiz, (e) => e.type === "details" && e.props.open === true);
    expect(abertos.length).toBe(2); // tipo Nogle em destaque e chave Asaas em foco
    expect(texto(abertos)).toContain("ASAAS_API_KEY");
    const t = await tela({ erro: "inventado", ok: "outro", nome: "SUPABASE_SECRET_KEY" });
    expect(t).not.toContain("SUPABASE_SECRET_KEY");
    expect(t).not.toContain("Chave gravada");
    expect(await tela({ erro: "linha", nome: "ASAAS_API_KEY" })).toContain("quebra de linha");
  });

  it("o cartão da Asaas (14/12): só a chave de API num campo de senha (o ambiente sai da chave); o e-mail dos avisos só enquanto falta ou com o cartão em erro", async () => {
    const cartaoDaAsaas = async (parametros: Record<string, string> = {}) =>
      elementos(await arvore(parametros), (e) => e.type === "li" && e.props.id === "integracao-pagamento_online")[0];
    const valorDo = (f: unknown, nome: string) => elementos(f, (e) => e.type === "input" && e.props.name === nome)[0]?.props.value;
    const formulariosDo = (cartao: unknown) =>
      elementos(cartao, (e) => e.type === "form").map((f) => [f.props.action === gravarChave, valorDo(f, "integracao"), valorDo(f, "nome")]);
    const rotulos = (cartao: unknown) => elementos(cartao, (e) => e.type === "code").map((e) => e.props.children);
    const gravada = (nome: string) => ({ nome, final: "9876", gravada_em: "2026-12-03T20:33:49Z", gravada_por: "Dono de teste" });

    const semNada = await cartaoDaAsaas();
    expect(rotulos(semNada)).toEqual(["Chave de API", "E-mail de avisos"]);
    expect(texto(semNada)).toContain("Não conferida");
    expect(texto(semNada)).not.toContain("Falta:");
    expect(texto(semNada)).toContain("Cadastrar chave de API do Asaas");
    expect(texto(semNada)).toContain("Cadastrar e-mail de avisos");
    expect(texto(semNada)).not.toContain("Ambiente");
    expect(texto(semNada)).not.toContain("Colar ou trocar uma chave");
    expect(elementos(semNada, (e) => e.type === "select")).toEqual([]);
    expect(formulariosDo(semNada)).toEqual([[true, "pagamento_online", "ASAAS_API_KEY"], [true, "pagamento_online", "ASAAS_EMAIL_DOS_AVISOS"]]);
    const [chave, email] = elementos(semNada, (e) => e.type === "form").map((f) => elementos(f, (e) => e.props.name === "valor")[0]);
    if (!chave || !email) throw new Error("faltou um campo no cartão da Asaas");
    expect([chave.type, chave.props.type, chave.props.defaultValue]).toEqual(["input", "password", undefined]);
    expect([email.type, email.props.type, email.props.defaultValue]).toEqual(["input", "email", undefined]);

    // O e-mail gravado, no cofre ou só no servidor (o relato do worker): o cartão fica só com a chave de API.
    cenario.respostas.integracoes_central = { data: { chaves: [gravada("ASAAS_EMAIL_DOS_AVISOS")], relato: null }, error: null };
    const comEmail = await cartaoDaAsaas();
    expect(rotulos(comEmail)).toEqual(["Chave de API"]);
    expect(formulariosDo(comEmail)).toEqual([[true, "pagamento_online", "ASAAS_API_KEY"]]);
    expect(texto(comEmail)).not.toContain("E-mail de avisos");
    expect(texto(comEmail)).toContain("Não conferida");
    cenario.respostas.integracoes_central = {
      data: { chaves: [], relato: { relatado_em: "2026-12-03T21:00:00Z", integracoes: [{ id: "pagamento_online", ligada: false, presentes: ["ASAAS_EMAIL_DOS_AVISOS"], erro: null }] } },
      error: null,
    };
    expect(formulariosDo(await cartaoDaAsaas())).toEqual([[true, "pagamento_online", "ASAAS_API_KEY"]]);

    // Com erro relatado pelo worker (um e-mail antigo fora do formato, por exemplo), o e-mail volta ao cartão para ser trocado.
    cenario.respostas.integracoes_central = {
      data: {
        chaves: [gravada("ASAAS_API_KEY"), gravada("ASAAS_EMAIL_DOS_AVISOS")],
        relato: { relatado_em: "2026-12-03T21:00:00Z", integracoes: [{ id: "pagamento_online", ligada: false, presentes: ["ASAAS_API_KEY", "ASAAS_EMAIL_DOS_AVISOS"], erro: "formato" }] },
      },
      error: null,
    };
    const comErro = await cartaoDaAsaas();
    expect(texto(comErro)).toContain("Com erro");
    expect(rotulos(comErro)).toEqual(["Chave de API", "E-mail de avisos"]);
    expect(formulariosDo(comErro)).toEqual([[true, "pagamento_online", "ASAAS_API_KEY"], [true, "pagamento_online", "ASAAS_EMAIL_DOS_AVISOS"]]);
    expect(texto(comErro)).toContain("Trocar e-mail de avisos");
    expect(texto(comErro)).toContain("$aact_prod_ (produção) ou $aact_hmlg_ (sandbox), e o e-mail precisa do @");
    expect(texto(comErro)).not.toContain("se a chave é do ambiente certo");
    expect(elementos(comErro, (e) => e.type === "details" && e.props.open === true)).toEqual([]);
    // O e-mail só no servidor, com erro, também volta para ser trocado.
    cenario.respostas.integracoes_central = { data: { chaves: [gravada("ASAAS_API_KEY")], relato: { relatado_em: "2026-12-03T21:00:00Z", integracoes: [{ id: "pagamento_online", ligada: false, presentes: ["ASAAS_API_KEY", "ASAAS_EMAIL_DOS_AVISOS"], erro: "formato" }] }, }, error: null };
    expect(texto(await cartaoDaAsaas())).toContain("Trocar e-mail de avisos");
    // Trocado o e-mail depois do relato, o cartão fica "Ligada" (a conferir) e o e-mail sai de novo, como diz o aviso de ok=email.
    cenario.respostas.integracoes_central = {
      data: { chaves: [gravada("ASAAS_API_KEY"), { ...gravada("ASAAS_EMAIL_DOS_AVISOS"), gravada_em: "2026-12-14T20:01:00Z" }], relato: { relatado_em: "2026-12-03T21:00:00Z", integracoes: [{ id: "pagamento_online", ligada: false, presentes: ["ASAAS_API_KEY", "ASAAS_EMAIL_DOS_AVISOS"], erro: "formato" }] }, },
      error: null,
    };
    const trocado = await cartaoDaAsaas({ ok: "email", nome: "ASAAS_EMAIL_DOS_AVISOS" });
    expect(texto(trocado)).toContain("Não conferida");
    expect(rotulos(trocado)).toEqual(["Chave de API"]);
    expect(formulariosDo(trocado)).toEqual([[true, "pagamento_online", "ASAAS_API_KEY"]]);

    // A chave e o e-mail gravados: trocar a chave; a volta da gravação abre só o formulário em foco; um Ambiente antigo no
    // cofre não aparece.
    cenario.respostas.integracoes_central = {
      data: { chaves: [gravada("ASAAS_API_KEY"), gravada("ASAAS_EMAIL_DOS_AVISOS"), gravada("ASAAS_AMBIENTE")], relato: null }, error: null,
    };
    const comChave = await cartaoDaAsaas({ ok: "gravada", nome: "ASAAS_API_KEY" });
    expect(texto(comChave)).toContain("Trocar chave de API do Asaas");
    expect(texto(comChave)).toContain("••••9876");
    expect(texto(comChave)).toContain("cadastrada no cofre");
    expect(texto(comChave)).not.toContain("Ambiente");
    expect(rotulos(comChave)).toEqual(["Chave de API"]);
    expect(formulariosDo(comChave)).toEqual([[true, "pagamento_online", "ASAAS_API_KEY"]]);
    const abertos = elementos(comChave, (e) => e.type === "details" && e.props.open === true);
    expect(abertos.length).toBe(1);
    expect(texto(abertos)).toContain("Chave de API");

    // O e-mail recusado volta com o campo dele aberto (ele ainda falta).
    cenario.respostas.integracoes_central = CENTRAL_VAZIA;
    const abertosNoEmail = elementos(await cartaoDaAsaas({ erro: "email", nome: "ASAAS_EMAIL_DOS_AVISOS" }), (e) => e.type === "details" && e.props.open === true);
    expect(abertosNoEmail.length).toBe(1);
    expect(texto(abertosNoEmail)).toContain("Cadastrar e-mail de avisos");
    // Os outros cartões seguem com o formulário de antes.
    expect(await tela()).toContain("Colar ou trocar uma chave");
  });

  it("Nogle: tipo independente visível, uma credencial de acesso, opções técnicas avançadas sem dropdown", async () => {
    const cartao = async (parametros: Record<string, string> = {}) =>
      elementos(await arvore(parametros), e => e.type === "li" && e.props.id === "integracao-nogle")[0];
    const nome = (f: unknown) => elementos(f,e=>e.type==="input"&&e.props.name==="nome")[0]?.props.value;
    const vazio = await cartao();
    const [tipo, acesso, endereco, secundaria] = elementos(vazio,e=>e.type==="form");
    expect(tipo?.props.action).toBe(gravarTipoDaNogle);
    expect(nome(tipo)).toBeUndefined();
    expect([nome(acesso),nome(endereco),nome(secundaria)]).toEqual(["NOGLE_ACCESS_KEY","NOGLE_API_BASE_URL","NOGLE_SECONDARY_KEY"]);
    expect(elementos(tipo,e=>e.type==="input"&&e.props.required===true).map(e=>e.props.type)).toEqual(["radio","radio","radio"]);
    expect(elementos(tipo,e=>e.type==="input"&&e.props.defaultChecked===true).map(e=>e.props.value)).toEqual(["marca"]);
    expect(elementos(vazio,e=>e.type==="select")).toEqual([]);
    expect(texto(tipo)).toContain("não a confirmação do valor salvo");
    expect(texto(tipo)).toContain("não exige recadastrar");
    expect(texto(vazio)).toContain("Configuração avançada");
    expect(texto(vazio)).toContain("não preencha para marca");
    expect(elementos(vazio,e=>e.type==="details"&&e.props.open===true)).toHaveLength(1);
    expect(texto(vazio)).toContain("Não conferida");
    expect(texto(vazio)).not.toContain("Falta:");
    const gravada = { nome:"NOGLE_AUTH_KEY_TYPE",final:null,gravada_em:"2026-12-15T20:15:00Z",gravada_por:"Dono de teste" };
    cenario.respostas.integracoes_central={data:{chaves:[gravada],relato:null},error:null};
    const cadastrado=await cartao();
    expect(texto(cadastrado)).toContain("Tipo cadastrado; valor anterior não exibido");
    expect(texto(cadastrado)).toContain("a conferir no servidor");
    expect(texto(cadastrado)).not.toContain("Falta:");
    cenario.respostas.integracoes_central={data:{chaves:[gravada],relato:{relatado_em:"2026-12-16T20:15:00Z",integracoes:[{id:"nogle",ligada:false,presentes:["NOGLE_AUTH_KEY_TYPE","NOGLE_API_BASE_URL"],erro:null}]}},error:null};
    const falta=await cartao();
    expect(texto(falta)).toContain("Falta:");
    expect(texto(falta)).toContain("Chave de acesso");
    expect(texto(falta)).not.toContain("Falta: Chave secundária");
    cenario.respostas.integracoes_central={data:{chaves:[gravada],relato:{relatado_em:"2026-12-16T20:15:00Z",integracoes:[{id:"nogle",ligada:false,presentes:["NOGLE_AUTH_KEY_TYPE","NOGLE_API_BASE_URL","NOGLE_ACCESS_KEY"],erro:"formato"}]}},error:null};
    expect(texto(await cartao())).toContain("Com erro");
  });

  it("o cartão da Nogle (15/12): se a Nogle funciona, pela última leitura do estoque; a leitura que falha não derruba a central", async () => {
    // 22:47 em Brasília, como no log de 15/12 (o worker parado desde as 17:15).
    vi.useFakeTimers({ now: new Date("2026-12-16T01:47:00Z"), toFake: ["Date"] });
    const cartao = async () => elementos(await arvore(), (e) => e.type === "li" && e.props.id === "integracao-nogle")[0];
    const linkDosChips = (c: unknown) => elementos(c, (e) => e.props.href === "/connect/chips").length;

    cenario.leituras = { data: [leitura("2026-12-16T01:00:00+00:00")], error: null };
    const emDia = await cartao();
    expect(texto(emDia)).toContain("Nogle respondendo");
    expect(texto(emDia)).toContain("Última leitura do estoque às 22:00.");
    expect(linkDosChips(emDia)).toBe(1);

    cenario.leituras = { data: [leitura("2026-12-15T20:00:00+00:00", 2)], error: null };
    const atrasada = texto(await cartao());
    expect(atrasada).toContain("Leitura do estoque atrasada");
    expect(atrasada).toContain("A última leitura do estoque da Nogle foi às 17:00; não há leitura posterior comprovada. A rotina pode estar pausada; confira antes de trocar a chave de acesso.");
    expect(atrasada).toContain("Na última leitura, 2 partes não responderam.");

    cenario.leituras = { data: [], error: null };
    expect(texto(await cartao())).toContain("O servidor ainda não fez a leitura do estoque da Nogle.");

    // A leitura com erro do banco, ou que lança: a central abre do mesmo jeito, com o aviso no cartão da Nogle.
    for (const falha of [{ data: null, error: { code: "42501" } }, "lanca"] as const) {
      cenario.leituras = falha;
      const t = await tela();
      expect(t).toContain("Não deu para ler a situação da Nogle agora.");
      expect(t).toContain("Asaas (Pix, cartão e link de pagamento)");
    }

    // Só o cartão da Nogle tem a linha.
    cenario.leituras = { data: [leitura("2026-12-16T01:00:00+00:00")], error: null };
    const asaas = elementos(await arvore(), (e) => e.type === "li" && e.props.id === "integracao-pagamento_online")[0];
    expect(texto(asaas)).not.toContain("leitura do estoque");
    expect(linkDosChips(asaas)).toBe(0);
  });

  it("revisão (15/12): só a leitura da rede da loja do turno entra no cartão; sem a rede da loja, \"não deu para ler\"", async () => {
    // 22:47 em Brasília. O Dono também é dono de outra rede, cujo worker leu às 22:00; o desta rede está parado desde as 17:00.
    vi.useFakeTimers({ now: new Date("2026-12-16T01:47:00Z"), toFake: ["Date"] });
    const cartao = async () => texto(elementos(await arvore(), (e) => e.type === "li" && e.props.id === "integracao-nogle")[0]);
    cenario.leituras = { data: [leitura("2026-12-16T01:00:00+00:00", 0, OUTRA_REDE), leitura("2026-12-15T20:00:00+00:00")], error: null };
    const parada = await cartao();
    expect(parada).toContain("A última leitura do estoque da Nogle foi às 17:00; não há leitura posterior comprovada.");
    expect(parada).not.toContain("Nogle respondendo");
    // A rede sem leitura nenhuma não pega a da outra.
    cenario.leituras = { data: [leitura("2026-12-16T01:00:00+00:00", 0, OUTRA_REDE)], error: null };
    expect(await cartao()).toContain("O servidor ainda não fez a leitura do estoque da Nogle.");
    // Sem a rede da loja (erro, nenhuma linha ou a consulta que lança): "não deu para ler", e a central abre do mesmo jeito.
    for (const unidades of [{ data: null, error: { code: "42501" } }, { data: [], error: null }, "lanca"] as const) {
      cenario.unidades = unidades;
      cenario.consultas = [];
      const t = await tela();
      expect(t).toContain("Não deu para ler a situação da Nogle agora.");
      expect(t).toContain("Asaas (Pix, cartão e link de pagamento)");
      expect(cenario.consultas).toEqual(["unidades"]);
    }
  });

  it("revisão (15/12): o tipo gravado depois da última leitura espera a próxima, sem mandar conferir o tipo; o aviso da volta diz isso", async () => {
    // 10:06 em Brasília: a última leitura em 14/12 às 17:00 (o worker parado desde as 17:15) e o tipo gravado às 10:05.
    vi.useFakeTimers({ now: new Date("2026-12-16T13:06:00Z"), toFake: ["Date"] });
    cenario.leituras = { data: [leitura("2026-12-14T20:00:00+00:00")], error: null };
    cenario.respostas.integracoes_central = {
      data: { chaves: [{ nome: "NOGLE_AUTH_KEY_TYPE", final: null, gravada_em: "2026-12-16T13:05:00Z", gravada_por: "Dono de teste" }], relato: null }, error: null,
    };
    const raiz = await arvore({ ok: "tipo", nome: "NOGLE_AUTH_KEY_TYPE" });
    expect(texto(raiz)).toContain("A conexão e a consulta de pagamento ainda precisam de conferência; gravar o tipo não liga a fila.");
    const cartao = texto(elementos(raiz, (e) => e.type === "li" && e.props.id === "integracao-nogle")[0]);
    expect(cartao).toContain("Esperando a próxima leitura");
    expect(cartao).toContain("O tipo da chave foi gravado às 10:05, depois da última leitura do estoque (em 14/12 às 17:00). Uma nova leitura autorizada poderá confirmar se a Nogle responde; a fila pode estar pausada.");
    expect(cartao).not.toContain("Confira o tipo");
    expect(cartao).not.toContain("Nogle respondendo");
  });
});

describe("a ação de colar a chave", () => {
  beforeEach(comoDono);
  const gravar = (campos: Record<string, string>) => destinoDe(gravarChave(formulario(campos)));
  const gravarTipo = (campos: Record<string, string>) => destinoDe(gravarTipoDaNogle(formulario(campos)));

  it("ação dedicada ao tipo ignora nome de credencial adulterado e preserva RBAC/reauth", async () => {
    expect(await gravarTipo({nome:"ASAAS_API_KEY",valor:"marca"})).toBe("/integracoes?ok=tipo&nome=NOGLE_AUTH_KEY_TYPE#integracao-nogle");
    expect(cenario.chamadas).toEqual([{nome:"integracoes_gravar_chave",argumentos:{p_nome:"NOGLE_AUTH_KEY_TYPE",p_valor:"marca"}}]);
    cenario.chamadas=[];
    expect(await gravarTipo({valor:COLADA})).toContain("erro=tipo");
    expect(cenario.chamadas).toEqual([]);
    cenario.permissoes=new Set(["integracoes.gerir"]);
    expect(await gravarTipo({valor:"marca"})).toContain("erro=permissao");
    expect(cenario.chamadas).toEqual([]);
    comoDono();
    cenario.respostas.integracoes_gravar_chave={data:null,error:{code:"OR033"}};
    expect(await gravarTipo({valor:"marca"})).toContain("/conta/confirmar?");
  });

  it("grava no cofre pela função do banco, com o valor sem espaços nas pontas; volta ao cartão sem o valor no endereço", async () => {
    cenario.respostas.integracoes_gravar_chave = { data: { nome: "NOGLE_ACCESS_KEY", final: "9876", gravada_em: "2026-12-03T20:33:49Z", trocada: false }, error: null };
    const destino = await gravar({ integracao: "nogle", nome: "NOGLE_ACCESS_KEY", valor: `  ${COLADA}  ` });
    expect(destino).toBe("/integracoes?ok=gravada&nome=NOGLE_ACCESS_KEY#integracao-nogle");
    expect(cenario.chamadas).toEqual([{ nome: "integracoes_gravar_chave", argumentos: { p_nome: "NOGLE_ACCESS_KEY", p_valor: COLADA } }]);
    cenario.respostas.integracoes_gravar_chave = { data: { nome: "NOGLE_ACCESS_KEY", final: "9876", gravada_em: "2026-12-03T20:35:00Z", trocada: true }, error: null };
    expect(await gravar({ integracao: "nogle", nome: "NOGLE_ACCESS_KEY", valor: COLADA })).toBe("/integracoes?ok=trocada&nome=NOGLE_ACCESS_KEY#integracao-nogle");
  });

  it("nome fora da central, chave vazia ou com quebra de linha: volta com o erro, sem ir ao banco", async () => {
    expect(await gravar({ integracao: "nogle", nome: "SUPABASE_SECRET_KEY", valor: COLADA })).toBe("/integracoes?erro=nome#integracao-nogle");
    expect(await gravar({ integracao: "inventada", nome: "ASAAS_API_KEY", valor: "   " })).toBe("/integracoes?erro=vazia&nome=ASAAS_API_KEY");
    expect(await gravar({ integracao: "pagamento_online", nome: "ASAAS_API_KEY", valor: "a\nb" })).toBe("/integracoes?erro=linha&nome=ASAAS_API_KEY#integracao-pagamento_online");
    expect(cenario.chamadas).toEqual([]);
  });

  it("Asaas (14/12): a chave sem $aact_prod_ ou $aact_hmlg_ no começo e o e-mail fora do formato voltam com o erro, sem ir ao banco", async () => {
    expect(await gravar({ integracao: "pagamento_online", nome: "ASAAS_API_KEY", valor: COLADA })).toBe("/integracoes?erro=prefixo&nome=ASAAS_API_KEY#integracao-pagamento_online");
    expect(await gravar({ integracao: "pagamento_online", nome: "ASAAS_EMAIL_DOS_AVISOS", valor: "avisos@exemplocom" }))
      .toBe("/integracoes?erro=email&nome=ASAAS_EMAIL_DOS_AVISOS#integracao-pagamento_online");
    expect(cenario.chamadas).toEqual([]);
    const producao = `$aact_prod_${"0".repeat(24)}`;
    cenario.respostas.integracoes_gravar_chave = { data: { nome: "ASAAS_API_KEY", final: "0000", gravada_em: "2026-12-14T20:00:00Z", trocada: false }, error: null };
    expect(await gravar({ integracao: "pagamento_online", nome: "ASAAS_API_KEY", valor: ` ${producao} ` })).toBe("/integracoes?ok=gravada&nome=ASAAS_API_KEY#integracao-pagamento_online");
    expect(cenario.chamadas).toEqual([{ nome: "integracoes_gravar_chave", argumentos: { p_nome: "ASAAS_API_KEY", p_valor: producao } }]);
    expect(await tela({ erro: "prefixo", nome: "ASAAS_API_KEY" })).toContain("$aact_prod_ (produção) ou $aact_hmlg_ (sandbox)");
    // O e-mail gravado (ou trocado) tem o aviso dele: ele sai do cartão, e não mostra o final nem a data.
    for (const trocada of [false, true]) {
      cenario.respostas.integracoes_gravar_chave = { data: { nome: "ASAAS_EMAIL_DOS_AVISOS", final: ".com", gravada_em: "2026-12-14T20:01:00Z", trocada }, error: null };
      expect(await gravar({ integracao: "pagamento_online", nome: "ASAAS_EMAIL_DOS_AVISOS", valor: "avisos@exemplo.com" }))
        .toBe("/integracoes?ok=email&nome=ASAAS_EMAIL_DOS_AVISOS#integracao-pagamento_online");
    }
    expect(await tela({ ok: "email", nome: "ASAAS_EMAIL_DOS_AVISOS" })).toContain("E-mail de avisos gravado. É um contato técnico");
  });

  it("Nogle (15/12): o tipo da chave só da lista; marca vai ao banco como marca e volta com o aviso do tipo", async () => {
    for (const ruim of ["Marca", "mvno", COLADA]) {
      expect(await gravar({ integracao: "nogle", nome: "NOGLE_AUTH_KEY_TYPE", valor: ruim }), ruim).toBe("/integracoes?erro=tipo&nome=NOGLE_AUTH_KEY_TYPE#integracao-nogle");
    }
    expect(cenario.chamadas).toEqual([]);
    for (const trocada of [false, true]) {
      cenario.respostas.integracoes_gravar_chave = { data: { nome: "NOGLE_AUTH_KEY_TYPE", final: null, gravada_em: "2026-12-15T20:15:00Z", trocada }, error: null };
      expect(await gravar({ integracao: "nogle", nome: "NOGLE_AUTH_KEY_TYPE", valor: "marca" })).toBe("/integracoes?ok=tipo&nome=NOGLE_AUTH_KEY_TYPE#integracao-nogle");
    }
    expect(cenario.chamadas).toEqual(Array(2).fill({ nome: "integracoes_gravar_chave", argumentos: { p_nome: "NOGLE_AUTH_KEY_TYPE", p_valor: "marca" } }));
    // Revisão (15/12): franquia e pdv continuam aceitos, mas o aviso da volta lembra que sem a chave secundária a Ora Connect para.
    for (const valor of ["franquia", "pdv"]) {
      expect(await gravar({ integracao: "nogle", nome: "NOGLE_AUTH_KEY_TYPE", valor }), valor).toBe("/integracoes?ok=tipo_secundaria&nome=NOGLE_AUTH_KEY_TYPE#integracao-nogle");
    }
    expect(cenario.chamadas.slice(2).map((c) => c.argumentos.p_valor)).toEqual(["franquia", "pdv"]);
    const avisoDaVolta = async (ok: string) =>
      elementos(await arvore({ ok, nome: "NOGLE_AUTH_KEY_TYPE" }), (e) => typeof e.props.children === "string" && e.props.children.startsWith("Tipo gravado"))
        .map((e) => [e.props.tom, e.props.children]);
    expect(await avisoDaVolta("tipo_secundaria")).toEqual([[
      "aviso", "Tipo gravado. Franquia e pdv exigem chave secundária em Configuração avançada; marca não exige. Nenhuma fila foi ligada.",
    ]]);
    expect((await avisoDaVolta("tipo")).map(([tom]) => tom)).toEqual(["sucesso"]);
  });

  it("quem não é o Dono nem manda o valor ao banco", async () => {
    cenario.permissoes = new Set(["integracoes.gerir"]);
    expect(await gravar({ integracao: "nogle", nome: "NOGLE_ACCESS_KEY", valor: COLADA })).toBe("/integracoes?erro=permissao");
    expect(cenario.chamadas).toEqual([]);
  });

  it("senha antiga (OR033): a confirmação, com a volta ao cartão; o valor não vai junto", async () => {
    cenario.respostas.integracoes_gravar_chave = { data: null, error: { code: "OR033" } };
    const destino = await gravar({ integracao: "nogle", nome: "NOGLE_ACCESS_KEY", valor: COLADA });
    expect(destino).toBe(`/conta/confirmar?${new URLSearchParams({ volta: "/integracoes?ok=confirmada&nome=NOGLE_ACCESS_KEY#integracao-nogle" })}`);
    expect(destino).not.toContain(COLADA);
  });

  it("senha antiga (OR033) ao gravar o tipo da Nogle (revisão de 15/12): a volta pede para gravar o tipo de novo, não para colar", async () => {
    cenario.respostas.integracoes_gravar_chave = { data: null, error: { code: "OR033" } };
    const destino = await gravar({ integracao: "nogle", nome: "NOGLE_AUTH_KEY_TYPE", valor: "franquia" });
    expect(destino).toBe(`/conta/confirmar?${new URLSearchParams({ volta: "/integracoes?ok=confirmada_tipo&nome=NOGLE_AUTH_KEY_TYPE#integracao-nogle" })}`);
    const volta = await arvore({ ok: "confirmada_tipo", nome: "NOGLE_AUTH_KEY_TYPE" });
    expect(texto(volta)).toContain("Senha confirmada. Confira o tipo e toque em “Gravar o tipo” de novo: a escolha não fica guardada enquanto você confirma.");
    expect(texto(volta)).not.toContain("Cole a chave de novo");
    // Abre só a escolha do tipo, de novo em marca.
    const abertos = elementos(volta, (e) => e.type === "details" && e.props.open === true);
    expect(abertos.length).toBe(1);
    expect(texto(abertos)).toContain("Tipo da chave");
    expect(elementos(abertos, (e) => e.type === "input" && e.props.type === "radio" && e.props.defaultChecked === true).map((r) => r.props.value)).toEqual(["marca"]);
  });

  it("as recusas do banco viram a mensagem; o valor nunca vai ao endereço", async () => {
    const casos = [["42501", "permissao"], ["22023", "valor"], ["57014", "falha"]] as const;
    for (const [codigo, erro] of casos) {
      cenario.respostas.integracoes_gravar_chave = { data: null, error: { code: codigo } };
      const destino = await gravar({ integracao: "nogle", nome: "NOGLE_ACCESS_KEY", valor: COLADA });
      expect(destino).toBe(`/integracoes?erro=${erro}&nome=NOGLE_ACCESS_KEY#integracao-nogle`);
      expect(destino).not.toContain(COLADA);
    }
  });
});
