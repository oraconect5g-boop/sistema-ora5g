// As regras da caixa de entrada do WhatsApp (lote WHATS-b, 03/12/2026; ORA-WHATS-001 a 006) que a tela usa: os filtros,
// os nomes, os erros do banco em português e a leitura dos formulários. Quem decide é o banco (a loja do turno, a janela
// de 24 horas, o consentimento, os limites e a história); aqui só se traduz e se confere o formato antes de mandar.

import { AVISO_FUNIL_PAUSADO } from "../crm/regras";

export const FILTROS = {
  padrao: "Para atender", minhas: "Minhas", sem_dono: "Sem dono", loja: "Da loja", sem_loja: "Sem loja", encerradas: "Encerradas",
} as const;
export type Filtro = keyof typeof FILTROS;
export const ehFiltro = (v: unknown): v is Filtro => typeof v === "string" && Object.hasOwn(FILTROS, v);

export const FINALIDADES_DOS_MODELOS = { pedido: "Aviso do pedido", nota: "Nota fiscal", pos_venda: "Pós-venda" } as const;
export type FinalidadeDoModelo = keyof typeof FINALIDADES_DOS_MODELOS;
export const ehFinalidadeDoModelo = (v: unknown): v is FinalidadeDoModelo => typeof v === "string" && Object.hasOwn(FINALIDADES_DOS_MODELOS, v);

export const CORES = { cinza: "neutro", azul: "info", verde: "sucesso", amarelo: "aviso", vermelho: "perigo", roxo: "info" } as const;
export type Cor = keyof typeof CORES;
export const ehCor = (v: unknown): v is Cor => typeof v === "string" && Object.hasOwn(CORES, v);

export const SITUACOES_DA_MENSAGEM: Record<string, string> = {
  recebida: "recebida", na_fila: "na fila", enviando: "enviando", aceita: "enviada", entregue: "entregue", lida: "lida", falhou: "não saiu",
  desconhecida: "conferir: pode ter saído",
};
export const TIPOS_DA_MENSAGEM: Record<string, string> = {
  imagem: "Foto", audio: "Áudio", video: "Vídeo", documento: "Documento", figurinha: "Figurinha", localizacao: "Localização", contato: "Contato",
  reacao: "Reação", botao: "Botão", interativo: "Opção escolhida", pedido: "Pedido", outro: "Mensagem que o sistema não mostra", modelo: "Modelo",
};
export const EVENTOS_DA_CONVERSA: Record<string, string> = {
  aberta: "Conversa aberta", assumida: "Assumida", atribuida: "Passada para outra pessoa", devolvida: "Devolvida à fila", transferida: "Transferida de loja",
  encerrada: "Encerrada", etiqueta_posta: "Etiqueta posta", etiqueta_tirada: "Etiqueta tirada", repasse_humano: "Pediu uma pessoa", cliente_ligado: "Cadastro ligado",
};

export const ERROS_DO_ATENDIMENTO = {
  funil_pausado: AVISO_FUNIL_PAUSADO,
  permissao: "Seu papel não pode fazer isso nesta conversa ou nesta loja.",
  nao_encontrada: "Conversa, modelo ou cliente não encontrado (ou de outra loja).",
  janela: "A janela de 24 horas está fechada: o cliente não escreveu nas últimas 24 horas. Use um modelo aprovado.",
  consentimento: "Sem o consentimento do cliente para esta mensagem pelo WhatsApp, ou o número não é o do cadastro. Registre na ficha do cliente.",
  limite: "Limite de modelos atingido (por cliente em 24 horas ou por pessoa por hora): um cliente de cada vez, nunca em massa.",
  modelo: "O WhatsApp não está ligado ou o modelo não serve (só os de utilidade aprovados na Meta, com a finalidade escolhida pelo Dono).",
  encerrada: "A conversa está encerrada.",
  loja: "Escolha a loja da conversa antes (a gerência da rede escolhe a loja das que chegaram sem loja).",
  loja_ativa: "Escolha uma loja ativa da rede.",
  outro_cliente: "Este WhatsApp já está ligado a outro cliente: confira os cadastros.",
  conversa_aberta: "O cliente já está numa conversa aberta com outra pessoa ou outra loja.",
  cliente_inativo: "Cliente inativo não recebe mensagens.",
  sem_whatsapp: "O cliente não tem WhatsApp no cadastro: complete o cadastro.",
  modelo_finalidade: "Este modelo não serve para a finalidade (só utilidade; a nota leva o PDF no cabeçalho; o pedido e o pós-venda, sem mídia e até 5 campos).",
  resposta: "Escreva a resposta (até 4.096 letras).",
  campos: "Preencha todos os campos do modelo (de 1 a 200 letras cada).",
  motivo: "Informe o motivo (de 3 a 200 letras).",
  atendente: "Escolha quem vai atender.",
  cliente: "Escolha o cliente pela busca.",
  ajustes: "Ajuste fora do permitido.",
  numero: "O número informado não é o da chave da Meta registrada pelo worker.",
  etiqueta: "Nome ou cor da etiqueta inválidos (ou já existe uma com esse nome).",
  resposta_rapida: "Atalho (2 a 20 letras minúsculas, números, - ou _) ou texto da resposta inválidos (ou o atalho já existe).",
  chave: "Este formulário já foi enviado com outros dados. Abra de novo e tente outra vez.",
  desligada: "A caixa de entrada ainda não está instalada neste servidor (falta a atualização do banco do WhatsApp).",
  dados: "Dados inválidos. Confira e tente de novo.",
  falha: "Não foi possível concluir agora. Tente de novo em instantes.",
} as const;
export type ErroDoAtendimento = keyof typeof ERROS_DO_ATENDIMENTO;

/** O erro do banco no catálogo da tela (o código primeiro; a mensagem só desempata o 22023). */
export function erroDoAtendimento(erro: { code?: string; message?: string } | null | undefined): ErroDoAtendimento {
  const codigo = erro?.code ?? "";
  const m = (erro?.message ?? "").toLowerCase();
  const porCodigo: Record<string, ErroDoAtendimento> = {
    "42501": "permissao", P0002: "nao_encontrada", OR071: "janela", OR072: "consentimento", OR073: "limite", OR074: "modelo", OR004: "chave", PGRST202: "desligada",
  };
  if (porCodigo[codigo]) return porCodigo[codigo];
  if (codigo !== "22023") return "falha";
  const regras: [string, ErroDoAtendimento][] = [
    ["encerrada", "encerrada"], ["escolha a loja", "loja"], ["loja ativa", "loja_ativa"], ["escreva a resposta", "resposta"],
    ["cabeçalho", "modelo_finalidade"], ["modelo de utilidade", "modelo_finalidade"], ["finalidade", "modelo_finalidade"], ["campo", "campos"],
    ["motivo", "motivo"], ["etiqueta", "etiqueta"], ["nome de 2 a 30", "etiqueta"], ["atalho", "resposta_rapida"], ["resposta rápida", "resposta_rapida"],
    ["outro cliente", "outro_cliente"], ["conversa aberta", "conversa_aberta"], ["inativo", "cliente_inativo"], ["não tem whatsapp", "sem_whatsapp"],
    ["número", "numero"], ["atende", "atendente"], ["ajuste", "ajustes"], ["palavras", "ajustes"],
  ];
  return regras.find(([t]) => m.includes(t))?.[1] ?? "dados";
}

const texto = (v: unknown) => (typeof v === "string" ? v.trim().replace(/[ \t]+/g, " ") : "");

/** Os campos do modelo, na ordem (campo_0, campo_1...), de 1 a 200 letras; senão, nulo. */
export function camposDoModelo(dados: { get: (nome: string) => unknown }, quantos: number): string[] | null {
  if (!Number.isInteger(quantos) || quantos < 0 || quantos > 20) return null;
  const valores = Array.from({ length: quantos }, (_, i) => texto(dados.get(`campo_${i}`)).replace(/\s+/g, " "));
  return valores.every((v) => v.length >= 1 && v.length <= 200) ? valores : null;
}

/** A resposta: o texto escrito ou, sem ele, a resposta rápida escolhida; de 1 a 4.096 letras (as quebras de linha ficam). */
export function textoDaResposta(dados: { get: (nome: string) => unknown }): string | null {
  const escrito = typeof dados.get("texto") === "string" ? (dados.get("texto") as string).replace(/\r\n/g, "\n").trim() : "";
  const rapida = typeof dados.get("rapida") === "string" ? (dados.get("rapida") as string).trim() : "";
  const valor = escrito || rapida;
  return valor.length >= 1 && valor.length <= 4096 ? valor : null;
}

/** "há 5 min", "há 2 h", "há 3 dias" a partir de um instante (para o SLA e a última mensagem). */
export function haQuanto(iso: string | null, agora: number): string {
  if (!iso) return "";
  const minutos = Math.max(0, Math.floor((agora - Date.parse(iso)) / 60_000));
  if (minutos < 1) return "agora";
  if (minutos < 60) return `há ${minutos} min`;
  if (minutos < 48 * 60) return `há ${Math.floor(minutos / 60)} h`;
  return `há ${Math.floor(minutos / (24 * 60))} dias`;
}

/** O nome da campanha para a oportunidade (ORA-WHATS-003): utm_campaign, o título do anúncio ou o id dele. */
export function campanhaDoAnuncio(campanha: unknown): string | null {
  if (!campanha || typeof campanha !== "object") return null;
  const c = campanha as Record<string, unknown>;
  const valor = [c.utm_campaign, c.headline, c.source_id].find((v) => typeof v === "string" && v.trim().length >= 2) as string | undefined;
  return valor ? valor.trim().replace(/\s+/g, " ").slice(0, 120).trim() : null;
}

/** Os ajustes do formulário do Dono no formato de public.atendimento_ajustar; só as chaves preenchidas. */
export function ajustesDoFormulario(dados: { get: (nome: string) => unknown }): Record<string, unknown> | null {
  const saida: Record<string, unknown> = {};
  const inteiro = (nome: string, min: number, max: number) => {
    const v = texto(dados.get(nome));
    if (v === "") return undefined;
    const n = Number(v);
    return Number.isInteger(n) && n >= min && n <= max ? n : null;
  };
  for (const [nome, min, max] of [["sla_minutos", 1, 1440], ["modelos_por_cliente_dia", 1, 5], ["modelos_por_atendente_hora", 1, 60]] as const) {
    const n = inteiro(nome, min, max);
    if (n === null) return null;
    if (n !== undefined) saida[nome] = n;
  }
  const retencao = texto(dados.get("retencao_dias"));
  if (retencao === "nunca") saida.retencao_dias = null;
  else if (retencao !== "") {
    const n = Number(retencao);
    if (!Number.isInteger(n) || n < 90 || n > 3650) return null;
    saida.retencao_dias = n;
  }
  const palavras = texto(dados.get("palavras_humano"));
  if (palavras !== "") {
    const lista = [...new Set(palavras.toLowerCase().split(/[,;\n]+/).map((p) => p.trim()).filter(Boolean))];
    if (lista.length > 10 || lista.some((p) => p.length < 3 || p.length > 20)) return null;
    saida.palavras_humano = lista;
  }
  const loja = texto(dados.get("unidade_padrao"));
  if (loja === "nenhuma") saida.unidade_padrao = null;
  else if (/^[0-9a-f-]{36}$/.test(loja)) saida.unidade_padrao = loja;
  return saida;
}
