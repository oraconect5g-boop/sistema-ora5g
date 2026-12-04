// O aviso da Meta (webhook do WhatsApp oficial, lote WHATS-b, 03/12/2026) na rota pública do site. O site não guarda o
// aviso nem decide nada: confere a assinatura e repassa o corpo ao banco (public.whatsapp_aviso_receber), sem a chave
// secreta do Supabase. Pela documentação oficial da Meta (lida em 03/12/2026):
// - a verificação do endereço: GET com hub.mode = "subscribe", hub.verify_token (o token que o Dono escreveu no painel)
//   e hub.challenge, que volta no corpo da resposta 200; token diferente, 403;
//   https://developers.facebook.com/documentation/business-messaging/whatsapp/webhooks/create-webhook-endpoint
//   https://developers.facebook.com/docs/graph-api/webhooks/getting-started
// - o aviso: POST com o cabeçalho X-Hub-Signature-256 = "sha256=" + HMAC-SHA256 do corpo (os bytes como vieram) com o
//   segredo do app; corpo de até 3 MB; sem 200, a Meta manda de novo (por até 7 dias).
// As chaves (WHATSAPP_APP_SECRET e WHATSAPP_WEBHOOK_VERIFY_TOKEN) passam por um lugar só: as funções daqui recebem o
// leitor. Nada daqui vai para o log: nem o corpo, nem a assinatura, nem as chaves.
import { createHmac, timingSafeEqual } from "node:crypto";

/** O tamanho máximo do corpo do aviso (a documentação: até 3 MB). */
export const TAMANHO_MAXIMO_DO_AVISO = 3 * 1024 * 1024;

/**
 * O segredo que vai ao banco com o aviso: HMAC-SHA256 do rótulo com o segredo do app, em hexadecimal. O worker grava só a
 * impressão digital dele (whatsapp_worker_ligar). O MESMO cálculo está em apps/worker/src/whatsapp/meta.ts: os dois
 * testes conferem o mesmo vetor.
 */
export const ROTULO_DO_SEGREDO_DO_AVISO = "ora5g/whatsapp/aviso-v1";
export const segredoDoAviso = (segredoDoApp: string) => createHmac("sha256", segredoDoApp).update(ROTULO_DO_SEGREDO_DO_AVISO).digest("hex");

export type ChavesDoAviso = { segredoDoApp: string; tokenDaVerificacao: string };
/** As duas chaves que a rota usa, lidas pelo leitor; fora do formato (as mesmas regras do worker), nulo: a rota fica desligada. */
export function chavesDoAviso(ler: (nome: string) => string | undefined): ChavesDoAviso | null {
  const segredoDoApp = (ler("WHATSAPP_APP_SECRET") ?? "").trim();
  const tokenDaVerificacao = (ler("WHATSAPP_WEBHOOK_VERIFY_TOKEN") ?? "").trim();
  return /^[!-~]{16,200}$/.test(segredoDoApp) && /^[!-~]{20,200}$/.test(tokenDaVerificacao) ? { segredoDoApp, tokenDaVerificacao } : null;
}

/** Compara dois textos em tempo constante (o tamanho diferente já não confere). */
function iguais(a: string, b: string): boolean {
  const x = Buffer.from(a, "utf8");
  const y = Buffer.from(b, "utf8");
  return x.length === y.length && timingSafeEqual(x, y);
}

/**
 * A resposta à verificação do endereço: o desafio (só caracteres visíveis, até 200), quando o modo é "subscribe" e o
 * token confere; senão, nulo (a rota responde 403).
 */
export function desafioDaVerificacao(busca: URLSearchParams, tokenDaVerificacao: string): string | null {
  const desafio = busca.get("hub.challenge") ?? "";
  if (busca.get("hub.mode") !== "subscribe" || !/^[!-~]{1,200}$/.test(desafio)) return null;
  return iguais(busca.get("hub.verify_token") ?? "", tokenDaVerificacao) ? desafio : null;
}

/** A assinatura do aviso confere com o corpo como veio (os bytes) e o segredo do app? */
export function assinaturaConfere(corpo: Uint8Array, cabecalho: string | null, segredoDoApp: string): boolean {
  if (cabecalho === null || !/^sha256=[0-9a-f]{64}$/.test(cabecalho)) return false;
  const esperada = createHmac("sha256", segredoDoApp).update(corpo).digest();
  return timingSafeEqual(esperada, Buffer.from(cabecalho.slice("sha256=".length), "hex"));
}

/**
 * O corpo como texto, para o banco: UTF-8 válido (sem trocar nada, nem o BOM, para o worker conferir a mesma assinatura)
 * e um objeto JSON. Senão, nulo (a rota responde 400).
 */
export function corpoDoAviso(bytes: Uint8Array): string | null {
  let texto: string;
  try {
    texto = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes);
  } catch {
    return null;
  }
  try {
    const json: unknown = JSON.parse(texto.replace(/^﻿/, ""));
    return json !== null && typeof json === "object" && !Array.isArray(json) && texto.length >= 2 ? texto : null;
  } catch {
    return null;
  }
}

export type RespostaDoAviso = { status: 200 | 400 | 503; corpo: { ok: true; aviso: "guardado" | "repetido" } | { erro: string } };

/**
 * A resposta à Meta pelo que o banco disse. 200 só com o aviso guardado (ou já guardado: a entrega é "pelo menos uma
 * vez"). O aviso fora do formato é 400. O segredo que o banco não reconhece (o worker ainda não rodou, ou o segredo do app
 * do site e o do worker são diferentes), a fila cheia, o banco fora do ar e a função ausente são 503: a Meta manda de
 * novo depois, e nada se perde.
 */
export function respostaDoAviso(data: unknown, erro: { code?: string } | null): RespostaDoAviso {
  if (!erro && (data === "guardado" || data === "repetido")) return { status: 200, corpo: { ok: true, aviso: data } };
  if (erro?.code === "22023") return { status: 400, corpo: { erro: "aviso" } };
  return { status: 503, corpo: { erro: "indisponivel" } };
}
