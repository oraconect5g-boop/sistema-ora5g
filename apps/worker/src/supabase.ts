import { contaPixValida, type FilaPixTeste, type PedidoTeste, type BancoConferenciaPix, type VinculoPix } from "./pagamentos/pix-carteira.ts";
import type { AmbienteDaAsaas } from "./pagamentos/asaas.ts";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";

import type { BancoDoRelato } from "./avisos/erros-do-site.ts";
import type { AvisoAProcessar, BancoDosPagamentos, ConfiguracaoDoPagamento, PagamentoACriar } from "./pagamentos/processar.ts";
import type { BancoDoCaixa, QrAConferir, QrACriar } from "./pagamentos/caixa.ts";
import type { BancoDoCartao, LinkDoCartaoAConferir, LinkDoCartaoACriar } from "./pagamentos/cartao.ts";
import type { AssinaturaAConferir, AssinaturaACriar, BancoDasAssinaturas } from "./pagamentos/assinaturas.ts";
import type { BancoDaPicPay, CobrancaACancelar, CobrancaAConferir, CobrancaACriar, EstornoAFazer } from "./pagamentos/picpay/processar.ts";
import type { AvisoParaEnviar, BancoDosAvisos, ResultadoDoAviso } from "./avisos/processar.ts";
import type { BancoConnect } from "./connect/processar.ts";
import type { DestinoDaMedicao, ResultadoDaMedicao } from "./medicao/fila.ts";
import type { BancoDaMedicao } from "./medicao/processar.ts";
import type { AnuncioNaFila, AutorizacaoNaFila, AvisoNaFila, BancoDosMarketplaces, ContaGuardada } from "./marketplaces/processar.ts";
import type { BancoWhatsApp, EnvioParaFazer, ResultadoDoEnvio } from "./whatsapp/processar.ts";
import type { BancoApplePatrimonial } from "./integracoes/apple-patrimonio.ts";
import type { BancoDoCofre } from "./integracoes/cofre.ts";
import type { BancoDaCaixa, Ligacao, Saida } from "./whatsapp/caixa.ts";
import type { ModeloParaEnviar } from "./whatsapp/meta.ts";
import { mensagemSegura, type DesfechoDoConvite, type ServicoIdentidade } from "./identidade.ts";

// Bloqueio no Auth: 100 anos (o desbloqueio usa "none"). O banco é a fonte da verdade do acesso.
const BANIMENTO = "876000h";

export function clienteAdministrativo(url: string, chaveSecreta: string, prazo?:()=>number): SupabaseClient {
  return createClient(url, chaveSecreta, { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    ...(prazo?{global:{fetch:(input:RequestInfo|URL,init?:RequestInit)=>{
      const ms=prazo();if(ms<=0)return Promise.reject(new Error("Prazo Connect esgotado"));
      const signal=AbortSignal.timeout(ms);
      return fetch(input,{...init,signal:init?.signal?AbortSignal.any([init.signal,signal]):signal});
    }}}:{}) });
}

// O cliente com a chave pública, sem sessão de pessoa (PWA-b): o que abre a fila dos avisos é o segredo deles.
export function clientePublico(url: string, chavePublica: string): SupabaseClient {
  return createClient(url, chavePublica, { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } });
}

// A fila dos avisos no celular (PWA-b): public.avisos_a_enviar e public.avisos_resultado, com o segredo dos avisos.
export function bancoDosAvisos(cliente: SupabaseClient, segredo: string): BancoDosAvisos {
  return {
    async aEnviar(limite) {
      const { data, error } = await cliente.rpc("avisos_a_enviar", { p_segredo: segredo, p_limite: limite });
      if (error) throw error;
      return data as AvisoParaEnviar[];
    },
    async registrar(resultados: ResultadoDoAviso[]) {
      const { error } = await cliente.rpc("avisos_resultado", { p_segredo: segredo, p_resultados: resultados });
      if (error) throw error;
    },
  };
}

// O relato dos erros do site (QUAL-006a): public.erros_do_servidor_relatar, com o mesmo segredo dos avisos.
export function bancoDoRelato(cliente: SupabaseClient, segredo: string): BancoDoRelato {
  return {
    async relatar(relato) {
      const { data, error } = await cliente.rpc("erros_do_servidor_relatar", { p_segredo: segredo, p_relato: relato });
      if (error) throw error;
      const alertas = (data as { alertas?: unknown } | null)?.alertas;
      if (typeof alertas !== "number" || !Number.isInteger(alertas) || alertas < 0) throw new Error("o banco respondeu o relato fora da forma");
      return { alertas };
    },
  };
}

// O pagamento pelo site (PAY-014a; ADR-025): as funções do worker dos pagamentos, só com a chave secreta do servidor.
export function bancoDosPagamentos(cliente: SupabaseClient): BancoDosPagamentos & BancoDoCaixa & BancoDoCartao & BancoDasAssinaturas {
  const rpc = async <T>(nome: string, argumentos?: Record<string, unknown>): Promise<T> => {
    const { data, error } = await cliente.rpc(nome, argumentos);
    if (error) throw error;
    return data as T;
  };
  return {
    configuracao: () => rpc<ConfiguracaoDoPagamento>("pagamento_configuracao"),
    async ligar(ambiente, webhookId, impressao) {
      await rpc("pagamento_ligar", { p_ambiente: ambiente, p_webhook_id: webhookId, p_impressao: impressao });
    },
    aCriar: (limite) => rpc<PagamentoACriar[]>("pagamentos_a_criar", { p_limite: limite }),
    linkRegistrado: (pagamento, linkId, url) => rpc<string>("pagamento_link_registrar", { p_pagamento: pagamento, p_link_id: linkId, p_link_url: url }),
    criacaoFalhou: (pagamento, motivo, definitiva) => rpc<string>("pagamento_criacao_falhou", { p_pagamento: pagamento, p_motivo: motivo, p_definitiva: definitiva }),
    avisosAProcessar: (limite) => rpc<AvisoAProcessar[]>("pagamento_avisos_a_processar", { p_limite: limite }),
    avisoConcluir: (aviso, resultado) => rpc<boolean>("pagamento_aviso_concluir", { p_aviso: aviso, p_resultado: resultado }),
    consultaAplicar: (aviso, consulta) => rpc<string>("pagamento_consulta_aplicar", { p_aviso: aviso, p_consulta: consulta }),
    aDesativar: (limite) => rpc<{ id: string; link: string }[]>("pagamentos_a_desativar", { p_limite: limite }),
    linkDesativado: (pagamento) => rpc<boolean>("pagamento_link_desativado", { p_pagamento: pagamento }),
    // PAY-015a: o Pix pela Asaas no caixa.
    caixaSituacao: (pronto, motivo) => rpc<boolean>("caixa_pix_situacao", { p_pronto: pronto, p_motivo: motivo }),
    caixaACriar: (limite) => rpc<QrACriar[]>("caixa_pix_a_criar", { p_limite: limite }),
    caixaQrRegistrar: (pix, qrId, copiaECola, imagem, expiraEm) =>
      rpc<string>("caixa_pix_qr_registrar", { p_pix: pix, p_qr_id: qrId, p_copia_e_cola: copiaECola, p_imagem: imagem, p_expira_em: expiraEm }),
    caixaCriacaoFalhou: (pix, motivo, definitiva) => rpc<string>("caixa_pix_criacao_falhou", { p_pix: pix, p_motivo: motivo, p_definitiva: definitiva }),
    caixaAConferir: (limite) => rpc<QrAConferir[]>("caixa_pix_a_conferir", { p_limite: limite }),
    caixaConsultaAplicar: (pix, consulta) => rpc<string>("caixa_pix_consulta_aplicar", { p_pix: pix, p_consulta: consulta }),
    caixaAExcluir: (limite) => rpc<{ id: string; qr_id: string }[]>("caixa_pix_a_excluir", { p_limite: limite }),
    caixaQrExcluido: (pix) => rpc<string>("caixa_pix_qr_excluido", { p_pix: pix }),
    // PAY-015b: o cartão pela Asaas no caixa.
    cartaoSituacao: (pronto, motivo) => rpc<boolean>("caixa_cartao_situacao", { p_pronto: pronto, p_motivo: motivo }),
    cartaoACriar: (limite) => rpc<LinkDoCartaoACriar[]>("caixa_cartao_a_criar", { p_limite: limite }),
    cartaoLinkRegistrar: (cartao, linkId, url, expiraEm) =>
      rpc<string>("caixa_cartao_link_registrar", { p_cartao: cartao, p_link_id: linkId, p_link_url: url, p_expira_em: expiraEm }),
    cartaoCriacaoFalhou: (cartao, motivo, definitiva) => rpc<string>("caixa_cartao_criacao_falhou", { p_cartao: cartao, p_motivo: motivo, p_definitiva: definitiva }),
    cartaoAConferir: (limite) => rpc<LinkDoCartaoAConferir[]>("caixa_cartao_a_conferir", { p_limite: limite }),
    cartaoConsultaAplicar: (cartao, consulta) => rpc<string>("caixa_cartao_consulta_aplicar", { p_cartao: cartao, p_consulta: consulta }),
    cartaoADesativar: (limite) => rpc<{ id: string; link_id: string }[]>("caixa_cartao_a_desativar", { p_limite: limite }),
    cartaoLinkDesativado: (cartao) => rpc<string>("caixa_cartao_link_desativado", { p_cartao: cartao }),
    // PAY-015c: a assinatura no cartão.
    assinaturasACriar: (limite) => rpc<AssinaturaACriar[]>("assinaturas_a_criar", { p_limite: limite }),
    assinaturaLinkRegistrar: (assinatura, linkId, url, expiraEm) =>
      rpc<string>("assinatura_link_registrar", { p_assinatura: assinatura, p_link_id: linkId, p_link_url: url, p_expira_em: expiraEm }),
    assinaturaCriacaoFalhou: (assinatura, motivo, definitiva) => rpc<string>("assinatura_criacao_falhou", { p_assinatura: assinatura, p_motivo: motivo, p_definitiva: definitiva }),
    assinaturasAConferir: (limite) => rpc<AssinaturaAConferir[]>("assinaturas_a_conferir", { p_limite: limite }),
    assinaturaConsultaAplicar: (assinatura, consulta) => rpc<string>("assinatura_consulta_aplicar", { p_assinatura: assinatura, p_consulta: consulta }),
    assinaturasACancelar: (limite) => rpc<{ id: string; assinatura_id: string | null; link_id: string | null }[]>("assinaturas_a_cancelar", { p_limite: limite }),
    assinaturaCanceladaNaAsaas: (assinatura) => rpc<string>("assinatura_cancelada_na_asaas", { p_assinatura: assinatura }),
  };
}

// A medição dos anúncios (INTEG-MG; ADR-027): a fila dos eventos do site e o resultado de cada envio, só com a chave
// secreta do servidor.
export function bancoDaMedicao(cliente: SupabaseClient): BancoDaMedicao {
  return {
    async aEnviar(destino: DestinoDaMedicao, limite: number) {
      const { data, error } = await cliente.rpc("medicao_a_enviar", { p_destino: destino, p_limite: limite });
      if (error) throw error;
      return Array.isArray(data) ? data as unknown[] : [];
    },
    async resultado(destino: DestinoDaMedicao, resultados: ResultadoDaMedicao[]) {
      const { data, error } = await cliente.rpc("medicao_resultado", { p_destino: destino, p_resultados: resultados });
      if (error) throw error;
      return typeof data === "number" ? data : 0;
    },
  };
}

// A PicPay, cobrança online (03/12): as funções do worker dela, só com a chave secreta do servidor.
export function bancoDaPicPay(cliente: SupabaseClient): BancoDaPicPay {
  const rpc = async <T>(nome: string, argumentos?: Record<string, unknown>): Promise<T> => {
    const { data, error } = await cliente.rpc(nome, argumentos);
    if (error) throw error;
    return data as T;
  };
  return {
    ligar: (ambiente, impressao) => rpc<boolean>("picpay_ligar", { p_ambiente: ambiente, p_impressao: impressao }),
    situacao: (pronta, motivo) => rpc<boolean>("picpay_situacao", { p_pronta: pronta, p_motivo: motivo }),
    aCriar: (limite) => rpc<CobrancaACriar[]>("picpay_a_criar", { p_limite: limite }),
    cobrancaRegistrar: (pagamento, idNoProvedor, copiaECola) =>
      rpc<string>("picpay_cobranca_registrar", { p_pagamento: pagamento, p_id_no_provedor: idNoProvedor, p_copia_e_cola: copiaECola }),
    criacaoFalhou: (pagamento, motivo, definitiva) => rpc<string>("picpay_criacao_falhou", { p_pagamento: pagamento, p_motivo: motivo, p_definitiva: definitiva }),
    aConferir: (limite) => rpc<CobrancaAConferir[]>("picpay_a_conferir", { p_limite: limite }),
    consultaAplicar: (pagamento, consulta) => rpc<string>("picpay_consulta_aplicar", { p_pagamento: pagamento, p_consulta: consulta }),
    aCancelar: (limite) => rpc<CobrancaACancelar[]>("picpay_a_cancelar", { p_limite: limite }),
    cancelamentoFalhou: (pagamento, motivo) => rpc<string>("picpay_cancelamento_falhou", { p_pagamento: pagamento, p_motivo: motivo }),
    estornosAFazer: (limite) => rpc<EstornoAFazer[]>("picpay_estornos_a_fazer", { p_limite: limite }),
    estornoEnviando: (pagamento) => rpc<boolean>("picpay_estorno_enviando", { p_pagamento: pagamento }),
    estornoResultado: (pagamento, resultado, motivo) => rpc<string>("picpay_estorno_resultado", { p_pagamento: pagamento, p_resultado: resultado, p_motivo: motivo }),
  };
}

// Conta que já existe no Auth: o Supabase responde 422 com código email_exists.
const jaExiste = (erro: { code?: string; status?: number; message?: string }) =>
  erro.code === "email_exists" || (erro.status === 422 && /already (been )?registered/i.test(erro.message ?? ""));

export function servicoSupabase(cliente: SupabaseClient, enderecoApp: string): ServicoIdentidade {
  const rpc = async <T>(nome: string, argumentos?: Record<string, unknown>): Promise<T> => {
    const { data, error } = await cliente.rpc(nome, argumentos);
    if (error) throw error;
    return data as T;
  };
  return {
    convitesAProcessar: (limite) => rpc("identidade_convites_a_processar", { p_limite: limite }),
    async convidarPorEmail(email, nome) {
      const { data, error } = await cliente.auth.admin.inviteUserByEmail(email, {
        data: { nome },
        redirectTo: `${enderecoApp}/auth/confirmar`,
      });
      if (error) return jaExiste(error) ? { jaExiste: true } : { erro: mensagemSegura(error) };
      return data.user ? { usuario: data.user.id } : { erro: "o Auth não devolveu a pessoa criada" };
    },
    usuarioPorEmail: (email) => rpc("identidade_usuario_por_email", { p_email: email }),
    concluir: (convite, usuario, jaExistia) => rpc<DesfechoDoConvite>("identidade_concluir_convite", { p_convite: convite, p_usuario: usuario, p_ja_existia: jaExistia }),
    falhar: (convite, erro) => rpc("identidade_falha_convite", { p_convite: convite, p_erro: erro }),
    async bloqueiosAAplicar() {
      const linhas = await rpc<{ usuario_id: string; bloquear: boolean }[]>("identidade_bloqueios_a_aplicar");
      return linhas.map((l) => ({ usuario: l.usuario_id, bloquear: l.bloquear }));
    },
    async aplicarBloqueio(usuario, bloquear) {
      const { error } = await cliente.auth.admin.updateUserById(usuario, { ban_duration: bloquear ? BANIMENTO : "none" });
      return error ? mensagemSegura(error) : null;
    },
  };
}

// Funções connect_worker_* (só service_role) da organização dona das credenciais da Nogle.
export function bancoConnect(cliente: SupabaseClient, organizacao: string): BancoConnect {
  const rpc = async <T>(nome: string, argumentos: Record<string, unknown>): Promise<T> => {
    const { data, error } = await cliente.rpc(nome, argumentos);
    if (error) throw error;
    return data as T;
  };
  return {
    reivindicarEnvios: (tipos, limite) => rpc("connect_worker_reivindicar_envios", { p_organizacao: organizacao, p_tipos: tipos, p_limite: limite }),
    registrarEnvio: (operacao, resultado) => rpc("connect_worker_registrar_envio", { p_operacao: operacao, p_resultado: resultado }),
    operacoesAConsultar: (tipos, limite) => rpc("connect_worker_operacoes_a_consultar", { p_organizacao: organizacao, p_tipos: tipos, p_limite: limite }),
    registrarConsulta: (operacao, evidencia) => rpc("connect_worker_registrar_consulta", { p_operacao: operacao, p_evidencia: evidencia }),
    registrarMaterialEsim: async (operacao, material) => { await rpc("connect_worker_registrar_material_esim", { p_operacao: operacao, p_material: material }); },
    atualizarReferencias: (tipo, itens) => rpc("connect_worker_atualizar_referencias", { p_organizacao: organizacao, p_tipo: tipo, p_itens: itens }),
    registrarConciliacao: (relatorio, de, ate, linhas) => rpc("connect_worker_registrar_conciliacao",
      { p_organizacao: organizacao, p_relatorio: relatorio, p_de: de, p_ate: ate, p_linhas: linhas }),
    gravarEstoque: (leitura) => rpc("connect_worker_gravar_estoque", { p_organizacao: organizacao, p_leitura: leitura }),
    transferenciasAEnviar: (limite) => rpc("connect_worker_transferencias_a_enviar", { p_organizacao: organizacao, p_limite: limite }),
    registrarTransferencia: (transferencia, resultado) => rpc("connect_worker_registrar_transferencia", { p_transferencia: transferencia, p_resultado: resultado }),
    planosNoCaixa: () => rpc("connect_worker_planos_no_caixa", { p_organizacao: organizacao }),
    chipsNoEstoque: () => rpc("connect_worker_chips_no_estoque", { p_organizacao: organizacao }),
    consultasAFazer: (limite) => rpc("connect_worker_consultas_a_fazer", { p_organizacao: organizacao, p_limite: limite }),
    registrarRespostaDaConsulta: (consulta, resposta) => rpc("connect_worker_registrar_resposta_da_consulta", { p_consulta: consulta, p_resultado: resposta }),
    limparConsultas: () => rpc("connect_worker_limpar_consultas", { p_organizacao: organizacao }),
    acoesAEnviar: (limite) => rpc("connect_worker_acoes_a_enviar", { p_organizacao: organizacao, p_limite: limite }),
    registrarAcao: (acao, resultado) => rpc("connect_worker_registrar_acao", { p_acao: acao, p_resultado: resultado }),
  };
}

// Funções whatsapp_worker_* (só service_role) e o PDF da nota no bucket privado "notas" (lote WHATS-a; K1c).
type LinhaDaFila = {
  envio_id: string; organizacao_id: string; telefone: string; documento_caminho: string;
  nota_numero: number | null; nota_serie: number | null; chave_acesso: string | null; cliente_nome: string;
};
export function bancoWhatsApp(cliente: SupabaseClient): BancoWhatsApp {
  const rpc = async <T>(nome: string, argumentos: Record<string, unknown>): Promise<T> => {
    const { data, error } = await cliente.rpc(nome, argumentos);
    if (error) throw error;
    return data as T;
  };
  return {
    async reivindicar(limite): Promise<EnvioParaFazer[]> {
      const linhas = await rpc<LinhaDaFila[]>("whatsapp_worker_reivindicar", { p_limite: limite });
      return (linhas ?? []).map((l) => ({
        envioId: l.envio_id, telefone: l.telefone, documentoCaminho: l.documento_caminho, notaNumero: l.nota_numero,
        notaSerie: l.nota_serie, chaveAcesso: l.chave_acesso, clienteNome: l.cliente_nome,
      }));
    },
    registrarResultado: (envio: string, resultado: ResultadoDoEnvio) => rpc<string>("whatsapp_worker_resultado", { p_envio: envio, p_resultado: resultado }),
    async linkTemporario(caminho, segundos) {
      const { data, error } = await cliente.storage.from("notas").createSignedUrl(caminho, segundos);
      return error || !data?.signedUrl ? null : data.signedUrl;
    },
  };
}

// O cofre da central de integrações do Dono (INTEG-CENTRAL; ADR-026): public.integracoes_cofre_ler e
// public.integracoes_relatar, só com a chave secreta. Sem a função no banco (a migration ainda não aplicada, PGRST202), a
// leitura responde nulo e o leitor fica só com o ambiente, como antes. Cada pedido tem prazo: o banco que não responde
// vira erro, e os workers em uso seguem com o ambiente (integracoes/leitor.ts), em vez de ficarem parados.
export const PRAZO_DO_COFRE_MS = 10_000;
function comPrazo<T>(pedido: PromiseLike<T>, prazoMs: number): Promise<T> {
  let relogio: ReturnType<typeof setTimeout> | undefined;
  const esgotado = new Promise<never>((_, rejeitar) => {
    relogio = setTimeout(() => rejeitar(Object.assign(new Error("o cofre das integrações não respondeu a tempo"), { code: "prazo_esgotado" })), prazoMs);
  });
  return Promise.race([Promise.resolve(pedido), esgotado]).finally(() => clearTimeout(relogio));
}

export function bancoDoCofre(cliente: SupabaseClient, prazoMs = PRAZO_DO_COFRE_MS): BancoDoCofre {
  return {
    async ler(organizacao, nomes) {
      const { data, error } = await comPrazo(cliente.rpc("integracoes_cofre_ler", { p_organizacao: organizacao, p_nomes: [...nomes] }), prazoMs);
      if (error?.code === "PGRST202") return null;
      if (error) throw error;
      if (data === null || data === undefined) throw new Error("o cofre das integrações respondeu fora da forma");
      return data as unknown;
    },
    async relatar(organizacao, relato) {
      const { error } = await comPrazo(cliente.rpc("integracoes_relatar", { p_organizacao: organizacao, p_relato: relato }), prazoMs);
      if (error) throw error;
    },
  };
}

// A caixa de entrada do WhatsApp (lote WHATS-b): as funções whatsapp_worker_* da migration 20261203203331 (só
// service_role). O banco devolve jsonb; aqui só se traduz para o núcleo (caixa.ts), sem decidir nada.
type ModeloDoBanco = { nome: string; idioma: string; formato: string; parametros: string[] | null } | null;
const modeloDoBanco = (m: ModeloDoBanco): ModeloParaEnviar | null =>
  m ? { nome: m.nome, idioma: m.idioma, formato: m.formato === "NAMED" ? "NAMED" : "POSITIONAL", parametros: m.parametros ?? [] } : null;
type SaidaDoBanco = {
  id: number; wa_id: string | null; usuario: string | null; tipo: string; texto: string | null; modelo: ModeloDoBanco; valores: string[] | null;
};
export function bancoDaCaixa(cliente: SupabaseClient): BancoDaCaixa {
  const rpc = async <T>(nome: string, argumentos: Record<string, unknown>): Promise<T> => {
    const { data, error } = await cliente.rpc(nome, argumentos);
    if (error) throw error;
    return data as T;
  };
  return {
    async ligar(numero, impressao): Promise<Ligacao> {
      const r = await rpc<{ organizacao_id: string | null; modelos_sincronizados_em: string | null; nota: ModeloDoBanco }>(
        "whatsapp_worker_ligar", { p_phone_number_id: numero, p_impressao: impressao });
      return { organizacaoId: r.organizacao_id ?? null, modelosSincronizadosEm: r.modelos_sincronizados_em ?? null, nota: modeloDoBanco(r.nota ?? null) };
    },
    gravarModelos: (numero, modelos) => rpc<number>("whatsapp_worker_modelos", { p_phone_number_id: numero, p_modelos: modelos }),
    avisos: async (limite) => (await rpc<{ id: number; corpo: string | null; assinatura: string | null }[] | null>("whatsapp_worker_avisos", { p_limite: limite })) ?? [],
    aplicarAviso: (id, resultado) => rpc<unknown>("whatsapp_worker_aviso_aplicar", { p_aviso: id, p_resultado: resultado }),
    async saidas(numero, limite): Promise<Saida[]> {
      const linhas = (await rpc<SaidaDoBanco[] | null>("whatsapp_worker_saidas", { p_phone_number_id: numero, p_limite: limite })) ?? [];
      return linhas.map((l) => ({
        id: l.id, waId: l.wa_id ?? null, usuario: l.usuario ?? null, tipo: l.tipo, texto: l.texto ?? null, modelo: modeloDoBanco(l.modelo ?? null),
        valores: l.valores ?? [],
      }));
    },
    resultadoDaSaida: (id, resultado) => rpc<string>("whatsapp_worker_saida_resultado", { p_mensagem: id, p_resultado: resultado }),
    limpar: () => rpc<{ avisos: number; mensagens: number }>("whatsapp_worker_limpar", {}),
  };
}

// Funções marketplace_worker_* (só service_role; lote MKTPL-b, ADR-028): a fila dos avisos, as contas com os tokens
// cifrados, os pedidos e os anúncios dos marketplaces. O banco confere tudo de novo.
export function bancoDosMarketplaces(cliente: SupabaseClient): BancoDosMarketplaces {
  const rpc = async <T>(nome: string, argumentos: Record<string, unknown>): Promise<T> => {
    const { data, error } = await cliente.rpc(nome, argumentos);
    if (error) throw error;
    return data as T;
  };
  return {
    ligarFila: async (canal, impressao) => { await rpc("marketplace_worker_ligar_fila", { p_canal: canal, p_impressao: impressao }); },
    autorizacoes: async (canal) => (await rpc<AutorizacaoNaFila[] | null>("marketplace_worker_autorizacoes", { p_canal: canal })) ?? [],
    concluirAutorizacao: (autorizacao, contas, motivo) => rpc("marketplace_worker_autorizacao_concluir", { p_autorizacao: autorizacao, p_contas: contas, p_motivo: motivo }),
    contas: async (canal) => (await rpc<ContaGuardada[] | null>("marketplace_worker_contas", { p_canal: canal })) ?? [],
    atualizarConta: async (conta, tokens, motivo, reautorizar) => {
      await rpc("marketplace_worker_conta_atualizar", { p_conta: conta, p_tokens: tokens, p_motivo: motivo, p_reautorizar: reautorizar });
    },
    avisos: async (canal, limite) => (await rpc<AvisoNaFila[] | null>("marketplace_worker_avisos", { p_canal: canal, p_limite: limite })) ?? [],
    concluirAviso: (aviso, situacao, motivo) => rpc("marketplace_worker_aviso_concluir", { p_aviso: aviso, p_situacao: situacao, p_motivo: motivo }),
    gravarPedido: (conta, pedido) => rpc("marketplace_worker_pedido_gravar", { p_conta: conta, p_pedido: pedido }),
    consultaFeita: async (conta, ate) => { await rpc("marketplace_worker_consulta_feita", { p_conta: conta, p_ate: ate }); },
    anuncios: async (canal, limite) => (await rpc<AnuncioNaFila[] | null>("marketplace_worker_anuncios", { p_canal: canal, p_limite: limite })) ?? [],
    resultadoDoAnuncio: (anuncio, resultado) => rpc("marketplace_worker_anuncio_resultado", { p_anuncio: anuncio, p_resultado: resultado }),
  };
}

export function bancoPixCarteira(cliente: SupabaseClient, ambiente: AmbienteDaAsaas): FilaPixTeste {
  if (ambiente !== "sandbox") throw new Error("Adesão de teste disponível somente no sandbox.");
  return {
    async proximo(){
      const {data,error}=await cliente.rpc("pix_teste_proximo");
      if(error)throw error;
      return data as PedidoTeste|null;
    },
    async resultado(p_id,p_estado,p_codigo){
      const {data,error}=await cliente.rpc("pix_teste_resultado",{p_id,p_estado,p_codigo});
      if(error)throw error;
      return data===true;
    },
    async reservar(p,documento,ciclo) {
      const {data,error}=await cliente.rpc("pix_carteira_vincular",{
        p_documento:documento,p_ciclo:ciclo,p_asaas:p.cliente,
        p_carteira:p.carteira,p_contrato:p.contratoId,p_unidade:p.unidade,p_cliente:p.clienteLocal,p_parcelas:p.parcelas,
      });
      if(error) throw error;
      return typeof data==="string" && data.length>0 ? data : null;
    },
    async responder(id,estado,autorizacao,conta) {
      if (!contaPixValida(conta)) return false;
      const desfechoLocal = estado === "conferir" || estado === "recusado";
      if (desfechoLocal !== (autorizacao === null)) return false;
      const args = { p_id:id, p_estado:estado, p_autorizacao:autorizacao };
      // A RPC antiga recebe apenas o desfecho da tentativa local, sem atribuir autorização do provedor.
      const {data,error} = desfechoLocal
        ? await cliente.rpc("pix_carteira_responder",args)
        : await cliente.rpc("pix_responder_na_conta",{ ...args, p_conta:conta, p_ambiente:ambiente });
      if(error) throw error;
      return data===true;
    },
  };
}

export function bancoDeAutorizacoes(cliente: SupabaseClient): import("./pagamentos/pix-carteira.ts").BancoDeAutorizacoes {
  return {
    async localizar(p_aviso) {
      const { data, error } = await cliente.rpc("pix_autorizacao_do_aviso", { p_aviso });
      if (error) throw error;
      return data;
    },
    async aplicar(p_aviso, p_tentativa, p_estado) {
      const { data, error } = await cliente.rpc("pix_autorizacao_atualizar", { p_aviso, p_tentativa, p_estado });
      if (error) throw error;
      return data === true;
    },
  };
}

export function bancoDeInstrucoes(cliente: SupabaseClient): import("./pagamentos/pix-carteira.ts").BancoDeInstrucoes {
  return {
    async localizar(p_aviso) {
      const { data, error } = await cliente.rpc("pix_instrucao_do_aviso", { p_aviso });
      if (error) throw error;
      return data;
    },
    async aplicar(p_aviso, p_tentativa, p_leitura) {
      const { data, error } = await cliente.rpc("pix_instrucao_atualizar", { p_aviso, p_tentativa, p_leitura });
      if (error) throw error;
      return data === true;
    },
  };
}

export function bancoConferenciaPix(cliente: SupabaseClient): BancoConferenciaPix {
  return {
    async buscar(p_cliente,p_dia) {
      const {data,error}=await cliente.rpc("pix_carteira_buscar",{p_cliente,p_dia});
      if(error)throw error;
      return data as VinculoPix[];
    },
    async conferir(p_tentativa,p_pagamento,p_dia,p_valor,p_situacao) {
      const {data,error}=await cliente.rpc("pix_carteira_conferir",{p_tentativa,p_pagamento,p_dia,p_valor,p_situacao});
      if(error)throw error;
      return data===true;
    },
  };
}

// A fila mensal Connect não usa as tabelas ou funções de crédito/locação. Instanciar apenas na
// jornada isolada de homologação, com a conta autenticada (nunca pela entrada do vendedor).
export function bancoPixMensalConnect(cliente:SupabaseClient,conta:string,ambiente:AmbienteDaAsaas):import("./pagamentos/pix-connect.ts").FilaCompletaPixConnect {
  return {
    async avisos(p_limite){const {data,error}=await cliente.rpc("connect_pix_mensal_avisos_a_processar",{p_conta:conta,p_ambiente:ambiente,p_limite});if(error)throw error;return data??[];},
    async candidatos(p_autorizacao,p_cliente){const {data,error}=await cliente.rpc("connect_pix_mensal_candidatos",{p_conta:conta,p_ambiente:ambiente,p_autorizacao,p_cliente});if(error)throw error;return data??[];},
    async concluir(p_id,p_tentativa,p_resultado){const {data,error}=await cliente.rpc("connect_pix_mensal_aviso_concluir",{p_id,p_conta:conta,p_ambiente:ambiente,p_tentativa,p_resultado});if(error)throw error;return data===true;},
    async semId(){const {data,error}=await cliente.rpc("connect_pix_mensal_sem_id",{p_conta:conta,p_ambiente:ambiente});if(error)throw error;return data??[];},
    async cancelamentos(){const {data,error}=await cliente.rpc("connect_pix_mensal_cancelamentos",{p_conta:conta,p_ambiente:ambiente});if(error)throw error;return data??[];},
    async proximo(p_conta,p_ambiente){
      if(p_conta!==conta||p_ambiente!==ambiente)return null;
      const {data,error}=await cliente.rpc("connect_pix_mensal_proximo",{p_conta,p_ambiente});
      if(error)throw error;
      return data as import("./pagamentos/pix-connect.ts").AdesaoConnect|null;
    },
    async reservar(p,documento){
      if(p.conta!==conta||p.ambiente!==ambiente)return false;
      const {data,error}=await cliente.rpc("connect_pix_mensal_reservar",{p_id:p.id,p_unidade:p.unidade,p_cliente:p.clienteLocal,
        p_conta:conta,p_ambiente:ambiente,p_cliente_asaas:p.cliente,p_documento:documento,p_valor:p.centavos,p_inicio:p.inicio});
      if(error)throw error;return data===true;
    },
    async responder(p,r){
      if(p.conta!==conta||p.ambiente!==ambiente)return false;
      const a=r.tipo==="autorizacao"?r:null;
      const {data,error}=await cliente.rpc("connect_pix_mensal_responder",{p_id:p.id,p_conta:conta,p_ambiente:ambiente,
        p_estado:a?.estado??(r.tipo==="recusado"?"recusada":"conferir"),p_autorizacao:a?.id??null,p_assinatura:a?.assinatura??null,
        p_conciliacao:a?.conciliacao??null,p_codigo:a?.codigo??null});
      if(error)throw error;return data===true;
    },
    async registrar(p_id,a,p){
      const {data,error}=await cliente.rpc("connect_pix_mensal_conferir",{p_id,p_conta:conta,p_ambiente:ambiente,p_autorizacao:a.id,p_estado:a.estado,
        p_assinatura:a.assinatura,p_conciliacao:a.conciliacao??null,p_pagamento:p?.id??null,p_dia:p?.dia??null,p_valor:p?.valor??null,p_situacao:p?.situacao??null});
      if(error)throw error;return data===true;
    },
  };
}

// Canal Apple isolado; nenhum executivo o utiliza até completar autorização e cofre.
export function bancoApplePatrimonial(cliente: SupabaseClient): BancoApplePatrimonial {
  return {
    async preparar(alvo) {
      const r=await cliente.rpc("mdm_apple_worker_preparar",{p_organizacao:alvo.organizacao,p_conta:alvo.conta,p_unidade:alvo.unidade});
      return r.error?null:r.data;
    },
    async concluir(alvo,rodada,ativos) {
      const r=await cliente.rpc("mdm_apple_worker_concluir",{p_organizacao:alvo.organizacao,p_conta:alvo.conta,p_unidade:alvo.unidade,p_rodada:rodada,p_resultado:ativos});
      return !r.error&&r.data===true;
    },
  };
}
