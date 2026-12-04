// O worker da PicPay, cobrança online (03/12/2026; ORA-PAY-014, ORA-ONLINE-002 e a parte do provedor do ORA-PAY-008; a regra do
// PAY-b; a regra do pagamento: o incerto vai para a conciliação e a nova tentativa é só do Dono). Nesta ordem:
//   0. ligar (uma vez por execução): pede um token à PicPay (as credenciais valem?) e grava no banco o ambiente e a impressão
//      digital do token do aviso (o token fica só no servidor); sem resposta, o banco desliga a PicPay com o motivo;
//   1. criar as cobranças pedidas (o Pix com QR): da segunda tentativa em diante, consulta antes pelo merchantChargeId (o id do
//      pagamento, o mesmo em toda tentativa), e nunca cria às cegas;
//   2. conferir: as cobranças com aviso, as que esperam o pagamento, as pagas recentes e o estorno incerto. O aviso nunca
//      confirma: o worker consulta a PicPay e o banco confere a cobrança, o id, o valor e a passagem da situação;
//   3. cancelar as cobranças dos pedidos cancelados, atendidos ou vencidos sem pagamento: consulta antes; só a que espera o
//      pagamento se cancela; a que já mudou (paga, cancelada) vai para o banco decidir;
//   4. os estornos que o Dono pediu: consulta antes (o que já voltou não sai de novo; só o pago inteiro sai); marca "enviando"
//      antes de enviar; sem resposta, fica incerto (a conciliação confere; só o Dono pede de novo).
// Log só com contagens: nada de cobrança, valor, QR, token ou chave.
import { createHash } from "node:crypto";

import type { ClientePicPay, ConsultaDaPicPay } from "./cliente.ts";
import type { AmbienteDaPicPay } from "./configuracao.ts";

export type CobrancaACriar = { id: string; cobranca: string; valor_centavos: number; tentativa: number; codigo: string; validade_segundos: number };
export type CobrancaAConferir = { id: string; cobranca: string; valor_centavos: number; situacao: string };
export type CobrancaACancelar = { id: string; cobranca: string; valor_centavos: number };
export type EstornoAFazer = { id: string; cobranca: string; valor_centavos: number };
/** A consulta no formato de public.picpay_consulta_aplicar (sem o QR). */
export type ConsultaParaOBanco = Omit<ConsultaDaPicPay, "copiaECola">;
export type BancoDaPicPay = {
  ligar(ambiente: AmbienteDaPicPay, impressao: string): Promise<boolean>;
  situacao(pronta: boolean, motivo: string | null): Promise<boolean>;
  aCriar(limite: number): Promise<CobrancaACriar[]>;
  cobrancaRegistrar(pagamento: string, idNoProvedor: string, copiaECola: string): Promise<string>;
  criacaoFalhou(pagamento: string, motivo: string, definitiva: boolean): Promise<string>;
  aConferir(limite: number): Promise<CobrancaAConferir[]>;
  consultaAplicar(pagamento: string, consulta: ConsultaParaOBanco): Promise<string>;
  aCancelar(limite: number): Promise<CobrancaACancelar[]>;
  cancelamentoFalhou(pagamento: string, motivo: string): Promise<string>;
  estornosAFazer(limite: number): Promise<EstornoAFazer[]>;
  estornoEnviando(pagamento: string): Promise<boolean>;
  estornoResultado(pagamento: string, resultado: "nao_enviado" | "recusado" | "incerto", motivo: string): Promise<string>;
};
export type PicPay = Pick<ClientePicPay, "conferirCredenciais" | "criarCobrancaPix" | "consultarCobranca" | "devolver">;

export const impressaoDo = (token: string) => createHash("sha256").update(token, "utf8").digest("hex");
export const paraOBanco = (c: ConsultaDaPicPay): ConsultaParaOBanco => ({
  cobranca: c.cobranca, id_no_provedor: c.id_no_provedor, valor_centavos: c.valor_centavos, estornado_centavos: c.estornado_centavos,
  situacao: c.situacao, status: c.status, ...(c.motivo ? { motivo: c.motivo } : {}),
});

/** Passo 0. Devolve "ligada" ou o motivo (para o log; o banco fica desligado com ele). */
export async function ligar(banco: BancoDaPicPay, picpay: PicPay, p: { ambiente: AmbienteDaPicPay; tokenDoAviso: string }) {
  const r = await picpay.conferirCredenciais();
  if (r !== "ok") {
    await banco.situacao(false, r.falha);
    return { falha: r.falha };
  }
  await banco.ligar(p.ambiente, impressaoDo(p.tokenDoAviso));
  return "ligada" as const;
}

export type ResumoDaPicPay = {
  criadas: number; achadas: number; recusadas: number; falhas: number; conferidas: number; confirmadas: number; canceladas: number;
  estornos_enviados: number; estornadas: number; incertos: number; divergencias: number;
};
export const RESUMO_DA_PICPAY_VAZIO: ResumoDaPicPay = {
  criadas: 0, achadas: 0, recusadas: 0, falhas: 0, conferidas: 0, confirmadas: 0, canceladas: 0, estornos_enviados: 0, estornadas: 0,
  incertos: 0, divergencias: 0,
};
function contar(resumo: ResumoDaPicPay, resultado: string) {
  if (resultado === "confirmado") resumo.confirmadas += 1;
  else if (resultado === "cancelado") resumo.canceladas += 1;
  else if (resultado === "estorno_registrado") resumo.estornadas += 1;
  else if (resultado === "divergencia" || resultado === "situacao_desconhecida") resumo.divergencias += 1;
}

/** Passo 1. */
export async function criarCobrancas(banco: BancoDaPicPay, picpay: PicPay, resumo: ResumoDaPicPay, limite = 10) {
  for (const item of await banco.aCriar(limite)) {
    if (item.tentativa > 1) {
      const achada = await picpay.consultarCobranca(item.cobranca);
      if (achada === "falha") {
        await banco.criacaoFalhou(item.id, "a PicPay não respondeu a consulta da cobrança", false);
        resumo.falhas += 1;
        continue;
      }
      if (achada !== "nao_encontrada") {
        if (achada.copiaECola) {
          await banco.cobrancaRegistrar(item.id, achada.id_no_provedor, achada.copiaECola);
          resumo.achadas += 1;
        } else {
          await banco.criacaoFalhou(item.id, "a cobrança achada na PicPay veio sem o QR", false);
          resumo.falhas += 1;
        }
        continue;
      }
    }
    const r = await picpay.criarCobrancaPix({ cobranca: item.cobranca, valorCentavos: item.valor_centavos, validadeSegundos: item.validade_segundos });
    if (r.tipo === "criada") {
      await banco.cobrancaRegistrar(item.id, r.cobranca.id_no_provedor, r.cobranca.copiaECola);
      resumo.criadas += 1;
    } else if (r.tipo === "recusada") {
      await banco.criacaoFalhou(item.id, r.motivo, true);
      resumo.recusadas += 1;
    } else {
      await banco.criacaoFalhou(item.id, r.motivo, false);
      resumo.falhas += 1;
    }
  }
}

/** Passo 2. Sem resposta da PicPay, a cobrança volta depois (o banco reserva por 30 segundos). */
export async function conferirCobrancas(banco: BancoDaPicPay, picpay: PicPay, resumo: ResumoDaPicPay, limite = 20) {
  for (const c of await banco.aConferir(limite)) {
    const consulta = await picpay.consultarCobranca(c.cobranca);
    if (consulta === "falha" || consulta === "nao_encontrada") {
      resumo.falhas += 1;
      continue;
    }
    resumo.conferidas += 1;
    contar(resumo, await banco.consultaAplicar(c.id, paraOBanco(consulta)));
  }
}

/** Passo 3. O cancelamento que não deu certo espera 3 minutos (a regra da documentação; o banco reserva). */
export async function cancelarCobrancas(banco: BancoDaPicPay, picpay: PicPay, resumo: ResumoDaPicPay, limite = 20) {
  for (const c of await banco.aCancelar(limite)) {
    const antes = await picpay.consultarCobranca(c.cobranca);
    if (antes === "falha" || antes === "nao_encontrada") {
      await banco.cancelamentoFalhou(c.id, antes === "falha" ? "a PicPay não respondeu a consulta antes de cancelar" : "a PicPay não achou a cobrança para cancelar");
      resumo.falhas += 1;
      continue;
    }
    if (antes.situacao !== "pendente") {
      contar(resumo, await banco.consultaAplicar(c.id, paraOBanco(antes)));
      continue;
    }
    const r = await picpay.devolver(c.cobranca, antes.valor_centavos);
    if (r.tipo === "feita" && r.cobranca.situacao !== "pendente") {
      contar(resumo, await banco.consultaAplicar(c.id, paraOBanco(r.cobranca)));
      continue;
    }
    await banco.cancelamentoFalhou(c.id, r.tipo === "feita" ? "a PicPay respondeu sem cancelar a cobrança" : r.motivo);
    resumo.falhas += 1;
  }
}

/** Passo 4. */
export async function fazerEstornos(banco: BancoDaPicPay, picpay: PicPay, resumo: ResumoDaPicPay, limite = 10) {
  for (const e of await banco.estornosAFazer(limite)) {
    const antes = await picpay.consultarCobranca(e.cobranca);
    if (antes === "falha") {
      // Nada saiu: o pedido do Dono segue de pé; a reserva de 2 minutos do banco segura até a próxima rodada.
      resumo.falhas += 1;
      continue;
    }
    if (antes === "nao_encontrada") {
      await banco.estornoResultado(e.id, "recusado", "a PicPay não achou a cobrança: confira no painel da PicPay");
      resumo.recusadas += 1;
      continue;
    }
    if (antes.situacao === "estornado") {
      contar(resumo, await banco.consultaAplicar(e.id, paraOBanco(antes)));
      continue;
    }
    if (antes.situacao !== "pago" || antes.valor_centavos !== e.valor_centavos || antes.estornado_centavos > 0) {
      await banco.estornoResultado(e.id, "recusado", "a consulta antes do estorno não mostrou o pagamento pago e inteiro: confira no painel da PicPay");
      resumo.recusadas += 1;
      continue;
    }
    if (!(await banco.estornoEnviando(e.id))) continue;
    resumo.estornos_enviados += 1;
    const r = await picpay.devolver(e.cobranca, e.valor_centavos);
    if (r.tipo === "feita") {
      contar(resumo, await banco.consultaAplicar(e.id, paraOBanco(r.cobranca)));
      if (r.cobranca.situacao !== "estornado") {
        await banco.estornoResultado(e.id, "incerto", "a PicPay aceitou o estorno sem dizer estornado: a conciliação confere");
        resumo.incertos += 1;
      }
    } else if (r.tipo === "falha") {
      await banco.estornoResultado(e.id, "nao_enviado", r.motivo);
      resumo.falhas += 1;
    } else if (r.tipo === "recusada") {
      await banco.estornoResultado(e.id, "recusado", r.motivo);
      resumo.recusadas += 1;
    } else {
      await banco.estornoResultado(e.id, "incerto", r.motivo);
      resumo.incertos += 1;
    }
  }
}

/** Uma rodada dos passos 1 a 4. */
export async function rodada(banco: BancoDaPicPay, picpay: PicPay): Promise<ResumoDaPicPay> {
  const resumo = { ...RESUMO_DA_PICPAY_VAZIO };
  await criarCobrancas(banco, picpay, resumo);
  await conferirCobrancas(banco, picpay, resumo);
  await cancelarCobrancas(banco, picpay, resumo);
  await fazerEstornos(banco, picpay, resumo);
  return resumo;
}
