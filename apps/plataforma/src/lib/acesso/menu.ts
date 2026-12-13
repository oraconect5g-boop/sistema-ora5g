// Menu único das telas reais (revisão de 10/11/2026): antes cada tela tinha o seu próprio cabeçalho,
// com links diferentes, e o início não levava às aprovações. Agora todas usam o mesmo menu, montado
// pela permissão real na loja do turno. Esconder um item é só experiência de uso: o banco confere a
// permissão de novo em cada consulta e em cada ação (RLS e funções).

/** Permissões que decidem o menu. As da rede (equipe e lojas) valem sem loja; as demais, na loja do turno. */
export const PERMISSOES_DO_MENU = [
  "venda.registrar", "venda.ver_unidade", "venda.ver_todas", "caixa.abrir", "caixa.conferir", "estoque.consultar",
  "connect.operar", "connect.gerir", "desconto.aprovar", "nota.aprovar", "auditoria.ver", "usuarios.gerir", "unidades.gerir",
  "catalogo.gerir", "cliente.buscar", "crm.atender", "pagamento.conciliar", "terminal.gerir",
  "metas.gerir", "metas.ver_unidade", "metas.ver_propria", "conta_pagar.gerir", "resultado.ver", "previsao.ver", "bonus.definir", "bonus.conferir", "bonus.aprovar",
  "os.abrir", "os.gerir", "os.orcar", "integracoes.chaves",
  // A IA pela API da Claude (ADR-031): sugerir (quem atende), a base e as análises (dono e gerência), gerir (só o dono).
  "ia.sugerir", "ia.base", "ia.analisar", "ia.gerir",
] as const;
export type PermissaoDoMenu = (typeof PERMISSOES_DO_MENU)[number];
/** Conferidas para a rede inteira (sem loja): só papéis de organização as têm (dono e administrador). */
export const PERMISSOES_DA_REDE: ReadonlySet<PermissaoDoMenu> = new Set(["usuarios.gerir", "unidades.gerir", "catalogo.gerir", "integracoes.chaves"]);

export type PaginaReal =
  | "inicio" | "vender" | "vendas" | "reservas_site" | "clientes" | "funil" | "agenda" | "conversas" | "ia" | "caixa" | "connect"
  | "estoque" | "transferencias" | "catalogo" | "produtos"
  | "financeiro" | "gestao" | "relatorios" | "metas" | "contas_pagar" | "resultado" | "previsao" | "conciliacao" | "recebiveis" | "financeiras" | "assistencia" | "maquininhas" | "aprovacoes" | "notas" | "operacao" | "entregas" | "auditoria"
  | "equipe" | "lojas" | "integracoes";
export type GrupoReal = "Operação" | "Clientes" | "Estoque e catálogo" | "Gestão" | "Administração";
export const GRUPOS_REAIS: readonly GrupoReal[] = ["Operação", "Clientes", "Estoque e catálogo", "Gestão", "Administração"];

type Permissoes = ReadonlySet<string>;
export const podeVerFinanceiro = (p: Permissoes) => p.has("venda.ver_unidade") || p.has("venda.ver_todas");
/** Metas (G4b): a gestão vê a loja e a equipe; o vendedor, só as próprias. */
export const podeVerMetas = (p: Permissoes) => p.has("metas.gerir") || p.has("metas.ver_unidade") || p.has("metas.ver_propria");
/** Fechamento do bônus (L9b): a gestão da loja (quem confere, aprova ou acompanha as metas dela). */
export const podeVerFechamento = (p: Permissoes) => p.has("bonus.conferir") || p.has("bonus.aprovar") || p.has("metas.gerir") || p.has("metas.ver_unidade");
export const PAGINAS_REAIS: Record<PaginaReal, { titulo: string; curto: string; caminho: string; icone: string; grupo: GrupoReal; liberada: (p: Permissoes) => boolean }> = {
  inicio: { titulo: "Início", curto: "Início", caminho: "/inicio", icone: "inicio", grupo: "Operação", liberada: () => true },
  vender: { titulo: "Vender", curto: "Vender", caminho: "/vender", icone: "vender", grupo: "Operação", liberada: (p) => p.has("venda.registrar") },
  vendas: {
    titulo: "Vendas", curto: "Vendas", caminho: "/vendas", icone: "vendas", grupo: "Operação",
    liberada: (p) => p.has("venda.registrar") || p.has("venda.ver_unidade") || p.has("venda.ver_todas"),
  },
  // Reservas do site (ONLINE-b): quem vende na loja atende as reservas da loja online para retirar nela.
  reservas_site: { titulo: "Reservas do site", curto: "Reservas", caminho: "/reservas-do-site", icone: "canais", grupo: "Operação", liberada: (p) => p.has("venda.registrar") },
  // Clientes da rede (L5a): busca exata e ficha para quem atende (dono, gerente e vendedor); o administrador não.
  clientes: { titulo: "Clientes", curto: "Clientes", caminho: "/clientes", icone: "contatos", grupo: "Clientes", liberada: (p) => p.has("cliente.buscar") },
  // Funil e agenda (L5b): quem atende (dono, gerente e vendedor); a gerência vê a loja inteira.
  funil: { titulo: "Funil de oportunidades", curto: "Funil", caminho: "/crm", icone: "funil", grupo: "Clientes", liberada: (p) => p.has("crm.atender") },
  agenda: { titulo: "Agenda", curto: "Agenda", caminho: "/crm/agenda", icone: "agenda", grupo: "Clientes", liberada: (p) => p.has("crm.atender") },
  // Conversas do WhatsApp oficial (WHATS-b): a caixa de entrada da loja do turno, para quem atende; a gerência vê a loja.
  conversas: { titulo: "Conversas do WhatsApp", curto: "Conversas", caminho: "/atendimento", icone: "conversas", grupo: "Clientes", liberada: (p) => p.has("crm.atender") },
  // A IA pela API da Claude (ADR-031): a sugestão no atendimento, a base, as análises e o orçamento. A IA só sugere; uma
  // pessoa revisa, edita e decide. Sem a migration da IA ninguém tem as permissões, e o item não aparece.
  ia: {
    titulo: "Assistente de IA", curto: "IA", caminho: "/ia", icone: "ia", grupo: "Clientes",
    liberada: (p) => p.has("ia.sugerir") || p.has("ia.base") || p.has("ia.analisar") || p.has("ia.gerir"),
  },
  caixa: { titulo: "Caixa", curto: "Caixa", caminho: "/caixa", icone: "financeiro", grupo: "Operação", liberada: (p) => p.has("caixa.abrir") || p.has("caixa.conferir") },
  connect: { titulo: "Ora Connect", curto: "Connect", caminho: "/connect", icone: "connect", grupo: "Operação", liberada: (p) => p.has("connect.operar") || p.has("connect.gerir") },
  // Assistência técnica (L12a, OS-001/002): quem recebe aparelhos na loja (os.abrir), a gerência (os.gerir) e o técnico (os.orcar).
  assistencia: { titulo: "Assistência", curto: "Assistência", caminho: "/assistencia", icone: "assistencia", grupo: "Operação", liberada: (p) => p.has("os.abrir") || p.has("os.gerir") || p.has("os.orcar") },
  estoque: { titulo: "Estoque e conferência", curto: "Estoque", caminho: "/estoque", icone: "estoque", grupo: "Estoque e catálogo", liberada: (p) => p.has("estoque.consultar") },
  transferencias: { titulo: "Transferências entre lojas", curto: "Transferir", caminho: "/transferencias", icone: "transferencias", grupo: "Estoque e catálogo", liberada: (p) => p.has("estoque.consultar") },
  // O catálogo (fotos, nomes e SKUs, sem custo) é visível a quem é da rede, como as políticas do banco.
  catalogo: { titulo: "Catálogo e fotos", curto: "Catálogo", caminho: "/catalogo", icone: "produtos", grupo: "Estoque e catálogo", liberada: () => true },
  // Cadastro do catálogo (L3a): categorias, marcas, produtos e variações; dono e administrador.
  produtos: { titulo: "Cadastro de produtos", curto: "Cadastro", caminho: "/produtos", icone: "cadastro", grupo: "Estoque e catálogo", liberada: (p) => p.has("catalogo.gerir") },
  // Financeiro real (#65): de quem vê as vendas da loja (gerente) ou da rede (dono, administrador).
  // Abrir caixa não libera o financeiro. O banco confere de novo cada número (RLS na leitura agregada).
  financeiro: { titulo: "Financeiro", curto: "Financeiro", caminho: "/financeiro", icone: "relatorios", grupo: "Gestão", liberada: (p) => podeVerFinanceiro(p) },
  // Relatórios reais (G2a): os mesmos números do financeiro vistos em 7, 14 ou 30 dias, com a margem
  // bruta para quem vê o custo (a tela pergunta essa permissão à parte; o menu não a carrega).
  relatorios: { titulo: "Relatórios", curto: "Relatórios", caminho: "/relatorios", icone: "tendencias", grupo: "Gestão", liberada: (p) => podeVerFinanceiro(p) },
  metas: { titulo: "Metas e desempenho", curto: "Metas", caminho: "/metas", icone: "metas", grupo: "Gestão", liberada: (p) => podeVerMetas(p) },
  // Contas a pagar (L8a): o dono na rede e em todas as lojas; o gerente, na loja dele (conta_pagar.gerir).
  contas_pagar: { titulo: "Contas a pagar", curto: "A pagar", caminho: "/contas-a-pagar", icone: "contas", grupo: "Gestão", liberada: (p) => p.has("conta_pagar.gerir") },
  // Resultado do mês (L8b): só o dono (resultado.ver; decisão do proprietário de 13/11/2026).
  resultado: { titulo: "Resultado do mês", curto: "Resultado", caminho: "/resultado", icone: "resultado", grupo: "Gestão", liberada: (p) => p.has("resultado.ver") },
  // Previsão de caixa (L8c): só o dono (previsao.ver; decisão do proprietário de 13/11/2026).
  previsao: { titulo: "Previsão de caixa", curto: "Previsão", caminho: "/previsao", icone: "previsao", grupo: "Gestão", liberada: (p) => p.has("previsao.ver") },
  // Conciliação e maquininhas (L7a): gerência da loja (dono e gerente).
  conciliacao: { titulo: "Conciliação de pagamentos", curto: "Conciliação", caminho: "/pagamentos/conciliacao", icone: "conciliacao", grupo: "Gestão", liberada: (p) => p.has("pagamento.conciliar") },
  // Recebíveis por loja e adquirente (L8e, FIN-005): o que maquininhas, Pix e financeiras devem; o dono vê a rede.
  recebiveis: { titulo: "Recebíveis", curto: "Recebíveis", caminho: "/pagamentos/recebiveis", icone: "recebiveis", grupo: "Gestão", liberada: (p) => p.has("pagamento.conciliar") },
  // Valores a receber das financeiras (L7b): o repasse da PayJoy e da Aiva, registrado pela gerência da loja.
  financeiras: { titulo: "A receber das financeiras", curto: "Financeiras", caminho: "/pagamentos/financeiras", icone: "financeiras", grupo: "Gestão", liberada: (p) => p.has("pagamento.conciliar") },
  maquininhas: { titulo: "Maquininhas", curto: "Maquininhas", caminho: "/pagamentos/maquininhas", icone: "maquininhas", grupo: "Gestão", liberada: (p) => p.has("terminal.gerir") },
  aprovacoes: { titulo: "Aprovações de desconto", curto: "Aprovações", caminho: "/aprovacoes", icone: "aprovacoes", grupo: "Gestão", liberada: (p) => p.has("desconto.aprovar") },
  notas: { titulo: "Notas fiscais", curto: "Notas", caminho: "/notas", icone: "notas", grupo: "Gestão", liberada: (p) => p.has("nota.aprovar") },
  // Saúde da operação (Q1, QUAL-006): as filas paradas nas lojas que a pessoa acompanha; dono e gerência.
  operacao: { titulo: "Saúde da operação", curto: "Operação", caminho: "/operacao", icone: "operacao", grupo: "Gestão", liberada: (p) => podeVerFinanceiro(p) },
  // Entregas do projeto (ENTREGAS-a; aceite A18 do Codex): os lotes, os aceites e o placar dos 179; o dono (e o administrador).
  entregas: { titulo: "Entregas do projeto", curto: "Entregas", caminho: "/entregas", icone: "entregas", grupo: "Gestão", liberada: (p) => p.has("venda.ver_todas") },
  auditoria: { titulo: "Auditoria", curto: "Auditoria", caminho: "/auditoria", icone: "auditoria", grupo: "Gestão", liberada: (p) => p.has("auditoria.ver") },
  // Painel de gestão (REPORT-001/002): diretoria (rede) ou gerente (loja), consolidando vendas,
  // recebimentos, metas e aprovações no mesmo lugar.
  gestao: { titulo: "Gestão", curto: "Gestão", caminho: "/gestao", icone: "gestao", grupo: "Gestão", liberada: (p) => p.has("venda.ver_todas") || p.has("venda.ver_unidade") },
  equipe: { titulo: "Equipe e acessos", curto: "Equipe", caminho: "/equipe", icone: "equipe", grupo: "Administração", liberada: (p) => p.has("usuarios.gerir") },
  // Lojas da rede (L2): cadastro, situação e configuração com vigência; dono e administrador.
  lojas: { titulo: "Lojas da rede", curto: "Lojas", caminho: "/lojas", icone: "lojas", grupo: "Administração", liberada: (p) => p.has("unidades.gerir") },
  // Central de integrações (INTEG-CENTRAL, ADR-026): só o Dono cola as chaves (integracoes.chaves, a pedido do proprietário).
  integracoes: { titulo: "Central de integrações", curto: "Integrações", caminho: "/integracoes", icone: "integracoes", grupo: "Administração", liberada: (p) => p.has("integracoes.chaves") },
};

// Barra inferior do celular: até 4 atalhos, na ordem de uso no balcão; o resto fica em "Mais".
const PRIORIDADE_NO_CELULAR: readonly PaginaReal[] = [
  "inicio", "vender", "aprovacoes", "vendas", "financeiro", "estoque", "reservas_site", "metas", "clientes", "agenda", "funil", "conversas", "ia", "caixa", "connect", "assistencia", "catalogo", "produtos", "relatorios", "notas", "contas_pagar", "resultado", "previsao", "conciliacao", "recebiveis", "financeiras", "maquininhas", "equipe", "lojas", "operacao", "auditoria", "transferencias", "entregas", "gestao", "integracoes",
];

export function montarMenu(permissoes: Permissoes) {
  const visiveis = (Object.keys(PAGINAS_REAIS) as PaginaReal[]).filter((p) => PAGINAS_REAIS[p].liberada(permissoes));
  const atalhos = PRIORIDADE_NO_CELULAR.filter((p) => visiveis.includes(p)).slice(0, 4);
  const grupos = GRUPOS_REAIS
    .map((grupo) => ({ grupo, paginas: visiveis.filter((p) => PAGINAS_REAIS[p].grupo === grupo) }))
    .filter((g) => g.paginas.length > 0);
  return { visiveis, atalhos, grupos };
}
