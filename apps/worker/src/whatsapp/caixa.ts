// A rodada do WhatsApp oficial no worker (lote WHATS-b, 03/12/2026): registra o número e a impressão do segredo do aviso,
// lê os avisos que o site guardou (a assinatura conferida de novo), sincroniza os modelos da conta, expede a fila da
// caixa de entrada e limpa o que passou do prazo. Regras:
// - nada sai sem o Dono ligar o número à rede (organizacao_id nulo: só os avisos são lidos, e contados "sem rede");
// - o banco decide o que pode sair (janela de 24 horas, modelo aprovado, consentimento e limites); aqui só se expede;
// - aceita → "aceita" com o id; recusada → "falhou"; nada saiu → volta para a fila; pode ter saído → "desconhecida":
//   NUNCA reenvia às cegas;
// - token ou conta que não servem param a rodada: o resto da fila reservada volta sem sair;
// - log só com contagens: nada de telefone, nome, texto, link ou token.
import type { EventoDoAviso } from "./aviso.ts";
import { eventosDoAviso } from "./aviso.ts";
import { assinaturaConfere, impressaoDoSegredo, segredoDoAviso, type ClienteDaMeta, type ModeloDaMeta, type ModeloParaEnviar, type ResultadoDaMeta } from "./meta.ts";
import type { CanalWhatsApp, RespostaDoCanal } from "./processar.ts";

export type Ligacao = { organizacaoId: string | null; modelosSincronizadosEm: string | null; nota: ModeloParaEnviar | null };
export type AvisoGuardado = { id: number; corpo: string | null; assinatura: string | null };
export type Saida = {
  id: number; waId: string | null; usuario: string | null; tipo: string; texto: string | null; modelo: ModeloParaEnviar | null; valores: string[];
};
export type ResultadoDaSaida =
  | { situacao: "aceita"; provedor_id: string; wa_id?: string; usuario?: string }
  | { situacao: "falhou" | "desconhecida" | "na_fila"; erro: string };

export interface BancoDaCaixa {
  ligar(numero: string, impressao: string): Promise<Ligacao>;
  gravarModelos(numero: string, modelos: readonly ModeloDaMeta[]): Promise<number>;
  avisos(limite: number): Promise<AvisoGuardado[]>;
  aplicarAviso(id: number, resultado: { assinatura_valida: boolean; eventos: EventoDoAviso[] }): Promise<unknown>;
  saidas(numero: string, limite: number): Promise<Saida[]>;
  resultadoDaSaida(id: number, resultado: ResultadoDaSaida): Promise<string>;
  limpar(): Promise<{ avisos: number; mensagens: number }>;
}

/** Os modelos são lidos de novo da Meta a cada 6 horas (ou logo depois de a Meta dizer que um modelo mudou). */
export const MODELOS_VALEM_POR_MS = 6 * 3_600_000;
const LEVAS_DE_AVISOS = 5;
const AVISOS_POR_LEVA = 20;
const LEVAS_DE_SAIDAS = 3;
const SAIDAS_POR_LEVA = 10;

export type ResumoDaRodada = {
  ligada: boolean; parada: string | null;
  avisos: { lidos: number; recusados: number; falhas: number; eventos: number };
  modelos: { lidos: number; ignorados: number; falha: string | null } | null;
  saidas: { aceitas: number; falhas: number; desconhecidas: number; devolvidas: number };
  limpeza: { avisos: number; mensagens: number } | null;
  ligacao: Ligacao;
};

/** O resultado da Meta no formato do banco (public.whatsapp_worker_saida_resultado). */
export function resultadoDaSaida(r: ResultadoDaMeta): ResultadoDaSaida {
  if (r.tipo === "aceita") return { situacao: "aceita", provedor_id: r.id, ...(r.waId ? { wa_id: r.waId } : {}), ...(r.usuario ? { usuario: r.usuario } : {}) };
  if (r.tipo === "recusada") return { situacao: "falhou", erro: r.motivo };
  if (r.tipo === "nada_saiu") return { situacao: "na_fila", erro: r.motivo };
  return { situacao: "desconhecida", erro: r.motivo };
}

/** O canal da nota (K1c) pela Meta: o modelo da nota, com o PDF no cabeçalho e o primeiro nome e o número no corpo. */
export function canalDaNota(meta: ClienteDaMeta, modelo: ModeloParaEnviar): CanalWhatsApp {
  return {
    async enviarDocumento(p): Promise<RespostaDoCanal> {
      const valores = [p.primeiroNome || "Cliente", p.numeroDaNota || "sem número"].slice(0, modelo.parametros.length);
      const r = await meta.enviarModelo({ waId: p.telefone, usuario: null }, modelo, valores, { link: p.linkDoDocumento, nomeDoArquivo: p.nomeDoArquivo });
      if (r.tipo === "aceita") return { tipo: "aceito", idDaMensagem: r.id };
      if (r.tipo === "recusada") return { tipo: "recusado", motivo: r.motivo };
      return { tipo: "sem_resposta", motivo: r.motivo, saiu: r.tipo === "sem_resposta" };
    },
  };
}

async function lerAvisos(banco: BancoDaCaixa, segredoDoApp: string, resumo: ResumoDaRodada["avisos"]) {
  for (let leva = 0; leva < LEVAS_DE_AVISOS; leva++) {
    const avisos = await banco.avisos(AVISOS_POR_LEVA);
    for (const aviso of avisos) {
      const valida = aviso.corpo !== null && assinaturaConfere(Buffer.from(aviso.corpo, "utf8"), aviso.assinatura, segredoDoApp);
      let eventos: EventoDoAviso[] = [];
      if (valida) {
        try {
          eventos = eventosDoAviso(JSON.parse((aviso.corpo ?? "").replace(/^\uFEFF/, ""))).eventos;
        } catch {
          eventos = []; // o site já conferiu que é JSON; se não for, o aviso é concluído sem eventos
        }
      }
      try {
        await banco.aplicarAviso(aviso.id, { assinatura_valida: valida, eventos });
        if (valida) {
          resumo.lidos += 1;
          resumo.eventos += eventos.length;
        } else {
          resumo.recusados += 1;
        }
      } catch {
        resumo.falhas += 1; // fica reservado; o banco o oferece de novo (e o recusa depois de 5 tentativas)
      }
    }
    if (avisos.length < AVISOS_POR_LEVA) return;
  }
}

async function sincronizarModelos(banco: BancoDaCaixa, meta: ClienteDaMeta, numero: string): Promise<{ resumo: NonNullable<ResumoDaRodada["modelos"]>; parar: string | null }> {
  const lista = await meta.listarModelos();
  if (lista.tipo === "falha") return { resumo: { lidos: 0, ignorados: 0, falha: lista.motivo }, parar: lista.pararRodada ? lista.motivo : null };
  await banco.gravarModelos(numero, lista.modelos);
  return { resumo: { lidos: lista.modelos.length, ignorados: lista.ignorados, falha: null }, parar: null };
}

async function enviar(meta: ClienteDaMeta, s: Saida): Promise<ResultadoDaMeta> {
  const destino = { waId: s.waId, usuario: s.usuario };
  try {
    if (s.tipo === "texto" && s.texto) return await meta.enviarTexto(destino, s.texto);
    if (s.tipo === "modelo" && s.modelo) return await meta.enviarModelo(destino, s.modelo, s.valores);
  } catch {
    // Exceção depois de chamar a Meta: pode ter saído. Desconhecida, nunca reenvio às cegas.
    return { tipo: "sem_resposta", motivo: "Falha inesperada ao chamar a Meta: conferir antes de mandar de novo" };
  }
  return { tipo: "recusada", motivo: "Mensagem fora do formato: nada foi enviado", codigo: null, refazerModelos: false, pararRodada: false };
}

/** A rodada inteira. O número e o segredo do app vêm da configuração (configuracao.ts); nada aqui lê o ambiente. */
export async function rodadaDaCaixa(p: { banco: BancoDaCaixa; meta: ClienteDaMeta; numero: string; segredoDoApp: string; agora?: () => number }): Promise<ResumoDaRodada> {
  const agora = p.agora ?? Date.now;
  const ligacao = await p.banco.ligar(p.numero, impressaoDoSegredo(segredoDoAviso(p.segredoDoApp)));
  const resumo: ResumoDaRodada = {
    ligada: ligacao.organizacaoId !== null, parada: null,
    avisos: { lidos: 0, recusados: 0, falhas: 0, eventos: 0 }, modelos: null,
    saidas: { aceitas: 0, falhas: 0, desconhecidas: 0, devolvidas: 0 }, limpeza: null, ligacao,
  };
  await lerAvisos(p.banco, p.segredoDoApp, resumo.avisos);
  if (ligacao.organizacaoId !== null) {
    const sincronizado = ligacao.modelosSincronizadosEm ? Date.parse(ligacao.modelosSincronizadosEm) : Number.NaN;
    let refazer = !(agora() - sincronizado < MODELOS_VALEM_POR_MS);
    for (let leva = 0; leva <= LEVAS_DE_SAIDAS && resumo.parada === null; leva++) {
      if (refazer) {
        const s = await sincronizarModelos(p.banco, p.meta, p.numero);
        resumo.modelos = s.resumo;
        resumo.parada = s.parar;
        refazer = false;
      }
      if (leva === LEVAS_DE_SAIDAS || resumo.parada !== null) break;
      const saidas = await p.banco.saidas(p.numero, SAIDAS_POR_LEVA);
      for (const s of saidas) {
        // Parada no meio da leva: o que já estava reservado volta para a fila sem sair.
        const r: ResultadoDaMeta = resumo.parada !== null
          ? { tipo: "nada_saiu", motivo: `Nada saiu: ${resumo.parada}`, codigo: null, pararRodada: false }
          : await enviar(p.meta, s);
        await p.banco.resultadoDaSaida(s.id, resultadoDaSaida(r));
        if (r.tipo === "aceita") resumo.saidas.aceitas += 1;
        else if (r.tipo === "recusada") resumo.saidas.falhas += 1;
        else if (r.tipo === "sem_resposta") resumo.saidas.desconhecidas += 1;
        else resumo.saidas.devolvidas += 1;
        if ((r.tipo === "recusada" || r.tipo === "nada_saiu") && r.pararRodada) resumo.parada = r.motivo;
        if (r.tipo === "recusada" && r.refazerModelos) refazer = true;
      }
      if (saidas.length < SAIDAS_POR_LEVA && !refazer) break;
    }
  }
  resumo.limpeza = await p.banco.limpar();
  return resumo;
}
