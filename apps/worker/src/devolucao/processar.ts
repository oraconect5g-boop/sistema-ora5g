// O estorno da desistência do pedido pago pelo site pela Asaas (ORA-ONLINE-005; ADR-032; a regra do pagamento: o incerto
// vai para a conciliação e a nova tentativa é só do Dono). A PicPay tem a fila dela (pagamentos/picpay/processar.ts). Nesta
// ordem, a cada rodada:
//   1. enviar: os estornos aprovados pelo gerente. Antes, consulta a cobrança (GET /payments/{id}): o que já voltou não sai
//      de novo (o banco fecha a devolução), o que já está em andamento na Asaas só espera a conferência e só o pago inteiro
//      sai; marca "enviando" antes de pedir o estorno (POST /payments/{id}/refund); sem resposta, fica incerto;
//   2. conferir: o enviado (a cada minuto) e o incerto (a cada 10): a consulta da cobrança, que o banco confere (o id, o
//      valor e o estornado). Só ela confirma o estorno.
// Log só com contagens: nada de cobrança, valor, cliente ou chave.
import type { ClienteAsaas, ConsultaDaAsaas } from "../pagamentos/asaas.ts";

export type EstornoAEnviar = { id: string; pagamento: string; valor_centavos: number; tentativa: number; descricao: string };
export type EstornoAConferir = { id: string; pagamento: string; valor_centavos: number; situacao: string };
/** A consulta no formato de public.devolucao_estorno_conferido. */
export type ConsultaParaOBanco = Pick<ConsultaDaAsaas, "id_no_provedor" | "valor_centavos" | "situacao" | "estornado_centavos" | "motivo" | "status">;
export type ResultadoDoEnvio = "nao_enviado" | "enviado" | "recusado" | "incerto";
export type BancoDaDevolucao = {
  aEnviar(limite: number): Promise<EstornoAEnviar[]>;
  enviando(devolucao: string): Promise<boolean>;
  resultado(devolucao: string, resultado: ResultadoDoEnvio, motivo: string): Promise<string>;
  aConferir(limite: number): Promise<EstornoAConferir[]>;
  conferido(devolucao: string, consulta: ConsultaParaOBanco): Promise<string>;
};
export type AsaasDaDevolucao = Pick<ClienteAsaas, "consultarPagamento" | "estornarPagamento">;

export const paraOBanco = (c: ConsultaDaAsaas): ConsultaParaOBanco => ({
  id_no_provedor: c.id_no_provedor, valor_centavos: c.valor_centavos, situacao: c.situacao, estornado_centavos: c.estornado_centavos,
  ...(c.motivo ? { motivo: c.motivo } : {}), ...(c.status ? { status: c.status } : {}),
});

/** As contagens da rodada (o log só tem isto). "incertos": o envio sem resposta; "divergencias": a conferência sem o estorno. */
export type ResumoDaDevolucao = {
  enviados: number; em_andamento: number; recusados: number; falhas: number; incertos: number; conferidos: number; estornados: number; divergencias: number;
};
export const RESUMO_DA_DEVOLUCAO_VAZIO: ResumoDaDevolucao = {
  enviados: 0, em_andamento: 0, recusados: 0, falhas: 0, incertos: 0, conferidos: 0, estornados: 0, divergencias: 0,
};
function contar(resumo: ResumoDaDevolucao, resultado: string) {
  if (resultado === "estornado") resumo.estornados += 1;
  else if (resultado === "sem_estorno" || resultado === "divergencia") resumo.divergencias += 1;
  else if (resultado === "em_andamento") resumo.em_andamento += 1;
}

/** Passo 1. */
export async function enviarEstornos(banco: BancoDaDevolucao, asaas: AsaasDaDevolucao, resumo: ResumoDaDevolucao, limite = 10) {
  for (const e of await banco.aEnviar(limite)) {
    const antes = await asaas.consultarPagamento(e.pagamento);
    if (antes === "falha") {
      // Nada saiu: volta à fila (depois de 20 tentativas, o Dono vê o motivo).
      await banco.resultado(e.id, "nao_enviado", "a Asaas não respondeu a consulta antes do estorno");
      resumo.falhas += 1;
      continue;
    }
    if (antes === null) {
      await banco.resultado(e.id, "recusado", "a Asaas não achou a cobrança: confira no painel da Asaas");
      resumo.recusados += 1;
      continue;
    }
    if (antes.situacao === "estornado") {
      contar(resumo, await banco.conferido(e.id, paraOBanco(antes)));
      continue;
    }
    if (antes.situacao === "desconhecida" && antes.motivo === "estorno_em_andamento") {
      await banco.resultado(e.id, "enviado", "o estorno já estava em andamento na Asaas: a conferência confirma");
      resumo.em_andamento += 1;
      continue;
    }
    if (antes.situacao !== "pago" || antes.valor_centavos !== e.valor_centavos || antes.estornado_centavos > 0) {
      await banco.resultado(e.id, "recusado", "a consulta antes do estorno não mostrou o pagamento pago e inteiro: confira no painel da Asaas");
      resumo.recusados += 1;
      continue;
    }
    if (!(await banco.enviando(e.id))) continue;
    resumo.enviados += 1;
    const r = await asaas.estornarPagamento(e.pagamento, { valorCentavos: e.valor_centavos, descricao: e.descricao });
    if (r.tipo === "pedido") {
      await banco.resultado(e.id, "enviado", "a Asaas aceitou o estorno: a conferência confirma");
    } else if (r.tipo === "falha") {
      await banco.resultado(e.id, "nao_enviado", r.motivo);
      resumo.falhas += 1;
    } else if (r.tipo === "recusado") {
      await banco.resultado(e.id, "recusado", r.motivo);
      resumo.recusados += 1;
    } else {
      await banco.resultado(e.id, "incerto", r.motivo);
      resumo.incertos += 1;
    }
  }
}

/** Passo 2. Sem resposta da Asaas, o estorno volta depois (o banco reserva por 30 segundos). */
export async function conferirEstornos(banco: BancoDaDevolucao, asaas: AsaasDaDevolucao, resumo: ResumoDaDevolucao, limite = 20) {
  for (const e of await banco.aConferir(limite)) {
    const consulta = await asaas.consultarPagamento(e.pagamento);
    if (consulta === "falha" || consulta === null) {
      resumo.falhas += 1;
      continue;
    }
    resumo.conferidos += 1;
    contar(resumo, await banco.conferido(e.id, paraOBanco(consulta)));
  }
}

/** Uma rodada dos passos 1 e 2. */
export async function rodada(banco: BancoDaDevolucao, asaas: AsaasDaDevolucao): Promise<ResumoDaDevolucao> {
  const resumo = { ...RESUMO_DA_DEVOLUCAO_VAZIO };
  await enviarEstornos(banco, asaas, resumo);
  await conferirEstornos(banco, asaas, resumo);
  return resumo;
}
