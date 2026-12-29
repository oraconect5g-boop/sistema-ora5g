// Regras e formatos da API NOGLE tirados da documentação oficial (https://docs.nogle.tech/,
// cópia em docs/integracoes/nogle/). Funções puras, usadas pelo worker que fala com a Nogle (ADR-005), pela
// tela da Ora Connect e pela demonstração. Nada aqui chama a rede nem guarda credencial.
// Arquivo sem importações: o worker roda com o Node direto (sem empacotador).

/** Formas de pagamento documentadas como padrão nas operações de ativação, recarga e compra. */
export const METODOS_PAGAMENTO = {
  LINK: "Link de pagamento enviado ao cliente",
  SALDO: "Desconta do saldo pré-pago da Ora na Nogle (o cliente paga na loja)",
} as const;
export type MetodoPagamentoNogle = keyof typeof METODOS_PAGAMENTO;

/** Situação do ICCID devolvida por POST /ativacao/validaIccid ("codigo"). */
export const SITUACOES_ICCID = {
  88: { nome: "Chip virgem", podeAtivar: true, orientacao: "Pode ativar." },
  11: { nome: "Chip já ativo", podeAtivar: false, orientacao: "Já tem linha: consulte a linha em vez de ativar de novo." },
  33: { nome: "Ativação em processamento", podeAtivar: false, orientacao: "Aguarde e consulte de novo. Não reenvie a ativação." },
  22: { nome: "Erro na ativação deste chip", podeAtivar: false, orientacao: "Fale com o suporte da Nogle antes de tentar de novo." },
  99: { nome: "ICCID inválido", podeAtivar: false, orientacao: "Confira os 19 dígitos impressos no chip (começa com 8955)." },
} as const;
export type CodigoIccid = keyof typeof SITUACOES_ICCID;

export function situacaoDoIccid(codigo: unknown) {
  const numero = typeof codigo === "string" ? Number(codigo) : codigo;
  return typeof numero === "number" && Object.hasOwn(SITUACOES_ICCID, numero)
    ? { codigo: numero as CodigoIccid, ...SITUACOES_ICCID[numero as CodigoIccid] }
    : { codigo: null, nome: "Situação desconhecida", podeAtivar: false, orientacao: "Resposta fora do documentado: não ative e avise o suporte." };
}

/** Status de portabilidade documentados (GET /portabilidade/status e relatório). */
export const STATUS_PORTABILIDADE = ["Aguardando confirmação", "Portabilidade em andamento", "Sucesso", "Portabilidade negada"] as const;
export type StatusPortabilidade = (typeof STATUS_PORTABILIDADE)[number];

/** Motivos aceitos por POST /atendimento/bloqueio. */
export const MOTIVOS_BLOQUEIO = ["PERDA", "ROUBO", "TROCA", "BLOQUEIO DE IMEI", "INADIMPLÊNCIA"] as const;
export type MotivoBloqueio = (typeof MOTIVOS_BLOQUEIO)[number];

/** Motivos de cancelamento de linha (campo motivo_cancelamento_linha). */
export const MOTIVOS_CANCELAMENTO = {
  EX: "Expirou: 75 dias sem recarga depois do fim do plano",
  PORTOUT: "Levada para outra operadora",
  "TROCA DE CHIP": "Chip trocado (perda, roubo...): o número segue em outro chip",
  "PORTABILIDADE ENTRE MARCAS": "Migrou para outra marca da Nogle",
  "SOLICITAÇÃO DO CLIENTE": "Cancelada a pedido do cliente no SAC",
} as const;

/** Número de linha da API: 11 dígitos (DDD + número), só números. */
export const linhaValida = (texto: string) => /^[1-9]{2}9\d{8}$/.test(texto.replace(/\D/g, ""));

/** ICCID da Nogle: 19 dígitos começando com 8955 (formato da documentação de ativação). */
export const iccidNoFormatoNogle = (texto: string) => /^8955\d{15}$/.test(texto.replace(/\D/g, ""));

/** Saldo de minutos acima de 999 significa ligações ilimitadas (GET /linhas/saldo). */
export const minutosIlimitados = (minutos: number) => minutos > 999;

export type RespostaNogle = {
  ok: boolean;
  mensagem: string;
  dados: unknown;
  errosDeCampo: Readonly<Record<string, readonly string[]>>;
};

const ehObjeto = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const textoDe = (v: unknown) => (typeof v === "string" ? v : "");

/**
 * A documentação usa envelopes diferentes conforme a rota; esta função devolve sempre o mesmo formato.
 * - {retorno, mensagem, <dados>}  (a maioria; retorno=false é falha de negócio mesmo com HTTP 200)
 * - {status, mensagem, data}      (atendimento e pagamento)
 * - {message, errors}             (validação, às vezes com HTTP 200)
 * - {erro}                        (404)
 * - {mensagem} sozinho            (ambíguo: sucesso no apelido, erro na ativação; decide o código HTTP)
 * - lista ou objeto sem envelope  (FAQ, logística, saldo da carteira)
 */
export function normalizarResposta(statusHttp: number, corpo: unknown): RespostaNogle {
  const sucessoHttp = statusHttp >= 200 && statusHttp < 300;
  const vazio = { errosDeCampo: {} };

  if (statusHttp >= 500 || statusHttp === 0) return { ok: false, mensagem: "Operadora sem resposta. Consulte antes de tentar de novo.", dados: null, ...vazio };
  if (Array.isArray(corpo)) return { ok: sucessoHttp, mensagem: "", dados: corpo, ...vazio };
  if (!ehObjeto(corpo)) return { ok: false, mensagem: "Resposta da operadora em formato inesperado.", dados: null, ...vazio };

  if (ehObjeto(corpo.errors)) {
    const errosDeCampo = Object.fromEntries(Object.entries(corpo.errors).map(([campo, lista]) => [campo, Array.isArray(lista) ? lista.map(String) : [String(lista)]]));
    const primeiro = Object.values(errosDeCampo)[0]?.[0];
    return { ok: false, mensagem: primeiro ?? (textoDe(corpo.message) || "Dados inválidos."), dados: null, errosDeCampo };
  }
  if (typeof corpo.erro === "string") return { ok: false, mensagem: corpo.erro, dados: null, ...vazio };

  const { retorno, status, mensagem, message, ...resto } = corpo;
  const chaves = Object.keys(resto);
  const dados = chaves.length === 1 ? resto[chaves[0] as string] : chaves.length === 0 ? null : resto;
  const texto = textoDe(mensagem) || textoDe(message);

  if (typeof retorno === "boolean") return { ok: sucessoHttp && retorno, mensagem: texto, dados, ...vazio };
  if (typeof status === "boolean") return { ok: sucessoHttp && status, mensagem: texto, dados, ...vazio };
  return { ok: sucessoHttp, mensagem: texto, dados: chaves.length === 0 ? null : dados, ...vazio };
}

// -----------------------------------------------------------------------------
// ADR-005 — operações persistentes: montar o pedido e ler a resposta e a evidência
// -----------------------------------------------------------------------------

export const TIPOS_OPERACAO = ["ativacao", "recarga", "portabilidade"] as const;
export type TipoOperacao = (typeof TIPOS_OPERACAO)[number];
export const ehTipoOperacao = (v: unknown): v is TipoOperacao => typeof v === "string" && (TIPOS_OPERACAO as readonly string[]).includes(v);

export const NOMES_DAS_OPERACOES: Record<TipoOperacao, string> = {
  ativacao: "Ativação de chip",
  recarga: "Recarga",
  portabilidade: "Portabilidade",
};

/** Situações do banco (connect_operacoes.situacao), em palavras da loja. */
export const SITUACOES_OPERACAO = {
  registrada: { nome: "Registrada", explicacao: "Aguardando o envio à Nogle pelo servidor.", final: false },
  enviando: { nome: "Enviando", explicacao: "O servidor está falando com a Nogle.", final: false },
  aguardando_operadora: { nome: "Aceita pela Nogle", explicacao: "Pedido aceito; aguardando a confirmação (pagamento do link ou processamento).", final: false },
  resultado_desconhecido: { nome: "Resultado desconhecido", explicacao: "Sem resposta clara da Nogle. Não refaça o pedido: a gerência confere a evidência.", final: false },
  confirmada: { nome: "Confirmada", explicacao: "A Nogle confirmou. Conta na produção do vendedor.", final: true },
  recusada: { nome: "Recusada", explicacao: "A Nogle não aceitou o pedido. Corrija e registre de novo.", final: true },
  negada: { nome: "Negada", explicacao: "A operadora negou (ex.: portabilidade).", final: true },
  erro_operadora: { nome: "Erro na operadora", explicacao: "A Nogle indicou erro neste chip. Fale com o suporte da Nogle; a gerência registra o desfecho.", final: false },
  nao_recebida: { nome: "Não recebida", explicacao: "A gerência confirmou que a Nogle não recebeu. Pode registrar de novo.", final: true },
  cancelada: { nome: "Cancelada", explicacao: "Cancelada antes do envio, ou recarga encerrada pelo dono após conferência manual na Nogle.", final: true },
} as const;
export type SituacaoOperacao = keyof typeof SITUACOES_OPERACAO;

/** Valor da Nogle ("44.90" ou 44.9) em centavos; null se não for um valor de dinheiro válido. */
export function centavosDeValorNogle(valor: unknown): number | null {
  const texto = typeof valor === "number" ? (Number.isFinite(valor) ? String(valor) : "") : typeof valor === "string" ? valor.trim() : "";
  if (!/^\d{1,9}(\.\d{1,2})?$/.test(texto)) return null;
  const [inteiro = "0", fracao = ""] = texto.split(".");
  return Number(inteiro) * 100 + Number(fracao.padEnd(2, "0"));
}

/** Operação como o worker recebe do banco (connect_worker_reivindicar_envios). */
export type OperacaoParaEnviar = {
  operacao_id: string;
  tipo: TipoOperacao;
  metodo_pagamento: MetodoPagamentoNogle | null;
  iccid: string | null;
  esim: boolean;
  ddd: number | null;
  linha: string | null;
  linha_doadora: string | null;
  operadora_doadora_id: number | null;
  plano_id: number | null;
  /** Só na ativação: dados do cliente já validados pelo banco (campos da documentação). */
  dados: Record<string, unknown> | null;
};

export type PedidoNogle = { metodo: "GET" | "POST" | "PUT" | "DELETE"; caminho: string; corpo: Record<string, unknown> };

/** Nome do sistema no campo livre "sistema_origem" (documentado na recarga e na portabilidade). */
export const SISTEMA_ORIGEM = "Ora 5G";

/**
 * Corpo do pedido só com os campos da documentação de cada rota:
 * - ativação: POST /ativacao/solicitar (eSIM: sem "iccid" e com "esim": "SIM" no chip);
 * - recarga: POST /recarga/solicitar no formato "numeros: [{numero, id_plano}]" do exemplo, que é o
 *   que a validação da API cobra ("numeros.0.numero" no exemplo de erro) — pergunta 6 à Nogle;
 * - portabilidade: POST /portabilidade/solicitar.
 */
export function montarPedido(op: OperacaoParaEnviar): PedidoNogle {
  if (op.tipo === "ativacao") {
    if (!op.dados || op.ddd === null || op.plano_id === null || !op.metodo_pagamento) throw new Error("ativação incompleta");
    const chip = op.esim ? { esim: "SIM", id_plano: op.plano_id, ddd: op.ddd } : { iccid: op.iccid, id_plano: op.plano_id, ddd: op.ddd };
    if (!op.esim && !op.iccid) throw new Error("ativação sem ICCID");
    const { nome, cpf, cnpj, email, telefone, data_nascimento, endereco } = op.dados;
    return {
      metodo: "POST",
      caminho: "/ativacao/solicitar",
      corpo: limpar({ metodo_pagamento: op.metodo_pagamento, nome, cpf, cnpj, email, telefone, data_nascimento, endereco, chips: [chip] }),
    };
  }
  if (op.tipo === "recarga") {
    if (!op.linha || op.plano_id === null || !op.metodo_pagamento) throw new Error("recarga incompleta");
    return {
      metodo: "POST",
      caminho: "/recarga/solicitar",
      corpo: { metodo_pagamento: op.metodo_pagamento, sms: "N", numeros: [{ numero: op.linha, id_plano: op.plano_id }], sistema_origem: SISTEMA_ORIGEM },
    };
  }
  if (!op.linha || !op.linha_doadora || op.operadora_doadora_id === null) throw new Error("portabilidade incompleta");
  return {
    metodo: "POST",
    caminho: "/portabilidade/solicitar",
    corpo: { numero_contel: op.linha, doador_numero: op.linha_doadora, doador_id_operadora: op.operadora_doadora_id, sistema_origem: SISTEMA_ORIGEM },
  };
}

function limpar(objeto: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(Object.entries(objeto).filter(([, v]) => v !== undefined && v !== null && v !== ""));
}

const textoOuNada = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : typeof v === "number" && Number.isFinite(v) ? String(v) : undefined);
const objeto = (v: unknown): Record<string, unknown> | undefined => (ehObjeto(v) ? v : undefined);

/** O que o worker grava no banco depois do envio (connect_worker_registrar_envio). */
export type ResultadoEnvio = {
  resultado: "aceita" | "recusada" | "desconhecida" | "nao_enviada";
  status_http?: number;
  mensagem: string;
  id_externo?: string;
  data_cadastro?: string;
  link_pagamento?: string;
  link_esim?: string;
  /** AUD-f: o Pix copia e cola (o código EMV), quando a resposta oficial do envio traz (pix_copia_cola); não é o link. */
  pix_copia_cola?: string;
  iccid?: string;
  /** uuid da ativação ou recarga, para GET /consultaPagamento (resposta da Nogle de 10/11/2026). */
  uuid?: string;
  /** Só identificadores e datas da Nogle: nada de dado pessoal ou token. */
  dados?: Record<string, unknown>;
};

const FORMATO_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * AUD-f (auditoria de e7f55b2): o Pix copia e cola é o código EMV do Pix (começa com 000201 e traz o identificador do Pix,
 * BR.GOV.BCB.PIX; pode ter espaço no nome de quem recebe, nunca caractere de controle); o link de pagamento é uma página (https). São coisas diferentes: o QR Code do link só abre a página. Fora
 * desse formato, ou vazio (os exemplos oficiais do LINK trazem vazio), não há Pix copia e cola.
 */
export function pixCopiaECola(v: unknown): string | undefined {
  const t = typeof v === "string" ? v.trim() : "";
  // O nome e a cidade de quem recebe podem ter espaço; quebra de linha e outro caractere de controle, não.
  return t.length >= 20 && t.length <= 512 && /^000201/.test(t) && t.toUpperCase().includes("BR.GOV.BCB.PIX") && !/[\u0000-\u001f\u007f]/.test(t) ? t : undefined;
}

/**
 * AUD-f: o material de instalação do eSIM (o link e o código de ativação), que pode vir só depois do pagamento. A rota que o
 * traz (GET /consultaPagamento, com esim, activation_code_esim e qr_code_esim) veio da resposta da Nogle de 10/11/2026 e NÃO está
 * na coleção oficial: só é lida com a rota ligada (NOGLE_CONSULTA_PAGAMENTO, depois da primeira resposta real em homologação).
 * Só o link https e o código no padrão LPA (LPA:1$servidor$código); o resto (imagem, PDF) fica de fora. Nunca vai para a
 * evidência nem para os eventos: a linha se instala com ele.
 */
export type MaterialDoEsim = { link?: string; codigo?: string };
export function materialDoEsim(corpo: Record<string, unknown>): MaterialDoEsim | undefined {
  const link = [corpo.qr_code_esim, corpo.esim].map((v) => (typeof v === "string" ? v.trim() : "")).find((v) => /^https:\/\/[^\s]{1,490}$/.test(v));
  const codigo = typeof corpo.activation_code_esim === "string" ? corpo.activation_code_esim.trim() : "";
  const material = { ...(link ? { link } : {}), ...(/^LPA:1\$[^\s$]+\$[^\s]+$/.test(codigo) && codigo.length <= 300 ? { codigo } : {}) };
  return Object.keys(material).length > 0 ? material : undefined;
}
/**
 * uuid devolvido na ativação ou recarga. A Nogle respondeu em 10/11/2026 que toda ativação e
 * recarga devolve um uuid, mas o campo NÃO está na coleção oficial: o nome e o lugar exatos ficam a
 * confirmar na primeira resposta real (por isso só se lê "uuid", no topo ou no objeto da operação,
 * e só no formato de uuid). Sem uuid, a consulta continua pelos caminhos documentados.
 */
export function uuidDaResposta(corpo: Record<string, unknown>, operacao: Record<string, unknown> | undefined): string | undefined {
  const candidato = textoOuNada(corpo.uuid) ?? textoOuNada(operacao?.uuid);
  return candidato && FORMATO_UUID.test(candidato) ? candidato : undefined;
}

/**
 * Lê a resposta do envio. Regra da Ora (ADR-005): só "aceita" com o identificador da Nogle; recusa
 * só com recusa explícita; qualquer coisa ambígua é "desconhecida" (não reenvia, consulta e a
 * gerência decide). 429 e 401/403 não processam o pedido: voltam para a fila.
 */
export function interpretarEnvio(tipo: TipoOperacao, statusHttp: number, corpo: unknown): ResultadoEnvio {
  const base = { status_http: statusHttp };
  if (statusHttp === 429 || statusHttp === 401 || statusHttp === 403) {
    return { ...base, resultado: "nao_enviada", mensagem: statusHttp === 429 ? "Limite de chamadas da Nogle: tenta no próximo ciclo." : "Acesso recusado pela Nogle (credencial)." };
  }
  if (statusHttp >= 500 || statusHttp < 200) return { ...base, resultado: "desconhecida", mensagem: "Nogle sem resposta válida: consultar antes de qualquer nova tentativa." };
  const normal = normalizarResposta(statusHttp, corpo);
  const c = objeto(corpo) ?? {};
  if (Object.keys(normal.errosDeCampo).length > 0 || typeof c.erro === "string") {
    return { ...base, resultado: "recusada", mensagem: normal.mensagem || "Dados recusados pela Nogle." };
  }
  if (statusHttp >= 400) return { ...base, resultado: "recusada", mensagem: normal.mensagem || `Nogle recusou o pedido (HTTP ${statusHttp}).` };
  const retorno = c.retorno;

  if (tipo === "ativacao") {
    const info = objeto(c.info);
    const id = textoOuNada(info?.id);
    if (retorno === true && id) {
      const chips = Array.isArray(info?.chips) ? info.chips : [];
      const uuid = uuidDaResposta(c, info);
      return {
        ...base, resultado: "aceita", mensagem: textoOuNada(c.mensagem) ?? "", id_externo: id,
        data_cadastro: textoOuNada(info?.data_cadastro), link_pagamento: textoOuNada(c.link_pagamento), link_esim: textoOuNada(c.link_esim),
        ...(pixCopiaECola(c.pix_copia_cola) ? { pix_copia_cola: pixCopiaECola(c.pix_copia_cola) } : {}),
        iccid: textoOuNada(objeto(chips[0])?.iccid), ...(uuid ? { uuid } : {}),
        dados: limpar({ id, id_cliente: textoOuNada(info?.id_cliente), data_cadastro: textoOuNada(info?.data_cadastro) }),
      };
    }
  } else if (tipo === "recarga") {
    const recarga = objeto(c.recarga);
    const id = textoOuNada(recarga?.id);
    if (retorno === true && id) {
      const uuid = uuidDaResposta(c, recarga);
      return {
        ...base, resultado: "aceita", mensagem: textoOuNada(c.mensagem) ?? "", id_externo: id,
        data_cadastro: textoOuNada(recarga?.data_cadastro), link_pagamento: textoOuNada(recarga?.link_pagamento), ...(uuid ? { uuid } : {}),
        dados: limpar({ id, data_cadastro: textoOuNada(recarga?.data_cadastro) }),
      };
    }
  } else {
    const portabilidade = objeto(c.portabilidade);
    const id = textoOuNada(portabilidade?.id);
    if (id && retorno === true) {
      return {
        ...base, resultado: "aceita", mensagem: textoOuNada(c.mensagem) ?? "", id_externo: id,
        data_cadastro: textoOuNada(portabilidade?.data_cadastro),
        dados: limpar({ id, data_cadastro: textoOuNada(portabilidade?.data_cadastro), data_agendamento: textoOuNada(portabilidade?.data_agendamento) }),
      };
    }
    // O exemplo de sucesso da documentação vem com retorno=false e o id preenchido (pergunta 7):
    // sem confirmação da Nogle, é resultado desconhecido, com o id guardado como evidência.
    if (id && retorno === false) {
      return {
        ...base, resultado: "desconhecida", mensagem: "Resposta contraditória da Nogle (recusa com id): a gerência confere.", id_externo: id,
        dados: limpar({ id, data_agendamento: textoOuNada(portabilidade?.data_agendamento) }),
      };
    }
  }
  if (retorno === false) return { ...base, resultado: "recusada", mensagem: normal.mensagem || "A Nogle recusou o pedido." };
  return { ...base, resultado: "desconhecida", mensagem: normal.mensagem ? `Resposta sem confirmação: ${normal.mensagem}` : "Resposta sem identificador da Nogle." };
}

/** Operação como o worker recebe para consultar (connect_worker_operacoes_a_consultar). */
export type OperacaoParaConsultar = {
  operacao_id: string;
  tipo: TipoOperacao;
  situacao: "aguardando_operadora" | "resultado_desconhecido";
  iccid: string | null;
  linha: string | null;
  linha_doadora: string | null;
  id_externo: string | null;
  data_cadastro_externa: string | null;
  metodo_pagamento: MetodoPagamentoNogle | null;
  /** uuid devolvido no envio (ativação e recarga), quando houver. */
  uuid_externo?: string | null;
  /** AUD-f: o pagamento da ativação já confirmado na Nogle (falta a prova da linha). */
  pagamento_confirmado_em?: string | null;
  esim?: boolean;
};

/** Consulta documentada que serve de evidência para cada tipo (null: não há como consultar ainda). */
export function montarConsulta(op: OperacaoParaConsultar, opcoes: { consultaPagamento?: boolean } = {}): PedidoNogle | null {
  // Com o uuid do envio e a rota liberada para a conta (NOGLE_CONSULTA_PAGAMENTO), a consulta é da
  // operação exata: não depende da data de cadastro no histórico (pergunta 10, #59).
  // AUD-f: a ativação já paga não consulta o pagamento de novo: falta a prova da linha (o ICCID ativo, abaixo).
  const ativacaoPaga = op.tipo === "ativacao" && Boolean(op.pagamento_confirmado_em);
  if (opcoes.consultaPagamento && op.uuid_externo && !ativacaoPaga && (op.tipo === "ativacao" || op.tipo === "recarga")) {
    return { metodo: "GET", caminho: "/consultaPagamento", corpo: { tipo: "ATIVREC", uuid: op.uuid_externo } };
  }
  if (op.tipo === "ativacao") return op.iccid ? { metodo: "POST", caminho: "/ativacao/validaIccid", corpo: { iccid: op.iccid } } : null;
  if (op.tipo === "recarga") return op.linha ? { metodo: "GET", caminho: "/linhas/historico", corpo: { numero: op.linha } } : null;
  return op.linha && op.linha_doadora ? { metodo: "GET", caminho: "/portabilidade/status", corpo: { linha: op.linha, linha_doadora: op.linha_doadora } } : null;
}

export type Evidencia = {
  // "ambigua": a resposta não diz qual recarga é desta operação (#59): a gerência confere.
  // AUD-f: "pago" (a ativação paga na Nogle, falta a prova da linha), "pago_sem_prova_da_linha" (paga, mas sem ICCID para
  // provar a linha: a gerência confere) e "sem_prova_da_linha" (sem ICCID e sem a consulta do pagamento: a gerência confere).
  evidencia: "confirmada" | "negada" | "em_andamento" | "erro_operadora" | "sem_evidencia" | "consulta_bloqueada" | "falha_consulta" | "ambigua"
    | "pago" | "pago_sem_prova_da_linha" | "sem_prova_da_linha";
  mensagem: string;
  numero?: string;
  valor_debitado_centavos?: number;
  dados?: Record<string, unknown>;
  /** AUD-f: o material de instalação do eSIM, gravado à parte (nunca na evidência nem nos eventos). */
  material_esim?: MaterialDoEsim;
};

/**
 * Lê a consulta como evidência:
 * - ativação (POST /ativacao/validaIccid): 11 ativo (com a linha) confirma; 33 em processamento;
 *   88 virgem não prova nada; 22 e 99 são erro na operadora;
 * - recarga (GET /linhas/historico): confirma só a recarga com a MESMA data de cadastro devolvida no
 *   envio e com data de realização (o histórico não traz o id: pergunta 10 à Nogle). Duas recargas
 *   com a mesma data no histórico são ambíguas (#59); o banco também recusa usar a mesma recarga do
 *   histórico em duas operações;
 * - portabilidade (GET /portabilidade/status): "Sucesso" confirma; "Portabilidade negada" nega.
 */
export function interpretarConsulta(op: OperacaoParaConsultar, statusHttp: number, corpo: unknown): Evidencia {
  const normal = normalizarResposta(statusHttp, corpo);
  if (!normal.ok) return { evidencia: "falha_consulta", mensagem: normal.mensagem || `Consulta sem sucesso (HTTP ${statusHttp}).` };
  const c = objeto(corpo) ?? {};
  if (op.tipo === "ativacao") {
    const situacao = situacaoDoIccid(c.codigo);
    const linha = textoOuNada(c.linha)?.replace(/\D/g, "");
    const dados = limpar({ codigo: situacao.codigo, info: textoOuNada(c.info) });
    if (situacao.codigo === 11) {
      return linha && linhaValida(linha)
        ? { evidencia: "confirmada", mensagem: "ICCID ativo na Nogle (11).", numero: linha, dados }
        : { evidencia: "sem_evidencia", mensagem: "ICCID ativo, mas sem a linha na resposta.", dados };
    }
    if (situacao.codigo === 33) return { evidencia: "em_andamento", mensagem: "Ativação em processamento na Nogle (33).", dados };
    if (situacao.codigo === 88) return { evidencia: "sem_evidencia", mensagem: "Chip ainda virgem na Nogle (88).", dados };
    if (situacao.codigo === 22 || situacao.codigo === 99) return { evidencia: "erro_operadora", mensagem: `${situacao.nome} (${situacao.codigo}).`, dados };
    return { evidencia: "falha_consulta", mensagem: "Situação do ICCID fora do documentado.", dados };
  }
  if (op.tipo === "recarga") {
    if (!op.data_cadastro_externa) return { evidencia: "sem_evidencia", mensagem: "Sem a data de cadastro do envio: não há como achar a recarga no histórico." };
    const historico = Array.isArray(c.historico) ? c.historico : [];
    const achadas = historico.map(objeto).filter((h) => textoOuNada(h?.data_cadastro) === op.data_cadastro_externa);
    const achada = achadas[0];
    if (!achada) return { evidencia: "sem_evidencia", mensagem: "Recarga ainda não aparece no histórico da linha." };
    if (achadas.length > 1) {
      return { evidencia: "ambigua", mensagem: "Mais de uma recarga com a mesma data de cadastro no histórico: a gerência confere.",
        dados: { data_cadastro: op.data_cadastro_externa, ocorrencias: achadas.length } };
    }
    const realizada = textoOuNada(achada.data_recarga);
    const debitado = op.metodo_pagamento === "SALDO" ? centavosDeValorNogle(achada.valor_pago) : null;
    const dados = limpar({ data_cadastro: textoOuNada(achada.data_cadastro), data_recarga: realizada, plano: textoOuNada(achada.plano), forma: textoOuNada(achada.formaPagto) });
    if (!realizada) return { evidencia: "em_andamento", mensagem: "Recarga no histórico, ainda sem data de realização.", dados };
    return { evidencia: "confirmada", mensagem: "Recarga realizada (histórico da linha).", ...(debitado !== null ? { valor_debitado_centavos: debitado } : {}), dados };
  }
  const status = objeto(c.status);
  const texto = textoOuNada(status?.status) ?? textoOuNada(c.status);
  const dados = limpar({ status: texto, data_aceite: textoOuNada(status?.data_aceite), data_sucesso: textoOuNada(status?.data_sucesso), data_agendamento: textoOuNada(status?.data_agendamento) });
  if (texto === "Sucesso") return { evidencia: "confirmada", mensagem: "Portabilidade concluída (Sucesso).", dados };
  if (texto === "Portabilidade negada") return { evidencia: "negada", mensagem: "Portabilidade negada.", dados };
  if (texto === "Aguardando confirmação" || texto === "Portabilidade em andamento") return { evidencia: "em_andamento", mensagem: `${texto}.`, dados };
  return { evidencia: "falha_consulta", mensagem: "Status de portabilidade fora do documentado.", dados };
}

/**
 * GET /consultaPagamento (resposta da Nogle de 10/11/2026): {status, data_pagamento e, no eSIM, links e código de instalação}.
 * data_pagamento só vem preenchida se o pagamento deu certo. AUD-f (auditoria de e7f55b2): para a ATIVAÇÃO, o pagamento
 * confirmado NÃO prova a linha ativa: vira "pago" (o servidor passa a consultar o ICCID, a prova oficial da linha) ou, sem
 * ICCID (o eSIM que não trouxe o ICCID no envio), "pago_sem_prova_da_linha" (a gerência confere e registra o desfecho). O
 * material de instalação do eSIM sai à parte (material_esim). Para a RECARGA, a Nogle disse que a data só vem com a recarga
 * feita: segue confirmando, com o uuid como chave da evidência. status false ou HTTP de erro não provam nada.
 */
export function interpretarConsultaPagamento(op: OperacaoParaConsultar, statusHttp: number, corpo: unknown): Evidencia {
  const c = objeto(corpo);
  if (statusHttp < 200 || statusHttp >= 300 || !c) return { evidencia: "falha_consulta", mensagem: `Consulta do pagamento sem sucesso (HTTP ${statusHttp}).` };
  if (c.status !== true) return { evidencia: "sem_evidencia", mensagem: textoOuNada(c.mensagem) ?? "A Nogle não encontrou o pagamento desta operação." };
  // A Nogle nem sempre devolve o UUID. Quando presente deve ser o da consulta.
  if (!op.uuid_externo || !FORMATO_UUID.test(op.uuid_externo) ||
      (c.uuid !== undefined && uuidDaResposta(c, undefined)?.toLowerCase() !== op.uuid_externo.toLowerCase())) {
    return { evidencia: "falha_consulta", mensagem: "Identificador do pagamento incompatível com a operação." };
  }
  const pago = textoOuNada(c.data_pagamento);
  if (!pago) return { evidencia: "em_andamento", mensagem: "Ativação ou recarga ainda sem pagamento confirmado na Nogle.", dados: limpar({ uuid: op.uuid_externo }) };
  if (!diaValido(pago.slice(0, 10)) ||
      !/^(?:[ T](?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d(?:\.\d{1,6})?)?(?:Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)?)?$/.test(pago.slice(10))) {
    return { evidencia: "falha_consulta", mensagem: "Data do pagamento inválida. Confira na Nogle." };
  }
  const dados = limpar({ uuid: op.uuid_externo, data_pagamento: pago });
  if (op.tipo === "ativacao") {
    const material = op.esim ? materialDoEsim(c) : undefined;
    return op.iccid
      ? { evidencia: "pago", mensagem: "Ativação paga na Nogle; falta a prova da linha (o ICCID ativo).", dados, ...(material ? { material_esim: material } : {}) }
      : { evidencia: "pago_sem_prova_da_linha", mensagem: "Ativação paga na Nogle, sem ICCID para provar a linha: a gerência confere na Nogle e registra o desfecho.",
        dados, ...(material ? { material_esim: material } : {}) };
  }
  return { evidencia: "confirmada", mensagem: "Recarga paga e feita (consulta pelo uuid).", dados };
}

export type ItemDeReferencia = { codigo: string; nome: string; uf?: string; valor_centavos?: number; dados?: Record<string, unknown> };
export type TipoDeReferencia = "plano" | "cidade" | "ddd" | "operadora";

/** Listas oficiais (GET /planos, /cidades/UF, /ddds, /portabilidade/operadorasDisponiveis); item fora do formato fica de fora. */
export function lerReferencias(tipo: TipoDeReferencia, corpo: unknown): ItemDeReferencia[] {
  const lista = Array.isArray(objeto(corpo)?.data) ? (objeto(corpo)?.data as unknown[]) : [];
  const itens: ItemDeReferencia[] = [];
  for (const bruto of lista) {
    const i = objeto(bruto);
    if (!i) continue;
    if (tipo === "plano") {
      const codigo = textoOuNada(i.id);
      const valor = centavosDeValorNogle(i.valor);
      const nome = textoOuNada(i.nome_plano) ?? textoOuNada(i.plano);
      if (!codigo || !/^\d{1,9}$/.test(codigo) || valor === null || !nome) continue;
      itens.push({ codigo, nome, valor_centavos: valor, dados: limpar({ ligacoes: textoOuNada(i.ligacoes), sms: textoOuNada(i.sms), internet: textoOuNada(i.internet_padrao), detalhamento: textoOuNada(i.detalhamento) }) });
    } else if (tipo === "cidade") {
      const codigo = textoOuNada(i.id);
      const uf = textoOuNada(i.uf);
      const nome = textoOuNada(i.cidade);
      if (!codigo || !/^\d{1,9}$/.test(codigo) || !uf || !/^[A-Z]{2}$/.test(uf) || !nome) continue;
      itens.push({ codigo, nome, uf });
    } else if (tipo === "ddd") {
      const codigo = textoOuNada(i.ddd);
      const uf = textoOuNada(i.uf);
      if (!codigo || !/^[1-9]{2}$/.test(codigo) || !uf || !/^[A-Z]{2}$/.test(uf)) continue;
      itens.push({ codigo, nome: codigo, uf });
    } else {
      const codigo = textoOuNada(i.id);
      const nome = textoOuNada(i.descricao);
      if (!codigo || !/^\d{1,9}$/.test(codigo) || !nome) continue;
      itens.push({ codigo, nome });
    }
  }
  return itens;
}

// -----------------------------------------------------------------------------------------------------------------------
// A conciliação da produção com os relatórios oficiais (lote CONNECT-c; ORA-CONNECT-009). Só os campos dos exemplos da
// coleção oficial de 07/11: GET /relatorios/ativacoes e GET /relatorios/recargas recebem no corpo { data_de, data_ate,
// page } e devolvem { data: [{ cliente_nome, cliente_apelido, iccid, linha, data_ativacao, plano_ativacao, plano_inicio,
// plano_fim, plano_valor, tipo_linha, forma_pagto }] }. O nome e o apelido do cliente NÃO são guardados (minimização,
// LGPD): a conciliação liga a linha da Nogle à operação local pela linha, pelo ICCID, pelo dia e pelo valor. O fuso de
// data_ativacao e o tamanho da página não são documentados: fica o dia como veio, e a leitura para na página vazia.
// O extrato do saldo (GET /saldo/extrato) é uma consulta desde o CONNECT-i: os campos vêm da tabela oficial (o exemplo da
// resposta repete o pedido).
// -----------------------------------------------------------------------------------------------------------------------

export const RELATORIOS_DA_CONCILIACAO = ["ativacoes", "recargas"] as const;
export type RelatorioDaConciliacao = (typeof RELATORIOS_DA_CONCILIACAO)[number];
export const ehRelatorioDaConciliacao = (v: unknown): v is RelatorioDaConciliacao =>
  typeof v === "string" && (RELATORIOS_DA_CONCILIACAO as readonly string[]).includes(v);

/** O dia "AAAA-MM-DD" que existe no calendário; outra forma é nula. */
export function diaValido(v: unknown): string | null {
  const t = typeof v === "string" ? v.trim() : "";
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(t);
  if (!m) return null;
  const data = new Date(`${t}T12:00:00Z`);
  return !Number.isNaN(data.getTime()) && data.toISOString().slice(0, 10) === t ? t : null;
}

/** O pedido de uma página do relatório, só com os campos do corpo do exemplo oficial (GET com corpo, como a coleção). */
export function montarPedidoDoRelatorio(relatorio: RelatorioDaConciliacao, de: string, ate: string, pagina: number): PedidoNogle | null {
  if (!ehRelatorioDaConciliacao(relatorio) || !diaValido(de) || !diaValido(ate) || de > ate || !Number.isSafeInteger(pagina) || pagina < 1) return null;
  return { metodo: "GET", caminho: `/relatorios/${relatorio}`, corpo: { data_de: de, data_ate: ate, page: pagina } };
}

export type LinhaDoRelatorio = {
  /** A posição na leitura (1, 2, ...), somando as páginas. */
  ordem: number;
  linha: string | null;
  iccid: string | null;
  /** O dia da operação como veio (AAAA-MM-DD); o fuso não é documentado. */
  dia: string | null;
  plano: string | null;
  valor_centavos: number | null;
  tipo_linha: string | null;
  forma_pagto: string | null;
};

/** "2023-05-30 15:20:50.000" → "2023-05-30"; outra forma é nula (nada é adivinhado). */
export function diaDoRelatorio(v: unknown): string | null {
  const t = typeof v === "string" ? v.trim() : "";
  const m = /^(\d{4}-\d{2}-\d{2})(?:[ T]\d{2}:\d{2}(?::\d{2}(?:\.\d{1,6})?)?)?$/.exec(t);
  return m ? diaValido(m[1]) : null;
}

/**
 * Uma página do relatório oficial → as linhas que a conciliação usa, a partir da ordem `primeira`. O corpo sem a lista
 * "data" é um problema: a conciliação não começa com o relatório que não se entende, e o conteúdo não é exposto.
 */
export function lerRelatorio(corpo: unknown, primeira = 1): { linhas: LinhaDoRelatorio[]; problema: string | null } {
  const dados = objeto(corpo)?.data;
  if (!Array.isArray(dados)) return { linhas: [], problema: "o relatório não trouxe a lista \"data\"" };
  const linhas = dados.map((bruto, i): LinhaDoRelatorio => {
    const o = objeto(bruto) ?? {};
    const linha = typeof o.linha === "string" || typeof o.linha === "number" ? String(o.linha).replace(/\D/g, "") : "";
    const iccid = typeof o.iccid === "string" || typeof o.iccid === "number" ? String(o.iccid).replace(/\D/g, "") : "";
    return {
      ordem: primeira + i,
      linha: linhaValida(linha) ? linha : null,
      iccid: iccidNoFormatoNogle(iccid) ? iccid : null,
      dia: diaDoRelatorio(o.data_ativacao),
      plano: textoOuNada(o.plano_ativacao)?.slice(0, 120) ?? null,
      valor_centavos: centavosDeValorNogle(o.plano_valor),
      tipo_linha: textoOuNada(o.tipo_linha)?.slice(0, 40) ?? null,
      forma_pagto: textoOuNada(o.forma_pagto)?.slice(0, 40) ?? null,
    };
  });
  return { linhas, problema: null };
}

// -----------------------------------------------------------------------------------------------------------------------
// O estoque de chips (lote CONNECT-d; ORA-INV-011), SÓ LEITURA. Conferido na API de verdade em 24/11/2026, com o "sim, só
// consultas" do proprietário (o login com a chave de acesso sozinha funcionou: a chave é do tipo "marca", a pergunta P9),
// igual aos exemplos da coleção oficial de 07/11:
//   GET /pdv/listar                      → { pdvs: [{ id, nome, cidade, uf, estoque_minimo_chips, ... }] }
//   GET /pdv/estoque com { id } no corpo → { total, data: [{ id, iccid, data_repasse, tipo: "físico" | "eSIM" }] }
//   GET /linhas/estoque                  → { retorno, mensagem, total, data: [{ id, iccid, tipo, ... }] }
// Só o necessário passa daqui (minimização, LGPD): do PDV, nunca o CPF, o CNPJ, o contato, o endereço ou os usuários; do
// chip, nunca o código de ativação, o QR ou o PDF do eSIM, que a lista da MVNO traz e que bastam para instalar o eSIM.
// O filtro ?tipo= da Nogle só filtra com "fisico" sem acento (com acento devolve tudo, ao contrário do que ela respondeu
// em 10/11): a leitura pede o estoque inteiro e separa pelo tipo de cada chip.
// -----------------------------------------------------------------------------------------------------------------------
export type PdvDaNogle = { id: number; nome: string; cidade: string | null; uf: string | null; estoque_minimo: number | null };
export type TipoDeChip = "fisico" | "esim";
export type ChipDaNogle = { iccid: string; tipo: TipoDeChip; repassado_em: string | null };
export type ChipsLidos = { chips: ChipDaNogle[]; ignorados: number };

export const PEDIDO_DOS_PDVS: PedidoNogle = { metodo: "GET", caminho: "/pdv/listar", corpo: {} };
export const PEDIDO_DO_ESTOQUE_DA_MVNO: PedidoNogle = { metodo: "GET", caminho: "/linhas/estoque", corpo: {} };
/** O estoque de um PDV: GET com o id no corpo (confirmado pela Nogle em 10/11; o worker só manda com NOGLE_GET_COM_CORPO). */
export const pedidoDoEstoqueDoPdv = (pdv: number): PedidoNogle => ({ metodo: "GET", caminho: "/pdv/estoque", corpo: { id: pdv } });

/** "físico", "fisico", "FÍSICO" → fisico; "eSIM", "esim" → esim; o resto, null. */
export function tipoDeChip(v: unknown): TipoDeChip | null {
  const t = typeof v === "string" ? v.normalize("NFD").replace(/[̀-ͯ]/g, "").trim().toLowerCase() : "";
  return t === "fisico" ? "fisico" : t === "esim" ? "esim" : null;
}

/**
 * GET /pdv/listar: só o id, o nome, a cidade, a UF e o estoque mínimo de cada PDV. Null quando a resposta não traz a lista
 * (a leitura então não grava nada); o PDV sem id, sem nome ou repetido fica de fora.
 */
export function lerPdvs(corpo: unknown): PdvDaNogle[] | null {
  const lista = objeto(corpo)?.pdvs;
  if (!Array.isArray(lista)) return null;
  const pdvs: PdvDaNogle[] = [];
  const vistos = new Set<number>();
  for (const bruto of lista) {
    const p = objeto(bruto);
    const id = textoOuNada(p?.id);
    const nome = textoOuNada(p?.nome)?.replace(/\s+/g, " ").slice(0, 120);
    if (!p || !id || !/^[1-9]\d{0,8}$/.test(id) || !nome || vistos.has(Number(id))) continue;
    vistos.add(Number(id));
    const uf = textoOuNada(p.uf)?.toUpperCase();
    const minimo = textoOuNada(p.estoque_minimo_chips);
    pdvs.push({
      id: Number(id),
      nome,
      cidade: textoOuNada(p.cidade)?.slice(0, 80) ?? null,
      uf: uf && /^[A-Z]{2}$/.test(uf) ? uf : null,
      estoque_minimo: minimo && /^\d{1,5}$/.test(minimo) ? Number(minimo) : null,
    });
  }
  return pdvs;
}

/** A data do repasse como a Nogle manda ("2022-03-21 22:31:23.580"), conferida; o fuso não é documentado. */
function dataDoRepasse(v: unknown): string | null {
  const t = textoOuNada(v);
  const m = t ? /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2}):(\d{2})(\.\d{1,6})?$/.exec(t) : null;
  if (!t || !m) return null;
  const [a, me, d, h, mi, s] = [m[1], m[2], m[3], m[4], m[5], m[6]].map(Number) as [number, number, number, number, number, number];
  const data = new Date(Date.UTC(a, me - 1, d, h, mi, s));
  const confere = data.getUTCFullYear() === a && data.getUTCMonth() === me - 1 && data.getUTCDate() === d
    && data.getUTCHours() === h && data.getUTCMinutes() === mi && data.getUTCSeconds() === s;
  return confere ? t.replace("T", " ") : null;
}

/**
 * GET /pdv/estoque e GET /linhas/estoque: os chips, só o ICCID, o tipo e a data do repasse. Null quando a resposta não traz
 * a lista, diz que falhou (retorno false) ou traz um total que não bate com a lista (pode faltar página): a leitura então
 * não substitui a anterior. O chip fora da forma (ICCID que não é texto de 19 ou 20 dígitos, tipo desconhecido, repetido)
 * fica de fora e é contado.
 */
export function lerChips(corpo: unknown): ChipsLidos | null {
  const o = objeto(corpo);
  if (!o || !Array.isArray(o.data) || o.retorno === false) return null;
  if (o.total !== undefined && o.total !== null && Number(o.total) !== o.data.length) return null;
  const chips: ChipDaNogle[] = [];
  const vistos = new Set<string>();
  let ignorados = 0;
  for (const bruto of o.data) {
    const c = objeto(bruto);
    // O ICCID só como texto: como número de 19 dígitos ele já chegaria arredondado.
    const iccid = typeof c?.iccid === "string" ? c.iccid.replace(/\D/g, "") : "";
    const tipo = tipoDeChip(c?.tipo);
    if (!c || !/^89\d{17,18}$/.test(iccid) || !tipo || vistos.has(iccid)) {
      ignorados++;
      continue;
    }
    vistos.add(iccid);
    chips.push({ iccid, tipo, repassado_em: dataDoRepasse(c.data_repasse) });
  }
  return { chips, ignorados };
}

// -----------------------------------------------------------------------------------------------------------------------
// A transferência de chips pela Nogle (lote CONNECT-e; ORA-INV-011). Só o dono pede (connect_transferir_chips); o worker
// envia UMA vez e confirma pelo estoque do PDV lido antes e depois, porque a resposta só diz "Sucesso." (a primeira de
// verdade, 25/11: 1 eSIM para a Santa Cândida, HTTP 200 {"message": "Sucesso."}). Os pedidos e os exemplos de resposta são
// os da coleção oficial de 07/11; no lote, o ICCID vai sem o último dígito (o verificador), como a Nogle respondeu em 10/11.
// -----------------------------------------------------------------------------------------------------------------------
export type TipoDeTransferencia = "esim" | "unidade" | "lote";
export type TransferenciaParaEnviar = {
  transferencia_id: string; tipo: TipoDeTransferencia; pdv_id: number; iccid: string | null; iccid_final: string | null; quantidade: number;
};
export type RespostaDaTransferencia = {
  envio: "aceita" | "recusada" | "desconhecida"; mensagem: string; transferidos: number | null; nao_transferidos: number | null;
};
export type ConferenciaDaTransferencia = { confirmacao: "confirmada" | "parcial" | "nao_confirmada"; novos: string[] };

/** O pedido da transferência; null quando o pedido do banco está fora da forma (nada é enviado). */
export function pedidoDaTransferencia(t: TransferenciaParaEnviar): PedidoNogle | null {
  if (!Number.isInteger(t.pdv_id) || t.pdv_id <= 0) return null;
  const valido = (i: string | null): i is string => typeof i === "string" && /^89\d{17,18}$/.test(i);
  if (t.tipo === "esim") {
    return Number.isInteger(t.quantidade) && t.quantidade >= 1 && t.quantidade <= 500
      ? { metodo: "POST", caminho: "/pdv/transferir-chip-esim", corpo: { id: t.pdv_id, quantidade: t.quantidade } } : null;
  }
  if (t.tipo === "unidade") {
    return valido(t.iccid) ? { metodo: "POST", caminho: "/pdv/transferir-chip-fisico-unidade", corpo: { id: t.pdv_id, iccid: t.iccid } } : null;
  }
  if (t.tipo === "lote" && valido(t.iccid) && valido(t.iccid_final) && t.iccid.length === t.iccid_final.length && t.iccid <= t.iccid_final) {
    return {
      metodo: "POST", caminho: "/pdv/transferir-chip-fisico-lote",
      corpo: { id: t.pdv_id, iccid_inicial: t.iccid.slice(0, -1), iccid_final: t.iccid_final.slice(0, -1) },
    };
  }
  return null;
}

const contagemOuNada = (v: unknown) => (typeof v === "number" && Number.isInteger(v) && v >= 0 ? v : null);

/**
 * A resposta do envio. HTTP 200 com a mensagem de sucesso ("Sucesso!", "Sucesso." ou "Processamento Concluído.") é aceita (no
 * lote, com as contagens de transferidos e não transferidos); 4xx é recusa da Nogle (nada foi feito); 5xx, a falta de resposta
 * ou um 200 sem a mensagem esperada é resultado desconhecido: confere-se pelo estoque, nunca se reenvia.
 */
export function lerRespostaDaTransferencia(statusHttp: number, corpo: unknown): RespostaDaTransferencia {
  const o = objeto(corpo);
  // Só a mensagem que a Nogle mandou (message, mensagem, erro ou o primeiro erro de campo); sem ela, a explicação de cada caso.
  const mensagem = (textoOuNada(o?.message) ?? textoOuNada(o?.mensagem) ?? textoOuNada(o?.erro)
    ?? (o && ehObjeto(o.errors) ? normalizarResposta(statusHttp, corpo).mensagem : undefined) ?? "").slice(0, 200);
  const transferidos = contagemOuNada(o?.transferidos);
  const nao = contagemOuNada(o?.nao_transferidos);
  if (statusHttp >= 200 && statusHttp < 300) {
    return /sucesso|processamento conclu/i.test(mensagem)
      ? { envio: "aceita", mensagem, transferidos, nao_transferidos: nao }
      : { envio: "desconhecida", mensagem: mensagem || "A Nogle respondeu sem a mensagem de sucesso.", transferidos, nao_transferidos: nao };
  }
  if (statusHttp >= 400 && statusHttp < 500) {
    return { envio: "recusada", mensagem: mensagem || `A Nogle recusou (HTTP ${statusHttp}).`, transferidos: null, nao_transferidos: null };
  }
  return { envio: "desconhecida", mensagem: mensagem || `A Nogle não respondeu com clareza (HTTP ${statusHttp}).`, transferidos: null, nao_transferidos: null };
}

/**
 * A conferência pelo estoque do PDV de destino, lido antes e depois do envio: os chips que chegaram (os do pedido, no
 * físico; qualquer eSIM novo, no eSIM). Todos: confirmada; alguns: parcial; nenhum: nao_confirmada.
 */
export function conferirTransferencia(t: TransferenciaParaEnviar, antes: readonly ChipDaNogle[], depois: readonly ChipDaNogle[]): ConferenciaDaTransferencia {
  const ja = new Set(antes.map((c) => c.iccid));
  const chegaram = depois.filter((c) => !ja.has(c.iccid));
  let novos: string[];
  if (t.tipo === "esim") {
    novos = chegaram.filter((c) => c.tipo === "esim").map((c) => c.iccid);
  } else if (t.tipo === "unidade") {
    novos = chegaram.filter((c) => c.iccid === t.iccid).map((c) => c.iccid);
  } else {
    const inicio = (t.iccid ?? "").slice(0, -1);
    const fim = (t.iccid_final ?? "").slice(0, -1);
    novos = chegaram.filter((c) => c.tipo === "fisico" && c.iccid.length === (t.iccid ?? "").length
      && c.iccid.slice(0, -1) >= inicio && c.iccid.slice(0, -1) <= fim).map((c) => c.iccid);
  }
  novos = novos.slice(0, 500);
  const confirmacao = novos.length >= t.quantidade ? "confirmada" : novos.length > 0 ? "parcial" : "nao_confirmada";
  return { confirmacao, novos };
}

// -----------------------------------------------------------------------------
// CONNECT-g — as consultas que só leem (a D-056, "só consultas"): a tela pede, o worker consulta e grava a resposta limpa
// -----------------------------------------------------------------------------

export const TIPOS_DE_CONSULTA = [
  "linha_detalhes", "linha_saldo", "linha_historico", "linha_consumo", "iccid_numero", "iccid_ativacao", "carteira_saldo",
  // CONNECT-h: os relatórios (do número e do cliente) e as consultas que faltavam.
  "linha_completa", "cliente_completo", "linha_cobrancas", "linha_consumo_voz", "linha_consumo_sms", "linha_existe", "iccid_plano_pago",
  "iccid_situacao",
  // CONNECT-i: as 16 rotas da coleção oficial que o sistema ainda não usava (todas só leem).
  "faq_categorias", "faq_perguntas", "planos_campanhas", "estados", "validar_cep", "validar_cnpj", "compra_rastreio", "titularidade_da_linha",
  "logistica", "validar_cpf", "carteira_programadas", "relatorio_portabilidades", "lista_de_linhas", "lista_de_clientes",
  "pagamento_da_solicitacao", "carteira_extrato_saidas", "carteira_extrato_entradas",
  // AUD-f: o cadastro do cliente, só para preencher o formulário (a GET /cliente/buscar, sem o histórico nem as linhas).
  "cliente_cadastro",
] as const;
export type TipoDeConsulta = (typeof TIPOS_DE_CONSULTA)[number];
export const ehTipoDeConsulta = (v: unknown): v is TipoDeConsulta => typeof v === "string" && (TIPOS_DE_CONSULTA as readonly string[]).includes(v);

/**
 * O que a consulta pede (só dígitos). A titularidade leva a linha e o CPF/CNPJ do titular juntos (11 + 11 ou 14 dígitos); a
 * solicitação, o tipo num dígito (1 = ativação, 2 = recarga, 3 = compra) e o número dela.
 */
export type ParametroDaConsulta =
  | "linha" | "iccid" | "documento" | "cpf" | "cnpj" | "cep" | "categoria" | "pedido" | "linha_e_documento" | "dias_a_frente" | "dias_para_tras" | "pagina"
  | "solicitacao";
/** O primeiro dígito do parâmetro da solicitação: o tipo que a rota /pagamento pede. */
export const TIPOS_DE_SOLICITACAO = { 1: { codigo: "A", nome: "ativação" }, 2: { codigo: "R", nome: "recarga" }, 3: { codigo: "C", nome: "compra" } } as const;
/** O que cada consulta pede: o número da linha, o ICCID do chip, o CPF/CNPJ do cliente, ... ou nada (a carteira, as listas fixas). */
export const PARAMETRO_DA_CONSULTA: Record<TipoDeConsulta, ParametroDaConsulta | null> = {
  linha_detalhes: "linha", linha_saldo: "linha", linha_historico: "linha", linha_consumo: "linha",
  iccid_numero: "iccid", iccid_ativacao: "iccid", carteira_saldo: null,
  linha_completa: "linha", cliente_completo: "documento", linha_cobrancas: "linha", linha_consumo_voz: "linha", linha_consumo_sms: "linha",
  linha_existe: "linha", iccid_plano_pago: "iccid", iccid_situacao: "iccid",
  faq_categorias: null, faq_perguntas: "categoria", planos_campanhas: null, estados: null, validar_cep: "cep", validar_cnpj: "cnpj",
  compra_rastreio: "pedido", titularidade_da_linha: "linha_e_documento", logistica: null, validar_cpf: "cpf", carteira_programadas: "dias_a_frente",
  relatorio_portabilidades: "dias_para_tras", lista_de_linhas: "pagina", lista_de_clientes: "pagina",
  pagamento_da_solicitacao: "solicitacao", carteira_extrato_saidas: "dias_para_tras", carteira_extrato_entradas: "dias_para_tras",
  cliente_cadastro: "documento",
};
/** As consultas que o worker faz em partes (várias chamadas) e mostra num relatório. */
export const CONSULTAS_COMPOSTAS = ["linha_completa", "cliente_completo"] as const satisfies readonly TipoDeConsulta[];
export const ehConsultaComposta = (t: TipoDeConsulta) => (CONSULTAS_COMPOSTAS as readonly string[]).includes(t);

export const NOMES_DAS_CONSULTAS: Record<TipoDeConsulta, string> = {
  linha_detalhes: "Situação da linha",
  linha_saldo: "Saldo da linha",
  linha_historico: "Recargas da linha",
  linha_consumo: "Consumo de internet no mês",
  iccid_numero: "Número do chip",
  iccid_ativacao: "Ativação do chip",
  carteira_saldo: "Saldo da carteira da Ora",
  linha_completa: "Relatório completo do número",
  cliente_completo: "Relatório do cliente",
  cliente_cadastro: "Cadastro do cliente na Nogle (para preencher)",
  linha_cobrancas: "Cobranças em aberto da linha",
  linha_consumo_voz: "Ligações no mês",
  linha_consumo_sms: "SMS no mês",
  linha_existe: "O número existe na Nogle?",
  iccid_plano_pago: "Plano pago do chip",
  iccid_situacao: "Situação do chip",
  faq_categorias: "Dúvidas frequentes",
  faq_perguntas: "Perguntas e respostas",
  planos_campanhas: "Planos de campanha",
  estados: "Estados da Nogle",
  validar_cep: "Conferir o CEP",
  validar_cnpj: "Conferir o CNPJ",
  compra_rastreio: "Rastreio da compra de chip",
  titularidade_da_linha: "O titular da linha",
  logistica: "Custo do chip e do frete",
  validar_cpf: "Conferir o CPF",
  carteira_programadas: "Recargas programadas pela carteira",
  relatorio_portabilidades: "Portabilidades da rede",
  lista_de_linhas: "Linhas da Ora na Nogle",
  lista_de_clientes: "Clientes da Ora na Nogle",
  pagamento_da_solicitacao: "Pagamento de uma solicitação",
  carteira_extrato_saidas: "Extrato da carteira: saídas",
  carteira_extrato_entradas: "Extrato da carteira: entradas",
};

/** O dia em Brasília (AAAA-MM-DD), `dias` depois (ou antes, se negativo) de `agora`. */
const diaComTracos = (agora: Date, dias = 0) =>
  new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo" }).format(new Date(agora.getTime() + dias * 86_400_000));
/** O dia em Brasília como a Nogle pede nos filtros de data (DD/MM/AAAA), `dias` depois (ou antes, se negativo) de `agora`. */
function diaComBarras(agora: Date, dias = 0): string {
  const [ano = "1970", mes = "01", dia = "01"] = diaComTracos(agora, dias).split("-");
  return `${dia}/${mes}/${ano}`;
}

/** O mês corrente em Brasília (MM e AAAA). */
function mesEmBrasilia(agora: Date): { mes: string; ano: string } {
  const [ano = "1970", mes = "01"] = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo", year: "numeric", month: "2-digit" })
    .format(agora).split("-");
  return { mes, ano };
}

/**
 * O pedido de cada consulta, como a coleção oficial manda (GET com o corpo). Null quando o número ou o ICCID está fora da
 * forma (o banco já recusa antes). O consumo vai com o mês corrente em Brasília: o exemplo oficial manda "mes": "01" e
 * "ano": "2022" (a tabela da documentação fala em MM/YYYY; vale o exemplo, e a resposta da Nogle diz se não for).
 */
export function pedidoDaConsulta(tipo: TipoDeConsulta, parametro: string | null, agora: Date): PedidoNogle | null {
  const p = (parametro ?? "").replace(/\D/g, "");
  const linha = linhaValida(p);
  const iccid = iccidNoFormatoNogle(p);
  switch (tipo) {
    case "linha_detalhes": return linha ? { metodo: "GET", caminho: "/linhas/detalhes", corpo: { numero: p } } : null;
    case "linha_saldo": return linha ? { metodo: "GET", caminho: "/linhas/saldo", corpo: { linha: p } } : null;
    case "linha_historico": return linha ? { metodo: "GET", caminho: "/linhas/historico", corpo: { numero: p } } : null;
    case "linha_consumo": return linha ? { metodo: "GET", caminho: "/linhas/consumo/dados", corpo: { linha: p, ...mesEmBrasilia(agora) } } : null;
    case "iccid_numero": return iccid ? { metodo: "GET", caminho: "/linhas/numeroPeloIccid", corpo: { iccid: p } } : null;
    case "iccid_ativacao": return iccid ? { metodo: "GET", caminho: "/ativacao/detalhar", corpo: { iccid: p } } : null;
    case "carteira_saldo": return { metodo: "GET", caminho: "/saldo/saldo", corpo: {} };
    case "linha_cobrancas": return linha ? { metodo: "GET", caminho: "/linhas/cobrancasGeradas", corpo: { numero: p } } : null;
    case "linha_consumo_voz": return linha ? { metodo: "GET", caminho: "/linhas/consumo/voz", corpo: { linha: p, ...mesEmBrasilia(agora) } } : null;
    case "linha_consumo_sms": return linha ? { metodo: "GET", caminho: "/linhas/consumo/sms", corpo: { linha: p, ...mesEmBrasilia(agora) } } : null;
    case "linha_existe": return linha ? { metodo: "GET", caminho: "/linhas/verificaExistencia", corpo: { numero: p } } : null;
    case "iccid_plano_pago": return iccid ? { metodo: "GET", caminho: "/ativacao/verificaPlanoPago", corpo: { iccid: p } } : null;
    // validaIccid é POST na documentação, mas só lê (a situação do chip).
    case "iccid_situacao": return iccid ? { metodo: "POST", caminho: "/ativacao/validaIccid", corpo: { iccid: p } } : null;
    // Os relatórios são feitos em partes pelo worker (pedidosDoRelatorio*).
    case "linha_completa": case "cliente_completo": return null;
    // AUD-f: o cadastro para preencher, só a /cliente/buscar (a leitura é a lerCadastroParaPreencher, que confere o documento).
    case "cliente_cadastro": return /^(\d{11}|\d{14})$/.test(p) ? pedidoDoCliente(p) : null;
    // CONNECT-i: as que faltavam, como a coleção oficial manda (as POST de validação e de rastreio só leem).
    case "faq_categorias": return { metodo: "GET", caminho: "/faq/categorias", corpo: {} };
    case "faq_perguntas": return /^\d{1,9}$/.test(p) ? { metodo: "GET", caminho: `/faq/categoria/${Number(p)}`, corpo: {} } : null;
    case "planos_campanhas": return { metodo: "GET", caminho: "/planosCampanhas", corpo: {} };
    case "estados": return { metodo: "GET", caminho: "/estados", corpo: {} };
    case "logistica": return { metodo: "GET", caminho: "/logistica", corpo: {} };
    case "validar_cep": return /^\d{8}$/.test(p) ? { metodo: "POST", caminho: "/validar/cep", corpo: { cep: p } } : null;
    case "validar_cpf": return /^\d{11}$/.test(p) ? { metodo: "POST", caminho: "/validar/cpf", corpo: { cpf: p } } : null;
    case "validar_cnpj": return /^\d{14}$/.test(p) ? { metodo: "POST", caminho: "/validar/cnpj", corpo: { cnpj: p } } : null;
    case "compra_rastreio": return /^\d{1,12}$/.test(p) ? { metodo: "POST", caminho: "/compra/rastrear", corpo: { id: Number(p) } } : null;
    case "titularidade_da_linha": {
      const [numero, documento] = [p.slice(0, 11), p.slice(11)];
      return linhaValida(numero) && (documento.length === 11 || documento.length === 14)
        ? { metodo: "GET", caminho: "/linhas/validaTitularidade", corpo: { linha: numero, documento } } : null;
    }
    case "carteira_programadas": {
      const dias = Number(p);
      return /^\d{1,2}$/.test(p) && dias >= 1 && dias <= 90
        ? { metodo: "GET", caminho: "/saldo/programado", corpo: { data_renovacao_de: diaComBarras(agora), data_renovacao_ate: diaComBarras(agora, dias) } } : null;
    }
    case "relatorio_portabilidades": {
      // Todos os filtros são opcionais (a documentação): vão só as datas de cadastro.
      const dias = Number(p);
      return /^\d{1,3}$/.test(p) && dias >= 1 && dias <= 366
        ? { metodo: "GET", caminho: "/portabilidade/listar", corpo: { data_cadastro_inicio: diaComBarras(agora, -dias), data_cadastro_fim: diaComBarras(agora) } } : null;
    }
    case "lista_de_linhas": case "lista_de_clientes": {
      const pagina = Number(p);
      return /^\d{1,4}$/.test(p) && pagina >= 1
        ? { metodo: "GET", caminho: tipo === "lista_de_linhas" ? "/linhas/listar" : "/cliente/listar", corpo: { page: pagina } } : null;
    }
    // O pagamento de uma solicitação (POST que só lê): o tipo (A, R ou C) e o número, como texto (o exemplo oficial).
    case "pagamento_da_solicitacao": {
      const solicitacao = TIPOS_DE_SOLICITACAO[Number(p.slice(0, 1)) as 1 | 2 | 3];
      return /^[123]\d{1,12}$/.test(p) && solicitacao ? { metodo: "POST", caminho: "/pagamento", corpo: { tipo: solicitacao.codigo, id: p.slice(1) } } : null;
    }
    // O extrato da carteira: as datas como no exemplo oficial (AAAA-MM-DD); S = saídas, E = entradas.
    case "carteira_extrato_saidas": case "carteira_extrato_entradas": {
      const dias = Number(p);
      return /^\d{1,3}$/.test(p) && dias >= 1 && dias <= 366
        ? { metodo: "GET", caminho: "/saldo/extrato", corpo: { data_inicio: diaComTracos(agora, -dias), data_fim: diaComTracos(agora), tipo: tipo === "carteira_extrato_saidas" ? "S" : "E" } }
        : null;
    }
  }
}

export type SituacaoDaConsulta = "respondida" | "nao_encontrada" | "falhou";
export type RespostaDaConsulta = { situacao: SituacaoDaConsulta; mensagem: string; resposta?: Record<string, unknown> };

/** O documento do titular só com o fim à mostra, como na operação registrada (•••.•••.123-45). */
export function documentoMascarado(v: unknown): string | null {
  const d = (typeof v === "string" ? v : "").replace(/\D/g, "");
  if (d.length === 11) return `•••.•••.${d.slice(6, 9)}-${d.slice(9)}`;
  if (d.length === 14) return `••.•••.•••/${d.slice(8, 12)}-${d.slice(12)}`;
  return null;
}

const simOuNao = (v: unknown) => (v === "SIM" ? true : v === "NÃO" || v === "NAO" ? false : null);
const ativaOuNao = (v: unknown) => (v === "ATIVA" ? true : v === "INATIVA" ? false : null);
const curto = (v: unknown, maximo = 120) => textoOuNada(v)?.slice(0, maximo) ?? null;
const digitosOuNada = (v: unknown) => { const d = (textoOuNada(v) ?? "").replace(/\D/g, ""); return d || null; };
/** A data da Nogle ("2023-05-30", "2022-06-15 11:59:35.000" ou "13/09/2023") como AAAA-MM-DD; o resto, nada. */
function diaOuNada(v: unknown): string | null {
  const t = textoOuNada(v) ?? "";
  if (/^\d{4}-\d{2}-\d{2}/.test(t)) return t.slice(0, 10);
  const m = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(t);
  return m ? `${m[3]}-${m[2]}-${m[1]}` : null;
}
/** Data e hora da Nogle ("2022-06-15 11:59:35.000") como AAAA-MM-DD HH:MM; só a data, se vier só ela. */
const momentoOuNada = (v: unknown) => { const t = textoOuNada(v) ?? ""; return /^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}/.test(t) ? t.slice(0, 16).replace("T", " ") : diaOuNada(t); };
const numeroOuNada = (v: unknown) =>
  typeof v === "number" && Number.isFinite(v) ? v : typeof v === "string" && /^-?\d+(\.\d+)?$/.test(v.trim()) ? Number(v) : null;
const inteiroOuNada = (v: unknown) => { const n = numeroOuNada(v); return n !== null && Number.isInteger(n) && n >= 0 ? n : null; };

/**
 * O texto livre sem CPF nem CNPJ à mostra (CONNECT-i): o apelido da linha pode trazer o documento do cliente (o exemplo oficial
 * traz "nome, CPF, apelido"). 11 ou 14 dígitos seguidos, ou na forma 000.000.000-00 / 00.000.000/0000-00, viram a forma mascarada.
 */
function semDocumentos(v: unknown, maximo = 120): string | null {
  const t = curto(v, maximo);
  if (t === null) return null;
  return t.replace(/\d{2}\.?\d{3}\.?\d{3}\/?\d{4}-?\d{2}|\d{3}\.?\d{3}\.?\d{3}-?\d{2}/g, (achado) => documentoMascarado(achado) ?? achado);
}
/** O texto das dúvidas frequentes sem as marcas de HTML, em uma linha, até `maximo` letras. */
const textoSemHtml = (v: unknown, maximo: number) => {
  const t = (typeof v === "string" ? v : "").replace(/<[^>]*>/g, " ").replace(/&nbsp;/g, " ").replace(/\s+/g, " ").trim();
  return t ? t.slice(0, maximo) : null;
};
/** A lista que cabe na resposta guardada (até ~90 KB): os primeiros itens, e quantos ficaram de fora. */
function ateCaber<T>(itens: readonly T[], maximoDeItens: number, maximoDeBytes = 90_000): { itens: T[]; fora: number } {
  const cabem: T[] = [];
  let bytes = 0;
  for (const item of itens.slice(0, maximoDeItens)) {
    bytes += JSON.stringify(item).length + 1;
    if (bytes > maximoDeBytes) break;
    cabem.push(item);
  }
  return { itens: cabem, fora: itens.length - cabem.length };
}
const listaDe = (v: unknown) => (Array.isArray(v) ? v.filter(ehObjeto) : null);

/** Só os campos que a tela mostra, de cada resposta documentada. Fora da forma: null (a consulta falha com o aviso). */
function camposDaConsulta(tipo: TipoDeConsulta, corpo: Record<string, unknown>): Record<string, unknown> | null {
  switch (tipo) {
    case "linha_detalhes": {
      const d = objeto(corpo.detalhes);
      if (!d) return null;
      // Fora de propósito: o PDF de instalação do eSIM (esim_pdf), os ids internos, o apelido e a cor do aplicativo.
      return {
        linha: digitosOuNada(d.linha), iccid: digitosOuNada(d.iccid), status: curto(d.status, 40), tipo_linha: curto(d.tipo_linha, 40),
        plano: curto(d.plano, 80), titular: curto(d.titular), documento: documentoMascarado(d.documento_titular),
        data_ativacao: diaOuNada(d.data_ativacao), data_fim_plano: diaOuNada(d.data_fim_plano), data_renovacao: diaOuNada(d.data_renovacao),
        data_perda_numero: diaOuNada(d.data_perda_numero_falta_recarga), data_cancelamento: diaOuNada(d.data_cancelamento_linha),
        motivo_cancelamento: curto(d.motivo_cancelamento_linha, 40), bloqueada: simOuNao(d.bloqueada), esim: simOuNao(d.esim),
        portada: simOuNao(d.portin), recarga_automatica: ativaOuNao(d.recarga_automatica),
        recarga_automatica_plano: curto(d.recarga_automatica_plano, 80), portabilidade_status: curto(d.portabilidade_status, 80),
        // CONNECT-h: o resto que o relatório do número mostra (o apelido que a Ora deu, o cartão e a portabilidade).
        linha_apelido: curto(d.linha_apelido, 80), data_inicio_plano: diaOuNada(d.data_inicio_plano), recarga_cartao: ativaOuNao(d.recorrencia_cartao),
        portabilidade_linha_doadora: digitosOuNada(d.portabilidade_linha_doadora), portabilidade_data_agendamento: momentoOuNada(d.portabilidade_data_agendamento),
        portabilidade_data_sucesso: diaOuNada(d.portabilidade_data_sucesso),
      };
    }
    case "linha_saldo": {
      const d = objeto(corpo.data);
      const dados = numeroOuNada(d?.restante_dados);
      const minutos = inteiroOuNada(d?.restante_minutos);
      const sms = inteiroOuNada(d?.restante_sms);
      if (dados === null && minutos === null && sms === null) return null;
      return { dados_mb: dados, minutos, minutos_ilimitados: minutos !== null && minutosIlimitados(minutos), sms };
    }
    case "linha_historico": {
      if (!Array.isArray(corpo.historico)) return null;
      // Fora de propósito: "solicitado_por" (o nome ou o login de quem pediu).
      const recargas = corpo.historico.filter(ehObjeto).slice(0, 12).map((r) => ({
        quando: momentoOuNada(r.data_recarga) ?? momentoOuNada(r.data_cadastro), plano: curto(r.plano, 80),
        // "valor" é o valor pago; "valor_pago" é o que a Ora pagou à Nogle (o custo, fora da tela da loja: a documentação).
        valor_centavos: centavosDeValorNogle(r.valor), forma: curto(r.formaPagto, 20),
      }));
      return { recargas };
    }
    case "linha_consumo": {
      if (!Array.isArray(corpo.data)) return null;
      const dias = corpo.data.filter(ehObjeto).slice(0, 31)
        .map((d) => ({ dia: diaOuNada(d.dtConsumo), bytes: inteiroOuNada(d.totalConsumo) }))
        .filter((d): d is { dia: string; bytes: number } => d.dia !== null && d.bytes !== null);
      return { dias, total_bytes: dias.reduce((soma, d) => soma + d.bytes, 0) };
    }
    case "iccid_numero": {
      const numero = digitosOuNada(corpo.numero);
      return numero && linhaValida(numero) ? { numero } : null;
    }
    case "iccid_ativacao": {
      const i = objeto(corpo.info);
      if (!i) return null;
      return {
        cliente: curto(i.cliente), plano: curto(i.plano_nome ?? i.plano, 80), numero_ativado: digitosOuNada(i.numero_ativado),
        numero_portado: digitosOuNada(i.numero_portado), forma_pagamento: curto(i.forma_pagamento, 20),
        data_solicitacao: momentoOuNada(i.data_solicitacao), data_ativacao: momentoOuNada(i.data_ativacao),
      };
    }
    case "carteira_saldo": {
      const saldo = centavosDeValorNogle(corpo.saldo);
      return saldo === null ? null : { saldo_centavos: saldo };
    }
    case "linha_cobrancas": {
      if (!Array.isArray(corpo.data)) return null;
      // Só quando, quanto e como; os links, o boleto e o Pix (o meio de pagar do cliente) ficam fora.
      const cobrancas = corpo.data.filter(ehObjeto).slice(0, 20).map((c) => ({
        quando: momentoOuNada(c.data_solicitacao), valor_centavos: centavosDeValorNogle(c.valor),
        forma: textoOuNada(c.link) ? "LINK" : textoOuNada(c.boleto_link) ? "BOLETO" : textoOuNada(c.pix_copia_cola) || textoOuNada(c.pix_QRCode) ? "PIX"
          : textoOuNada(c.cartao_de_credito) ? "CARTÃO" : null,
      }));
      return { cobrancas };
    }
    case "linha_consumo_voz": case "linha_consumo_sms": {
      if (!Array.isArray(corpo.data)) return null;
      const dias = corpo.data.filter(ehObjeto).slice(0, 31)
        .map((d) => ({ dia: diaOuNada(d.dtConsumo), quantidade: inteiroOuNada(d.qtUsado) }))
        .filter((d): d is { dia: string; quantidade: number } => d.dia !== null && d.quantidade !== null);
      // Ligações: segundos por dia; SMS: quantos por dia.
      return { dias, total: dias.reduce((soma, d) => soma + d.quantidade, 0), unidade: tipo === "linha_consumo_voz" ? "segundos" : "sms" };
    }
    case "iccid_plano_pago": {
      if (!("plano" in corpo)) return null;
      const plano = textoOuNada(corpo.plano);
      return { plano_pago: plano && /^\d{1,9}$/.test(plano) ? plano : null };
    }
    case "iccid_situacao": {
      const s = situacaoDoIccid(corpo.codigo);
      if (s.codigo === null) return null;
      const linha = digitosOuNada(corpo.linha);
      return { codigo: s.codigo, situacao: s.nome, orientacao: s.orientacao, linha: linha && linhaValida(linha) ? linha : null };
    }
    // CONNECT-i: as que faltavam, pelos exemplos oficiais.
    case "faq_categorias": {
      const lista = listaDe(corpo.lista);
      if (!lista) return null;
      return { categorias: lista.slice(0, 100).map((c) => ({ id: inteiroOuNada(c.id), nome: curto(c.descricao, 80) }))
        .filter((c) => c.id !== null && c.nome !== null) };
    }
    case "faq_perguntas": {
      const lista = listaDe(corpo.lista);
      if (!lista) return null;
      const { itens, fora } = ateCaber(lista.map((x) => ({ pergunta: textoSemHtml(x.pergunta, 300), resposta: textoSemHtml(x.resposta, 1500) }))
        .filter((x) => x.pergunta !== null), 60);
      return { perguntas: itens, fora };
    }
    case "planos_campanhas": {
      const lista = listaDe(corpo.data);
      if (!lista) return null;
      return { planos: lista.slice(0, 60).map((x) => ({
        codigo: inteiroOuNada(x.id) === null ? null : String(inteiroOuNada(x.id)), nome: curto(x.nome_plano ?? x.plano, 80),
        valor_centavos: centavosDeValorNogle(x.valor), ligacoes: curto(x.ligacoes, 60), sms: curto(x.sms, 40), internet: curto(x.detalhamento, 60),
        internet_padrao: curto(x.internet_padrao, 40), detalhe: curto(x.descricao_detalhamento, 120),
      })) };
    }
    case "estados": {
      const lista = listaDe(corpo.data);
      if (!lista) return null;
      return { estados: lista.slice(0, 40).map((x) => ({ uf: curto(x.uf, 2), nome: curto(x.estado, 40) }))
        .filter((x) => x.uf !== null && /^[A-Z]{2}$/.test(x.uf) && x.nome !== null) };
    }
    case "logistica": {
      const frete = centavosDeValorNogle(corpo.valor_frete);
      const chip = centavosDeValorNogle(corpo.valor_chip);
      return frete === null && chip === null ? null : { frete_centavos: frete, chip_centavos: chip };
    }
    case "validar_cep":
      return typeof corpo.valido === "boolean" ? { valido: corpo.valido, rua: curto(corpo.rua, 120), numero: curto(corpo.numero, 10),
        bairro: curto(corpo.bairro, 80), cidade: curto(corpo.cidade, 80), uf: curto(corpo.uf, 2) } : null;
    case "validar_cpf": {
      if (typeof corpo.valido !== "boolean") return null;
      const d = objeto(corpo.data);
      return { valido: corpo.valido, titular: curto(d?.titular), nascimento: diaOuNada(d?.nascimento), idade: inteiroOuNada(d?.idade) };
    }
    case "validar_cnpj": {
      if (typeof corpo.valido !== "boolean") return null;
      const d = objeto(corpo.data);
      return { valido: corpo.valido, razao_social: curto(d?.razao_social), nome_fantasia: curto(d?.nome_fantasia) };
    }
    case "compra_rastreio": {
      const eventos = listaDe(corpo.rastreio);
      if (!eventos && !("pedido" in corpo)) return null;
      return { pedido: inteiroOuNada(corpo.pedido) ?? digitosOuNada(corpo.pedido), data_pedido: momentoOuNada(corpo.data_pedido), cliente: curto(corpo.cliente),
        eventos: (eventos ?? []).slice(0, 40).map((e) => ({ quando: momentoOuNada(e.data), status: curto(e.status, 80) })) };
    }
    case "titularidade_da_linha":
      return corpo.titular_linha === "S" || corpo.titular_linha === "N"
        ? { titular: corpo.titular_linha === "S", operadora: curto(corpo.operadora, 40) } : null;
    case "carteira_programadas": {
      const lista = listaDe(corpo.data);
      if (!lista) return null;
      // Fora de propósito: o login de quem cadastrou (fica o nome).
      const todas = lista.map((x) => ({
        linha: digitosOuNada(x.linha), apelido: semDocumentos(x.linha_apelido, 80), cliente: semDocumentos(x.cliente_nome),
        documento: documentoMascarado(x.cliente_documento), plano: curto(x.plano, 80), valor_centavos: centavosDeValorNogle(x.plano_valor),
        renovacao: diaOuNada(x.data_renovacao), cadastrada_em: momentoOuNada(x.data_cadastro), cadastrada_por: curto(x.pessoa_cadastro, 80),
      }));
      const { itens, fora } = ateCaber(todas, 400);
      return { recargas: itens, fora, total: todas.length, soma_centavos: todas.reduce((s, x) => s + (x.valor_centavos ?? 0), 0) };
    }
    case "relatorio_portabilidades": {
      const lista = listaDe(corpo.data);
      if (!lista) return null;
      const todas = lista.map((x) => ({
        quando: momentoOuNada(x.data_cadastro), cliente: semDocumentos(x.cliente), documento: documentoMascarado(textoOuNada(x.cliente_cpf) ?? textoOuNada(x.cliente_cnpj)),
        linha: digitosOuNada(x.linha), linha_doadora: digitosOuNada(x.linha_doadora), operadora: curto(x.operadora_doadora, 30), status: curto(x.status, 60),
        aceite: momentoOuNada(x.data_aceite), agendada: momentoOuNada(x.data_agendamento), sucesso: diaOuNada(x.data_sucesso),
      }));
      const porStatus: Record<string, number> = {};
      for (const x of todas) porStatus[x.status ?? "sem status"] = (porStatus[x.status ?? "sem status"] ?? 0) + 1;
      const { itens, fora } = ateCaber(todas, 400);
      return { portabilidades: itens, fora, total: todas.length, por_status: porStatus };
    }
    case "lista_de_linhas": {
      const lista = listaDe(corpo.data);
      if (!lista) return null;
      // Fora de propósito: o ICCID, o emoji e o nome que o cliente deu no aplicativo.
      const todas = lista.map((x) => ({
        linha: digitosOuNada(x.linha), apelido: semDocumentos(x.linha_apelido, 80), status: curto(x.status, 20), plano: curto(x.plano, 80),
        titular: semDocumentos(x.titular), documento: documentoMascarado(x.documento_titular), tipo_linha: curto(x.tipo_linha, 20),
        ativada: diaOuNada(x.data_ativacao), fim_do_plano: diaOuNada(x.data_fim_plano), perde_em: diaOuNada(x.data_perda_numero_falta_recarga),
        esim: simOuNao(x.esim), portada: simOuNao(x.portin), bloqueada: simOuNao(x.bloqueada), recarga_automatica: ativaOuNao(x.recarga_automatica),
      }));
      const { itens, fora } = ateCaber(todas, 400);
      return { linhas: itens, fora, total: todas.length };
    }
    case "lista_de_clientes": {
      // A documentação lista os campos de cada cliente sem o exemplo da resposta: vale a lista em "data" (como na lista das
      // linhas) ou a lista solta; a primeira resposta de verdade confirma. Só o nome, o tipo, o documento mascarado e a cidade.
      const lista = listaDe(corpo.data) ?? listaDe(corpo.lista);
      if (!lista) return null;
      const todas = lista.map((x) => ({
        nome: semDocumentos(x.nome), apelido: semDocumentos(x.apelido, 80), tipo: curto(x.tipo, 2),
        documento: documentoMascarado(textoOuNada(x.cpf) ?? textoOuNada(x.cnpj)), cidade: curto(x.endereco_cidade, 80), uf: curto(x.endereco_uf, 2),
      }));
      const { itens, fora } = ateCaber(todas, 400);
      return { clientes: itens, fora, total: todas.length };
    }
    case "pagamento_da_solicitacao": {
      // A resposta oficial vem numa lista em "data" (um item). Fora de propósito: o QR Code (a imagem), a cor, o logo e o suporte.
      const p = listaDe(corpo.data)?.[0] ?? objeto(corpo.data);
      if (!p) return null;
      return {
        quando: momentoOuNada(p.data_cadastro), valor_centavos: centavosDeValorNogle(p.valor), cliente: semDocumentos(p.nome), operadora: curto(p.operadora, 40),
        iccid: digitosOuNada(p.iccid), linha: digitosOuNada(p.linha), link_pagamento: curto(p.link_pagamento, 300), boleto_link: curto(p.boleto_link, 300),
        boleto_codigo_barras: curto(p.boleto_codigo_barras, 80), pix_copia_cola: curto(p.pix_copia_cola, 600),
      };
    }
    case "carteira_extrato_saidas": case "carteira_extrato_entradas": {
      // A documentação lista os campos de cada movimento (o exemplo da resposta repete o pedido): vale a lista em "data" (como nas
      // recargas programadas) ou a lista solta; a primeira resposta de verdade confirma. O valor é o cobrado da Ora (o líquido).
      const lista = listaDe(corpo.data) ?? listaDe(corpo.lista);
      if (!lista) return null;
      const todos = lista.map((x) => ({
        quando: momentoOuNada(x.data), tipo: curto(x.tipo, 10), valor_centavos: centavosDeValorNogle(x.valor), cliente: semDocumentos(x.descricao_cliente),
        linha: digitosOuNada(x.linha), iccid: digitosOuNada(x.iccid), plano: curto(x.plano_nome, 80), plano_valor_centavos: centavosDeValorNogle(x.plano_valor),
      }));
      const { itens, fora } = ateCaber(todos, 400);
      return { movimentos: itens, fora, total: todos.length, soma_centavos: todos.reduce((s, x) => s + (x.valor_centavos ?? 0), 0) };
    }
    case "linha_existe":
    case "linha_completa":
    case "cliente_completo":
    case "cliente_cadastro":
      return null;
  }
}

/**
 * A resposta de uma consulta. 5xx ou sem corpo: falhou (tente de novo). 401/403: falhou (o acesso). Outro 4xx ou
 * retorno=false: não encontrada, com a mensagem da Nogle (ex.: "Linha não encontrada.", "ICCID informado não existe.").
 * 200 no formato documentado: respondida, só com os campos que a tela mostra; fora da forma: falhou.
 */
export function lerRespostaDaConsulta(tipo: TipoDeConsulta, statusHttp: number, corpo: unknown): RespostaDaConsulta {
  if (statusHttp >= 500 || statusHttp === 0) return { situacao: "falhou", mensagem: "A Nogle não respondeu agora: tente de novo em instantes." };
  if (statusHttp === 401 || statusHttp === 403) return { situacao: "falhou", mensagem: `A Nogle recusou o acesso (HTTP ${statusHttp}).` };
  // A existência vem com "retorno": false quando a linha não existe, e a resposta é a própria existência (o exemplo oficial).
  const existencia = tipo === "linha_existe" && statusHttp >= 200 && statusHttp < 300 ? objeto(objeto(corpo)?.existencia) : undefined;
  if (existencia && typeof existencia.existe === "boolean") {
    return { situacao: "respondida", mensagem: "", resposta: { existe: existencia.existe, explicacao: curto(existencia.existe_msg, 120) } };
  }
  const n = normalizarResposta(statusHttp, corpo);
  const mensagem = n.mensagem.slice(0, 200);
  if (!n.ok) return { situacao: "nao_encontrada", mensagem: mensagem || `A Nogle não achou (HTTP ${statusHttp}).` };
  // As dúvidas frequentes vêm numa lista solta (os exemplos oficiais), sem envelope.
  const o = Array.isArray(corpo) ? { lista: corpo } : objeto(corpo);
  const resposta = o ? camposDaConsulta(tipo, o) : null;
  return resposta ? { situacao: "respondida", mensagem, resposta } : { situacao: "falhou", mensagem: "A resposta da Nogle veio fora da forma documentada." };
}

// -----------------------------------------------------------------------------
// CONNECT-h — as partes dos relatórios: do número (a portabilidade e as transações da linha) e do cliente (o cadastro e as
// linhas dele). O worker monta cada relatório chamando as consultas simples e estas.
// -----------------------------------------------------------------------------

/** O dia em Brasília (AAAA-MM-DD). */
const diaEmBrasilia = (instante: Date) => new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo" }).format(instante);

/** O último status da portabilidade da linha (a linha doadora vem nos detalhes da linha). */
export const pedidoDaPortabilidade = (linha: string, doadora: string): PedidoNogle =>
  ({ metodo: "GET", caminho: "/portabilidade/status", corpo: { linha, linha_doadora: doadora } });

/** As transações da linha (a ativação e as recargas) nos últimos 12 meses: o relatório oficial, filtrado pela linha. */
export function pedidoDasTransacoesDaLinha(linha: string, agora: Date): PedidoNogle {
  return { metodo: "GET", caminho: "/relatorios/transacoes",
    corpo: { data_de: diaEmBrasilia(new Date(agora.getTime() - 365 * 86_400_000)), data_ate: diaEmBrasilia(agora), page: 1, linha } };
}
export const pedidoDoCliente = (documento: string): PedidoNogle => ({ metodo: "GET", caminho: "/cliente/buscar", corpo: { documento } });
export const pedidoDasLinhasDoCliente = (documento: string): PedidoNogle => ({ metodo: "GET", caminho: "/cliente/linhas", corpo: { documento } });

export type ParteDoRelatorio = "portabilidade" | "transacoes" | "cliente" | "linhas_do_cliente";

function camposDaParte(parte: ParteDoRelatorio, corpo: Record<string, unknown>): Record<string, unknown> | null {
  switch (parte) {
    case "portabilidade": {
      const s = objeto(corpo.status);
      // Fora de propósito: o link do termo e o do termo assinado (com os dados do cliente).
      return s ? { status: curto(s.status, 60), data_aceite: momentoOuNada(s.data_aceite), data_agendamento: momentoOuNada(s.data_agendamento),
        data_sucesso: diaOuNada(s.data_sucesso) } : null;
    }
    case "transacoes": {
      if (!Array.isArray(corpo.data)) return null;
      // O nome e o documento do cliente ficam fora (já estão nos detalhes da linha, mascarados).
      return { transacoes: corpo.data.filter(ehObjeto).slice(0, 50).map((x) => ({
        quando: momentoOuNada(x.data_ativacao), tipo: curto(x.tipo_transacao, 20), plano: curto(x.plano_atual ?? x.plano_ativacao, 80),
        valor_centavos: centavosDeValorNogle(x.plano_valor), forma: curto(x.forma_pagto, 20),
      })) };
    }
    case "cliente": {
      const c = objeto(corpo.cliente);
      if (!c) return null;
      const e = objeto(c.endereco);
      // Fora de propósito: a rua, o número e o CEP (a tela mostra a cidade).
      return {
        nome: curto(c.nome), apelido: curto(c.apelido, 80), documento: documentoMascarado(textoOuNada(c.cpf) ?? textoOuNada(c.cnpj)),
        nascimento: diaOuNada(c.nascimento), email: curto(c.email, 120), telefone: digitosOuNada(c.telefone), cidade: curto(e?.municipio, 80),
        uf: curto(e?.uf, 2), cliente_desde: diaOuNada(c.data_cadastro),
      };
    }
    case "linhas_do_cliente": {
      if (!Array.isArray(corpo.linhas)) return null;
      return { linhas: corpo.linhas.filter(ehObjeto).slice(0, 30).map((l) => ({
        linha: digitosOuNada(l.linha), iccid: digitosOuNada(l.iccid), status: curto(l.status, 40),
      })) };
    }
  }
}

/** A resposta de uma parte de relatório, com as mesmas regras de lerRespostaDaConsulta. */
export function lerParteDoRelatorio(parte: ParteDoRelatorio, statusHttp: number, corpo: unknown): RespostaDaConsulta {
  if (statusHttp >= 500 || statusHttp === 0) return { situacao: "falhou", mensagem: "A Nogle não respondeu agora: tente de novo em instantes." };
  if (statusHttp === 401 || statusHttp === 403) return { situacao: "falhou", mensagem: `A Nogle recusou o acesso (HTTP ${statusHttp}).` };
  const n = normalizarResposta(statusHttp, corpo);
  if (!n.ok) return { situacao: "nao_encontrada", mensagem: n.mensagem.slice(0, 200) || `A Nogle não achou (HTTP ${statusHttp}).` };
  const o = objeto(corpo);
  const resposta = o ? camposDaParte(parte, o) : null;
  return resposta ? { situacao: "respondida", mensagem: n.mensagem.slice(0, 200), resposta } : { situacao: "falhou", mensagem: "A resposta da Nogle veio fora da forma documentada." };
}

// -----------------------------------------------------------------------------
// AUD-f (auditoria de e7f55b2) — o cadastro do cliente na Nogle, para PREENCHER um formulário (a ativação, a atualização do
// cadastro, a compra de chip com entrega) ou avisar que ele já existe (o cadastro novo). Só a GET /cliente/buscar (sem o
// histórico nem as linhas do cliente), só os campos que os formulários usam e só se a Nogle devolveu o cadastro do MESMO
// documento pedido. Nada é deduzido: a data que não é uma data, o telefone sem DDD, o CEP sem 8 dígitos, o e-mail fora da
// forma e o texto comprido demais ficam de fora (sem cortar); a cidade da Nogle vem só como referência (a resposta não traz o
// código da cidade da lista oficial), e o nascimento só para o CPF.
// -----------------------------------------------------------------------------

export const CAMPOS_DO_CADASTRO = ["nome", "nascimento", "email", "telefone", "cep", "rua", "numero", "complemento", "bairro"] as const;
export type CampoDoCadastro = (typeof CAMPOS_DO_CADASTRO)[number];
export type CadastroParaPreencher = Partial<Record<CampoDoCadastro, string>> & { cidade_na_nogle?: string; uf_na_nogle?: string };

/** A data de nascimento como veio, só se for uma data de verdade (de 1900 até hoje). */
function nascimentoDeVerdade(v: unknown, hoje: Date): string | undefined {
  const d = diaOuNada(v);
  const m = d ? /^(\d{4})-(\d{2})-(\d{2})$/.exec(d) : null;
  if (!m) return undefined;
  const [ano, mes, dia] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const data = new Date(Date.UTC(ano, mes - 1, dia));
  return ano >= 1900 && data.getUTCMonth() === mes - 1 && data.getUTCDate() === dia && data.getTime() <= hoje.getTime() ? d ?? undefined : undefined;
}
const textoQueCabe = (v: unknown, maximo: number) => { const t = textoOuNada(v); return t && t.length <= maximo && !/[\u0000-\u001f\u007f]/.test(t) ? t : undefined; };

/** A resposta da /cliente/buscar para preencher (as mesmas regras de falha das consultas; o documento tem de ser o pedido). */
export function lerCadastroParaPreencher(documento: string, statusHttp: number, corpo: unknown, hoje: Date): RespostaDaConsulta {
  // J10 (27/12): o 429 é limite da Nogle, não ausência; antes caía em nao_encontrada e parecia liberar o cadastro.
  if (statusHttp === 429) return { situacao: "falhou", mensagem: "A Nogle limitou as consultas. Aguarde um pouco e tente de novo." };
  if (statusHttp >= 500 || statusHttp === 0) return { situacao: "falhou", mensagem: "A Nogle não respondeu agora: tente de novo em instantes." };
  if (statusHttp === 401 || statusHttp === 403) return { situacao: "falhou", mensagem: `A Nogle recusou o acesso (HTTP ${statusHttp}).` };
  const n = normalizarResposta(statusHttp, corpo);
  if (!n.ok) return { situacao: "nao_encontrada", mensagem: n.mensagem.slice(0, 200) || "A Nogle não tem cadastro com este documento." };
  const c = objeto(objeto(corpo)?.cliente);
  if (!c) return { situacao: "falhou", mensagem: "A resposta da Nogle veio fora da forma documentada." };
  const doDocumento = documento.length === 11 ? digitosOuNada(c.cpf) : digitosOuNada(c.cnpj);
  if (doDocumento !== documento) return { situacao: "falhou", mensagem: "A Nogle devolveu o cadastro de outro documento: nada foi preenchido." };
  const e = objeto(c.endereco);
  const email = textoQueCabe(c.email, 120);
  const telefone = digitosOuNada(c.telefone);
  const cep = digitosOuNada(e?.cep);
  const uf = textoOuNada(e?.uf)?.toUpperCase();
  const campos = limpar({
    nome: textoQueCabe(c.nome, 120),
    nascimento: documento.length === 11 ? nascimentoDeVerdade(c.nascimento, hoje) : undefined,
    email: email && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ? email : undefined,
    telefone: telefone && /^[1-9]{2}(9\d{8}|[2-8]\d{7})$/.test(telefone) ? telefone : undefined,
    cep: cep && /^\d{8}$/.test(cep) ? cep : undefined,
    rua: textoQueCabe(e?.rua, 120), numero: textoQueCabe(e?.numero, 20), complemento: textoQueCabe(e?.complemento, 120), bairro: textoQueCabe(e?.bairro, 120),
    cidade_na_nogle: textoQueCabe(e?.municipio, 80), uf_na_nogle: uf && /^[A-Z]{2}$/.test(uf) ? uf : undefined,
  }) as CadastroParaPreencher;
  return { situacao: "respondida", mensagem: "", resposta: campos };
}

/** A marca da resposta que veio da conferência do CPF (não do cadastro), para a tela dizer de onde vieram os dados. */
export const ORIGEM_CONFERENCIA_DO_CPF = "conferencia_do_cpf";

/**
 * T3d (ORA-CONNECT-007, 15/12; o pedido do dono: nome e nascimento mesmo sem cadastro): quando a /cliente/buscar não acha o
 * cadastro de um CPF, o worker confere o CPF (POST /validar/cpf, como a coleção oficial: {valido, data: {cpf, titular,
 * nascimento, idade}}) e esta leitura tira dela SÓ o nome (o titular) e o nascimento, e só se a Nogle conferiu o MESMO CPF
 * pedido. A idade e o resto ficam de fora. A resposta leva a origem (a tela diz que veio da conferência do CPF). As mesmas
 * regras de falha das consultas; o CPF que a Nogle não valida, ou sem nada que sirva, vira "não encontrada".
 */
export function lerConferenciaDoCpfParaPreencher(cpf: string, statusHttp: number, corpo: unknown, hoje: Date): RespostaDaConsulta {
  // J10 (27/12): idem na conferência do CPF.
  if (statusHttp === 429) return { situacao: "falhou", mensagem: "A Nogle limitou as consultas. Aguarde um pouco e tente de novo." };
  if (statusHttp >= 500 || statusHttp === 0) return { situacao: "falhou", mensagem: "A Nogle não respondeu agora: tente de novo em instantes." };
  if (statusHttp === 401 || statusHttp === 403) return { situacao: "falhou", mensagem: `A Nogle recusou o acesso (HTTP ${statusHttp}).` };
  const n = normalizarResposta(statusHttp, corpo);
  const o = objeto(corpo);
  if (!n.ok || o?.valido !== true) return { situacao: "nao_encontrada", mensagem: n.mensagem.slice(0, 200) || "A Nogle não tem cadastro com este documento." };
  const d = objeto(o.data);
  if (!d) return { situacao: "falhou", mensagem: "A resposta da Nogle veio fora da forma documentada." };
  if (digitosOuNada(d.cpf) !== cpf) return { situacao: "falhou", mensagem: "A Nogle conferiu outro CPF: nada foi preenchido." };
  const campos = limpar({ nome: textoQueCabe(d.titular, 120), nascimento: nascimentoDeVerdade(d.nascimento, hoje) });
  if (Object.keys(campos).length === 0) return { situacao: "nao_encontrada", mensagem: "A Nogle não tem cadastro com este documento." };
  return { situacao: "respondida", mensagem: "", resposta: { ...campos, origem: ORIGEM_CONFERENCIA_DO_CPF } };
}

// -----------------------------------------------------------------------------
// CONNECT-j — as funções que mudam algo na Nogle (a D-061: o dono e os gerentes). O banco confere e guarda o pedido; o worker
// monta o pedido como a coleção oficial manda, envia UMA vez e lê a resposta.
// -----------------------------------------------------------------------------

export const TIPOS_DE_ACAO = [
  "linha_bloquear", "linha_desbloquear", "recarga_automatica_bloquear", "recarga_automatica_desbloquear", "linha_apelido",
  "portabilidade_reenviar_sms", "recarga_programar", "compra_chip", "cliente_cadastrar", "cliente_atualizar", "pdv_cadastrar",
  "pdv_atualizar", "pdv_inativar", "pdv_usuario",
] as const;
export type TipoDeAcao = (typeof TIPOS_DE_ACAO)[number];
export const ehTipoDeAcao = (v: unknown): v is TipoDeAcao => typeof v === "string" && (TIPOS_DE_ACAO as readonly string[]).includes(v);

export const NOMES_DAS_ACOES: Record<TipoDeAcao, string> = {
  linha_bloquear: "Bloquear a linha",
  linha_desbloquear: "Desbloquear a linha",
  recarga_automatica_bloquear: "Bloquear a recarga automática",
  recarga_automatica_desbloquear: "Desbloquear a recarga automática",
  linha_apelido: "Mudar o apelido da linha",
  portabilidade_reenviar_sms: "Reenviar o SMS da portabilidade",
  recarga_programar: "Programar recarga pelo saldo",
  compra_chip: "Comprar chip com entrega",
  cliente_cadastrar: "Cadastrar o cliente na Nogle",
  cliente_atualizar: "Atualizar o cliente na Nogle",
  pdv_cadastrar: "Criar um PDV na Nogle",
  pdv_atualizar: "Atualizar um PDV",
  pdv_inativar: "Inativar um PDV (e os usuários dele)",
  pdv_usuario: "Criar um usuário no PDV",
};

/** A ação como o worker recebe do banco (connect_worker_acoes_a_enviar). */
export type AcaoParaEnviar = { acao_id: string; tipo: string; parametros: Record<string, unknown>; dados: Record<string, unknown> | null };

const textoDaAcao = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : undefined);
const inteiroDaAcao = (v: unknown) => (typeof v === "number" && Number.isInteger(v) ? v : typeof v === "string" && /^\d{1,9}$/.test(v) ? Number(v) : undefined);
/** O cliente e o endereço como a Nogle pede (o endereço num objeto, como nos exemplos de cliente e de compra). */
function clienteDaAcao(d: Record<string, unknown>) {
  const e = objeto(d.endereco) ?? {};
  const limpo = (o: Record<string, unknown>) => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined && v !== null && v !== ""));
  return limpo({
    nome: textoDaAcao(d.nome), apelido: textoDaAcao(d.apelido), cpf: textoDaAcao(d.cpf), cnpj: textoDaAcao(d.cnpj), email: textoDaAcao(d.email),
    telefone: textoDaAcao(d.telefone), data_nascimento: textoDaAcao(d.data_nascimento),
    endereco: limpo({ rua: textoDaAcao(e.rua), numero: textoDaAcao(e.numero), complemento: textoDaAcao(e.complemento), bairro: textoDaAcao(e.bairro),
      cep: textoDaAcao(e.cep), id_cidade: inteiroDaAcao(e.id_cidade) }),
  });
}

/**
 * O pedido de cada ação, como a coleção oficial manda. Null quando falta o que a rota pede (o banco já recusa antes). Onde a
 * documentação diverge, a escolha está escrita: no reenvio do SMS, vão os nomes da tabela e os do exemplo; no PDV novo, o
 * endereço e o usuário vão em listas (o exemplo oficial).
 */
export function pedidoDaAcao(a: AcaoParaEnviar): PedidoNogle | null {
  const p = a.parametros;
  const d = a.dados ?? {};
  const linha = textoDaAcao(p.linha);
  const pdv = inteiroDaAcao(p.pdv);
  switch (a.tipo) {
    case "linha_bloquear":
      return linha && textoDaAcao(p.motivo_bloqueio)
        ? { metodo: "POST", caminho: "/atendimento/bloqueio", corpo: { numero: linha, motivo: p.motivo_bloqueio, observacoes: `Pedido no sistema ${SISTEMA_ORIGEM}` } } : null;
    case "linha_desbloquear":
      return linha ? { metodo: "POST", caminho: "/atendimento/desbloqueio", corpo: { numero: linha } } : null;
    case "recarga_automatica_bloquear": case "recarga_automatica_desbloquear":
      return linha ? { metodo: "POST", caminho: "/recarga/alterarStatusRecargaAutomatica", corpo: {
        linha, operacao: a.tipo === "recarga_automatica_bloquear" ? "bloqueio" : "desbloqueio", origem: SISTEMA_ORIGEM, motivo: "Pedido no sistema Ora 5G" } } : null;
    case "linha_apelido":
      return linha && textoDaAcao(p.apelido) ? { metodo: "POST", caminho: "/linhas/atualizar", corpo: { linha, linha_apelido: textoDaAcao(p.apelido) } } : null;
    case "portabilidade_reenviar_sms": {
      const doadora = textoDaAcao(p.linha_doadora);
      return linha && doadora ? { metodo: "POST", caminho: "/portabilidade/reenviarsms",
        corpo: { linha, linha_doadora: doadora, numero_contel: linha, doador_numero: doadora } } : null;
    }
    case "recarga_programar": {
      const plano = inteiroDaAcao(p.plano);
      const quantidade = inteiroDaAcao(p.quantidade);
      return linha && plano ? { metodo: "POST", caminho: "/recarga/saldo/adicionar",
        corpo: { linha, plano, ...(quantidade ? { quantidade_recargas: quantidade } : {}) } } : null;
    }
    case "compra_chip": {
      const plano = inteiroDaAcao(p.plano);
      const metodo = textoDaAcao(p.metodo);
      if (!plano || !metodo || !a.dados) return null;
      // A compra não tem apelido na documentação.
      const cliente = Object.fromEntries(Object.entries(clienteDaAcao(d)).filter(([campo]) => campo !== "apelido"));
      return { metodo: "POST", caminho: "/compra/solicitar", corpo: {
        metodo_pagamento: metodo, id_plano: plano, quantidade: inteiroDaAcao(p.quantidade) ?? 1, ...cliente, sistema_origem: SISTEMA_ORIGEM } };
    }
    case "cliente_cadastrar":
      return a.dados ? { metodo: "POST", caminho: "/cliente/criar", corpo: clienteDaAcao(d) } : null;
    case "cliente_atualizar":
      return a.dados ? { metodo: "PUT", caminho: "/cliente/atualizar", corpo: clienteDaAcao(d) } : null;
    case "pdv_cadastrar": {
      const nome = textoDaAcao(p.nome);
      if (!nome || !textoDaAcao(p.uf) || !textoDaAcao(p.cidade)) return null;
      const e = objeto(d.endereco) ?? {};
      const u = objeto(d.usuario);
      return { metodo: "POST", caminho: "/pdv/cadastrar", corpo: {
        nome, ...(textoDaAcao(d.razao_social) ? { razao_social: d.razao_social } : {}), ...(textoDaAcao(d.cnpj) ? { cnpj: d.cnpj } : {}),
        ...(textoDaAcao(d.cpf) ? { cpf: d.cpf } : {}), ...(textoDaAcao(d.contato_email) ? { contato_email: d.contato_email } : {}),
        ...(textoDaAcao(d.contato_celular) ? { contato_celular: d.contato_celular } : {}),
        endereco: [{ uf: p.uf, cidade: p.cidade, ...Object.fromEntries(["rua", "numero", "cep", "bairro", "complemento"].flatMap((k) => (textoDaAcao(e[k]) ? [[k, e[k]]] : []))) }],
        ...(u ? { usuario: [{ nome: u.nome, email: u.email, senha: u.senha }] } : {}),
      } };
    }
    case "pdv_atualizar":
      return pdv ? { metodo: "PUT", caminho: "/pdv/atualizar", corpo: { id: pdv, ...Object.fromEntries(Object.entries(d).filter(([k]) => k !== "usuario")) } } : null;
    case "pdv_inativar":
      return pdv ? { metodo: "DELETE", caminho: "/pdv/inativar", corpo: { id: pdv } } : null;
    case "pdv_usuario":
      return pdv && textoDaAcao(d.email) && textoDaAcao(d.senha)
        ? { metodo: "POST", caminho: "/pdv/usuario", corpo: { id: pdv, nome: d.nome, email: d.email, senha: d.senha } } : null;
    default:
      return null;
  }
}

export type ResultadoDaAcao = { envio: "feita" | "recusada" | "desconhecida"; mensagem: string; resultado?: Record<string, unknown> };

/**
 * A resposta de uma ação. 2xx com o sucesso de cada rota (retorno/status true, o id criado ou a mensagem de sucesso): feita,
 * com o que a tela mostra (o pedido e o link da compra, a próxima recarga, o PDV ou o usuário criado). 2xx com
 * retorno/status false, ou 4xx: recusada (nada foi feito), com a mensagem da Nogle. 5xx, ou um 2xx sem o sucesso esperado:
 * resultado desconhecido (confere-se no painel da Nogle; nunca se reenvia).
 */
export function lerRespostaDaAcao(tipo: string, statusHttp: number, corpo: unknown): ResultadoDaAcao {
  const o = objeto(corpo);
  const n = normalizarResposta(statusHttp, corpo);
  const mensagem = (n.mensagem || textoOuNada(o?.message) || "").slice(0, 200);
  if (statusHttp >= 500 || statusHttp === 0) return { envio: "desconhecida", mensagem: mensagem || "A Nogle não respondeu com clareza: confira no painel da Nogle antes de pedir de novo." };
  if (statusHttp >= 400) return { envio: "recusada", mensagem: mensagem || `A Nogle recusou (HTTP ${statusHttp}).` };
  const recusou = o?.retorno === false || o?.status === false;
  if (recusou) return { envio: "recusada", mensagem: mensagem || "A Nogle recusou o pedido." };
  const sucesso = (texto: unknown) => typeof texto === "string" && /sucesso/i.test(texto);
  switch (tipo) {
    case "linha_bloquear": case "linha_desbloquear":
      return o?.status === true ? { envio: "feita", mensagem, resultado: { quando: momentoOuNada(o.data) } } : desconhecida(mensagem);
    case "recarga_automatica_bloquear": case "recarga_automatica_desbloquear": case "portabilidade_reenviar_sms":
      return o?.retorno === true ? { envio: "feita", mensagem } : desconhecida(mensagem);
    case "linha_apelido":
      return sucesso(o?.mensagem) ? { envio: "feita", mensagem } : desconhecida(mensagem);
    case "recarga_programar":
      return o?.retorno === true ? { envio: "feita", mensagem, resultado: { proxima_recarga: diaOuNada(o.proxima_recarga) } } : desconhecida(mensagem);
    case "compra_chip": {
      const pedido = inteiroOuNada(o?.id);
      // O exemplo oficial do plano que não existe vem com "retorno": true e a mensagem, sem o id: nada foi comprado.
      if (pedido === null) return o?.retorno === true && mensagem ? { envio: "recusada", mensagem } : desconhecida(mensagem);
      return { envio: "feita", mensagem, resultado: { pedido, link_pagamento: textoOuNada(o?.link_pagamento) ?? null } };
    }
    case "cliente_cadastrar": case "cliente_atualizar": {
      const cliente = objeto(o?.cliente);
      return o?.retorno === true && cliente ? { envio: "feita", mensagem, resultado: { cliente: inteiroOuNada(cliente.id) } } : desconhecida(mensagem);
    }
    case "pdv_cadastrar": {
      const novo = inteiroOuNada(o?.pdv);
      return novo !== null ? { envio: "feita", mensagem, resultado: { pdv: novo } } : desconhecida(mensagem);
    }
    case "pdv_usuario": {
      const usuario = inteiroOuNada(o?.usuario);
      return usuario !== null || sucesso(o?.message) ? { envio: "feita", mensagem, resultado: { usuario } } : desconhecida(mensagem);
    }
    case "pdv_inativar":
      return sucesso(o?.message) ? { envio: "feita", mensagem } : desconhecida(mensagem);
    case "pdv_atualizar":
      return sucesso(o?.message) ? { envio: "feita", mensagem, resultado: { campos: Object.keys(objeto(o?.dados_atualizados) ?? {}).slice(0, 20) } } : desconhecida(mensagem);
    default:
      return desconhecida(mensagem);
  }
}
const desconhecida = (mensagem: string): ResultadoDaAcao =>
  ({ envio: "desconhecida", mensagem: mensagem || "A Nogle respondeu sem o sucesso esperado: confira no painel da Nogle antes de pedir de novo." });
