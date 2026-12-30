// A central de integrações do Dono (INTEG-CENTRAL, 03/12/2026; ADR-026), com as mesmas regras no site e no worker: a lista
// das integrações (da docs/integracoes/MATRIZ_DAS_APIS.json; o teste confere uma com a outra), o formato do descricao.ts
// de cada integração, a conferência que o worker faz no ambiente dele e a situação que a tela /integracoes mostra. Só
// nomes de variáveis passam por aqui: valores, nunca.

/** O leitor das credenciais: o valor da variável, ou vazio quando não há. Um lugar só por integração recebe o leitor. */
export type Leitor = (nome: string) => string;

/** O formato do descricao.ts de cada integração. */
export type Descricao = { id: string; nome: string; variaveis: readonly string[]; documentacao: string };

/** A integração descrita: a descrição e a regra que diz se ela liga com o que o leitor tem (sem a regra: tudo presente). */
export type IntegracaoDescrita = { descricao: Descricao; estaLigada?: (ler: Leitor) => boolean };

/** Um cartão da central: a descrição, o que pode faltar sem desligar e de onde vêm as chaves. */
export type ItemDaCentral = Descricao & {
  /** Variáveis que podem ficar vazias sem desligar a integração (a chave secundária da Nogle, com a chave do tipo marca). */
  opcionais: readonly string[];
  /** Quem fornece as chaves (o campo quem_fornece da matriz); vazio quando a integração não diz. */
  quemFornece: string;
  /** "matriz": da MATRIZ_DAS_APIS.json; "descricao": do descricao.ts da integração, que substitui o item de mesmo id. */
  origem: "matriz" | "descricao";
};

/** Os nomes que a central aceita: o formato do .env.example, menos a infraestrutura (o banco recusa de novo). */
const NOME = /^[A-Z][A-Z0-9_]{2,62}$/;
const INFRAESTRUTURA = /^(NEXT_PUBLIC_|SUPABASE_|DATABASE_|ORA_|APP_|CRON_|NODE_|VERCEL_|WEB_PUSH_|LOJA_ONLINE_|PG)/;
export const ehNomeDaCentral = (nome: unknown): nome is string => typeof nome === "string" && NOME.test(nome) && !INFRAESTRUTURA.test(nome);

/**
 * As integrações da matriz que recebem chave na central (a ordem é a da matriz). A documentação é o endereço oficial:
 * conferido em 03/12/2026 (Nogle, WhatsApp, Asaas, TikTok Shop e as três da Meta), em 04/12 (a API da Claude, pela skill
 * claude-api) ou o que o repositório já citava e o portal não deixa ler de fora (Mercado Livre e Shopee, de 06/11). O
 * cadastro fiscal reúne configurações técnicas; a confirmação de emissão depende do adaptador e do documento da loja.
 */
export const INTEGRACOES_DA_MATRIZ: readonly ItemDaCentral[] = [
  {
    id: "nogle", nome: "Nogle (Ora Connect)", origem: "matriz",
    variaveis: ["NOGLE_API_BASE_URL", "NOGLE_AUTH_KEY_TYPE", "NOGLE_ACCESS_KEY", "NOGLE_SECONDARY_KEY"], opcionais: ["NOGLE_SECONDARY_KEY"],
    documentacao: "https://docs.nogle.tech/", quemFornece: "A Nogle (chaves, respostas, linha de teste e a fonte das comissões), pelo proprietário",
  },
  {
    id: "fiscal", nome: "Emissor fiscal de mercadorias (Base ERP)", origem: "matriz",
    variaveis: ["FISCAL_PROVIDER", "FISCAL_API_BASE_URL", "FISCAL_API_TOKEN", "FISCAL_ENVIRONMENT"], opcionais: [],
    documentacao: "", quemFornece: "O Dono providencia os acessos. O contador orienta a parametrização técnica.",
  },
  {
    id: "whatsapp", nome: "WhatsApp Business Platform (Cloud API)", origem: "matriz",
    variaveis: ["WHATSAPP_GRAPH_API_VERSION", "WHATSAPP_BUSINESS_ACCOUNT_ID", "WHATSAPP_PHONE_NUMBER_ID", "WHATSAPP_ACCESS_TOKEN", "WHATSAPP_APP_SECRET", "WHATSAPP_WEBHOOK_VERIFY_TOKEN"],
    opcionais: [], documentacao: "https://developers.facebook.com/docs/whatsapp/cloud-api", quemFornece: "O proprietário, no Meta for Developers",
  },
  {
    id: "pagamento_online", nome: "Asaas (Pix, cartão e link de pagamento)", origem: "matriz",
    variaveis: ["ASAAS_API_KEY", "ASAAS_EMAIL_DOS_AVISOS"], opcionais: [],
    documentacao: "https://docs.asaas.com/", quemFornece: "O proprietário",
  },
  {
    id: "picpay_online", nome: "PicPay: Pix online do pedido do site", origem: "matriz",
    variaveis: ["PICPAY_AMBIENTE", "PICPAY_CLIENT_ID", "PICPAY_CLIENT_SECRET", "PICPAY_WEBHOOK_SECRET"], opcionais: [],
    documentacao: "https://developers-business.picpay.com/pix/docs/introduction", quemFornece: "O proprietário, no Painel PicPay Empresas (com o contrato do e-commerce)",
  },
  {
    id: "mercadolivre", nome: "Mercado Livre", origem: "matriz",
    // Lote 3 (MKTPL-b): os caminhos dos avisos são fixos no código; a variável fica na matriz e no .env.example, sem uso.
    variaveis: ["MERCADOLIVRE_APP_ID", "MERCADOLIVRE_CLIENT_SECRET", "MERCADOLIVRE_REDIRECT_URI", "MERCADOLIVRE_WEBHOOK_PATH"], opcionais: ["MERCADOLIVRE_WEBHOOK_PATH"],
    documentacao: "https://developers.mercadolivre.com.br/pt-br/autenticacao-e-autorizacao", quemFornece: "O proprietário, no portal do canal",
  },
  {
    id: "shopee", nome: "Shopee", origem: "matriz",
    variaveis: ["SHOPEE_ENVIRONMENT", "SHOPEE_PARTNER_ID", "SHOPEE_PARTNER_KEY", "SHOPEE_REDIRECT_URI"], opcionais: [],
    documentacao: "https://open.shopee.com/developer-guide", quemFornece: "O proprietário, no portal do canal",
  },
  {
    id: "tiktokshop", nome: "TikTok Shop", origem: "matriz",
    variaveis: ["TIKTOKSHOP_APP_KEY", "TIKTOKSHOP_APP_SECRET", "TIKTOKSHOP_SERVICE_ID", "TIKTOKSHOP_REDIRECT_URI"], opcionais: [],
    documentacao: "https://partner.tiktokshop.com/doc", quemFornece: "O proprietário, no portal do canal",
  },
  {
    id: "meta_ads", nome: "Meta: gasto dos anúncios (Marketing API)", origem: "matriz",
    variaveis: ["META_APP_ID", "META_APP_SECRET", "META_SYSTEM_USER_TOKEN", "META_AD_ACCOUNT_IDS"], opcionais: [],
    documentacao: "https://developers.facebook.com/docs/marketing-apis", quemFornece: "O proprietário",
  },
  {
    id: "meta_conversoes", nome: "Meta: eventos de conversão (Conversions API)", origem: "matriz",
    variaveis: ["META_PIXEL_ID", "META_SYSTEM_USER_TOKEN", "META_TEST_EVENT_CODE"], opcionais: ["META_TEST_EVENT_CODE"],
    documentacao: "https://developers.facebook.com/docs/marketing-api/conversions-api", quemFornece: "O proprietário (o Gerenciador de Eventos da Meta) e o jurídico (o texto do aviso)",
  },
  {
    id: "google_ga4", nome: "Google Analytics 4 (Measurement Protocol)", origem: "matriz",
    variaveis: ["GA4_MEASUREMENT_ID", "GA4_API_SECRET"], opcionais: [],
    documentacao: "https://developers.google.com/analytics/devguides/collection/protocol/ga4", quemFornece: "O proprietário (o GA4) e o jurídico (o texto do aviso)",
  },
  {
    // A IA pela API da Claude (04/12; ADR-031): só o worker da IA lê a chave; o site nunca a recebe.
    id: "ia", nome: "IA: API da Claude (Anthropic)", origem: "matriz",
    variaveis: ["ANTHROPIC_API_KEY"], opcionais: [],
    documentacao: "https://platform.claude.com/docs/en/api/messages/create", quemFornece: "O proprietário, no Claude Console da Anthropic",
  },
];

/** As integrações da matriz com variáveis que ficam fora da central, e por quê. */
export const FORA_DA_CENTRAL: Readonly<Record<string, string>> = {
  supabase: "infraestrutura: o worker precisa do endereço e da chave secreta antes de abrir o cofre; ficam no servidor",
  web_push: "as chaves são geradas pelo próprio sistema e a pública vai ao navegador na publicação",
  email: "o SMTP próprio é configurado no painel do Supabase; o sistema não lê essas variáveis",
  monitoramento: "opcional, sem fornecedor nem código que leia a variável",
  // Lote 3 (04/12): a senha dos feeds é lida pelo site (process.env), que não tem a chave secreta para abrir o cofre.
  meta_comercio: "a senha do feed do catálogo da Meta é lida pelo site, que não abre o cofre: fica no ambiente do servidor",
  google_merchant: "a senha do feed do Merchant Center é lida pelo site, que não abre o cofre: fica no ambiente do servidor",
};

/** Variáveis da matriz que são controles (ligam ou desligam operações), não chaves: ficam no servidor, fora da central. */
export const CONTROLES_FORA_DA_CENTRAL: Readonly<Record<string, readonly string[]>> = {
  nogle: ["NOGLE_OPERACOES_HABILITADAS", "NOGLE_GET_COM_CORPO", "NOGLE_CONSULTA_PAGAMENTO"],
};

/** A central inteira: a matriz e os descricao.ts das integrações (o de mesmo id substitui o da matriz; o novo entra no fim). */
export function juntarCentral(descricoes: readonly Descricao[], matriz: readonly ItemDaCentral[] = INTEGRACOES_DA_MATRIZ): ItemDaCentral[] {
  const porId = new Map<string, ItemDaCentral>(matriz.map((i) => [i.id, i]));
  for (const d of descricoes) {
    if (!/^[a-z][a-z0-9_-]{1,40}$/.test(d.id) || d.variaveis.some((n) => !ehNomeDaCentral(n))) {
      throw new Error(`descrição de integração fora do formato: ${d.id}`);
    }
    porId.set(d.id, { ...d, variaveis: [...d.variaveis], opcionais: [], quemFornece: porId.get(d.id)?.quemFornece ?? "", origem: "descricao" });
  }
  return [...porId.values()];
}

/** Os nomes que o worker pede ao cofre: os de todas as integrações, sem repetir. */
export const nomesDaCentral = (itens: readonly ItemDaCentral[]) => [...new Set(itens.flatMap((i) => i.variaveis))];

/**
 * A Asaas (https://docs.asaas.com/docs/autentica%C3%A7%C3%A3o-1, lida em 14/12/2026): a chave de produção começa com
 * $aact_prod_ e a do sandbox com $aact_hmlg_; o ambiente sai daí (não há variável para ele). Outro começo, chave curta
 * (menos de 30 caracteres) ou com espaço: nulo, e a integração não liga. Nunca se supõe produção. A regra só responde:
 * o valor não sai daqui.
 */
export function ambienteDaChaveDaAsaas(chave: string): "producao" | "sandbox" | null {
  if (chave.length < 30 || /\s/.test(chave)) return null;
  if (chave.startsWith("$aact_prod_")) return "producao";
  return chave.startsWith("$aact_hmlg_") ? "sandbox" : null;
}

/** O e-mail que a Asaas exige ao registrar o aviso (o webhook), no formato que o worker aceita; a central confere antes de gravar. */
export const ehEmailDosAvisosDaAsaas = (valor: string) => /^[^\s@]{1,64}@[^\s@]{1,190}\.[^\s@]{2,20}$/.test(valor);

/**
 * O tipo da chave da Nogle (o login POST /auth/token, https://docs.nogle.tech/): marca, franquia ou pdv, exatos e em
 * minúsculas. Com marca (a da Ora, desde 24/11/2026) o login vai só com a chave de acesso; franquia e pdv pedem também a
 * chave secundária. A mesma regra no worker e na central, que confere antes de gravar (15/12/2026: um valor fora da lista,
 * colado na central, parou a Ora Connect).
 */
export const TIPOS_DA_CHAVE_DA_NOGLE = ["marca", "franquia", "pdv"] as const;
export type TipoDaChaveDaNogle = (typeof TIPOS_DA_CHAVE_DA_NOGLE)[number];
export const ehTipoDaChaveDaNogle = (v: unknown): v is TipoDaChaveDaNogle =>
  typeof v === "string" && (TIPOS_DA_CHAVE_DA_NOGLE as readonly string[]).includes(v);

// ---------------------------------------------------------------------------------------------------------------------
// A conferência do worker e a situação na tela
// ---------------------------------------------------------------------------------------------------------------------

/** O que o worker relata de cada integração: os nomes com valor (no cofre ou no ambiente dele), se liga e o código do erro. */
export type RelatoDaIntegracao = { id: string; ligada: boolean; presentes: string[]; erro: string | null };

/**
 * A conferência de uma integração com o leitor do worker (o cofre e, sem ele, o ambiente), sem chamar o provedor: os
 * nomes presentes; ligada, se nada obrigatório falta e a regra da integração aceita; erro "formato", se nada falta e a
 * regra recusa (um valor fora do formato que ela espera).
 */
export function conferirIntegracao(item: ItemDaCentral, ler: Leitor, estaLigada?: (ler: Leitor) => boolean): RelatoDaIntegracao {
  const presentes = item.variaveis.filter((n) => ler(n).trim() !== "");
  const falta = item.variaveis.some((n) => !item.opcionais.includes(n) && !presentes.includes(n));
  const aceita = !falta && (estaLigada ? estaLigada(ler) : true);
  return { id: item.id, ligada: aceita, presentes, erro: !falta && !aceita ? "formato" : null };
}

export type Situacao = "aguardando_chave" | "ligada" | "com_erro";
export type ChaveGravada = { nome: string; final: string | null; gravada_em: string; gravada_por: string | null };
export type RelatoDoWorker = { relatado_em: string; integracoes: readonly RelatoDaIntegracao[] };
export type VariavelNoCartao = { nome: string; opcional: boolean; noCofre: ChaveGravada | null; noServidor: boolean };
export type CartaoDaCentral = {
  item: ItemDaCentral;
  situacao: Situacao;
  /** Os nomes obrigatórios sem valor no cofre nem no servidor (o que o worker relatou). */
  faltando: string[];
  variaveis: VariavelNoCartao[];
  /** O código do erro que o worker relatou (só com a situação "com_erro"). */
  erro: string | null;
  /** Quando o worker conferiu esta integração; nulo se nunca conferiu. */
  conferidaEm: string | null;
  /** Alguma chave foi colada depois da última conferência do worker: o erro relatado antes pode já não valer. */
  aConferir: boolean;
};

/**
 * Os cartões da central: as chaves no cofre e o último relato do worker decidem a situação.
 *   * aguardando chave: falta algum nome obrigatório (nem no cofre nem no servidor);
 *   * com erro: o worker conferiu depois da última chave colada e disse que não liga;
 *   * ligada: tudo presente, sem erro na última conferência (ou com uma chave colada depois dela).
 */
export function montarCentral(itens: readonly ItemDaCentral[], chaves: readonly ChaveGravada[], relato: RelatoDoWorker | null): CartaoDaCentral[] {
  const noCofre = new Map(chaves.map((c) => [c.nome, c]));
  return itens.map((item) => {
    const doWorker = relato?.integracoes.find((r) => r.id === item.id) ?? null;
    const variaveis = item.variaveis.map((nome) => ({
      nome, opcional: item.opcionais.includes(nome), noCofre: noCofre.get(nome) ?? null, noServidor: doWorker?.presentes.includes(nome) ?? false,
    }));
    const faltando = variaveis.filter((v) => !v.opcional && !v.noCofre && !v.noServidor).map((v) => v.nome);
    const ultimaColada = Math.max(...variaveis.map((v) => (v.noCofre ? Date.parse(v.noCofre.gravada_em) : Number.NEGATIVE_INFINITY)));
    const conferidaEm = doWorker && relato ? relato.relatado_em : null;
    const aConferir = Number.isFinite(ultimaColada) && (conferidaEm === null || ultimaColada > Date.parse(conferidaEm));
    const recusou = doWorker !== null && !aConferir && (doWorker.erro !== null || !doWorker.ligada);
    const situacao: Situacao = faltando.length > 0 ? "aguardando_chave" : recusou ? "com_erro" : "ligada";
    return { item, situacao, faltando, variaveis, erro: situacao === "com_erro" ? doWorker?.erro ?? "nao_liga" : null, conferidaEm, aConferir };
  });
}
