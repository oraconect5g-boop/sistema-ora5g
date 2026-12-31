// A rodada do worker dos marketplaces (lote MKTPL-b, 03/12/2026; ORA-MKTPL-001, 002, 005 e 007; ADR-028). Para cada
// canal ligado, nesta ordem:
//   1. o token da fila dos avisos: o banco guarda só a impressão digital dele (o site põe na fila com o token);
//   2. os códigos de autorização trocados pelos tokens, que vão ao banco só cifrados;
//   3. os tokens que vencem em menos de 30 minutos, renovados (o de renovação recusado pede ao dono conectar de novo);
//   4. os avisos da fila: o pedido é lido de novo no canal (o aviso nunca vale sozinho) e gravado; cada evento e cada
//      efeito no estoque reservado acontecem uma vez só (o banco confere pela chave canal, conta, pedido e evento);
//   5. a consulta periódica dos pedidos mudados, para o aviso que não chegou (de onde a anterior parou, com sobra);
//   6. o preço e a quantidade dos anúncios (a quantidade nunca passa das unidades reservadas no anúncio).
// Cada passo só roda com o contrato dele conferido (o adaptador diz). O canal sem pedidos ligados deixa os avisos na fila,
// sem perder nenhum. O resumo é só de contagens: nada de token, código ou dado do comprador vai para o log.
import { impressaoDoToken, tokenDaFilaDeAvisos } from "@ora5g/dominio/marketplaces";

import { conferirPedido, OPERACOES, type AdaptadorDeMarketplace, type Canal, type ContaParaChamar, type Operacao, type PedidoDoCanal, type Tokens } from "./adaptadores.ts";
import { contextoDoToken, type Cifra } from "./cifra.ts";

export type AutorizacaoNaFila = { id: string; codigo: string; verificador: string | null };
export type TokensCifrados = { acesso_cifrado: string; renovacao_cifrado: string; acesso_vence_em: string; renovacao_vence_em: string | null };
export type ContaCifrada = TokensCifrados & { conta_externa: string; nome: string | null; cifra_da_loja: string | null };
export type ContaGuardada = TokensCifrados & {
  id: string; conta_externa: string; cifra_da_loja: string | null; situacao: "conectada" | "reautorizar"; consultado_ate: string | null; consulta_inicial_desde?: string | null;
};
export type AvisoNaFila = { id: string; conta_externa: string; recurso: string | null; topico: string; tentativas: number; conta_id: string | null };
export type AnuncioNaFila = {
  id: string; conta_id: string; id_externo: string; variacao_externa: string | null; preco_centavos: number; quantidade: number; versao: string;
};
export type PedidoGravado = { pedido: string; novo: boolean; eventos_novos: number; unidades_ligadas: number; faltaram: number };
export type ResultadoParaOBanco =
  | { tipo: "sincronizado"; versao: string; quantidade: number; preco_centavos: number | null }
  | { tipo: "recusado" | "falha" | "desconhecido"; versao: string; motivo: string };

/** As funções marketplace_worker_* do banco (chave secreta do servidor; supabase.ts), na mesma ordem da rodada. */
export interface BancoDosMarketplaces {
  ligarFila(canal: Canal, impressao: string): Promise<void>;
  autorizacoes(canal: Canal): Promise<AutorizacaoNaFila[]>;
  concluirAutorizacao(autorizacao: string, contas: ContaCifrada[] | null, motivo: string | null): Promise<{ situacao: string; repetido: boolean }>;
  contas(canal: Canal): Promise<ContaGuardada[]>;
  atualizarConta(conta: string, tokens: TokensCifrados | null, motivo: string | null, reautorizar: boolean): Promise<void>;
  avisos(canal: Canal, limite: number): Promise<AvisoNaFila[]>;
  concluirAviso(aviso: string, situacao: "processado" | "ignorado" | "pendente", motivo: string | null): Promise<string | null>;
  gravarPedido(conta: string, pedido: PedidoDoCanal): Promise<PedidoGravado>;
  consultaFeita(conta: string, ate: string): Promise<void>;
  anuncios(canal: Canal, limite: number): Promise<AnuncioNaFila[]>;
  resultadoDoAnuncio(anuncio: string, resultado: ResultadoParaOBanco): Promise<string>;
}

export type ResumoDaRodada = {
  desligadas: Operacao[];
  autorizacoes: { trocadas: number; recusadas: number; esperando: number };
  contas: { prontas: number; renovadas: number; reautorizar: number; sem_renovar: number };
  avisos: { processados: number; ignorados: number; pendentes: number };
  pedidos: { lidos: number; novos: number; eventos_novos: number; unidades_ligadas: number; faltaram: number; fora_do_formato: number };
  consultas: { feitas: number; falharam: number; fora_da_janela: number; sem_ancora: number };
  anuncios: { sincronizados: number; recusados: number; falhas: number; desconhecidos: number };
};

export const RENOVAR_ANTES_MS = 30 * 60_000;
const CONSULTA_MAIS_ANTIGA_MS = 7 * 86_400_000;
const SOBRA_DA_CONSULTA_MS = 10 * 60_000;
const AVISOS_POR_RODADA = 50;
const ANUNCIOS_POR_RODADA = 20;

type Lido = { tipo: "gravado" } | { tipo: "nao_encontrado" } | { tipo: "falha"; motivo: string };
type ContaPronta = ContaParaChamar & { consultadoAte: string | null; consultaInicialDesde: string | null };

/** O erro do banco que recusa o formato (22023): o pedido não entra, e a rodada segue. Outro erro para a rodada. */
const recusaDeFormato = (erro: unknown) => (erro as { code?: unknown } | null)?.code === "22023";

export async function rodadaDoCanal(p: {
  adaptador: AdaptadorDeMarketplace; banco: BancoDosMarketplaces; cifra: Cifra; segredoDoCanal: string; agora?: () => Date;
}): Promise<ResumoDaRodada> {
  const { adaptador, banco, cifra } = p;
  const canal = adaptador.canal;
  const agora = p.agora ?? (() => new Date());
  const ligada = (o: Operacao) => adaptador.operacoes[o] === true;
  const resumo: ResumoDaRodada = {
    desligadas: OPERACOES.filter((o) => !ligada(o)),
    autorizacoes: { trocadas: 0, recusadas: 0, esperando: 0 },
    contas: { prontas: 0, renovadas: 0, reautorizar: 0, sem_renovar: 0 },
    avisos: { processados: 0, ignorados: 0, pendentes: 0 },
    pedidos: { lidos: 0, novos: 0, eventos_novos: 0, unidades_ligadas: 0, faltaram: 0, fora_do_formato: 0 },
    consultas: { feitas: 0, falharam: 0, fora_da_janela: 0, sem_ancora: 0 },
    anuncios: { sincronizados: 0, recusados: 0, falhas: 0, desconhecidos: 0 },
  };
  const cifrar = (contaExterna: string, t: Tokens): TokensCifrados => ({
    acesso_cifrado: cifra.cifrar(t.acesso, contextoDoToken(canal, contaExterna, "acesso")),
    renovacao_cifrado: cifra.cifrar(t.renovacao, contextoDoToken(canal, contaExterna, "renovacao")),
    acesso_vence_em: t.acessoVenceEm, renovacao_vence_em: t.renovacaoVenceEm,
  });

  // 1) A fila dos avisos.
  if (ligada("avisos")) await banco.ligarFila(canal, impressaoDoToken(tokenDaFilaDeAvisos(canal, p.segredoDoCanal)));

  // 2) Os códigos de autorização. A falha que pode passar (sem conexão, canal fora do ar) espera a próxima rodada; o
  // banco vence o código que esperou 30 minutos.
  if (ligada("autorizar")) {
    for (const a of await banco.autorizacoes(canal)) {
      const troca = await adaptador.trocarCodigo({ codigo: a.codigo, verificador: a.verificador, contaInformada: null });
      if (troca.tipo === "falha") {
        if (troca.repetir) {
          resumo.autorizacoes.esperando++;
          continue;
        }
        await banco.concluirAutorizacao(a.id, null, troca.motivo);
        resumo.autorizacoes.recusadas++;
        continue;
      }
      const r = await banco.concluirAutorizacao(a.id, troca.contas.map((c) => ({
        conta_externa: c.contaExterna, nome: c.nome, cifra_da_loja: c.cifraDaLoja, ...cifrar(c.contaExterna, c.tokens),
      })), null);
      if (r.situacao === "trocada") resumo.autorizacoes.trocadas++;
      else resumo.autorizacoes.recusadas++;
    }
  }

  // 3) As contas: decifrar e renovar o que vence logo.
  const prontas = new Map<string, ContaPronta>();
  for (const c of await banco.contas(canal)) {
    if (c.situacao !== "conectada") {
      resumo.contas.reautorizar++;
      continue;
    }
    let acesso = cifra.decifrar(c.acesso_cifrado, contextoDoToken(canal, c.conta_externa, "acesso"));
    const renovacao = cifra.decifrar(c.renovacao_cifrado, contextoDoToken(canal, c.conta_externa, "renovacao"));
    if (acesso === null || renovacao === null) {
      // A APP_ENCRYPTION_KEY mudou ou o texto foi mexido: só conectando de novo.
      await banco.atualizarConta(c.id, null, "token_ilegivel", true);
      resumo.contas.reautorizar++;
      continue;
    }
    const vence = Date.parse(c.acesso_vence_em);
    if (ligada("autorizar") && !(vence - agora().getTime() > RENOVAR_ANTES_MS)) {
      const nova = await adaptador.renovar({ contaExterna: c.conta_externa, renovacao });
      if (nova.tipo === "renovada") {
        await banco.atualizarConta(c.id, cifrar(c.conta_externa, nova.tokens), null, false);
        acesso = nova.tokens.acesso;
        resumo.contas.renovadas++;
      } else {
        await banco.atualizarConta(c.id, null, nova.motivo, nova.reautorizar === true);
        if (nova.reautorizar === true) {
          resumo.contas.reautorizar++;
          continue;
        }
        resumo.contas.sem_renovar++;
        // O token atual ainda vale: a conta trabalha nesta rodada e renova na próxima.
        if (!(vence > agora().getTime())) continue;
      }
    }
    prontas.set(c.id, { contaExterna: c.conta_externa, cifraDaLoja: c.cifra_da_loja, acesso, consultadoAte: c.consultado_ate, consultaInicialDesde: c.consulta_inicial_desde ?? null });
    resumo.contas.prontas++;
  }

  // O pedido lido de novo no canal e gravado, uma vez por rodada (o aviso repetido e a consulta não leem de novo).
  const lidosNaRodada = new Map<string, Lido>();
  const lerEGravar = async (contaId: string, conta: ContaPronta, idExterno: string): Promise<Lido> => {
    const chave = `${contaId}:${idExterno}`;
    const antes = lidosNaRodada.get(chave);
    if (antes) return antes;
    const lido = await (async (): Promise<Lido> => {
      const { contaExterna, cifraDaLoja, acesso } = conta;
      const r = await adaptador.pedido({ contaExterna, cifraDaLoja, acesso }, idExterno);
      if (r.tipo === "nao_encontrado") return r;
      if (r.tipo === "falha") {
        if (r.reautorizar === true) {
          await banco.atualizarConta(contaId, null, r.motivo, true);
          prontas.delete(contaId);
          resumo.contas.reautorizar++;
        }
        return { tipo: "falha", motivo: r.motivo };
      }
      if (conferirPedido(r.pedido).length > 0) return { tipo: "falha", motivo: "pedido_fora_do_formato" };
      try {
        const g = await banco.gravarPedido(contaId, r.pedido);
        resumo.pedidos.lidos++;
        if (g.novo) resumo.pedidos.novos++;
        resumo.pedidos.eventos_novos += g.eventos_novos;
        resumo.pedidos.unidades_ligadas += g.unidades_ligadas;
        resumo.pedidos.faltaram += g.faltaram;
        return { tipo: "gravado" };
      } catch (erro) {
        if (!recusaDeFormato(erro)) throw erro;
        return { tipo: "falha", motivo: "pedido_fora_do_formato" };
      }
    })();
    if (lido.tipo === "falha" && (lido.motivo === "pedido_fora_do_formato" || (canal === "mercado_livre" && lido.motivo === "mercado_livre_pedido_fora_do_formato"))) {
      resumo.pedidos.fora_do_formato++;
    }
    lidosNaRodada.set(chave, lido);
    return lido;
  };

  if (ligada("pedidos")) {
    // 4) Os avisos da fila.
    for (const aviso of await banco.avisos(canal, AVISOS_POR_RODADA)) {
      const concluir = async (situacao: "processado" | "ignorado" | "pendente", motivo: string | null) => {
        await banco.concluirAviso(aviso.id, situacao, motivo);
        if (situacao === "processado") resumo.avisos.processados++;
        else if (situacao === "ignorado") resumo.avisos.ignorados++;
        else resumo.avisos.pendentes++;
      };
      if (!aviso.conta_id) {
        await concluir("ignorado", "conta_nao_conectada");
        continue;
      }
      const idDoPedido = adaptador.pedidoDoAviso({ topico: aviso.topico, recurso: aviso.recurso });
      if (!idDoPedido) {
        await concluir("ignorado", "aviso_sem_pedido");
        continue;
      }
      const conta = prontas.get(aviso.conta_id);
      if (!conta) {
        // A conta espera o dono conectar de novo; a consulta periódica alcança o pedido depois (até 7 dias).
        await concluir("pendente", "conta_a_reautorizar");
        continue;
      }
      const lido = await lerEGravar(aviso.conta_id, conta, idDoPedido);
      if (lido.tipo === "gravado") await concluir("processado", null);
      else if (lido.tipo === "nao_encontrado") await concluir("ignorado", "pedido_nao_encontrado");
      else await concluir("pendente", lido.motivo);
    }

    // 5) A consulta periódica, conta por conta: só anda quando tudo o que achou foi lido.
    for (const [contaId, conta] of prontas) {
      const ate = agora();
      const limite = ate.getTime() - CONSULTA_MAIS_ANTIGA_MS;
      const primeira = conta.consultadoAte === null;
      const ancora = primeira ? conta.consultaInicialDesde : conta.consultadoAte;
      if (primeira && !ancora) {
        resumo.consultas.falharam++;
        resumo.consultas.sem_ancora++;
        continue;
      }
      const ponto = Date.parse(ancora ?? "");
      // Sem cobertura desde a âncora inicial ou checkpoint, não declarar o intervalo processado.
      if (!Number.isFinite(ponto) || ponto < limite || ponto > ate.getTime()) {
        resumo.consultas.falharam++;
        resumo.consultas.fora_da_janela++;
        continue;
      }
      const desde = new Date(Math.max(primeira ? ponto : ponto - SOBRA_DA_CONSULTA_MS, limite));
      const { contaExterna, cifraDaLoja, acesso } = conta;
      const achados = await adaptador.pedidosMudados({ contaExterna, cifraDaLoja, acesso }, desde, ate);
      if (achados.tipo === "falha") {
        if (achados.reautorizar === true) {
          await banco.atualizarConta(contaId, null, achados.motivo, true);
          prontas.delete(contaId);
          resumo.contas.reautorizar++;
        }
        resumo.consultas.falharam++;
        continue;
      }
      let incompleta = false;
      for (const id of achados.ids) {
        const lido = await lerEGravar(contaId, conta, id);
        // Até um 404 contradiz um ID encontrado nesta mesma busca; não confirma cancelamento.
        if (lido.tipo !== "gravado") {
          incompleta = true;
          if (!prontas.has(contaId)) break;
        }
      }
      if (incompleta) {
        resumo.consultas.falharam++;
        continue;
      }
      await banco.consultaFeita(contaId, ate.toISOString());
      resumo.consultas.feitas++;
    }
  }

  // 6) Os anúncios: o preço e a quantidade (a conta que espera o dono deixa o anúncio esperando).
  if (ligada("anuncios")) {
    for (const a of await banco.anuncios(canal, ANUNCIOS_POR_RODADA)) {
      const conta = prontas.get(a.conta_id);
      if (!conta) continue;
      const { contaExterna, cifraDaLoja, acesso } = conta;
      const r = await adaptador.sincronizarAnuncio({ contaExterna, cifraDaLoja, acesso }, {
        idExterno: a.id_externo, variacaoExterna: a.variacao_externa, precoCentavos: a.preco_centavos, quantidade: a.quantidade,
      });
      if (r.tipo === "sincronizado") {
        await banco.resultadoDoAnuncio(a.id, { tipo: "sincronizado", versao: a.versao, quantidade: r.quantidade, preco_centavos: r.precoCentavos });
        resumo.anuncios.sincronizados++;
        continue;
      }
      await banco.resultadoDoAnuncio(a.id, { tipo: r.tipo, versao: a.versao, motivo: r.motivo });
      if (r.tipo === "recusado") resumo.anuncios.recusados++;
      else if (r.tipo === "falha") resumo.anuncios.falhas++;
      else resumo.anuncios.desconhecidos++;
    }
  }
  return resumo;
}
