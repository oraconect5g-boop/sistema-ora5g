// Portão da demonstração (/demo; DEMO-a, ADR-022; pedido do proprietário de 27/12). A demo é FICTÍCIA e auxiliar:
// perfis e números inventados, sem banco e sem alçada real; não prova operação nenhuma. Falha FECHADA:
//   * ORA_DEMO_DESLIGADA=1: fechada;
//   * APP_ENV=development (explícito): sem ORA_DEMO_USUARIO_ID, livre (as fixtures de desenvolvimento e testes); com um
//     UUID válido, só essa pessoa logada; com valor inválido, fechada;
//   * APP_ENV=homologacao: só a pessoa da conta ORA_DEMO_USUARIO_ID (UUID válido), logada; sem ele, fechada;
//   * qualquer outro APP_ENV (producao, ausente, digitado errado): fechada, mesmo com UUID. NODE_ENV não abre nada.
// O UUID não é exibido em tela nem em log e não vai ao navegador (não é NEXT_PUBLIC_).
export type PortaoDaDemo = { tipo: "fechada" } | { tipo: "livre" } | { tipo: "pessoal"; usuario: string };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

export function portaoDaDemo(ambiente: Record<string, string | undefined> = process.env): PortaoDaDemo {
  if (ambiente.ORA_DEMO_DESLIGADA === "1") return { tipo: "fechada" };
  const app = ambiente.APP_ENV;
  if (app !== "development" && app !== "homologacao") return { tipo: "fechada" };
  const bruto = ambiente.ORA_DEMO_USUARIO_ID;
  if (bruto === undefined || bruto === "") return app === "development" ? { tipo: "livre" } : { tipo: "fechada" };
  const usuario = bruto.trim().toLowerCase();
  return UUID.test(usuario) ? { tipo: "pessoal", usuario } : { tipo: "fechada" };
}

export const ehDaDemo = (caminho: string) => caminho === "/demo" || caminho.startsWith("/demo/");
