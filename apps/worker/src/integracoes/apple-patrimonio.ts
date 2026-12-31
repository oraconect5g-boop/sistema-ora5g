// PLAN-07/J11/J15: composição isolada do leitor Apple com patrimônio já autorizado.
// Sem caller de produção. Somente um worker de confiança pode fornecer esta configuração
// a partir de autorização independente da conta/rede e registros patrimoniais conferidos.
// Nunca aceitar este contrato de um formulário/browser ou derivar autorização do papel de gerente.
import { consultarInventarioApple } from "./apple-inventario.ts";

type AtivoPatrimonial = {
  id: string; organizacao: string; unidade: string; plataforma: "apple" | "android";
  natureza: "corporativo_proprio" | "locacao" | "byod";
};
type VinculoPatrimonial = {
  ativoId: string; organizacao: string; unidade: string; referenciaPrivada: string; confirmado: boolean;
};
export type ConfigApplePatrimonial = {
  habilitado: boolean; organizacao: string; unidade: string; consultaDaUnidadeConfirmada: boolean;
  conta: {
    organizacao: string; exclusivamenteCorporativaConfirmada: boolean;
    privilegioDeConsultaConfirmado: boolean; autorizacaoDaRedeConfirmada: boolean; tokenDeAcesso: string;
  };
  // A conta Apple enumera a rede inteira, não somente a loja. Todos os vínculos permitidos
  // precisam estar presentes e ser confrontados com a declaração patrimonial independente.
  ativos: readonly AtivoPatrimonial[];
  vinculos: readonly VinculoPatrimonial[];
};
type LeituraAtivo = { ativoId: string; inscricaoReportada: true; supervisionado: boolean | null };
export type LeituraApplePatrimonial =
  | { estado: "desligado" | "falha" }
  | { estado: "ok"; ativos: LeituraAtivo[] };
const uuid = (v: unknown): v is string => typeof v === "string" && /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(v);
const referencia = (v: unknown): v is string => typeof v === "string" && /^[A-Za-z0-9_-]{1,128}$/.test(v);

// A autorização, comprovação patrimonial e configuração são externas a este módulo.
// O retorno é evidência de uma leitura, não propriedade, atribuição a funcionário ou controle.
export async function consultarApplePatrimonial(config: ConfigApplePatrimonial, buscar: typeof fetch): Promise<LeituraApplePatrimonial> {
  if (config?.habilitado !== true || config.consultaDaUnidadeConfirmada !== true ||
      config.conta?.autorizacaoDaRedeConfirmada !== true || config.conta.exclusivamenteCorporativaConfirmada !== true ||
      config.conta.privilegioDeConsultaConfirmado !== true) return { estado: "desligado" };
  const falha = { estado: "falha" } as const;
  const { organizacao, unidade } = config;
  if (!uuid(organizacao) || !uuid(unidade) || config.conta.organizacao !== organizacao || typeof buscar !== "function" ||
      !Array.isArray(config.ativos) || !Array.isArray(config.vinculos) || !config.vinculos.length || config.vinculos.length > 500)
    return falha;
  const ativos = new Map<string, AtivoPatrimonial>();
  for (const a of config.ativos) {
    if (!a || !uuid(a.id) || a.organizacao !== organizacao || !uuid(a.unidade) || ativos.has(a.id)) return falha;
    ativos.set(a.id, a);
  }
  const porReferencia = new Map<string, { ativoId: string; unidade: string }>();
  const ids = new Set<string>();
  for (const v of config.vinculos) {
    if (!v || !uuid(v.ativoId) || v.organizacao !== organizacao || !uuid(v.unidade) || v.confirmado !== true ||
        !referencia(v.referenciaPrivada) || ids.has(v.ativoId) || porReferencia.has(v.referenciaPrivada)) return falha;
    const a = ativos.get(v.ativoId);
    if (!a || a.unidade !== v.unidade || a.plataforma !== "apple" || a.natureza !== "corporativo_proprio") return falha;
    // Copiar apenas as chaves validadas; mutação do objeto do caller durante GET não troca o destino.
    porReferencia.set(v.referenciaPrivada, { ativoId: v.ativoId, unidade: v.unidade });
    ids.add(v.ativoId);
  }
  if (![...porReferencia.values()].some(v => v.unidade === unidade)) return falha;
  const leitura = await consultarInventarioApple({
    habilitado: true, contaExclusivamenteCorporativaConfirmada: true, privilegioDeConsultaConfirmado: true,
    tokenDeAcesso: config.conta.tokenDeAcesso, referenciasCorporativasPermitidas: [...porReferencia.keys()],
  }, buscar);
  // Nenhum motivo bruto ou identificador/lista/contagem de outra loja atravessa a fronteira.
  if (leitura.estado !== "ok" || leitura.ativos.length !== porReferencia.size) return falha;
  const lidos = new Set<string>();
  const saida: LeituraAtivo[] = [];
  for (const a of leitura.ativos) {
    const v = porReferencia.get(a.referenciaPrivada);
    if (!v || lidos.has(a.referenciaPrivada) || a.inscricaoReportada !== true) return falha;
    lidos.add(a.referenciaPrivada);
    if (v.unidade === unidade) saida.push({
      ativoId: v.ativoId, inscricaoReportada: true, supervisionado: a.supervisionado,
    });
  }
  return { estado: "ok", ativos: saida.sort((a, b) => a.ativoId.localeCompare(b.ativoId)) };
}

// A camada de armazenamento tem de retornar a autorização/associação privada já conferida.
// Credencial preexistente e vínculo da conta são injetados pelo worker de confiança, nunca pela UI.
export type AlvoApplePatrimonial = { organizacao: string; conta: string; unidade: string };
export type BancoApplePatrimonial = {
  preparar(alvo: AlvoApplePatrimonial): Promise<unknown>;
  concluir(alvo: AlvoApplePatrimonial, rodada: string, ativos: LeituraAtivo[]): Promise<boolean>;
};
export async function rodadaApplePatrimonial(banco: BancoApplePatrimonial, alvo: AlvoApplePatrimonial,
  acesso: { habilitado: boolean; contaConfirmada: string; tokenDeAcesso: string }, buscar: typeof fetch): Promise<"desligado" | "falha" | "registrado"> {
  if (acesso.habilitado !== true || acesso.contaConfirmada !== alvo.conta || !uuid(alvo.organizacao) ||
      !uuid(alvo.conta) || !uuid(alvo.unidade) || typeof acesso.tokenDeAcesso !== "string" ||
      !/^[!-~]{1,8192}$/.test(acesso.tokenDeAcesso) || typeof buscar !== "function") return "desligado";
  const escopo = { organizacao: alvo.organizacao, conta: alvo.conta, unidade: alvo.unidade };
  const token = acesso.tokenDeAcesso;
  try {
    const bruto = await banco.preparar(escopo);
    if (!bruto || typeof bruto !== "object" || Array.isArray(bruto)) return "falha";
    const p = bruto as Record<string, unknown>;
    if (!uuid(p.rodada) || p.organizacao !== escopo.organizacao || p.conta !== escopo.conta ||
        p.unidade !== escopo.unidade || !Array.isArray(p.ativos) || !Array.isArray(p.vinculos)) return "falha";
    const l = await consultarApplePatrimonial({
      habilitado: true, organizacao: escopo.organizacao, unidade: escopo.unidade, consultaDaUnidadeConfirmada: true,
      conta: { organizacao: escopo.organizacao, exclusivamenteCorporativaConfirmada: true,
        privilegioDeConsultaConfirmado: true, autorizacaoDaRedeConfirmada: true, tokenDeAcesso: token },
      ativos: p.ativos, vinculos: p.vinculos,
    }, buscar);
    if (l.estado !== "ok") return "falha";
    // Só a confirmação transacional do banco pode registrar a fotografia.
    return await banco.concluir(escopo, p.rodada, l.ativos) ? "registrado" : "falha";
  } catch { return "falha"; }
}
