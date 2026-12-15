// T3d (ORA-CONNECT-007, 15/12), parte 2: a conferência do CEP na Nogle no passo do cliente da ativação, sem a tela (o assistente
// liga isto aos campos). O CEP completo (8 dígitos) vira uma consulta validar_cep (connect_consultar: a mesma do "Consultar
// linha", liberada para quem opera, dentro do limite de consultas por hora); o worker do servidor pergunta à Nogle (POST
// /validar/cep) e grava a resposta, que só quem pediu lê. A Nogle devolve o NOME da cidade e a UF, sem o código da cidade e sem
// o DDD: a cidade da lista oficial (connect_referencias, que o worker carrega) é casada pelo nome e pela UF, sem diferenciar
// acento e maiúscula, e as listas de cidades e de DDDs passam a mostrar só a UF do CEP (a tela tem "Ver todos os estados").
// Rua e bairro só entram no campo vazio que a pessoa não mexeu; a cidade só é marcada se a pessoa não escolheu outra. Se o CEP
// muda, sai o que veio do CEP anterior e ninguém mexeu. Sem resposta, tudo fica como antes (a lista inteira). Cada busca tem um
// número: a resposta de um CEP que já não é o do campo é ignorada. O mesmo CEP não é pedido duas vezes (a resposta fica guardada).
import { semAcento } from "../importacao/csv";

/** O CEP para conferir: só os 8 dígitos; o resto, nada. */
export function cepParaBuscar(texto: unknown): string | null {
  const d = typeof texto === "string" ? texto.replace(/\D/g, "") : "";
  return /^\d{8}$/.test(d) ? d : null;
}

/** O nome para comparar: sem acento, sem maiúscula e sem pontuação ("Embu-Guaçu" e "embu guacu" são o mesmo). */
export const nomeParaComparar = (texto: string) => semAcento(texto).replace(/[^a-z0-9]+/g, " ").trim();

type CidadeDaLista = { codigo: string; nome: string; uf: string | null };

/** A cidade da lista oficial com o mesmo nome e a mesma UF do CEP; sem o nome ou fora da lista, nenhuma. */
export function cidadeDoCep<T extends CidadeDaLista>(cidades: readonly T[], nome: string | null, uf: string): T | null {
  if (!nome) return null;
  const procurado = nomeParaComparar(nome);
  return cidades.find((c) => c.uf === uf && nomeParaComparar(c.nome) === procurado) ?? null;
}

/**
 * A lista só da UF do CEP, com o item escolhido sempre nela (a escolha da pessoa nunca some da tela). Sem UF, ou sem nenhum
 * item dessa UF na lista (o estado não foi carregado), a lista inteira.
 */
export function filtrarPelaUf<T extends { uf: string | null }>(lista: readonly T[], uf: string | null, manter: (item: T) => boolean = () => false): readonly T[] {
  if (!uf || !lista.some((i) => i.uf === uf)) return lista;
  return lista.filter((i) => i.uf === uf || manter(i));
}

export type EstadoDoCep =
  | { estado: "esperando" }
  | { estado: "achado"; uf: string; cidade: string | null; rua: string | null; bairro: string | null }
  | { estado: "nao_encontrado" }
  | { estado: "falhou"; mensagem: string };

const FALHA = "Não foi possível conferir o CEP agora.";
const texto = (v: unknown, maximo: number) => (typeof v === "string" && v.trim() !== "" ? v.trim().slice(0, maximo) : null);

/** A consulta validar_cep como a tela lê (connect_consultas: a situação, a resposta já limpa pelo worker e a mensagem). */
export function lerRespostaDoCep(dados: unknown): EstadoDoCep {
  if (!dados || typeof dados !== "object") return { estado: "falhou", mensagem: FALHA };
  const d = dados as { situacao?: unknown; resposta?: unknown; mensagem?: unknown };
  if (d.situacao === "na_fila" || d.situacao === "consultando") return { estado: "esperando" };
  if (d.situacao === "nao_encontrada") return { estado: "nao_encontrado" };
  const r = d.situacao === "respondida" && d.resposta && typeof d.resposta === "object" ? d.resposta as Record<string, unknown> : null;
  if (r?.valido === false) return { estado: "nao_encontrado" };
  const uf = texto(r?.uf, 2)?.toUpperCase() ?? "";
  if (r?.valido === true && /^[A-Z]{2}$/.test(uf)) {
    return { estado: "achado", uf, cidade: texto(r.cidade, 80), rua: texto(r.rua, 120), bairro: texto(r.bairro, 120) };
  }
  return { estado: "falhou", mensagem: texto(d.mensagem, 200) ?? FALHA };
}

export const ERROS_DO_CEP = {
  cep: "Digite os 8 dígitos do CEP.",
  limite: "Muitas consultas na Nogle na última hora: o CEP não foi conferido. Escolha a cidade na lista.",
  sem_permissao: "Seu papel não confere o CEP na Nogle: escolha a cidade na lista.",
  falha: "Não foi possível conferir o CEP agora: escolha a cidade na lista.",
} as const;
export type ErroDoCep = keyof typeof ERROS_DO_CEP;
/** O erro do banco (connect_consultar): OR056 = o limite por hora; 42501 = sem permissão; 22023 = o CEP. */
export function erroDoCep(erro: { code?: string } | null | undefined): ErroDoCep {
  return erro?.code === "OR056" ? "limite" : erro?.code === "42501" ? "sem_permissao" : erro?.code === "22023" ? "cep" : "falha";
}

export const CONFERINDO_O_CEP = "Conferindo o CEP na Nogle…";
export const CEP_NAO_ENCONTRADO = "A Nogle não achou este CEP: confira o número com o cliente.";
export const CEP_SEM_RESPOSTA = "A Nogle não respondeu a tempo: escolha a cidade na lista.";

export type AvisoDoCep = { tom: "info" | "sucesso" | "aviso"; linhas: string[] };
/** Os campos que o CEP preenche (o nome é o mesmo no formulário da ativação e na resposta). */
const DO_CEP = ["rua", "bairro"] as const;
/** Uma lista em português: "rua, bairro e cidade". */
const emLista = (nomes: readonly string[]) => (nomes.length <= 1 ? (nomes[0] ?? "") : `${nomes.slice(0, -1).join(", ")} e ${nomes.at(-1)}`);

export type DependenciasDoCep = {
  pedir: (cep: string, chave: string) => Promise<{ ok: true; consulta: string } | { ok: false; erro: ErroDoCep }>;
  ler: (consulta: string) => Promise<EstadoDoCep>;
  esperar: (ms: number) => Promise<void>;
  novaChave: () => string;
  /** O campo do formulário como está agora: o valor e o limite de tamanho (-1 sem limite). */
  campoNaTela: (nome: string) => { valor: string; maximo: number } | null;
  preencher: (nome: string, valor: string) => void;
  /** As listas oficiais das cidades e dos DDDs e a cidade escolhida agora no formulário ("" = nenhuma). */
  cidades: () => readonly CidadeDaLista[];
  ddds: () => readonly { uf: string | null }[];
  cidadeNaTela: () => string;
  escolherCidade: (codigo: string) => void;
  /** A UF do CEP conferido, para a tela filtrar as listas; nada = a lista inteira. */
  filtrar: (uf: string | null) => void;
  mostrar: (aviso: AvisoDoCep | null) => void;
};

export function criarConferenciaDoCep(deps: DependenciasDoCep, opcoes = { intervaloMs: 1_500, tentativas: 40 }) {
  let numero = 0;
  let atual: { numero: number; cep: string } | null = null;
  /** O CEP aplicado no formulário: o que ele preencheu e a cidade que marcou (para desfazer se o CEP mudar). */
  let aplicado: { cep: string; preenchidos: { nome: string; valor: string }[]; cidade: string | null } | null = null;
  /** As respostas que valem (achado ou não encontrado), por CEP: o mesmo CEP não gasta outra consulta. */
  const guardadas = new Map<string, EstadoDoCep>();
  /** Os campos que a pessoa mexeu desde que a conferência deste CEP começou. */
  let mexidos = new Set<string>();

  /** Tira do formulário o que o CEP anterior preencheu e ninguém mexeu, e a cidade que ele marcou (se ainda é a da tela). */
  function desfazer(): string[] {
    const feito = aplicado;
    aplicado = null;
    deps.filtrar(null);
    const saiu: string[] = [];
    for (const p of feito?.preenchidos ?? []) {
      const agora = deps.campoNaTela(p.nome);
      if (agora && !mexidos.has(p.nome) && agora.valor === p.valor) {
        deps.preencher(p.nome, "");
        saiu.push(p.nome);
      }
    }
    if (feito?.cidade && deps.cidadeNaTela() === feito.cidade) {
      deps.escolherCidade("");
      saiu.push("cidade");
    }
    return saiu;
  }

  function aplicar(cep: string, estado: Exclude<EstadoDoCep, { estado: "esperando" }>) {
    if (estado.estado === "falhou") return deps.mostrar({ tom: "aviso", linhas: [estado.mensagem, "Escolha a cidade na lista."] });
    if (estado.estado === "nao_encontrado") return deps.mostrar({ tom: "aviso", linhas: [CEP_NAO_ENCONTRADO] });
    const preenchidos: { nome: string; valor: string }[] = [];
    for (const nome of DO_CEP) {
      const valor = estado[nome];
      const agora = deps.campoNaTela(nome);
      if (!valor || !agora || mexidos.has(nome) || agora.valor.trim() !== "" || (agora.maximo >= 0 && valor.length > agora.maximo)) continue;
      deps.preencher(nome, valor);
      preenchidos.push({ nome, valor });
    }
    const cidades = deps.cidades();
    const uf = estado.uf;
    const temCidades = cidades.some((c) => c.uf === uf);
    const temDdds = deps.ddds().some((d) => d.uf === uf);
    const achada = cidadeDoCep(cidades, estado.cidade, uf);
    const escolhida = deps.cidadeNaTela();
    const marcou = achada !== null && (escolhida === "" || escolhida === achada.codigo);
    if (marcou) deps.escolherCidade(achada.codigo);
    aplicado = { cep, preenchidos, cidade: marcou ? achada.codigo : null };
    deps.filtrar(uf);
    const deOnde = `CEP de ${estado.cidade ? `${estado.cidade} (${uf})` : uf}, conferido na Nogle`;
    const linhas = [!temCidades ? `${deOnde}.` : marcou ? `${deOnde}: a cidade foi marcada.` : achada ? `${deOnde}. A cidade que você escolheu ficou.`
      : `${deOnde}. A cidade não veio marcada: escolha na lista.`];
    if (!temCidades) linhas.push(`A lista de cidades da Nogle no sistema não tem ${uf}: fale com quem gere a Ora Connect.`);
    const filtradas = [temCidades ? "cidades" : null, temDdds ? "DDDs" : null].filter((l): l is string => l !== null);
    if (filtradas.length) {
      linhas.push(`${filtradas.length > 1 ? "As listas" : "A lista"} de ${emLista(filtradas)} ${filtradas.length > 1 ? "mostram" : "mostra"} só ${uf}; para outro estado, toque em "Ver todos os estados".`);
    }
    if (preenchidos.length) linhas.push(`Preenchido pelo CEP: ${emLista(preenchidos.map((p) => p.nome))}. Confira com o cliente.`);
    deps.mostrar({ tom: marcou || preenchidos.length ? "sucesso" : "info", linhas });
  }

  return {
    /** O campo do CEP mudou (pela pessoa ou pela busca do cadastro): confere o CEP completo e desfaz o do CEP anterior. */
    async conferir(textoDoCep: string): Promise<void> {
      const cep = cepParaBuscar(textoDoCep);
      if (aplicado && aplicado.cep === cep) return; // só a formatação mudou
      if (atual && atual.cep === cep) return; // já está conferindo este
      if (atual) { numero++; atual = null; }
      const saiu = aplicado ? desfazer() : [];
      const mudou = saiu.length ? [`O CEP mudou: saiu o que veio do CEP anterior (${emLista(saiu)}).`] : [];
      // O aviso do CEP anterior sai (o CEP está sendo digitado de novo); fica só o que saiu do formulário, se saiu algo.
      deps.mostrar(mudou.length ? { tom: "aviso", linhas: mudou } : null);
      if (!cep) return;
      mexidos = new Set();
      const guardada = guardadas.get(cep);
      if (guardada && guardada.estado !== "esperando") return aplicar(cep, guardada);
      const meu = ++numero;
      atual = { numero: meu, cep };
      const vale = () => atual?.numero === meu;
      deps.mostrar({ tom: "info", linhas: [...mudou, CONFERINDO_O_CEP] });
      const pedido = await deps.pedir(cep, deps.novaChave()).catch(() => ({ ok: false as const, erro: "falha" as const }));
      if (!vale()) return;
      if (!pedido.ok) {
        atual = null;
        return deps.mostrar({ tom: "aviso", linhas: [ERROS_DO_CEP[pedido.erro]] });
      }
      for (let i = 0; i < opcoes.tentativas; i++) {
        await deps.esperar(opcoes.intervaloMs);
        if (!vale()) return;
        const estado = await deps.ler(pedido.consulta).catch((): EstadoDoCep => ({ estado: "falhou", mensagem: FALHA }));
        if (!vale()) return;
        if (estado.estado === "esperando") continue;
        atual = null;
        if (estado.estado !== "falhou") guardadas.set(cep, estado);
        return aplicar(cep, estado);
      }
      atual = null;
      deps.mostrar({ tom: "aviso", linhas: [CEP_SEM_RESPOSTA] });
    },
    /** A pessoa mexeu num campo (rua ou bairro): o que ela digitou não é trocado nem apagado pelo CEP. */
    mexeu(nome: string) {
      mexidos.add(nome);
    },
    /** A pessoa saiu da tela: a conferência em andamento para. */
    sair() {
      numero++;
      atual = null;
    },
  };
}
export type ConferenciaDoCep = ReturnType<typeof criarConferenciaDoCep>;
