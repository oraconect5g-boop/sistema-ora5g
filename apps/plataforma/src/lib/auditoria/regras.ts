// Auditoria real (revisão de 10/11/2026): o banco grava quem fez o quê, quando e em qual loja (só
// inserção, ORA-QUAL-003); quem tem auditoria.ver lê pelo RLS. Aqui só os nomes legíveis das ações.
// O "antes" e o "depois" não vão para a tela: podem ter dado pessoal (LGPD) e a decisão de mostrar
// fica para o proprietário.

const ASSUNTOS: Record<string, string> = {
  vendas: "Venda", venda_itens: "Item da venda", venda_pagamentos: "Pagamento", venda_devolucoes: "Devolução", vales_troca: "Vale-troca",
  aprovacoes_desconto: "Aprovação de desconto", caixas: "Caixa", caixa_movimentos: "Movimento de caixa", carteira_movimentos: "Movimento da carteira Mercado Pago", estornos_externos: "Estorno",
  notas_pedidos: "Pedido de nota", connect_operacoes: "Operação Ora Connect", connect_habilitacoes: "Habilitação da Ora Connect",
  transferencias: "Transferência", itens_serializados: "Aparelho ou chip", estoque_reservas: "Reserva de estoque", fotos_produto: "Foto do produto",
  produtos: "Produto", variantes: "Variação do produto", precos: "Preço", custos: "Custo", categorias: "Categoria", marcas: "Marca",
  organizacoes: "Rede", empresas: "Empresa", unidades: "Loja", perfis_usuario: "Pessoa", vinculos: "Acesso", convites: "Convite",
  papeis: "Papel", permissoes: "Permissão", papel_permissoes: "Permissões do papel", fiscal_politicas: "Política fiscal",
  entradas_estoque: "Entrada de mercadoria", fornecedores: "Fornecedor",
  // Desde o aceite de 09/12, todas as tabelas com o gatilho de auditoria (o teste confere nas migrations).
  anuncios_importacoes: "Importação de anúncios", assinatura_cobrancas: "Cobrança da assinatura", assinaturas: "Assinatura",
  atividades: "Atividade do CRM", oportunidades: "Oportunidade do CRM", bonus_contestacoes: "Contestação do bônus",
  bonus_fechamento_linhas: "Linha do fechamento do bônus", bonus_fechamentos: "Fechamento do bônus", bonus_regras: "Regra do bônus",
  caixa_cartao: "Cartão no caixa", caixa_pix: "Pix no caixa", caixa_saidas: "Saída de dinheiro do caixa",
  cliente_consentimentos: "Consentimento do cliente", cliente_nao_duplicados: "Clientes marcados como diferentes",
  cobrancas_de_repasse: "Cobrança de repasse", connect_acoes: "Ação na Nogle", connect_conciliacoes: "Conciliação da Ora Connect",
  connect_transferencias_chips: "Transferência de chips", conta_pagar_anexos: "Anexo da conta a pagar", contas_a_pagar: "Conta a pagar",
  contas_a_receber: "Conta a receber", contas_bancarias: "Conta bancária", contas_pagar_categorias: "Categoria das contas a pagar",
  estoque_cargas: "Carga do estoque", extrato_linhas: "Linha do extrato", extratos: "Extrato bancário", importacoes: "Importação",
  inventarios: "Inventário", loja_devolucoes: "Devolução da loja online", loja_devolucao_unidades: "Item da devolução da loja online",
  maquininha_depositos: "Depósito da maquininha", marketplace_importacoes: "Importação do marketplace",
  marketplace_repasses: "Repasse do marketplace", metas: "Meta", notas_divergencias_conferidas: "Divergência da nota conferida",
  notas_documentos: "Documento da nota", ordens_servico: "Ordem de serviço", os_orcamentos: "Orçamento da OS", os_pecas: "Peça da OS",
  pedidos_compra: "Pedido de compra", prazos_de_repasse: "Prazo de repasse", regioes: "Região", terminais: "Maquininha",
  transferencia_remessas: "Remessa da transferência", transferencia_resolucoes: "Resolução da transferência",
  unidade_configuracoes: "Configuração da loja", variante_codigos_externos: "Código externo da variação",
  venda_anexos: "Documento da venda", venda_retornos: "Retorno da venda", whatsapp_envios: "Envio pelo WhatsApp",
  connect_pdvs: "PDV da Nogle", devolucao_estornos_asaas: "Estorno da devolução pela Asaas", loja_pagamentos: "Pagamento pelo site",
  repasses_das_financeiras: "Repasse da financeira", whatsapp_conversa_eventos: "Evento da conversa do WhatsApp",
  locacao_planos: "Plano de locação", locacao_contratos: "Contrato de locação", locacao_parcelas: "Parcela da locação",
};
const OPERACOES: Record<string, string> = {
  criado: "criado", alterado: "alterado", removido: "removido", encerrado: "encerrado", bloqueado: "bloqueado", desbloqueado: "desbloqueado",
};
const ESPECIAIS: Record<string, string> = {
  "equipe.entrada_operacional": "Entrada operacional registrada",
  "sessao.unidade_selecionada": "Escolheu a loja do turno",
  "sessao.unidade_negada": "Tentou entrar numa loja sem acesso",
  "sessao.troca_vendedor_negada": "Tentou mudar a loja do vendedor durante a sessão sem nova alocação",
  "sessao.fora_do_turno": "Tentou usar uma sessão fora do turno",
  "sessao.de_outro_usuario": "Tentou usar a sessão de outra pessoa",
  "estoque.item_conferido": "Conferiu um aparelho ou chip",
  "estoque.item_reentrada": "Aparelho ou chip voltou ao estoque por reentrada",
  "estoque.reserva_de_outro_liberada": "Liberou a reserva de outra pessoa",
  // Desde o aceite de 09/12, todas as ações gravadas à mão pelas funções do banco (o teste confere nas migrations).
  "mdm.ativo_registrado": "Registrou patrimônio corporativo para MDM (inscrição não verificada)",
  "cliente.criado": "Cadastrou um cliente",
  "cliente.alterado": "Alterou o cadastro de um cliente",
  "cliente.busca": "Buscou um cliente",
  "cliente.busca_barrada": "Busca de cliente barrada pelo limite",
  "cliente.ficha": "Abriu a ficha de um cliente",
  "cliente.revelado": "Mostrou um dado protegido de um cliente",
  "cliente.relatorio_do_titular": "Gerou o relatório do titular (LGPD)",
  "cliente.mesclado": "Juntou dois cadastros de cliente",
  "cliente.recebeu_mesclagem": "Recebeu os dados de um cadastro juntado",
  "cliente.documento_na_nota": "Usou o documento do cliente na nota",
  "pagamento.origem_associada": "Registrou origem informada após conferência",
  "venda.preco_item_alterado": "Alterou o preço cobrado do item no balcão",
  "nota.dados_para_emitir": "Abriu os dados para emitir a nota",
  "notas_pdf.conferida": "Conferiu o PDF vigente e o destinatário",
  "notas_pedidos.destinatario_conferido": "Confirmou o destinatário da nota",
  "connect.definir_condicao": "Definiu a condição comercial de um plano da Ora Connect",
  "connect.pix_mensal_pedir": "Solicitou autorização mensal do Pix Automático da Ora Connect",
  "locacao.credito_alcada_definida": "Definiu a autorização de crédito de gerente",
  "locacao.credito_decidido": "Registrou decisão humana de crédito de locação",
  "locacao.solicitacao_criada": "Criou link informativo de locação",
  "locacao.solicitacao_revogada": "Revogou link e sessão de locação",
  "connect_operacoes.link_nao_pago_encerrada": "Encerrou a recarga pelo Pix da Nogle que não foi paga",
  "os.contato_whatsapp": "Abriu o WhatsApp do cliente da OS",
  "loja_reserva.contato_revelado": "Mostrou o contato de uma reserva do site",
  "ia.ajustes": "Mudou os ajustes da IA",
  "ia.avaliacao_pedida": "Pediu uma análise à IA",
  "ia.base_versao": "Nova versão da base de conhecimento da IA",
  "ia.rascunho_aprovado": "Aprovou um rascunho da IA",
  "integracoes.chave_gravada": "Gravou uma chave de integração",
  "integracoes.chave_trocada": "Trocou uma chave de integração",
  "marketplace_contas.conectada": "Ligou uma conta de marketplace",
  "marketplace_autorizacoes.iniciada": "Começou a autorizar um marketplace",
  "marketplace_autorizacoes.recebida": "Recebeu a autorização do marketplace",
  "marketplace_anuncios.salvo": "Salvou um anúncio no marketplace",
  "marketplace_anuncios.encerrado": "Encerrou um anúncio no marketplace",
  "storage.fotos_sem_registro_limpeza_pedida": "Pediu a limpeza das fotos sem registro",
  "storage.fotos_sem_registro_limpas": "Limpou fotos sem registro",
  "storage.fotos_sem_registro_removidas": "Removeu fotos sem registro",
};
// O alvo gravado à mão (singular ou outro nome) e as tabelas que não estão em ASSUNTOS.
const ALVOS: Record<string, string> = {
  mdm_ativo: "Patrimônio corporativo MDM",
  entrada_operacional: "Entrada operacional", cliente: "Cliente", unidade: "Loja", nota: "Nota", ordem_servico: "Ordem de serviço", sessao: "Sessão", "storage.objects": "Foto",
  ia_ajustes: "Ajustes da IA", ia_base_versoes: "Base de conhecimento da IA", ia_pedidos: "Pedido à IA", ia_rascunhos: "Rascunho da IA",
  connect_condicoes_comerciais: "Condição comercial de plano da Ora Connect",
  connect_pix_mensal: "Pix Automático mensal da Ora Connect",
  locacao: "Locação", locacao_credito_alcada: "Autorização de crédito de gerente", locacao_credito_decisao: "Decisão de crédito de locação",
  integracoes_chaves: "Chave de integração", loja_reservas: "Reserva do site", marketplace_anuncios: "Anúncio no marketplace",
  marketplace_autorizacoes: "Autorização do marketplace", marketplace_contas: "Conta do marketplace",
};
// Quem gravou: o gatilho diz "aplicacao" (uma pessoa no sistema), "api:<papel>" ou "banco:<usuário do banco>"; as funções, o nome dela.
const ORIGENS: Record<string, string> = {
  nota_conferir_pdf: "na conferência humana do PDF",
  mdm_registrar_ativo: "no cadastro patrimonial MDM",
  aplicacao: "pelo sistema", worker: "pela rotina do servidor", selecionar_unidade: "ao escolher a loja",
  conferir_item: "na conferência do estoque", liberar_reserva: "ao liberar a reserva",
};

/** "vendas.criado" vira "Venda criado(a)"; o que não se conhece aparece com o próprio código. */
export function nomeDaAcao(acao: string): string {
  if (Object.hasOwn(ESPECIAIS, acao)) return ESPECIAIS[acao] as string;
  const [assunto = "", operacao = ""] = acao.split(".");
  if (Object.hasOwn(ASSUNTOS, assunto) && Object.hasOwn(OPERACOES, operacao)) return `${ASSUNTOS[assunto]}: ${OPERACOES[operacao]}`;
  return acao;
}

/** O assunto do registro ("unidades" vira "Loja"); o que não se conhece aparece como veio. */
export function nomeDoAlvo(alvo: string): string {
  if (Object.hasOwn(ALVOS, alvo)) return ALVOS[alvo] as string;
  return Object.hasOwn(ASSUNTOS, alvo) ? ASSUNTOS[alvo] as string : alvo;
}

/** De onde veio o registro ("aplicacao" vira "pelo sistema"); o que não se conhece aparece como veio. */
export function nomeDaOrigem(origem: string): string {
  if (Object.hasOwn(ORIGENS, origem)) return ORIGENS[origem] as string;
  if (origem.startsWith("api:")) return "pela API";
  return origem.startsWith("banco:") ? "direto no banco" : origem;
}

/** Tentativas negadas e bloqueios aparecem destacados. */
export const acaoDeAlerta = (acao: string) => /^sessao\.(unidade_negada|troca_vendedor_negada|fora_do_turno|de_outro_usuario)$|\.bloqueado$|^vinculos\.encerrado$/.test(acao);

/** Filtros de seleção operacional: nunca equivalem a marcação de jornada. */
export const ACAO_SELECAO_DA_LOJA = "sessao.unidade_selecionada";
export const ACAO_ENTRADA_OPERACIONAL = "equipe.entrada_operacional";
export const ACESSOS_DA_AUDITORIA = { entradas: "Entradas operacionais", selecoes: "Seleções da loja", primeiras: "Seleções sem unidade anterior registrada" } as const;
export type AcessosDaAuditoria = keyof typeof ACESSOS_DA_AUDITORIA;
export const acessosDaAuditoria = (valor: string | null | undefined): AcessosDaAuditoria | null =>
  valor === "entradas" || valor === "selecoes" || valor === "primeiras" ? valor : null;
export const NOTA_DOS_ACESSOS = "Horário registrado pelo sistema ao selecionar a loja. Uma nova sessão ou seleções concorrentes podem gerar mais de um registro sem unidade anterior. Não é marcação de ponto nem de jornada.";

export const PERIODOS_DA_AUDITORIA = { hoje: { rotulo: "Hoje", dias: 0 }, "7": { rotulo: "7 dias", dias: 6 }, "30": { rotulo: "30 dias", dias: 29 } } as const;
// A ordem na tela: Object.keys poria "7" e "30" antes de "hoje" (chaves que parecem número vêm primeiro).
export const ORDEM_DOS_PERIODOS_DA_AUDITORIA: readonly (keyof typeof PERIODOS_DA_AUDITORIA)[] = ["hoje", "7", "30"];

export const NOTA_DAS_ENTRADAS = "Entrada solicitada pelo próprio vendedor nesta loja, uma por sessão. Nova sessão pode gerar outra entrada. Não comprova jornada, presença física, saída ou pausa.";
