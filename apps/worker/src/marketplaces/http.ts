// O transporte HTTP dos marketplaces (lote MKTPL-b; ADR-028). Diferente do da Ora Connect (connect/transporte.ts), fala
// com mais de um endereço por canal (o TikTok Shop tem um para os tokens e outro para a API) e manda o corpo como o
// canal pede (o token do Mercado Livre vai como formulário). Só HTTPS, só os endereços da lista do adaptador (HTTP só em
// 127.0.0.1, para os testes). "enviada" diz se o pedido pode ter chegado ao canal: sem conexão nada saiu, e repetir é
// seguro. Nada daqui vai para log: nem endereço com parâmetro, nem cabeçalho, nem corpo.
import { request as pedirHttp, type ClientRequest, type IncomingMessage, type RequestOptions } from "node:http";
import { request as pedirHttps } from "node:https";
import type { Socket } from "node:net";

export type RespostaDoCanal =
  | { tipo: "resposta"; status: number; corpo: unknown }
  | { tipo: "falha"; enviada: boolean; motivo: string };

export type PedidoAoCanal = {
  metodo: "GET" | "POST" | "PUT";
  url: string;
  cabecalhos?: Readonly<Record<string, string>>;
  /** Corpo já pronto (JSON ou formulário): o tipo vai no cabeçalho Content-Type. */
  corpo?: { tipo: "json" | "formulario"; texto: string };
};
export type TransporteDoCanal = (pedido: PedidoAoCanal) => Promise<RespostaDoCanal>;

const LIMITE_DA_RESPOSTA = 5_000_000;
const TIPOS = { json: "application/json", formulario: "application/x-www-form-urlencoded" } as const;

/** O transporte de verdade, restrito aos endereços do canal. */
export function transporteDoCanal(enderecos: readonly string[], tempoLimiteMs = 20_000, nome = "canal"): TransporteDoCanal {
  const permitidos = new Set(enderecos.map((e) => new URL(e).origin));
  return (pedido) => new Promise<RespostaDoCanal>((resolver) => {
    let url: URL;
    try {
      url = new URL(pedido.url);
    } catch {
      resolver({ tipo: "falha", enviada: false, motivo: "endereco_invalido" });
      return;
    }
    const seguro = url.protocol === "https:";
    if (!permitidos.has(url.origin) || !(seguro || (url.protocol === "http:" && url.hostname === "127.0.0.1"))) {
      resolver({ tipo: "falha", enviada: false, motivo: "endereco_fora_da_lista" });
      return;
    }
    const pedir: (opcoes: RequestOptions, aoResponder: (r: IncomingMessage) => void) => ClientRequest = seguro ? pedirHttps : pedirHttp;
    let conectou = false;
    let terminou = false;
    const fim = (r: RespostaDoCanal) => {
      if (!terminou) {
        terminou = true;
        resolver(r);
      }
    };
    const corpo = pedido.corpo?.texto;
    const requisicao = pedir({
      protocol: url.protocol, hostname: url.hostname, port: url.port || undefined, path: url.pathname + url.search,
      method: pedido.metodo, agent: false, timeout: tempoLimiteMs,
      headers: {
        Accept: "application/json",
        ...(pedido.corpo ? { "Content-Type": TIPOS[pedido.corpo.tipo], "Content-Length": Buffer.byteLength(corpo ?? "") } : {}),
        ...(pedido.cabecalhos ?? {}),
      },
    }, (resposta) => {
      const partes: Buffer[] = [];
      let tamanho = 0;
      resposta.on("data", (parte: Buffer) => {
        tamanho += parte.length;
        if (tamanho > LIMITE_DA_RESPOSTA) {
          requisicao.destroy(new Error("resposta grande demais"));
          return;
        }
        partes.push(parte);
      });
      resposta.on("end", () => {
        const texto = Buffer.concat(partes).toString("utf8");
        let json: unknown = null;
        try {
          json = texto ? JSON.parse(texto) : null;
        } catch {
          json = null; // o que não é JSON fica nulo: o adaptador trata como formato inesperado
        }
        fim({ tipo: "resposta", status: resposta.statusCode ?? 0, corpo: json });
      });
      resposta.on("error", () => fim({ tipo: "falha", enviada: true, motivo: "resposta_interrompida" }));
    });
    requisicao.on("socket", (socket: Socket) => {
      if (!socket.connecting) conectou = true;
      else socket.once(seguro ? "secureConnect" : "connect", () => { conectou = true; });
    });
    requisicao.on("timeout", () => requisicao.destroy(new Error("tempo esgotado")));
    requisicao.on("error", () => fim(conectou
      ? { tipo: "falha", enviada: true, motivo: `sem_resposta_do_${nome}` }
      : { tipo: "falha", enviada: false, motivo: `sem_conexao_com_o_${nome}` }));
    if (corpo !== undefined) requisicao.write(corpo);
    requisicao.end();
  });
}

/** Formulário (application/x-www-form-urlencoded) a partir dos campos, na ordem dada. */
export const formulario = (campos: Readonly<Record<string, string>>) => new URLSearchParams(Object.entries(campos)).toString();
