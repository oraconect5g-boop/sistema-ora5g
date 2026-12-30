// Ordem de serviço da assistência (lote L12a: ORA-OS-001, ORA-OS-002 e ORA-OS-005 em parte). Regras puras da tela: os
// nomes, a leitura do formulário, as mensagens de erro, a mensagem pronta do WhatsApp e a conferência da foto. A regra
// que vale é a do banco (packages/banco/src/ordem-de-servico.test.ts); aqui só se evita ir até ele com o que já se sabe
// errado.
import { imeiValido, lerReais } from "@ora5g/dominio";

import { ehUuid } from "../acesso/regras";

export const ACESSORIOS = {
  carregador: "Carregador", cabo: "Cabo", fone: "Fone", capa: "Capa", pelicula: "Película", chip: "Chip", cartao_memoria: "Cartão de memória", caixa: "Caixa",
} as const;
export type Acessorio = keyof typeof ACESSORIOS;
const ehAcessorio = (v: unknown): v is Acessorio => typeof v === "string" && Object.hasOwn(ACESSORIOS, v);

export const LOCAIS = {
  loja: "Na loja", a_caminho_do_tecnico: "A caminho do técnico", com_tecnico: "Com o técnico", a_caminho_da_loja: "Voltando para a loja", com_cliente: "Com o cliente",
} as const;
export type Local = keyof typeof LOCAIS;
export const ehLocal = (v: unknown): v is Local => typeof v === "string" && Object.hasOwn(LOCAIS, v);

// L12c: "entregue" é a saída normal do conserto feito, depois da cobrança no PDV; "devolvida" é a saída sem cobrança.
export const SITUACOES = { aberta: "Aberta", devolvida: "Devolvida ao cliente", cancelada: "Cancelada", entregue: "Entregue ao cliente" } as const;
export type SituacaoDaOs = keyof typeof SITUACOES;
export const ehSituacao = (v: unknown): v is SituacaoDaOs => typeof v === "string" && Object.hasOwn(SITUACOES, v);

/** Os passos da custódia: o rótulo do botão e o que acontece. */
export const PASSOS = {
  enviar_ao_tecnico: { rotulo: "Enviar ao técnico", de: "loja" },
  tecnico_recebeu: { rotulo: "O técnico recebeu", de: "a_caminho_do_tecnico" },
  tecnico_devolveu: { rotulo: "O técnico devolveu", de: "com_tecnico" },
  loja_recebeu: { rotulo: "Chegou na loja", de: "a_caminho_da_loja" },
  devolver_ao_cliente: { rotulo: "Devolver ao cliente sem conserto", de: "loja" },
  cancelar: { rotulo: "Cancelar (aberta por engano)", de: "loja" },
} as const satisfies Record<string, { rotulo: string; de: Local }>;
export type Passo = keyof typeof PASSOS;
export const ehPasso = (v: unknown): v is Passo => typeof v === "string" && Object.hasOwn(PASSOS, v);

export const EVENTOS = {
  aberta: "OS aberta na loja", enviada_ao_tecnico: "Saiu da loja para o técnico", recebida_pelo_tecnico: "O técnico recebeu",
  devolvida_pelo_tecnico: "O técnico mandou de volta", recebida_na_loja: "Chegou de volta na loja", devolvida_ao_cliente: "Devolvida ao cliente sem conserto",
  cancelada: "Cancelada", foto: "Foto guardada", aviso_whatsapp: "Minuta de WhatsApp solicitada",
  orcamento: "Orçamento registrado", resposta_do_cliente: "Resposta do cliente ao orçamento", servico_concluido: "Conserto concluído",
  cobrada: "Conserto cobrado no PDV", cobranca_desfeita: "Cobrança desfeita: a venda foi cancelada", entregue_ao_cliente: "Entregue ao cliente",
  peca_usada: "Peça usada do estoque", peca_devolvida: "Peça devolvida ao estoque",
} as const;

/** O andamento do serviço (L12b), à parte da custódia. */
export const SERVICOS = {
  aguardando_orcamento: "Aguardando orçamento", aguardando_cliente: "Aguardando resposta do cliente", aprovado: "Aprovado pelo cliente",
  recusado: "Recusado pelo cliente", concluido: "Conserto pronto",
} as const;
export type ServicoDaOs = keyof typeof SERVICOS;
export const ehServico = (v: unknown): v is ServicoDaOs => typeof v === "string" && Object.hasOwn(SERVICOS, v);
/** ORA-OS-005: só o conserto pronto convida à retirada; o recusado pode receber novo orçamento e não há liberação explícita. */
export const liberadaParaRetirada = (s: unknown) => s === "concluido";
export const SITUACOES_DO_ORCAMENTO = { aguardando_cliente: "Esperando o cliente", aprovado: "Aprovado", recusado: "Recusado", substituido: "Substituído" } as const;
export const CANAIS_DE_RESPOSTA = { loja: "Na loja", whatsapp: "Pelo WhatsApp", telefone: "Por telefone" } as const;
export type CanalDeResposta = keyof typeof CANAIS_DE_RESPOSTA;
export const ehCanal = (v: unknown): v is CanalDeResposta => typeof v === "string" && Object.hasOwn(CANAIS_DE_RESPOSTA, v);

export const ERROS_DA_OS = {
  dados: "Confira os dados digitados.",
  cliente: "Escolha o cliente da ordem de serviço (busque ou cadastre em Clientes).",
  sem_whatsapp: "O cliente não tem WhatsApp no cadastro: complete o cadastro para ele receber o comprovante e os avisos.",
  aparelho: "Informe o aparelho (marca e modelo).",
  imei: "IMEI inválido: confira os 15 números (*#06# no aparelho ou na caixa).",
  identificacao: "Informe o IMEI do aparelho (ou o número de série, se ele não tiver IMEI).",
  serie: "Número de série inválido (de 3 a 40 letras e números).",
  defeito: "Descreva o defeito relatado pelo cliente (de 3 a 500 letras).",
  estado: "Descreva o estado em que o aparelho chegou: tela, tampa, riscos (de 3 a 500 letras).",
  acessorio: "Acessório desconhecido.",
  observacao_acessorios: "Observação dos acessórios: de 2 a 200 letras.",
  prazo: "O prazo combinado vai de hoje a 90 dias.",
  duplicada: "Este aparelho já tem uma OS aberta: continue por ela.",
  assistencia: "Escolha a assistência (o técnico) para onde o aparelho vai.",
  tecnico: "Selecione um técnico disponível na assistência escolhida.",
  atribuicao: "Esta OS já tem outro técnico responsável. Confira a atribuição atual.",
  conferir_orcamento: "Peça à gerência da loja que confira o orçamento anterior antes de continuar.",
  nova_aprovacao: "O cliente precisa aprovar a proposta do técnico atual antes de prosseguir com o conserto.",
  ja_encaminhada: "A OS já foi encaminhada para outro destino. Confira a custódia atual.",
  sem_assistencia: "A rede ainda não tem a assistência cadastrada: cadastre em Lojas da rede, com o tipo assistência.",
  em_nome: "Em nome do técnico, diga como ele confirmou (mensagem, ligação, entrega em mãos).",
  motivo: "Informe o motivo (de 3 a 200 letras); ele fica na OS e na auditoria.",
  fora_de_ordem: "A OS não está no ponto deste passo: a tela foi atualizada.",
  ja_foi: "A OS já foi ao técnico: devolva o aparelho ao cliente em vez de cancelar.",
  encerrada: "A ordem de serviço já foi encerrada.",
  sem_permissao: "Este passo não é do seu papel nesta loja.",
  nao_encontrada: "Ordem de serviço não encontrada (ou não é desta loja).",
  fotos_demais: "Esta OS já tem 8 fotos.",
  foto_nao_confirmada: "Não foi possível confirmar a foto. Atualize a OS e confira as fotos guardadas antes de tentar de novo.",
  foto: "A foto não foi aceita: use JPEG, PNG ou WebP de até 5 MB.",
  aviso: "O aviso de chegada é depois que o aparelho volta do técnico para a loja.",
  orcamento_local: "O orçamento e o conserto são registrados com o aparelho com o técnico.",
  diagnostico: "Descreva o diagnóstico (de 3 a 1.000 letras).",
  mao_de_obra: "Valor da mão de obra inválido.",
  peca: "Peça inválida: descrição (2 a 120 letras), quantidade de 1 a 20 e valor de até R$ 50.000,00.",
  pecas_demais: "No máximo 10 peças por orçamento.",
  total: "O total do orçamento vai de R$ 0,01 a R$ 100.000,00.",
  prazo_dias: "Prazo do conserto: de 1 a 60 dias.",
  ja_concluido: "O conserto já foi concluído: o orçamento não muda.",
  sem_aprovacao: "O conserto só é feito depois da aprovação do cliente registrada.",
  orcamento_respondido: "Este orçamento já foi respondido ou substituído por outro: a tela foi atualizada.",
  canal: "Diga por onde o cliente respondeu: na loja, pelo WhatsApp ou por telefone.",
  resposta: "Escolha a resposta do cliente: aprovado ou recusado.",
  aviso_orcamento: "Confira o orçamento vigente antes de preparar a mensagem.",
  aviso_estado: "A situação da OS mudou. Confira a ficha antes de preparar a mensagem.",
  aviso_indisponivel: "Não foi possível conferir os dados da mensagem. Atualize a ficha e confira novamente.",
  ja_cobrada: "Esta OS já foi cobrada numa venda: registre a entrega.",
  cobrar_antes: "Cobre o conserto no PDV antes de registrar a entrega.",
  nao_pronta: "Só o conserto concluído, com o aparelho de volta na loja, é cobrado.",
  sem_orcamento_aprovado: "A OS não tem orçamento aprovado para cobrar.",
  conserto_feito: "O conserto foi feito: cobre no PDV e registre a entrega. Devolver sem cobrar é da gerência, com o motivo.",
  aviso_entrega: "O comprovante da entrega é depois de registrar a entrega.",
  venda: "Não deu para abrir a venda no PDV agora: confira se você está no turno desta loja e tente de novo.",
  peca_sem_saldo: "Sem saldo desta peça no estoque da assistência: dê entrada (ou transfira) antes de usar.",
  peca_nao_encontrada: "Peça não encontrada no catálogo: confira o SKU.",
  peca_tipo: "Só peça controlada por quantidade sai pela OS (aparelho e chip saem pelo IMEI/ICCID; serviço não tem estoque).",
  peca_quantidade: "Quantidade da peça: de 1 a 20.",
  peca_aprovacao: "A peça é usada depois da aprovação do cliente registrada.",
  peca_local: "A peça é registrada com o aparelho com o técnico.",
  falha: "Não deu para gravar agora. Tente de novo em instantes.",
} as const;
export type ErroDaOs = keyof typeof ERROS_DA_OS;

/** Traduz o erro do banco para a mensagem da tela (pelo código e por um trecho da mensagem do banco). */
export function erroDaOs(erro: { code?: string; message?: string } | null | undefined): ErroDaOs {
  const codigo = erro?.code ?? "";
  const m = (erro?.message ?? "").toLowerCase();
  if (codigo === "P0002") return m.includes("cliente") ? "cliente" : m.includes("peça") ? "peca_nao_encontrada" : "nao_encontrada";
  if (codigo === "OR001") return "peca_sem_saldo";
  if (codigo === "42501") return m.includes("cobre no pdv") ? "conserto_feito" : "sem_permissao";
  if (codigo === "OR031") return "duplicada";
  if (codigo === "OR032") return "ja_cobrada";
  if (codigo !== "22023") return "falha";
  const regras: [string, ErroDaOs][] = [
    // L12d: peças da OS (antes das regras do orçamento, que também falam de "peça" e de "aprovação").
    ["só peça controlada por quantidade", "peca_tipo"], ["quantidade da peça", "peca_quantidade"], ["peça é usada depois da aprovação", "peca_aprovacao"],
    ["peça é registrada com o aparelho", "peca_local"], ["como ele passou a peça", "em_nome"], ["a peça volta pelo inventário", "encerrada"],
    // L12c: cobrança e entrega.
    ["cobre o conserto no pdv antes", "cobrar_antes"], ["já foi cobrado", "ja_cobrada"], ["só o conserto concluído", "nao_pronta"],
    ["cobrado com o aparelho de volta", "nao_pronta"], ["orçamento aprovado", "sem_orcamento_aprovado"], ["comprovante da entrega", "aviso_entrega"],
    ["com o aparelho com o técnico", "orcamento_local"], ["diagnóstico", "diagnostico"], ["mão de obra", "mao_de_obra"], ["no máximo 10 peças", "pecas_demais"],
    ["peça", "peca"], ["total do orçamento", "total"], ["prazo do conserto", "prazo_dias"], ["como ele passou o orçamento", "em_nome"],
    ["como ele confirmou o conserto", "em_nome"], ["já foi concluído", "ja_concluido"], ["depois da aprovação", "sem_aprovacao"],
    ["respondido ou substituído", "orcamento_respondido"], ["por onde o cliente respondeu", "canal"], ["aviso do orçamento", "aviso_orcamento"], ["orçamento mudou", "aviso_orcamento"], ["situação da os mudou", "aviso_estado"],
    ["resposta do cliente:", "resposta"],
    ["whatsapp", "sem_whatsapp"], ["escolha o cliente", "cliente"], ["imei inválido", "imei"], ["informe o imei", "identificacao"], ["série", "serie"],
    ["informe o aparelho", "aparelho"], ["defeito", "defeito"], ["estado em que", "estado"], ["acessório", "acessorio"], ["observação dos acessórios", "observacao_acessorios"],
    ["orçamento vigente é de outro responsável", "nova_aprovacao"], ["conferir o orçamento anterior", "conferir_orcamento"], ["encaminhada para outro destino", "ja_encaminhada"], ["outro técnico responsável", "atribuicao"], ["técnico da assistência selecionada", "tecnico"],
    ["prazo", "prazo"], ["ainda não tem a assistência", "sem_assistencia"], ["escolha a assistência", "assistencia"], ["em nome do técnico", "em_nome"],
    ["motivo", "motivo"], ["já foi ao técnico", "ja_foi"], ["já foi encerrada", "encerrada"], ["não está no ponto", "fora_de_ordem"], ["8 fotos", "fotos_demais"],
    ["foto", "foto"], ["aviso de chegada", "aviso"],
  ];
  return regras.find(([trecho]) => m.includes(trecho))?.[1] ?? "dados";
}

// ---------------------------------------------------------------------------------------------
// Formulário da abertura
// ---------------------------------------------------------------------------------------------
type Formulario = { get: (nome: string) => unknown; getAll: (nome: string) => unknown[] };
const textoDo = (v: unknown) => (typeof v === "string" ? v.trim().replace(/\s+/g, " ") : "");
const DIA = /^\d{4}-\d{2}-\d{2}$/;

export type DadosDaOs = {
  cliente: string; aparelho: string; imei: string | null; serie: string | null; defeito: string; estado: string;
  acessorios: Acessorio[]; acessorios_obs: string | null; prazo: string | null;
};

/** Lê o formulário da abertura; o banco confere tudo de novo. */
export function lerAbertura(dados: Formulario, hoje: string): { ok: true; dados: DadosDaOs; chave: string } | { ok: false; erro: ErroDaOs } {
  const cliente = dados.get("cliente");
  if (!ehUuid(cliente)) return { ok: false, erro: "cliente" };
  const chave = dados.get("chave");
  if (!ehUuid(chave)) return { ok: false, erro: "dados" };
  const aparelho = textoDo(dados.get("aparelho"));
  if (aparelho.length < 2 || aparelho.length > 120) return { ok: false, erro: "aparelho" };
  const imei = textoDo(dados.get("imei")).replace(/\D/g, "") || null;
  if (imei !== null && !imeiValido(imei)) return { ok: false, erro: "imei" };
  const serie = textoDo(dados.get("serie")).replace(/\s/g, "").toUpperCase() || null;
  if (serie !== null && !/^[A-Z0-9./-]{3,40}$/.test(serie)) return { ok: false, erro: "serie" };
  if (imei === null && serie === null) return { ok: false, erro: "identificacao" };
  const defeito = textoDo(dados.get("defeito"));
  if (defeito.length < 3 || defeito.length > 500) return { ok: false, erro: "defeito" };
  const estado = textoDo(dados.get("estado"));
  if (estado.length < 3 || estado.length > 500) return { ok: false, erro: "estado" };
  const marcados = dados.getAll("acessorios");
  if (!marcados.every(ehAcessorio)) return { ok: false, erro: "acessorio" };
  const acessorios = [...new Set(marcados as Acessorio[])];
  const acessoriosObs = textoDo(dados.get("acessorios_obs")) || null;
  if (acessoriosObs !== null && (acessoriosObs.length < 2 || acessoriosObs.length > 200)) return { ok: false, erro: "observacao_acessorios" };
  const prazo = textoDo(dados.get("prazo")) || null;
  if (prazo !== null && (!DIA.test(prazo) || prazo < hoje || prazo > somarDias(hoje, 90))) return { ok: false, erro: "prazo" };
  return { ok: true, chave, dados: { cliente, aparelho, imei, serie, defeito, estado, acessorios, acessorios_obs: acessoriosObs, prazo } };
}

export const somarDias = (dia: string, n: number) => new Date(new Date(`${dia}T12:00:00Z`).getTime() + n * 86_400_000).toISOString().slice(0, 10);
/** Dias corridos entre dois dias "AAAA-MM-DD". */
export const diasEntre = (de: string, ate: string) => Math.round((new Date(`${ate}T12:00:00Z`).getTime() - new Date(`${de}T12:00:00Z`).getTime()) / 86_400_000);
/** O prazo combinado passou e a OS continua aberta. */
export const atrasada = (o: { prazo: string | null; situacao: string }, hoje: string) => o.situacao === "aberta" && o.prazo !== null && o.prazo < hoje;

/** Só os 4 últimos números do IMEI na lista (o inteiro fica na OS). */
export const finalDoImei = (imei: string | null) => (imei ? `IMEI final ${imei.slice(-4)}` : null);

// ---------------------------------------------------------------------------------------------
// Orçamento (L12b): o formulário do técnico (ou da gerência em nome dele)
// ---------------------------------------------------------------------------------------------
export const LINHAS_DE_PECAS = 3;
export type PecaDoOrcamento = { descricao: string; quantidade: number; valor: number };
export type DadosDoOrcamento = { diagnostico: string; mao_de_obra: number; pecas: PecaDoOrcamento[]; prazo_dias: number | null; observacao: string | null };

function centavos(texto: string): number | null {
  if (texto === "") return 0;
  try {
    const v = lerReais(texto);
    return Number.isSafeInteger(v) && v >= 0 ? v : null;
  } catch {
    return null;
  }
}

/** Lê o formulário do orçamento (valores em reais, com vírgula); só as linhas de peça preenchidas contam. */
export function lerOrcamento(dados: Formulario): { ok: true; dados: DadosDoOrcamento; chave: string } | { ok: false; erro: ErroDaOs } {
  const chave = dados.get("chave");
  if (!ehUuid(chave)) return { ok: false, erro: "dados" };
  const diagnostico = textoDo(dados.get("diagnostico"));
  if (diagnostico.length < 3 || diagnostico.length > 1000) return { ok: false, erro: "diagnostico" };
  const mao = centavos(textoDo(dados.get("mao_de_obra")));
  if (mao === null || mao > 10_000_000) return { ok: false, erro: "mao_de_obra" };
  const pecas: PecaDoOrcamento[] = [];
  for (let i = 1; i <= LINHAS_DE_PECAS; i++) {
    const descricao = textoDo(dados.get(`peca_descricao_${i}`));
    const quantidadeTexto = textoDo(dados.get(`peca_quantidade_${i}`));
    const valorTexto = textoDo(dados.get(`peca_valor_${i}`));
    if (!descricao && !valorTexto) continue;
    const quantidade = Number(quantidadeTexto || "1");
    const valor = centavos(valorTexto);
    if (descricao.length < 2 || descricao.length > 120 || !Number.isInteger(quantidade) || quantidade < 1 || quantidade > 20 || valor === null || valor > 5_000_000) {
      return { ok: false, erro: "peca" };
    }
    pecas.push({ descricao, quantidade, valor });
  }
  const total = mao + pecas.reduce((s, p) => s + p.quantidade * p.valor, 0);
  if (total <= 0 || total > 20_000_000) return { ok: false, erro: "total" };
  const prazoTexto = textoDo(dados.get("prazo_dias"));
  const prazo = prazoTexto === "" ? null : Number(prazoTexto);
  if (prazo !== null && (!Number.isInteger(prazo) || prazo < 1 || prazo > 60)) return { ok: false, erro: "prazo_dias" };
  const observacao = textoDo(dados.get("observacao")) || null;
  if (observacao !== null && (observacao.length < 2 || observacao.length > 300)) return { ok: false, erro: "dados" };
  return { ok: true, chave, dados: { diagnostico, mao_de_obra: mao, pecas, prazo_dias: prazo, observacao } };
}

// ---------------------------------------------------------------------------------------------
// Aviso pelo WhatsApp: clique para conversar com a mensagem pronta (sem automação não oficial)
// ---------------------------------------------------------------------------------------------
export type AvisoDaOs = "comprovante" | "na_loja" | "orcamento" | "entrega";
/** L12c: a entrega registrada (o dia, em São Paulo) e o número da venda que cobrou o conserto. */
export type FatoCobrancaEntrega = { estado: "cobranca_registrada" | "devolucao_registrada" | "sem_prova"; vendaNumero: number | null };
export type EntregaDoAviso = FatoCobrancaEntrega & { dia: string };
export type OrcamentoDoAviso = { numero: number; diagnostico: string; pecas: readonly PecaDoOrcamento[]; mao_de_obra_centavos: number; total_centavos: number; prazo_dias: number | null };
const reais = (centavos: number) => (centavos / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" }).replace(/\u00a0/g, " ");
export type OsDoAviso = { numero: number; aparelho: string; imei: string | null; numero_serie: string | null; defeito: string; acessorios: readonly string[]; prazo: string | null; cliente_nome: string; servico?: string | null };
const objetoMinuta = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const inteiroMinuta = (v: unknown): v is number => typeof v === "number" && Number.isSafeInteger(v) && v >= 0;
const diaMinuta = (v: unknown): v is string => typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v) && Number.isFinite(Date.parse(v));
const textoMinuta = (v: unknown): v is string => typeof v === "string";
export function lerFatoCobrancaEntrega(v: unknown): FatoCobrancaEntrega | null {
  if (!objetoMinuta(v)) return null;
  if (v.estado === "sem_prova" && v.vendaNumero === null) return { estado: v.estado, vendaNumero: null };
  if ((v.estado === "cobranca_registrada" || v.estado === "devolucao_registrada") && inteiroMinuta(v.vendaNumero) && v.vendaNumero > 0)
    return { estado: v.estado, vendaNumero: v.vendaNumero };
  return null;
}
export type MinutaDaOs = { telefone: string; loja: string; os: OsDoAviso; orcamento?: OrcamentoDoAviso; entrega?: EntregaDoAviso };
/** Sem versão/forma confiável não se monta link. O contrato antigo não é usado como fallback. */
export function lerMinutaDaOs(aviso: AvisoDaOs, v: unknown): MinutaDaOs | null {
  if (!objetoMinuta(v) || !textoMinuta(v.telefone) || !textoMinuta(v.loja) || !v.loja || !objetoMinuta(v.os)) return null;
  const o = v.os;
  if (!inteiroMinuta(o.numero) || o.numero === 0 || !textoMinuta(o.aparelho) || !textoMinuta(o.defeito) || !textoMinuta(o.cliente_nome)
      || (o.imei !== null && !textoMinuta(o.imei)) || (o.numero_serie !== null && !textoMinuta(o.numero_serie))
      || !Array.isArray(o.acessorios) || !o.acessorios.every(textoMinuta) || (o.prazo !== null && !diaMinuta(o.prazo))
      || !ehServico(o.servico)) return null;
  const os: OsDoAviso = { numero: o.numero, aparelho: o.aparelho, defeito: o.defeito, cliente_nome: o.cliente_nome,
    imei: o.imei, numero_serie: o.numero_serie, acessorios: o.acessorios, prazo: o.prazo, servico: o.servico };
  const minuta: MinutaDaOs = { telefone: v.telefone, loja: v.loja, os };
  if (aviso === "orcamento") {
    const x = v.orcamento;
    if (!objetoMinuta(x) || !inteiroMinuta(x.numero) || x.numero === 0 || !textoMinuta(x.diagnostico)
        || !inteiroMinuta(x.mao_de_obra_centavos) || !inteiroMinuta(x.total_centavos) || !Array.isArray(x.pecas)
        || (x.prazo_dias !== null && (!inteiroMinuta(x.prazo_dias) || x.prazo_dias < 1))) return null;
    const pecas: PecaDoOrcamento[] = [];
    for (const p of x.pecas) {
      if (!objetoMinuta(p) || !textoMinuta(p.descricao) || !inteiroMinuta(p.quantidade) || p.quantidade < 1 || !inteiroMinuta(p.valor)) return null;
      pecas.push({ descricao: p.descricao, quantidade: p.quantidade, valor: p.valor });
    }
    if (pecas.reduce((t,p) => t + BigInt(p.quantidade)*BigInt(p.valor), BigInt(x.mao_de_obra_centavos)) !== BigInt(x.total_centavos)) return null;
    minuta.orcamento = { numero: x.numero, diagnostico: x.diagnostico, pecas, mao_de_obra_centavos: x.mao_de_obra_centavos, total_centavos: x.total_centavos, prazo_dias: x.prazo_dias };
  } else if (aviso === "entrega") {
    if (!objetoMinuta(v.entrega) || !diaMinuta(v.entrega.dia)) return null;
    const fato=lerFatoCobrancaEntrega(v.entrega);
    if (!fato) return null;
    minuta.entrega = { ...fato, dia: v.entrega.dia };
  }
  return minuta;
}
const dataBr = (dia: string) => `${dia.slice(8, 10)}/${dia.slice(5, 7)}/${dia.slice(0, 4)}`;
const primeiroNome = (nome: string) => nome.split(" ")[0] ?? nome;

export function mensagemDoAviso(aviso: AvisoDaOs, os: OsDoAviso, loja: string, orcamento?: OrcamentoDoAviso, entrega?: EntregaDoAviso): string {
  const identificacao = os.imei ? `IMEI final ${os.imei.slice(-4)}` : `série ${os.numero_serie ?? ""}`;
  if (aviso === "entrega") {
    return [
      `Olá, ${primeiroNome(os.cliente_nome)}! Seu aparelho ${os.aparelho} (${identificacao}), da ordem de serviço nº ${os.numero}, foi entregue${entrega ? ` em ${dataBr(entrega.dia)}` : ""} na loja ${loja}.`,
      entrega?.estado === "cobranca_registrada" && entrega.vendaNumero ? `Cobrança do conserto registrada na venda nº ${entrega.vendaNumero}.`
        : entrega?.estado === "devolucao_registrada" && entrega.vendaNumero ? `Devolução do conserto da venda nº ${entrega.vendaNumero} registrada. Isso não confirma o estorno financeiro.`
          : null,
      "Guarde esta mensagem como comprovante da entrega. Ora 5G.",
    ].filter(Boolean).join("\n");
  }
  if (aviso === "orcamento" && orcamento) {
    return [
      `Olá, ${primeiroNome(os.cliente_nome)}! O orçamento nº ${orcamento.numero} da ordem de serviço nº ${os.numero} (${os.aparelho}, ${identificacao}) ficou pronto.`,
      `Diagnóstico: ${orcamento.diagnostico}.`,
      ...orcamento.pecas.map((p) => `Peça: ${p.descricao}${p.quantidade > 1 ? ` (${p.quantidade} unidades)` : ""}: ${reais(p.quantidade * p.valor)}.`),
      orcamento.mao_de_obra_centavos > 0 ? `Mão de obra: ${reais(orcamento.mao_de_obra_centavos)}.` : null,
      `Total: ${reais(orcamento.total_centavos)}${orcamento.prazo_dias ? `, pronto em até ${orcamento.prazo_dias} ${orcamento.prazo_dias === 1 ? "dia" : "dias"} depois da aprovação` : ""}.`,
      `Responda APROVO ${orcamento.numero} para consertar ou NÃO ${orcamento.numero} para receber o aparelho de volta sem conserto. A resposta vale só para o orçamento nº ${orcamento.numero}. Loja ${loja}, Ora 5G.`,
    ].filter(Boolean).join("\n");
  }
  if (aviso === "na_loja") {
    if (!liberadaParaRetirada(os.servico)) return `Olá, ${primeiroNome(os.cliente_nome)}! Seu aparelho ${os.aparelho} (${identificacao}), da ordem de serviço nº ${os.numero}, está na loja ${loja}. Ora 5G.`;
    return `Olá, ${primeiroNome(os.cliente_nome)}! Seu aparelho ${os.aparelho} (${identificacao}), da ordem de serviço nº ${os.numero}, voltou da assistência e está na loja ${loja}. Traga este número da OS para retirar. Ora 5G.`;
  }
  const acessorios = os.acessorios.filter(ehAcessorio).map((a) => ACESSORIOS[a].toLowerCase());
  return [
    `Olá, ${primeiroNome(os.cliente_nome)}! Recebemos seu aparelho na loja ${loja} para assistência.`,
    `Ordem de serviço nº ${os.numero}: ${os.aparelho} (${identificacao}).`,
    `Defeito relatado: ${os.defeito}.`,
    acessorios.length ? `Acessórios deixados: ${acessorios.join(", ")}.` : "Nenhum acessório deixado.",
    os.prazo ? `Prazo combinado: ${dataBr(os.prazo)}.` : null,
    "Guarde este número: ele é o seu comprovante. Ora 5G.",
  ].filter(Boolean).join("\n");
}

/** Endereço do clique para conversar do WhatsApp (oficial), com o DDI do Brasil. */
export function linkDoWhatsApp(telefone: string, texto: string): string | null {
  const digitos = telefone.replace(/\D/g, "");
  if (!/^\d{10,11}$/.test(digitos)) return null;
  return `https://wa.me/55${digitos}?text=${encodeURIComponent(texto)}`;
}

// ---------------------------------------------------------------------------------------------
// Foto: o servidor confere o conteúdo (assinatura do arquivo) antes de registrar
// ---------------------------------------------------------------------------------------------
export const LIMITE_DA_FOTO = 5 * 1024 * 1024;
export const EXTENSOES = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp" } as const;
export type TipoDaFoto = keyof typeof EXTENSOES;

/** O tipo real da imagem pelos primeiros bytes (JPEG, PNG ou WebP); outro conteúdo é recusado. */
export function tipoDaImagem(bytes: Uint8Array): TipoDaFoto | null {
  if (bytes.length < 12 || bytes.length > LIMITE_DA_FOTO) return null;
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "image/jpeg";
  if ([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a].every((b, i) => bytes[i] === b)) return "image/png";
  const texto = (i: number, n: number) => String.fromCharCode(...bytes.slice(i, i + n));
  if (texto(0, 4) === "RIFF" && texto(8, 4) === "WEBP") return "image/webp";
  return null;
}

/** O caminho da foto no bucket "os" (a mesma forma que o banco confere). */
export function caminhoDaFotoDaOs(organizacao: string, unidade: string, os: string, id: string, tipo: TipoDaFoto): string {
  return `${organizacao}/${unidade}/${os}/${id}.${EXTENSOES[tipo]}`;
}

// ---------------------------------------------------------------------------------------------
// Peças da OS (L12d): o SKU digitado pelo técnico (ou pela gerência em nome dele) e a quantidade
// ---------------------------------------------------------------------------------------------
/** Lê o formulário da peça usada; o banco confere a OS, a peça, o saldo e quem registra. */
export function lerPeca(dados: Formulario): { ok: true; sku: string; quantidade: number; observacao: string | null; chave: string } | { ok: false; erro: ErroDaOs } {
  const chave = dados.get("chave");
  if (!ehUuid(chave)) return { ok: false, erro: "dados" };
  const sku = textoDo(dados.get("sku")).replace(/\s/g, "");
  if (sku.length < 1 || sku.length > 60) return { ok: false, erro: "peca_nao_encontrada" };
  const quantidade = Number(textoDo(dados.get("quantidade")) || "1");
  if (!Number.isInteger(quantidade) || quantidade < 1 || quantidade > 20) return { ok: false, erro: "peca_quantidade" };
  const observacao = textoDo(dados.get("observacao")) || null;
  if (observacao !== null && (observacao.length < 2 || observacao.length > 300)) return { ok: false, erro: "dados" };
  return { ok: true, sku, quantidade, observacao, chave };
}

/** O SKU como padrão exato do ilike (sem diferença de maiúsculas, como o índice do catálogo): % e _ viram literais. */
export const skuExato = (sku: string) => sku.replace(/[\\%_]/g, (c) => `\\${c}`);


export type LadoDaFoto="frente"|"verso"|"outro";
export type FaseDaFoto="entrada"|"retorno";
const EVENTOS_CUSTODIA=new Set(["aberta","enviada_ao_tecnico","recebida_pelo_tecnico","devolvida_pelo_tecnico","recebida_na_loja","devolvida_ao_cliente","cancelada"]);
export function faseDaFoto(eventos:readonly {id:number;tipo:string;local_para:string|null}[],local:string,situacao:string){
  if(local!=="loja"||situacao!=="aberta")return null;
  const ultimo=eventos.filter(e=>EVENTOS_CUSTODIA.has(e.tipo)).sort((a,b)=>b.id-a.id)[0];
  if(!ultimo||!Number.isSafeInteger(ultimo.id)||ultimo.id<1||ultimo.local_para!=="loja")return null;
  if(ultimo.tipo==="aberta")return {evento:ultimo.id,fase:"entrada" as const};
  if(ultimo.tipo==="recebida_na_loja")return {evento:ultimo.id,fase:"retorno" as const};
  return null;
}
export function ladosFaltantes(fotos:readonly {lado?:LadoDaFoto|null;custodia_evento_id?:number|null}[],evento:number){
  return (["frente","verso"] as const).filter(lado=>!fotos.some(f=>f.custodia_evento_id===evento&&f.lado===lado));
}
