// O aviso do Mercado Livre (webhook; lote MKTPL-b, 03/12/2026; ORA-MKTPL-005; ADR-028), pela documentação oficial
// (https://developers.mercadolivre.com.br/pt_br/produto-receba-notificacoes, lida em 03/12/2026): o corpo traz resource
// ("/orders/<id>" no tópico orders_v2), user_id (o vendedor), topic, application_id (o app que recebe), attempts, sent e
// received; o Mercado Livre espera 200 em até 500 ms e manda de novo se não receber. O aviso não traz assinatura: o site
// confere que é do nosso app e que tem a forma da documentação, e o worker lê o pedido de novo no canal com o token do
// vendedor (o aviso nunca vale sozinho: um aviso forjado só faz o worker reler um pedido que já é da conta).
import { configuracaoDoMercadoLivre, type Ler } from "@ora5g/dominio/marketplaces";

import type { LeituraDoAviso } from "../../lib/marketplaces/pela-api";

/** O tópico dos pedidos (os outros tópicos recebem 200 e não entram na fila). */
export const TOPICO_DOS_PEDIDOS = "orders_v2";

const idDe = (v: unknown) => (typeof v === "number" && Number.isSafeInteger(v) && v >= 0) || typeof v === "string" ? String(v) : "";

export function avisoDoMercadoLivre(bruto: string, ler: Ler): LeituraDoAviso {
  const config = configuracaoDoMercadoLivre(ler);
  if (!config) return { tipo: "invalido" };
  let corpo: unknown;
  try {
    corpo = JSON.parse(bruto);
  } catch {
    return { tipo: "invalido" };
  }
  if (!corpo || typeof corpo !== "object" || Array.isArray(corpo)) return { tipo: "invalido" };
  const c = corpo as Record<string, unknown>;
  // O aviso de outro app não é nosso (o Mercado Livre manda a cada app só os dele). O id do app pode passar do inteiro
  // exato do JavaScript (16 dígitos): o número que não cabe é lido do texto cru.
  const app = idDe(c.application_id) || (/"application_id"\s*:\s*([0-9]{1,20})\s*[,}]/.exec(bruto)?.[1] ?? "");
  if (app !== config.appId) return { tipo: "assinatura" };
  if (typeof c.topic !== "string" || !/^[a-z0-9_]{1,60}$/.test(c.topic)) return { tipo: "invalido" };
  if (c.topic !== TOPICO_DOS_PEDIDOS) return { tipo: "ignorar" };
  const conta = idDe(c.user_id);
  if (!/^[0-9]{1,20}$/.test(conta) || typeof c.resource !== "string" || !/^\/orders\/[0-9]{1,20}$/.test(c.resource)) return { tipo: "invalido" };
  // A chave é o pedido: o mesmo pedido avisado de novo volta para a fila depois de lido (é "leia de novo"), sem linha nova.
  return { tipo: "fila", aviso: { chave: `${c.topic}:${c.resource}`, conta, recurso: c.resource, topico: c.topic } };
}
