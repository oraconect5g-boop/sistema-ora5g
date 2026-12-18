// T3d (ORA-CONNECT-007): a conferência do CEP na Nogle no passo do cliente da ativação, sem a tela. As dependências são de
// mentira (nenhuma chamada de verdade, nada gravado); a resposta tem a forma que o worker grava para a validar_cep (o exemplo
// oficial da coleção da Nogle: Santa Cruz do Sul, RS). As listas de cidades e de DDDs são FICTÍCIAS, no formato de
// connect_referencias.
import { describe, expect, it } from "vitest";

import {
  CEP_NAO_ENCONTRADO, CEP_SEM_RESPOSTA, CONFERINDO_O_CEP, ERROS_DO_CEP, cepParaBuscar, cidadeDoCep, criarConferenciaDoCep, erroDoCep, filtrarPelaUf,
  lerRespostaDoCep, nomeParaComparar, type AvisoDoCep, type DependenciasDoCep, type EstadoDoCep,
} from "./cep";

const CIDADES = [
  { codigo: "4316808", nome: "Santa Cruz do Sul", uf: "RS" }, { codigo: "4314902", nome: "Porto Alegre", uf: "RS" },
  { codigo: "4106902", nome: "Curitiba", uf: "PR" }, { codigo: "4125506", nome: "São José dos Pinhais", uf: "PR" },
  { codigo: "4209102", nome: "Joinville", uf: "SC" },
];
const DDDS = [{ codigo: "41", uf: "PR" }, { codigo: "42", uf: "PR" }, { codigo: "51", uf: "RS" }, { codigo: "54", uf: "RS" }, { codigo: "47", uf: "SC" }];
const OFICIAL: EstadoDoCep = { estado: "achado", uf: "RS", cidade: "Santa Cruz do Sul", rua: "Avenida Independência", bairro: "Universitário" };

function montar(opcoes: { respostas?: Record<string, EstadoDoCep[]>; pedido?: { ok: false; erro: "limite" | "falha" }; tela?: Record<string, string>; cidade?: string; cidades?: typeof CIDADES } = {}) {
  const tela: Record<string, { valor: string; maximo: number }> = { rua: { valor: "", maximo: 120 }, bairro: { valor: "", maximo: 120 } };
  for (const [nome, valor] of Object.entries(opcoes.tela ?? {})) tela[nome] = { valor, maximo: 120 };
  const registro = { pedidos: [] as string[], lidas: [] as string[], avisos: [] as (AvisoDoCep | null)[], filtros: [] as (string | null)[], cidade: opcoes.cidade ?? "" };
  // As respostas por CEP, na ordem; sem nada na fila, a consulta segue esperando.
  const padrao: Record<string, EstadoDoCep[]> = { 96815900: [{ estado: "esperando" }, OFICIAL] };
  const respostas: Record<string, EstadoDoCep[]> = Object.fromEntries(Object.entries(opcoes.respostas ?? padrao).map(([cep, lista]) => [cep, [...lista]]));
  const consultas: Record<string, string> = {};
  let n = 0;
  const deps: DependenciasDoCep = {
    pedir: async (cep) => {
      registro.pedidos.push(cep);
      if (opcoes.pedido) return opcoes.pedido;
      const consulta = `c${++n}`;
      consultas[consulta] = cep;
      return { ok: true, consulta };
    },
    ler: async (consulta) => { registro.lidas.push(consulta); return respostas[consultas[consulta] ?? ""]?.shift() ?? { estado: "esperando" }; },
    esperar: async () => undefined,
    novaChave: () => `chave-${n}`,
    campoNaTela: (nome) => tela[nome] ?? null,
    preencher: (nome, valor) => { if (tela[nome]) tela[nome].valor = valor; },
    cidades: () => opcoes.cidades ?? CIDADES,
    ddds: () => DDDS,
    cidadeNaTela: () => registro.cidade,
    escolherCidade: (codigo) => { registro.cidade = codigo; },
    filtrar: (uf) => { registro.filtros.push(uf); },
    mostrar: (aviso) => { registro.avisos.push(aviso); },
  };
  return { tela, registro, deps, cep: criarConferenciaDoCep(deps, { intervaloMs: 0, tentativas: 3 }) };
}
const ultimo = (r: { avisos: (AvisoDoCep | null)[] }) => r.avisos.at(-1);

describe("as regras da conferência do CEP (T3d)", () => {
  it("só confere o CEP com os 8 dígitos", () => {
    expect(cepParaBuscar("96815-900")).toBe("96815900");
    for (const c of ["9681590", "968159001", "", null, 96815900]) expect(cepParaBuscar(c)).toBeNull();
  });

  it("a cidade da lista é a do mesmo nome e da mesma UF, sem diferenciar acento, maiúscula e pontuação", () => {
    expect(nomeParaComparar(" São  José-dos Pinhais ")).toBe(nomeParaComparar("sao jose dos pinhais"));
    expect(cidadeDoCep(CIDADES, "SAO JOSE DOS PINHAIS", "PR")?.codigo).toBe("4125506");
    expect(cidadeDoCep(CIDADES, "Santa Cruz do Sul", "PR")).toBeNull(); // outro estado
    expect(cidadeDoCep(CIDADES, "Santa Cruz", "RS")).toBeNull(); // nome parecido não vale
    expect(cidadeDoCep(CIDADES, null, "RS")).toBeNull();
  });

  it("a lista pela UF guarda a escolhida; sem UF, ou com a UF fora da lista, a lista inteira", () => {
    expect(filtrarPelaUf(DDDS, "PR").map((d) => d.codigo)).toEqual(["41", "42"]);
    expect(filtrarPelaUf(DDDS, "PR", (d) => d.codigo === "51").map((d) => d.codigo)).toEqual(["41", "42", "51"]);
    expect(filtrarPelaUf(DDDS, null)).toBe(DDDS);
    expect(filtrarPelaUf(DDDS, "BA")).toBe(DDDS);
  });

  it("a consulta lida do banco: esperando, achado (a UF em maiúscula), não encontrado e falha", () => {
    expect(lerRespostaDoCep({ situacao: "na_fila", resposta: null, mensagem: null })).toEqual({ estado: "esperando" });
    expect(lerRespostaDoCep({ situacao: "respondida", mensagem: "", resposta: { valido: true, cidade: "Santa Cruz do Sul", bairro: "Universitário", rua: "Avenida Independência", numero: "2293", uf: "rs" } }))
      .toEqual(OFICIAL);
    expect(lerRespostaDoCep({ situacao: "respondida", resposta: { valido: true, cidade: "X", rua: null, bairro: " ", uf: "SC" } }))
      .toEqual({ estado: "achado", uf: "SC", cidade: "X", rua: null, bairro: null });
    expect(lerRespostaDoCep({ situacao: "respondida", resposta: { valido: false } })).toEqual({ estado: "nao_encontrado" });
    expect(lerRespostaDoCep({ situacao: "nao_encontrada", resposta: null, mensagem: "CEP inválido" })).toEqual({ estado: "nao_encontrado" });
    expect(lerRespostaDoCep({ situacao: "respondida", resposta: { valido: true, cidade: "X", uf: "" } })).toEqual({ estado: "falhou", mensagem: "Não foi possível conferir o CEP agora." });
    expect(lerRespostaDoCep({ situacao: "falhou", resposta: null, mensagem: "A Nogle não respondeu agora: tente de novo em instantes." }))
      .toEqual({ estado: "falhou", mensagem: "A Nogle não respondeu agora: tente de novo em instantes." });
    expect(lerRespostaDoCep(null)).toEqual({ estado: "falhou", mensagem: "Não foi possível conferir o CEP agora." });
  });

  it("o erro do banco vira o aviso certo", () => {
    expect([{ code: "OR056" }, { code: "42501" }, { code: "22023" }, { code: "XX000" }, null].map(erroDoCep)).toEqual(["limite", "sem_permissao", "cep", "falha", "falha"]);
  });
});

describe("o andamento da conferência do CEP (T3d)", () => {
  it("o CEP completo: uma consulta, a cidade marcada pelo nome, rua e bairro no campo vazio e as listas pela UF", async () => {
    const { tela, registro, cep } = montar();
    await cep.conferir("9681");
    expect(registro.pedidos).toEqual([]);
    await cep.conferir("96815-900");
    expect(registro.pedidos).toEqual(["96815900"]);
    expect(registro.lidas).toEqual(["c1", "c1"]);
    expect(registro.avisos).toContainEqual({ tom: "info", linhas: [CONFERINDO_O_CEP] });
    expect(registro.cidade).toBe("4316808");
    expect([tela.rua?.valor, tela.bairro?.valor]).toEqual(["Avenida Independência", "Universitário"]);
    expect(registro.filtros.at(-1)).toBe("RS");
    expect(ultimo(registro)).toEqual({ tom: "sucesso", linhas: [
      "CEP de Santa Cruz do Sul (RS), conferido na Nogle: a cidade foi marcada.",
      "As listas de cidades e DDDs mostram só RS; para outro estado, toque em \"Ver todos os estados\".",
      "Preenchido pelo CEP: rua e bairro. Confira com o cliente.",
    ] });
  });

  it("o que a pessoa digitou ou escolheu fica: a rua escrita, o bairro mexido durante a espera e a cidade escolhida", async () => {
    const { tela, registro, cep, deps } = montar({ tela: { rua: "Rua digitada" }, cidade: "4314902" });
    // A pessoa mexe no bairro enquanto a Nogle responde (o campo ainda vazio): ele não é preenchido.
    const espera = deps.esperar;
    deps.esperar = async (ms) => { cep.mexeu("bairro"); return espera(ms); };
    await cep.conferir("96815900");
    expect([tela.rua?.valor, tela.bairro?.valor]).toEqual(["Rua digitada", ""]);
    expect(registro.cidade).toBe("4314902");
    expect(ultimo(registro)?.linhas[0]).toBe("CEP de Santa Cruz do Sul (RS), conferido na Nogle. A cidade que você escolheu ficou.");
    expect(ultimo(registro)?.linhas).not.toContain("Preenchido pelo CEP: rua e bairro. Confira com o cliente.");
  });

  it("o CEP muda: sai o que veio do anterior e ninguém mexeu (o mexido fica), a cidade marcada sai e as listas voltam inteiras", async () => {
    const { tela, registro, cep } = montar({ respostas: { 96815900: [OFICIAL], 80010000: [{ estado: "nao_encontrado" }] } });
    await cep.conferir("96815900");
    cep.mexeu("bairro");
    tela.bairro = { valor: "Universitário", maximo: 120 }; // mexido, mas com o mesmo texto: fica
    await cep.conferir("9681590");
    expect([tela.rua?.valor, tela.bairro?.valor, registro.cidade]).toEqual(["", "Universitário", ""]);
    expect(registro.filtros.at(-1)).toBeNull();
    expect(ultimo(registro)).toEqual({ tom: "aviso", linhas: ["O CEP mudou: saiu o que veio do CEP anterior (rua e cidade)."] });
    await cep.conferir("80010-000");
    expect(ultimo(registro)).toEqual({ tom: "aviso", linhas: [CEP_NAO_ENCONTRADO] });
    expect(registro.filtros.at(-1)).toBeNull();
  });

  it("o mesmo CEP não gasta outra consulta: a formatação não muda nada e a volta ao CEP usa a resposta guardada", async () => {
    const { registro, cep, tela } = montar();
    await cep.conferir("96815900");
    await cep.conferir("96815-900");
    expect(registro.pedidos).toEqual(["96815900"]);
    await cep.conferir("968159");
    expect(registro.cidade).toBe("");
    await cep.conferir("96815900");
    expect(registro.pedidos).toEqual(["96815900"]);
    expect([registro.cidade, tela.rua?.valor]).toEqual(["4316808", "Avenida Independência"]);
  });

  it("a resposta de um CEP que já não é o do campo é ignorada", async () => {
    const { registro, cep, deps, tela } = montar({ respostas: { 96815900: [OFICIAL], 80010000: [{ estado: "achado", uf: "PR", cidade: "Curitiba", rua: "Rua Fictícia", bairro: "Centro" }] } });
    const espera = deps.esperar;
    let trocou = false;
    // Durante a espera do primeiro CEP, a pessoa digita outro.
    deps.esperar = async (ms) => {
      if (!trocou) { trocou = true; await cep.conferir("80010000"); }
      return espera(ms);
    };
    await cep.conferir("96815900");
    expect(registro.pedidos).toEqual(["96815900", "80010000"]);
    expect(registro.lidas).toEqual(["c2"]);
    expect([registro.cidade, tela.rua?.valor, registro.filtros.at(-1)]).toEqual(["4106902", "Rua Fictícia", "PR"]);
  });

  it("sem a UF na lista de cidades, diz para falar com quem gere; com a cidade fora da lista, pede para escolher", async () => {
    const sem = montar({ cidades: CIDADES.filter((c) => c.uf !== "RS") });
    await sem.cep.conferir("96815900");
    expect(sem.registro.cidade).toBe("");
    expect(ultimo(sem.registro)?.linhas.slice(0, 3)).toEqual([
      "CEP de Santa Cruz do Sul (RS), conferido na Nogle.",
      "A lista de cidades da Nogle no sistema não tem RS: fale com quem gere a Ora Connect.",
      "A lista de DDDs mostra só RS; para outro estado, toque em \"Ver todos os estados\".",
    ]);
    const fora = montar({ respostas: { 96815900: [{ ...OFICIAL, cidade: "Vera Cruz" } as EstadoDoCep] } });
    await fora.cep.conferir("96815900");
    expect(fora.registro.cidade).toBe("");
    expect(ultimo(fora.registro)?.linhas[0]).toBe("CEP de Vera Cruz (RS), conferido na Nogle. A cidade não veio marcada: escolha na lista.");
  });

  it("a recusa, a falha e a falta de resposta deixam a lista inteira e dizem para escolher a cidade", async () => {
    const limite = montar({ pedido: { ok: false, erro: "limite" } });
    await limite.cep.conferir("96815900");
    expect(ultimo(limite.registro)).toEqual({ tom: "aviso", linhas: [ERROS_DO_CEP.limite] });
    expect(limite.registro.filtros).toEqual([]);
    const falhou = montar({ respostas: { 96815900: [{ estado: "falhou", mensagem: "A Nogle não respondeu agora: tente de novo em instantes." }] } });
    await falhou.cep.conferir("96815900");
    expect(ultimo(falhou.registro)).toEqual({ tom: "aviso", linhas: ["A Nogle não respondeu agora: tente de novo em instantes.", "Escolha a cidade na lista."] });
    // A falha não fica guardada: o mesmo CEP digitado de novo pede outra vez.
    await falhou.cep.conferir("96815-900");
    expect(falhou.registro.pedidos).toEqual(["96815900", "96815900"]);
    const calada = montar({ respostas: { 96815900: [] } });
    await calada.cep.conferir("96815900");
    expect(calada.registro.lidas).toHaveLength(3);
    expect(ultimo(calada.registro)).toEqual({ tom: "aviso", linhas: [CEP_SEM_RESPOSTA] });
    expect([calada.registro.cidade, calada.tela.rua?.valor]).toEqual(["", ""]);
  });

  it("a pessoa sai da tela: a conferência em andamento para sem mexer em nada", async () => {
    const { registro, cep, deps, tela } = montar({ respostas: { 96815900: [OFICIAL] } });
    const espera = deps.esperar;
    deps.esperar = async (ms) => { cep.sair(); return espera(ms); };
    await cep.conferir("96815900");
    expect(registro.lidas).toEqual([]);
    expect([registro.cidade, tela.rua?.valor, registro.filtros]).toEqual(["", "", []]);
  });
});
