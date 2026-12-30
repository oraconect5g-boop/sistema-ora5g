import { classeCampo as campo } from "../../componentes/estilo-de-campo";
import { ROTULO_DO_FUNDO } from "../../lib/caixa/fundo";
import { randomUUID } from "node:crypto";

import { CreditCard, QrCode, ScanLine, ShoppingCart, Wallet } from "lucide-react";
import type { Metadata } from "next";
import Form from "next/form";
import Link from "next/link";

import { MEIOS, MEIOS_SO_DO_BANCO, somarCentavos, multiplicarCentavos, LIMITE_TECNICO_VENDA_CENTAVOS } from "@ora5g/dominio";

import { AtualizarEnquantoEspera } from "../../componentes/AtualizarEnquantoEspera";
import { BotaoConfirmar } from "../../componentes/BotaoConfirmar";
import { LerCodigo } from "../../componentes/LerCodigo";
import { MoldeReal } from "../../componentes/MoldeReal";
import { QrCode as QrCodeDoLink } from "../../componentes/QrCode";
import { Aviso, Botao, BotaoLink, Cartao, classeBotao, Selo, TituloPagina } from "../../componentes/ui";
import { FalhaDoServico, obterSessao } from "../../lib/acesso/sessao";
import { lerResumoDoCaixa } from "../../lib/caixa/resumo";
import { contarSaidasPendentes, horaDoPedido } from "../../lib/caixa/saidas";
import { centavosDoBanco } from "../../lib/dinheiro";
import { agora, brl } from "../../lib/formato";
import { chaveDoCatalogo, textoDoParametro, type ValorDeParametro } from "../../lib/parametros";
import { avisoDaReservaAtendida } from "../../lib/loja/reserva";
import { soltarReservasDoSiteVencidas } from "../../lib/loja/reservas-vencidas";
import { buscarNoCatalogo, filtroDoIdentificador, identificadorDigitado, termoDaBusca } from "../../lib/catalogo/busca";
import { codigoExatoDaEmbalagem, ehCodigoDeBarras, organizacaoDaUnidade } from "../../lib/catalogo/codigos";
import { fotosDasVariantes } from "../../lib/catalogo/foto-da-variante";
import { lerRestoDaRede } from "../../lib/estoque/rede";
import { consultarTelaDoPdv } from "../../lib/vendas/pdv-tela";
import { cartaoEspera, lerCartaoDaVenda, SITUACOES_DO_CARTAO, somasDoCartao } from "../../lib/vendas/cartao-asaas";
import { horaDe, lerPixDaVenda, pixEspera, SITUACOES_DO_PIX, somasDoPix } from "../../lib/vendas/pix-asaas";
import { ehProvedorManual, PROVEDORES_MANUAIS } from "../../lib/vendas/cartao-manual";
import type { OpcaoDeMeio } from "../../lib/vendas/formas-de-pagamento";
import { ERROS_DA_VENDA, MAXIMO_DE_PARCELAS, PROVEDOR_DO_MEIO, ehMeioDaEntrada } from "../../lib/vendas/regras";
import { FormularioDoFechamento } from "../caixa/FechamentoDoCaixa";
import { FotoAmpliavel } from "../catalogo/FotoAmpliavel";
import { BuscaDeCliente } from "../clientes/BuscaDeCliente";
import { abrirCaixa, adicionarItem, aplicarDesconto, cancelarCartaoAsaas, cancelarPixAsaas, cancelarVenda, concluirVenda, definirPreco, novaVenda, pedirAprovacao, pedirCartaoAsaas,
  pedirPixAsaas, removerItem } from "./acoes";
import { IdentificarCliente } from "./IdentificarCliente";
import { FormasDePagamento } from "./FormasDePagamento";

export const metadata: Metadata = { title: "Vender" };
export const dynamic = "force-dynamic";


const FISICOS = new Set(["aparelho", "chip", "acessorio"]);
const final = (texto: string | null) => (texto ? `•••• ${texto.slice(-6)}` : "");
// O link de pagamento não existe no PDV: "a compra online é que tem link de pagamento" (o proprietário, 18/11). PAY-015a: o
// Pix pela Asaas também não se declara: o banco põe a linha de cada QR pago (o cartão "Pix pela Asaas", abaixo do carrinho).
const MEIOS_DA_LOJA = (Object.keys(MEIOS) as (keyof typeof MEIOS)[]).filter((m) => !MEIOS_SO_DO_BANCO.includes(m) && m !== "payjoy" && m !== "aiva");
// PDV-c: as formas que o botão "Adicionar forma de pagamento" oferece, com o que cada uma pede.
const OPCOES_DE_PAGAMENTO: OpcaoDeMeio[] = MEIOS_DA_LOJA.filter((m) => !PROVEDOR_DO_MEIO[m] && m !== "cartao_indeterminado" && m !== "pix_maquininha_indeterminado").map((m) => ({
  meio: m, nome: MEIOS[m].nome, financeira: MEIOS[m].financeira, comprovante: MEIOS[m].comprovante, maximoDeParcelas: MAXIMO_DE_PARCELAS[m] ?? null,
  provedor: PROVEDOR_DO_MEIO[m] ?? null, aceitaTroco: MEIOS[m].aceitaTroco, podeSerEntrada: ehMeioDaEntrada(m),
}));

OPCOES_DE_PAGAMENTO.splice(2, 0,
  { meio: "pix_maquininha", nome: "Pix na maquininha", financeira: false, comprovante: true, maximoDeParcelas: null, provedor: null, aceitaTroco: false, podeSerEntrada: true },
  { meio: "credito_manual", nome: "Crédito na maquininha", financeira: false, comprovante: true, maximoDeParcelas: 18, provedor: null, aceitaTroco: false, podeSerEntrada: true },
  { meio: "debito_manual", nome: "Débito na maquininha", financeira: false, comprovante: true, maximoDeParcelas: 1, provedor: null, aceitaTroco: false, podeSerEntrada: true },
);

// PDV real (ADR-004): loja do turno, caixa aberto, carrinho com reserva, desconto com aprovação,
// pagamento misto e conclusão no banco. O navegador nunca recebe custo nem calcula o total final.
// VEL-a (ORA-QUAL-010, ORA-POS-002): a tela abre com duas idas ao banco: a sessão, que já traz as permissões
// (public.molde_da_sessao), e a tela inteira (public.pdv_tela: caixa, venda, carrinho e maquininhas). Antes eram até
// nove idas seguidas. Só a busca de produto faz mais idas, e só quando há venda aberta e algo digitado.
export default async function Vender({ searchParams }: { searchParams: Promise<{ q?: ValorDeParametro; leitura?: ValorDeParametro; codigo_exato?: ValorDeParametro; erro?: ValorDeParametro; desconto?: ValorDeParametro; cancelada?: ValorDeParametro; os?: ValorDeParametro; reserva?: ValorDeParametro; anunciado?: ValorDeParametro; atual?: ValorDeParametro; pedido?: ValorDeParametro; pago?: ValorDeParametro; fechar?: ValorDeParametro; caixa?: ValorDeParametro }> }) {
  const parametros = await searchParams;
  const erro = chaveDoCatalogo(ERROS_DA_VENDA, parametros.erro);
  const busca = termoDaBusca(textoDoParametro(parametros.q)).slice(0, 40);
  const sessao = await obterSessao({ exigirLoja: true });
  const { supabase, situacao } = sessao;
  const unidade = situacao.unidade_id as string;
  // As permissões vieram com a sessão, conferidas pelo banco na loja do turno: a tela não pergunta de novo. Cada
  // ação (abrir caixa, pôr item, concluir) continua conferida pelo banco na hora.
  const { permissoes } = sessao.molde;

  if (!permissoes.has("venda.registrar")) {
    return (
      <MoldeReal sessao={sessao}>
        <TituloPagina titulo="Vender" />
        <Aviso tom="aviso">Seu papel não registra vendas nesta loja.</Aviso>
      </MoldeReal>
    );
  }

  // Busca igual à do catálogo e do estoque (lib/catalogo/busca.ts): pelo nome do produto, nome da
  // variação ou SKU, ou direto pelo IMEI, segundo IMEI ou ICCID do item desta loja.
  const veioDaCamera = textoDoParametro(parametros.leitura) === "1";
  const modoExato = textoDoParametro(parametros.codigo_exato) === "1" && !veioDaCamera;
  const codigoLido = (veioDaCamera || modoExato) && ehCodigoDeBarras(textoDoParametro(parametros.q)) ? busca : null;
  const codigoInvalido = modoExato && codigoLido === null;
  const numero = busca && !modoExato ? identificadorDigitado(busca) : null;
  // 1ª ida: a tela inteira numa leitura (lib/vendas/pdv-tela.ts). Junto, o que não depende dela: soltar as reservas
  // do site vencidas (ONLINE-b: o aparelho volta livre antes de a tela ler o estoque, mais abaixo) e achar no
  // catálogo o que foi digitado (a busca do catálogo olha o que está em estoque, que a reserva não muda).
  // PAY-015a: junto, o Pix pela Asaas da venda aberta (o banco acha a mesma venda da tela: a mais nova da pessoa na loja).
  // PAY-015b: e o cartão pela Asaas, do mesmo jeito (em paralelo: a ida continua uma só).
  // A coluna Código da REIN entra como SKU de quatro dígitos. O acerto exato não pode sumir no limite das
  // correspondências parciais; a leitura exata sai na mesma rodada e mantém o código como texto (inclusive zeros).
  const colunasDaVariante = "id, sku, nome, produto_id, produtos(nome, tipo)";
  const [tela, , achados, pixLido, cartaoLido, porCodigoExato, embalagem] = await Promise.all([
    consultarTelaDoPdv(supabase),
    soltarReservasDoSiteVencidas(supabase),
    busca && !numero && !codigoLido && !modoExato ? buscarNoCatalogo(supabase, busca, { limite: 40 }) : Promise.resolve(null),
    (async () => await supabase.rpc("caixa_pix_da_venda", {}))(),
    (async () => await supabase.rpc("caixa_cartao_da_venda", {}))(),
    !modoExato && /^\d{4}$/.test(busca)
      ? supabase.from("variantes").select(colunasDaVariante).eq("ativa", true).eq("sku", busca).limit(8)
      : Promise.resolve({ data: [], error: null }),
    codigoLido ? organizacaoDaUnidade(supabase, unidade).then(org => codigoExatoDaEmbalagem(supabase, org, codigoLido)) : Promise.resolve(null),
  ]);
  const { caixa, venda, itens, terminais } = tela;
  // T3c (ORA-PAY-006): fechar o caixa sem sair do Vender. Só com fechar=1 (o link "Fechar o caixa") e o caixa aberto, uma ida a
  // mais, como no /caixa: os lançamentos do caixa (o dinheiro esperado na gaveta) e o total de saídas pendentes dele. Sem isso, as idas
  // do Vender não mudam (VEL-a).
  const caixaAFechar = textoDoParametro(parametros.fechar) === "1" ? caixa : null;
  const [resumoDoFechamento, saidasPendentes] = caixaAFechar
    ? await Promise.all([lerResumoDoCaixa(supabase, caixaAFechar.id), contarSaidasPendentes(supabase, caixaAFechar.id)])
    : [null, null];
  const naGaveta = resumoDoFechamento?.naGaveta;

  // A busca só aparece dentro da venda aberta: sem venda, não há resultado a mostrar nem o que ler.
  const procurar = venda !== null && busca !== "";
  // 2ª ida, só com busca (depois de soltar as reservas, porque lê a situação do aparelho): o aparelho ou o chip do
  // número digitado, já com a variação dele, ou as variações que o catálogo achou.
  const porNumero = procurar && numero
    ? await supabase.from("itens_serializados").select("id, variante_id, imei, iccid, situacao, variantes(id, sku, nome, produto_id, produtos(nome, tipo))").or(filtroDoIdentificador(numero)).eq("unidade_id", unidade).limit(1)
    : { data: [], error: null };
  const idsDaBusca = embalagem?.estado === "encontrado" ? [embalagem.variante.id] : (achados?.variantes ?? []);
  const porNome = procurar && idsDaBusca.length
    ? await supabase.from("variantes").select(colunasDaVariante).in("id", idsDaBusca).order("sku").limit(8)
    : { data: [], error: null };
  if (porNumero.error || porNome.error || (procurar && porCodigoExato.error)) throw new FalhaDoServico("busca");
  // Sem a leitura do Pix, o caixa segue sem ele (a conclusão no banco põe o pago de qualquer jeito); a venda lida tem de ser a
  // da tela (no meio, outra pode ter sido aberta).
  const lidoDoPix = pixLido.error ? null : lerPixDaVenda(pixLido.data);
  const pixIndisponivel = venda !== null && lidoDoPix?.venda !== venda.id;
  const pixDaVenda = lidoDoPix && venda && lidoDoPix.venda === venda.id ? lidoDoPix : { ligado: lidoDoPix?.ligado ?? false, venda: null, pix: [] };
  const lidoDoCartao = cartaoLido.error ? null : lerCartaoDaVenda(cartaoLido.data);
  const cartaoIndisponivel = venda !== null && lidoDoCartao?.venda !== venda.id;
  const cartaoDaVenda = lidoDoCartao && venda && lidoDoCartao.venda === venda.id ? lidoDoCartao : { ligado: lidoDoCartao?.ligado ?? false, venda: null, cartoes: [] };

  // O preço só é editável se a leitura de todos os estados das duas listas estiver comprovada.
  const leituraCompletaParaPreco = lidoDoPix?.leituraCompleta === true && lidoDoCartao?.leituraCompleta === true;

  // As variações dos resultados (a do aparelho achado pelo número vem nula quando quem pede não a lê).
  const variantesDoCatalogo = [...new Map((procurar ? [...(porCodigoExato.data ?? []), ...porNome.data] : []).map((v) => [v.id, v])).values()].slice(0, 8);
  const variantes = [...variantesDoCatalogo, ...porNumero.data.flatMap((i) => (i.variantes ? [i.variantes] : []))];
  const resultados = [...variantesDoCatalogo.map((v) => v.id), ...porNumero.data.map((i) => i.variante_id)];
  const produtoIds = [...new Set(variantes.map((v) => v.produto_id))];
  const variante = (id: string) => variantes.find((v) => v.id === id);
  const tipoDe = (id: string) => (variante(id)?.produtos as { tipo?: string } | null)?.tipo ?? "";
  const fisicos = [...new Set(resultados)].filter((id) => FISICOS.has(tipoDe(id)));
  // 3ª ida, só com resultado: o saldo livre, os aparelhos disponíveis, as fotos e o preço vigente, em paralelo. O preço de
  // todos os resultados vem num pedido só (VEL-b: public.precos_vigentes, a mesma regra de preco_vigente); a variação sem
  // preço nesta loja não volta. T3a (ORA-INV-001): junto, o livre no resto da rede dos aparelhos, chips e acessórios achados,
  // também num pedido só (lib/estoque/rede.ts: as lojas físicas e o depósito ativos, sem esta loja e sem o DEFEITOS). Se a
  // rede não vier, a tela segue com o saldo desta loja.
  const [saldos, disponiveis, fotos, precosLidos, restoDaRede] = await Promise.all([
    resultados.length ? supabase.from("estoque_saldos").select("variante_id, quantidade, reservado").eq("unidade_id", unidade).in("variante_id", resultados) : Promise.resolve({ data: [], error: null }),
    variantesDoCatalogo.length ? supabase.from("itens_serializados").select("id, variante_id, imei, iccid").eq("unidade_id", unidade).eq("situacao", "disponivel").eq("em_estoque", true).in("variante_id", variantesDoCatalogo.map((v) => v.id)).limit(40) : Promise.resolve({ data: [], error: null }),
    // Só os escopos exibidos: muitas cores irmãs poderiam cortar a foto certa no teto da API.
    produtoIds.length ? supabase.from("fotos_produto").select("produto_id, variante_id, caminho, ilustracao")
      .in("produto_id", produtoIds).is("substituida_em", null)
      .or(["variante_id.is.null", ...variantes.map((v) => `variante_id.eq.${v.id}`)].join(","))
      : Promise.resolve({ data: [], error: null }),
    resultados.length ? supabase.rpc("precos_vigentes", { p_variantes: resultados, p_unidade: unidade }) : Promise.resolve({ data: [], error: null }),
    fisicos.length ? lerRestoDaRede(supabase, fisicos, unidade) : Promise.resolve(null),
  ]);
  if (saldos.error || disponiveis.error) throw new FalhaDoServico("vender_detalhes");
  if (fotos.error) throw new FalhaDoServico("fotos");
  // Sem os preços, a página de erro: "sem preço nesta loja" para todos seria falso.
  if (precosLidos.error) throw new FalhaDoServico("precos");
  const precos = new Map<string, number | null>((precosLidos.data ?? []).map((p) => [p.variante_id, centavosDoBanco(p.preco_centavos)]));
  // 4ª ida, só com foto: o endereço assinado de cada foto (o depósito das fotos é fechado).
  const fotoDaVariante = await fotosDasVariantes(supabase, variantes, fotos.data);
  const livre = (id: string) => {
    const s = (saldos.data ?? []).find((x) => x.variante_id === id);
    return s ? centavosDoBanco(s.quantidade) - centavosDoBanco(s.reservado) : 0;
  };
  // O carrinho veio inteiro da leitura única, com os valores já conferidos (lib/vendas/pdv-tela.ts).
  const subtotal = somarCentavos(...itens.map((i) => multiplicarCentavos(i.preco_unitario_centavos, i.quantidade)));
  const descontos = somarCentavos(...itens.map((i) => i.desconto_centavos));
  const quantidadeNoCarrinho = itens.reduce((t, i) => t + i.quantidade, 0);
  // PDV-c: o que a PayJoy e a Aiva podem financiar (os celulares, com o desconto); o resto é pago à parte. PAY-014b: o
  // celular já pago pelo site não entra.
  const valorDosCelulares = itens.filter((i) => i.tipo === "aparelho" && !i.pago_pelo_site).reduce((t, i) => t + i.preco_unitario_centavos * i.quantidade - i.desconto_centavos, 0);
  // PAY-014b: o que o pedido do site desta venda já pagou; o caixa cobra só o resto (o banco grava a linha do pago).
  const pagoPeloSite = venda?.pago_pelo_site_centavos ?? 0;
  // PAY-015a: o que o Pix pela Asaas já pagou (entra sozinho) e se algum QR ainda espera (o banco não conclui com ele).
  const pix = somasDoPix(pixDaVenda.pix);
  const instante = agora().getTime();
  const pixPendente = pixDaVenda.pix.some(pixEspera);
  // PAY-015b: o mesmo para o cartão pela Asaas. O que falta para um QR ou um link novo desconta o que os dois esperam.
  const cartao = somasDoCartao(cartaoDaVenda.cartoes);
  const cartaoPendente = cartaoDaVenda.cartoes.some(cartaoEspera);
  const pagos = somarCentavos(pagoPeloSite, pix.pago, cartao.pago);
  if (pagos > LIMITE_TECNICO_VENDA_CENTAVOS) throw new FalhaDoServico("valores do PDV");
  const aCobrar = Math.max(subtotal - descontos - pagos, 0);
  const faltaNaAsaas = Math.max(aCobrar - pix.esperando - cartao.esperando, 0);
  const valorSugerido = (faltaNaAsaas / 100).toFixed(2).replace(".", ",");

  return (
    <MoldeReal sessao={sessao}>
      <TituloPagina sobretitulo={situacao.unidade_nome} titulo="Vender"
        acao={permissoes.has("venda.registrar") && <BotaoLink href="/reservas-do-site" prefetch={false} tamanho="sm" variante="secundario">Reservas do site</BotaoLink>} />
      {permissoes.has("connect.operar") && (
        <details className="nao-imprimir rounded-xl border border-borda bg-white px-3">
          <summary className="min-h-11 cursor-pointer py-3 text-sm font-semibold text-acao">Ora Connect · serviços e pagamentos</summary>
          <nav aria-label="Atalhos da Ora Connect" className="flex flex-wrap gap-2 pb-2">
            <BotaoLink href="/connect/ativar" prefetch={false} target="_blank" rel="noopener noreferrer" tamanho="sm" variante="secundario">Ativar chip</BotaoLink>
            <BotaoLink href="/connect/portabilidade" prefetch={false} target="_blank" rel="noopener noreferrer" tamanho="sm" variante="secundario">Portar número</BotaoLink>
            <BotaoLink href="/connect/recarga" prefetch={false} target="_blank" rel="noopener noreferrer" tamanho="sm" variante="secundario">Fazer recarga</BotaoLink>
            <BotaoLink href="/connect/linha?consulta=voz#consulta-linha" prefetch={false} target="_blank" rel="noopener noreferrer" tamanho="sm" variante="secundario">Consumo de voz</BotaoLink>
            <BotaoLink href="/connect/linha#pagamento-nogle" prefetch={false} target="_blank" rel="noopener noreferrer" tamanho="sm" variante="secundario">Consultar pagamento</BotaoLink>
            {permissoes.has("connect.gerir") && <BotaoLink href="/connect/acoes-na-nogle?acao=sms#reenviar-sms" prefetch={false} target="_blank" rel="noopener noreferrer" tamanho="sm" variante="secundario">Reenviar SMS da portabilidade</BotaoLink>}
          </nav>
          <p className="pb-3 text-xs text-suave">Abre em outra aba. Para continuar a venda, volte a esta aba.</p>
        </details>
      )}
      {/* T3c: com o cartão de fechar aberto, o erro do fechamento aparece dentro dele (a tela desce até o cartão). */}
      {erro && !caixaAFechar && <Aviso tom="perigo">{ERROS_DA_VENDA[erro]}</Aviso>}
      {textoDoParametro(parametros.caixa) === "fechado" && <Aviso tom="sucesso">Caixa fechado.</Aviso>}
      {textoDoParametro(parametros.desconto) === "pedir" && <Aviso tom="aviso">Esse desconto passa do limite: peça a aprovação do gerente ou do dono.</Aviso>}
      {textoDoParametro(parametros.cancelada) === "1" && <Aviso tom="info">Venda cancelada. Os itens voltaram para o estoque da loja.</Aviso>}
      {/* ONLINE-b: a reserva do site atendida abre a venda com a unidade reservada; a oferta anunciada obriga. */}
      {textoDoParametro(parametros.reserva) === "atendida" && (() => {
        const aviso = avisoDaReservaAtendida(textoDoParametro(parametros.anunciado), textoDoParametro(parametros.atual), textoDoParametro(parametros.pedido) === "sim",
          textoDoParametro(parametros.pago) === "sim");
        return <Aviso tom={aviso.tom}>{aviso.texto}</Aviso>;
      })()}
      {textoDoParametro(parametros.os) === "no_carrinho" && <Aviso tom="sucesso">O conserto da OS entrou no carrinho pelo valor do orçamento aprovado. Conclua a venda; depois registre a entrega na OS.</Aviso>}

      {!caixa ? (
        <Cartao titulo="Abra o seu caixa" subtitulo="Sem caixa aberto, a venda não é concluída." icone={Wallet}>
          <form action={abrirCaixa} className="flex flex-wrap items-end gap-2">
            <input type="hidden" name="chave" value={randomUUID()} />
            <label className="text-sm font-medium">{ROTULO_DO_FUNDO}<input name="fundo" inputMode="decimal" required className={campo} /></label>
            <Botao type="submit" enquanto="Abrindo o caixa…">Abrir caixa</Botao>
          </form>
        </Cartao>
      ) : caixaAFechar ? (
        // T3c: o mesmo cartão "Fechar caixa" do /caixa, no alto da tela (a barra fixa do resumo sai enquanto ele está aberto). Cada
        // pessoa fecha só o próprio caixa (o banco fecha o caixa aberto de quem pede). A venda aberta não impede: só avisa.
        <Cartao id="fechar-caixa" titulo="Fechar caixa" subtitulo="Conte o dinheiro da gaveta; diferença precisa de explicação." icone={Wallet} className="scroll-mt-24">
          {erro && <Aviso tom="perigo" className="mb-3">{ERROS_DA_VENDA[erro]}</Aviso>}
          {venda && (
            <Aviso tom="aviso" className="mb-3">
              {`Há uma venda aberta (nº ${venda.numero})${pixPendente || cartaoPendente ? " com pagamento pela Asaas esperando" : ""}. Você pode fechar o caixa assim mesmo, mas a venda só se conclui com um caixa aberto.`}
            </Aviso>
          )}
          <FormularioDoFechamento esperado={naGaveta} pendentes={saidasPendentes} voltar="/vender" />
          <p className="mt-2 flex flex-wrap gap-x-4 text-sm">
            <Link href="/vender" prefetch={false} className="inline-flex min-h-11 items-center font-semibold text-acao">Agora não</Link>
            <Link href="/caixa" prefetch={false} className="inline-flex min-h-11 items-center font-semibold text-acao">Ver o caixa completo</Link>
          </p>
        </Cartao>
      ) : (
        <p className="numeros text-xs text-suave">
          {`Caixa aberto em ${horaDoPedido(caixa.aberto_em)} · `}
          <Link href="/vender?fechar=1#fechar-caixa" prefetch={false} className="inline-flex min-h-11 items-center font-semibold text-acao">Fechar o caixa</Link>
        </p>
      )}

      {!venda ? (
        <form action={novaVenda}><input type="hidden" name="chave" value={randomUUID()} /><Botao type="submit" tamanho="lg" className="w-full" enquanto="Abrindo a venda…"><ShoppingCart aria-hidden className="size-5" /> Nova venda</Botao></form>
      ) : (
        <>
          <Cartao titulo={`Venda nº ${venda.numero}`} subtitulo={venda.situacao === "aguardando_aprovacao" ? "Aguardando aprovação de desconto" : "Em andamento"} icone={ShoppingCart}>
            {/* A busca troca só o endereço (?q=) sem recarregar a página (next/form): o carrinho fica na tela enquanto os
                resultados chegam e o botão avisa que está buscando. A chave do campo devolve a ele o termo que o servidor
                usou: depois de pôr um item a tela volta sem busca e o campo volta vazio, pronto para o próximo produto. O campo
                parte de 14rem (basis-56): no celular ele fica com a linha inteira e Câmera e Buscar descem; com flex-1 a base era
                zero, a linha nunca quebrava e, a 360 px, o campo do IMEI ficava com uns 55 px. */}
            <Form action="/vender" prefetch={false} className="flex flex-wrap items-end gap-2" role="search">
              <label className="min-w-0 grow basis-56 text-sm font-medium">Produto, código ou IMEI/ICCID<input key={busca} id="busca-pdv" name="q" defaultValue={busca} className={campo} autoComplete="off" placeholder="Ex.: Galaxy, 0042, código de barras ou IMEI completo" /></label>
              <label className="flex w-full items-center gap-2 text-sm"><input type="checkbox" name="codigo_exato" value="1" defaultChecked={modoExato} /> Conferir código de barras exato (digitado ou leitor USB/Bluetooth)</label>
              <input type="hidden" id="scanner-pdv" name="leitura" defaultValue="" />
              <LerCodigo alvo="busca-pdv" marcador="scanner-pdv" />
              <Botao type="submit" enquanto="Buscando…"><ScanLine aria-hidden className="size-4" /> Buscar</Botao>
            </Form>
            {codigoInvalido && <Aviso tom="aviso" className="mt-3">Código de barras inválido: informe de 8 a 14 dígitos, sem espaço. Desmarque a busca exata para procurar SKU, nome, IMEI ou ICCID.</Aviso>}
            {!codigoInvalido && busca && resultados.length === 0 && (embalagem?.estado === "ausente" ? (
              <Aviso tom="aviso" className="mt-3">
                {`O código ${busca} não está ligado a nenhum produto desta rede. Busque pelo nome para vender agora. `}
                {permissoes.has("catalogo.gerir")
                  ? <Link href={`/produtos/codigo?codigo=${busca}`} prefetch={false} className="inline-flex min-h-11 items-center font-semibold text-acao">Ligar a um produto</Link>
                  : "O dono ou o administrador pode ligar o código."}
              </Aviso>
            ) : embalagem?.estado === "conflito" ? <Aviso tom="perigo" className="mt-3">Código em conflito. Não venda pelo código até resolver o cadastro.</Aviso>
              : embalagem?.estado === "inativo" ? <Aviso tom="aviso" className="mt-3">Código cadastrado, mas a variação não é vendável nesta rede.</Aviso>
              : <p className="mt-3 text-sm text-suave">Nada encontrado nesta loja.</p>)}
            <ul className="mt-3 space-y-3">
              {[...new Set(resultados)].map((id) => {
                const v = variante(id);
                if (!v) return null;
                const tipo = tipoDe(id);
                const preco = precos.get(id);
                const foto = fotoDaVariante(v);
                const itensDoNumero = porNumero.data.filter((i) => i.variante_id === id);
                const itensLivres = itensDoNumero.length ? itensDoNumero.filter((i) => i.situacao === "disponivel") : (disponiveis.data ?? []).filter((i) => i.variante_id === id).slice(0, 6);
                const naRede = FISICOS.has(tipo) ? restoDaRede?.get(id) : undefined;
                return (
                  <li key={id} className="flex gap-3 rounded-xl border border-borda p-3">
                    <FotoAmpliavel {...foto} rotulo={`${v.nome} (${v.sku})`} />
                    <div className="min-w-0 flex-1 text-sm">
                      <p className="font-semibold">{v.nome}</p>
                      <p className="numeros text-xs text-suave">{v.sku} · {preco === null || preco === undefined ? "sem preço nesta loja" : brl(preco)}{FISICOS.has(tipo) ? ` · ${livre(id)} livre(s) aqui` : ""}{naRede ? ` · ${naRede.total} no resto da rede` : ""}</p>
                      {preco !== null && preco !== undefined && (tipo === "aparelho" || tipo === "chip" ? (
                        itensLivres.length ? (
                          <div className="mt-2 flex flex-wrap gap-2">
                            {itensLivres.map((i) => (
                              <form key={i.id} action={adicionarItem}>
                                <input type="hidden" name="venda" value={venda.id} /><input type="hidden" name="variante" value={id} /><input type="hidden" name="item" value={i.id} /><input type="hidden" name="chave" value={randomUUID()} />
                                <Botao type="submit" tamanho="sm" variante="secundario" className="numeros" enquanto="Adicionando…">{tipo === "chip" ? "ICCID" : "IMEI"} {final(i.imei ?? i.iccid)}</Botao>
                              </form>
                            ))}
                          </div>
                        ) : <p className="mt-1 text-xs text-aviso">Nenhum disponível nesta loja.</p>
                      ) : tipo === "acessorio" && livre(id) <= 0 ? (
                        <p className="mt-1 text-xs text-aviso">Nenhum disponível nesta loja.</p>
                      ) : (
                        <form action={adicionarItem} className="mt-2 flex items-end gap-2">
                          <input type="hidden" name="venda" value={venda.id} /><input type="hidden" name="variante" value={id} /><input type="hidden" name="chave" value={randomUUID()} />
                          <label className="text-xs font-medium">Qtd.<input name="quantidade" type="number" min={1} max={tipo === "acessorio" ? Math.min(99, livre(id)) : 99} defaultValue={1} className={`${campo} w-20`} /></label>
                          <Botao type="submit" tamanho="sm" enquanto="Adicionando…">Adicionar</Botao>
                        </form>
                      ))}
                      {/* T3a: as lojas da rede que têm livre e o atalho para o "Onde tem" do Estoque, que já faz o pedido de transferência. */}
                      {naRede && naRede.total > 0 && (
                        <details className="mt-1 text-xs">
                          <summary className="min-h-11 cursor-pointer py-3 font-semibold text-acao">Ver por loja</summary>
                          <ul className="numeros space-y-1 text-suave">
                            {naRede.lojas.filter((l) => l.disponivel > 0).map((l) => <li key={l.unidadeId}>{`${l.unidade}: ${l.disponivel} livre(s)`}</li>)}
                          </ul>
                          <Link href={`/estoque?variante=${id}#onde-tem`} prefetch={false} className="inline-flex min-h-11 items-center font-semibold text-acao">Pedir transferência</Link>
                        </details>
                      )}
                    </div>
                  </li>
                );
              })}
            </ul>
          </Cartao>

          <Cartao titulo="Carrinho">
            {itens.length === 0 ? <p className="text-sm text-suave">Busque um produto para começar.</p> : (
              <ul className="divide-y divide-borda">
                {itens.map((i) => {
                  // Tudo do item veio na leitura única: o nome e o SKU, o número do aparelho, a regra de preço (L6b: só a
                  // campanha aparece), o conserto da OS (L12c) e a situação do pedido de desconto.
                  const { variante: v, serial, regra, os, aprovacao } = i;
                  const linha = i.preco_unitario_centavos * i.quantidade;
                  const desconto = i.desconto_centavos;
                  return (
                    <li key={i.id} className="space-y-2 py-3 text-sm">
                      <div className="flex justify-between gap-2">
                        <span><strong>{os ? `Conserto da OS nº ${os.numero ?? "—"}` : (v?.nome ?? "Item")}</strong>
                          {os && <span className="block text-xs text-suave">valor do orçamento aprovado · <Link href={`/assistencia/${os.os}`} className="font-semibold text-acao">ver a OS</Link></span>}<span className="numeros block text-xs text-suave">{v?.sku} {serial ? `· ${final(serial.imei ?? serial.iccid)}` : ""} · {i.quantidade} × {brl(i.preco_unitario_centavos)}</span>
                          {i.preco_tabela_centavos !== null && <span className="numeros block text-xs text-suave">Preço-base registrado: {brl(i.preco_tabela_centavos)}</span>}
                          {regra.campanha && <span className="block text-xs font-semibold text-acao">{regra.texto}</span>}
                          {i.pago_pelo_site && <span className="mt-1 block"><Selo tom="sucesso" ponto>pago pelo site</Selo></span>}</span>
                        <span className="numeros text-right font-semibold">{brl(linha - desconto)}{desconto > 0 && <span className="block text-xs font-normal text-suave">desconto {brl(desconto)}</span>}</span>
                      </div>
                      {i.pago_pelo_site ? (
                        <div className="space-y-2">
                          <p className="text-xs text-suave">Pago pelo site: sai pelo preço pago, sem desconto, e não sai da venda.</p>
                          {/* J05 (27/12): o rascunho antigo com desconto só pode zerá-lo (o banco recusa desconto novo). */}
                          {desconto > 0 && (
                            <form action={aplicarDesconto}><input type="hidden" name="item" value={i.id} /><input type="hidden" name="desconto" value="0" />
                              <Botao type="submit" tamanho="sm" variante="secundario" enquanto="Retirando…">Retirar desconto</Botao></form>
                          )}
                        </div>
                      ) : (
                      <div className="flex flex-wrap items-end gap-2">
                        {!os && (!leituraCompletaParaPreco || pixIndisponivel || cartaoIndisponivel || pixPendente || cartaoPendente || pix.pago > 0 || cartao.pago > 0) && (
                          <p className="basis-full text-xs text-aviso">Não é possível mudar o preço até confirmar o estado do Pix e do cartão Asaas e resolver pagamentos pendentes ou pagos.</p>
                        )}
                        {!os && leituraCompletaParaPreco && !pixIndisponivel && !cartaoIndisponivel && !pixPendente && !cartaoPendente && pix.pago === 0 && cartao.pago === 0 && (
                          <form action={definirPreco} className="flex flex-wrap items-end gap-2">
                            <input type="hidden" name="item" value={i.id} />
                            <label className="text-xs font-medium">{i.quantidade > 1 ? "Preço de cada (R$)" : "Preço cobrado (R$)"}<input name="preco" inputMode="decimal" required defaultValue={(i.preco_unitario_centavos / 100).toFixed(2).replace(".", ",")} className={`${campo} min-h-11 w-28`} /></label>
                            {(desconto > 0 || aprovacao === "pendente" || aprovacao === "aprovada") ? (
                              <>
                                <p className="basis-full text-xs text-aviso">Mudar o preço zera o desconto e invalida a aprovação anterior. Confira o novo total e reaplique o desconto se necessário.</p>
                                <Botao type="submit" tamanho="sm" className="min-h-11" variante="secundario" enquanto="Mudando…">Mudar e zerar desconto</Botao>
                              </>
                            ) : <Botao type="submit" tamanho="sm" className="min-h-11" variante="secundario" enquanto="Mudando…">Mudar preço</Botao>}
                            <p className="basis-full text-xs text-suave">Para cobrar abaixo do preço cadastrado, use desconto e peça aprovação.</p>
                          </form>
                        )}
                        <form action={aplicarDesconto} className="flex items-end gap-2">
                          <input type="hidden" name="item" value={i.id} />
                          <label className="text-xs font-medium">Desconto total (R$)<input name="desconto" inputMode="decimal" required defaultValue={(desconto / 100).toFixed(2).replace(".", ",")} className={`${campo} min-h-11 w-28`} /></label>
                          <Botao type="submit" tamanho="sm" className="min-h-11" variante="secundario" enquanto="Aplicando…">Aplicar</Botao>
                        </form>
                        <form action={removerItem}><input type="hidden" name="item" value={i.id} /><Botao type="submit" tamanho="sm" variante="fantasma" enquanto="Tirando…">Tirar</Botao></form>
                        {aprovacao === "pendente" && <Selo tom="aviso" ponto>aprovação pendente</Selo>}
                        {aprovacao === "aprovada" && <Selo tom="sucesso" ponto>desconto aprovado</Selo>}
                        {aprovacao === "negada" && <Selo tom="perigo" ponto>desconto negado</Selo>}
                      </div>
                      )}
                      {!i.pago_pelo_site && desconto > 0 && aprovacao !== "pendente" && aprovacao !== "aprovada" && (
                        <details><summary className="cursor-pointer text-xs font-semibold text-acao">Pedir aprovação deste desconto</summary>
                          <form action={pedirAprovacao} className="mt-2 flex flex-wrap items-end gap-2">
                            <input type="hidden" name="item" value={i.id} />
                            <label className="min-w-0 flex-1 text-xs font-medium">Motivo<input name="motivo" required minLength={3} className={campo} /></label>
                            <Botao type="submit" tamanho="sm" enquanto="Pedindo…">Pedir</Botao>
                          </form>
                        </details>
                      )}
                    </li>
                  );
                })}
              </ul>
            )}
            <dl className="numeros mt-3 grid grid-cols-2 gap-1 border-t border-borda pt-3 text-sm">
              <dt>Subtotal</dt><dd className="text-right">{brl(subtotal)}</dd>
              <dt>Descontos</dt><dd className="text-right">− {brl(descontos)}</dd>
              <dt className="font-semibold">Total</dt><dd className="text-right text-lg font-bold">{brl(subtotal - descontos)}</dd>
              {pagoPeloSite > 0 && <><dt className="text-sucesso">Pago pelo site</dt><dd className="text-right text-sucesso">− {brl(pagoPeloSite)}</dd></>}
              {pix.pago > 0 && <><dt className="text-sucesso">Pago no Pix pela Asaas</dt><dd className="text-right text-sucesso">− {brl(pix.pago)}</dd></>}
              {cartao.pago > 0 && <><dt className="text-sucesso">Pago no cartão pela Asaas</dt><dd className="text-right text-sucesso">− {brl(cartao.pago)}</dd></>}
              {pagoPeloSite + pix.pago + cartao.pago > 0 && <><dt className="font-semibold">A cobrar</dt><dd className="text-right font-semibold">{brl(aCobrar)}</dd></>}
            </dl>
          </Cartao>

          {itens.length > 0 && <h2 id="pagamento-pdv" className="scroll-mt-24 text-lg font-semibold" tabIndex={-1}>Pagamento</h2>}
          {/* PAY-015a (a D-062: "pagamento oficial da loja será a asaas"): o QR Code do Pix gerado pelo sistema. O worker cria o QR
              na Asaas e confere o pagamento a cada poucos segundos; a tela se atualiza sozinha enquanto um QR espera. */}
          {itens.length > 0 && (pixDaVenda.ligado || pixDaVenda.pix.length > 0 || pixIndisponivel) && (
            <details open={pixDaVenda.pix.length > 0 || pixIndisponivel} className="rounded-cartao border border-borda bg-white">
              <summary className="min-h-11 cursor-pointer px-4 py-3 text-sm font-semibold text-acao">Pix pela Asaas</summary>
              <div className="space-y-2 px-4 pb-4">
                <p className="text-xs text-suave">QR Code para o cliente pagar no app do banco. O pagamento confirmado entra sozinho na venda.</p>
                {pixIndisponivel && <Aviso tom="aviso">Não deu para ler o Pix da Asaas agora. Recarregue a tela em instantes.</Aviso>}
                {pixPendente && <AtualizarEnquantoEspera aviso="Esperando o Pix…" />}
                {pixDaVenda.pix.length > 0 && (
                  <ul className="space-y-3" aria-label="Pix desta venda">
                    {pixDaVenda.pix.map((p) => {
                      const s = SITUACOES_DO_PIX[p.situacao];
                      const semPrazoValido = p.situacao === "aguardando" && !(Date.parse(p.expira_em ?? "") > instante);
                      return (
                        <li key={p.id} className="rounded-xl border border-borda p-3 text-sm">
                          <p className="flex flex-wrap items-center gap-2">
                            <span className="numeros font-semibold">{brl(p.valor_centavos)}</span>
                            <Selo tom={s.tom} ponto>{s.rotulo}</Selo>
                            {p.situacao === "pago" && horaDe(p.pago_em) && <span className="text-xs text-suave">às {horaDe(p.pago_em)}</span>}
                          </p>
                          {semPrazoValido && <p className="text-aviso">Pix sem prazo válido. Confira na Asaas antes de cobrar novamente.</p>}
                          {!semPrazoValido && p.situacao === "aguardando" && (p.imagem || p.copia_e_cola) && (
                            <div className="mt-2 flex flex-wrap items-start gap-3">
                              {p.imagem && (
                                /* eslint-disable-next-line @next/next/no-img-element -- o PNG fornecido pela Asaas só enquanto espera */
                                <img src={`data:image/png;base64,${p.imagem}`} alt={`QR Code do Pix de ${brl(p.valor_centavos)}`} className="size-52 max-w-full rounded-lg border border-borda bg-white p-1" />
                              )}
                              <div className="min-w-0 flex-1 space-y-2">
                                <p className="text-xs text-suave">
                                  {p.imagem ? "Leia o QR Code no app do banco." : "Copie o código para pagar no app do banco."}
                                  {p.imagem && p.copia_e_cola ? " Ou copie o código abaixo." : ""}
                                  {horaDe(p.expira_em) ? ` Válido até ${horaDe(p.expira_em)}.` : ""}
                                </p>
                                {p.copia_e_cola && <textarea readOnly defaultValue={p.copia_e_cola} aria-label="Pix copia e cola" className="numeros h-20 w-full rounded-botao border border-borda bg-white p-2 text-xs" />}
                              </div>
                            </div>
                          )}
                          {p.situacao === "criando" && <p className="mt-1 text-xs text-suave">O servidor está gerando o QR Code na Asaas: ele aparece aqui em alguns segundos.</p>}
                          {p.situacao === "cancelando" && <p className="mt-1 text-xs">Cancelando na Asaas: até a exclusão ser confirmada o cliente ainda pode pagar este QR, então o valor dele não entra num QR ou link novo. Se for pago, entra como pago.</p>}
                          {p.situacao === "falhou" && p.ultima_falha && <p className="mt-1 text-xs">{p.ultima_falha}</p>}
                          {p.divergencia && <p className="mt-1 text-xs text-perigo">{p.divergencia}</p>}
                          {(p.situacao === "criando" || p.situacao === "aguardando") && (
                            <form action={cancelarPixAsaas} className="mt-2">
                              <input type="hidden" name="pix" value={p.id} />
                              <Botao type="submit" tamanho="sm" variante="fantasma" enquanto="Cancelando…">Cancelar este QR Code</Botao>
                            </form>
                          )}
                        </li>
                      );
                    })}
                  </ul>
                )}
                {pixDaVenda.ligado ? faltaNaAsaas > 0 && (
                  <form action={pedirPixAsaas} className="mt-3 flex flex-wrap items-end gap-2">
                    <input type="hidden" name="venda" value={venda.id} /><input type="hidden" name="chave" value={randomUUID()} />
                    <label className="text-sm font-medium">Valor no Pix (R$)<input name="valor" inputMode="decimal" required defaultValue={valorSugerido} className={`${campo} w-36`} /></label>
                    <Botao type="submit" enquanto="Pedindo o QR Code…"><QrCode aria-hidden className="size-4" /> Gerar QR Code do Pix</Botao>
                  </form>
                ) : !pixIndisponivel && (
                  <p className="mt-2 text-xs text-suave">O Pix pela Asaas está desligado agora (o servidor confere a conta da Asaas a cada minuto). Use o Pix direto ou a maquininha.</p>
                )}
              </div>
            </details>
          )}

          {/* PAY-015b (a D-062): o cartão pela Asaas. O worker cria o link de pagamento só no cartão e confere as cobranças; o
              cliente paga no celular dele, na página da Asaas (o número do cartão não passa pelo sistema). */}
          {itens.length > 0 && (cartaoDaVenda.ligado || cartaoDaVenda.cartoes.length > 0 || cartaoIndisponivel) && (
            <details open={cartaoDaVenda.cartoes.length > 0 || cartaoIndisponivel} className="rounded-cartao border border-borda bg-white">
              <summary className="min-h-11 cursor-pointer px-4 py-3 text-sm font-semibold text-acao">Cartão pela Asaas</summary>
              <div className="space-y-2 px-4 pb-4">
                <p className="text-xs text-suave">Link para o cliente pagar no cartão pelo celular. O número do cartão não passa pelo PDV.</p>
                {cartaoIndisponivel && <Aviso tom="aviso">Não deu para ler o cartão da Asaas agora. Recarregue a tela em instantes.</Aviso>}
                {cartaoPendente && !pixPendente && <AtualizarEnquantoEspera aviso="Esperando o cartão…" />}
                {cartaoDaVenda.cartoes.length > 0 && (
                  <ul className="space-y-3" aria-label="Cartões desta venda">
                    {cartaoDaVenda.cartoes.map((c) => {
                      const s = SITUACOES_DO_CARTAO[c.situacao];
                      return (
                        <li key={c.id} className="rounded-xl border border-borda p-3 text-sm">
                          <p className="flex flex-wrap items-center gap-2">
                            <span className="numeros font-semibold">{brl(c.valor_centavos)}</span>
                            <Selo tom={s.tom} ponto>{s.rotulo}</Selo>
                            {c.situacao === "pago" && c.cartao_final && <span className="text-xs text-suave">{`${c.cartao_bandeira ?? "Cartão"} final ${c.cartao_final}`}</span>}
                            {c.situacao === "pago" && horaDe(c.pago_em) && <span className="text-xs text-suave">às {horaDe(c.pago_em)}</span>}
                          </p>
                          {c.situacao === "aguardando" && c.link_url && (
                            <div className="mt-2 flex flex-wrap items-start gap-3">
                              <QrCodeDoLink texto={c.link_url} rotulo={`QR Code do pagamento no cartão de ${brl(c.valor_centavos)}`} className="size-52 rounded-lg border border-borda bg-white p-1" />
                              <div className="min-w-0 flex-1 space-y-2">
                                <p className="text-xs text-suave">{`O cliente aponta a câmera do celular para o QR Code e paga no cartão${horaDe(c.expira_em) ? ` (vale até ${horaDe(c.expira_em)})` : ""}. Ou abra o pagamento no celular dele:`}</p>
                                <a href={c.link_url} target="_blank" rel="noreferrer noopener" className="text-xs font-semibold text-acao underline">Abrir o pagamento no cartão</a>
                              </div>
                            </div>
                          )}
                          {c.situacao === "criando" && <p className="mt-1 text-xs text-suave">O servidor está gerando o link na Asaas: o QR Code aparece aqui em alguns segundos.</p>}
                          {c.situacao === "cancelando" && <p className="mt-1 text-xs">Cancelando na Asaas: até a desativação ser confirmada o cliente ainda pode pagar este link, então o valor dele não entra num QR ou link novo. Se for pago, entra como pago.</p>}
                          {c.situacao === "falhou" && c.ultima_falha && <p className="mt-1 text-xs">{c.ultima_falha}</p>}
                          {c.divergencia && <p className="mt-1 text-xs text-perigo">{c.divergencia}</p>}
                          {(c.situacao === "criando" || c.situacao === "aguardando") && (
                            <form action={cancelarCartaoAsaas} className="mt-2">
                              <input type="hidden" name="cartao" value={c.id} />
                              <Botao type="submit" tamanho="sm" variante="fantasma" enquanto="Cancelando…">Cancelar este link</Botao>
                            </form>
                          )}
                        </li>
                      );
                    })}
                  </ul>
                )}
                {cartaoDaVenda.ligado ? faltaNaAsaas > 0 && (
                  <form action={pedirCartaoAsaas} className="mt-3 flex flex-wrap items-end gap-2">
                    <input type="hidden" name="venda" value={venda.id} /><input type="hidden" name="chave" value={randomUUID()} />
                    <label className="text-sm font-medium">Valor no cartão (R$)<input name="valor" inputMode="decimal" required defaultValue={valorSugerido} className={`${campo} w-36`} /></label>
                    <Botao type="submit" enquanto="Pedindo o link…"><CreditCard aria-hidden className="size-4" /> Gerar QR Code do cartão</Botao>
                  </form>
                ) : !cartaoIndisponivel && (
                  <p className="mt-2 text-xs text-suave">O cartão pela Asaas está desligado agora (o servidor fala com a Asaas a cada minuto). Use a maquininha.</p>
                )}
              </div>
            </details>
          )}

          {itens.length > 0 && (
            <Cartao titulo="Registrar e concluir" subtitulo="Adicione cada forma usada pelo cliente. Os pagamentos confirmados pela Asaas já entram na venda.">
              <form action={concluirVenda} className="space-y-3">
                <input type="hidden" name="venda" value={venda.id} /><input type="hidden" name="chave" value={randomUUID()} />
                <FormasDePagamento total={aCobrar} pagoPeloSite={pagoPeloSite} pagoNoPix={pix.pago} pagoNoCartao={cartao.pago} valorDosCelulares={valorDosCelulares} opcoes={OPCOES_DE_PAGAMENTO}
                  terminais={terminais.flatMap((m) => ehProvedorManual(m.provedor) ? [{ id: m.id, provedor: m.provedor, rotulo: `${m.apelido} · ${PROVEDORES_MANUAIS[m.provedor]} ${m.identificador}` }] : [])} />
                <IdentificarCliente>
                  {permissoes.has("cliente.buscar") && (
                    <div>
                      <p className="mb-1 text-xs font-semibold">Cliente da rede: CPF ou telefone completos</p>
                      <BuscaDeCliente modo="escolher" />
                    </div>
                  )}
                  <div className="grid gap-2 sm:grid-cols-2">
                    <label className="text-xs font-medium">Nome do cliente (opcional)<input name="cliente_nome" className={campo} /></label>
                    <label className="text-xs font-medium">E-mail do cliente (opcional)<input name="cliente_email" type="email" className={campo} /></label>
                  </div>
                </IdentificarCliente>
                {pixDaVenda.pix.some((p) => (p.situacao === "vencido" || p.situacao === "cancelado") && p.divergencia) && (
                  <Aviso tom="aviso">Há uma divergência em um Pix vencido ou cancelado. Confira o pagamento na Asaas antes de cobrar novamente.</Aviso>
                )}
                <BotaoConfirmar className="w-full" enquanto="Confirmando a venda no sistema…" disabled={!caixa || venda.situacao === "aguardando_aprovacao" || pixPendente || cartaoPendente}>Concluir venda</BotaoConfirmar>
                {!caixa && <p className="text-xs text-aviso">Abra o caixa para concluir.</p>}
                {pixPendente && <p className="text-xs text-aviso">Há um Pix pela Asaas esperando: espere o pagamento ou cancele o QR Code para concluir.</p>}
                {cartaoPendente && <p className="text-xs text-aviso">Há um cartão pela Asaas esperando: espere o pagamento ou cancele o link para concluir.</p>}
              </form>
            </Cartao>
          )}

          {pagoPeloSite > 0 || pix.pago > 0 || cartao.pago > 0 ? (
            <p className="text-xs text-suave">{`${pagoPeloSite > 0 ? "Pedido pago pelo site" : pix.pago > 0 ? "Venda com Pix pela Asaas pago" : "Venda com cartão pela Asaas pago"}: esta venda não se cancela por aqui. Se o cliente desistir, o estorno é pelo painel da Asaas; depois do estorno, a venda pode ser cancelada.`}</p>
          ) : (
          <details className="text-sm"><summary className="cursor-pointer font-semibold text-perigo">Cancelar esta venda</summary>
            <form action={cancelarVenda} className="mt-2 flex flex-wrap items-end gap-2">
              <input type="hidden" name="venda" value={venda.id} />
              <label className="min-w-0 flex-1 text-xs font-medium">Motivo<input name="motivo" required minLength={3} className={campo} /></label>
              <Botao type="submit" tamanho="sm" variante="perigo" enquanto="Cancelando…">Cancelar venda</Botao>
            </form>
          </details>
          )}
          {itens.length > 0 && !caixaAFechar && (
            <>
              <div aria-hidden="true" className="h-[calc(4rem+env(safe-area-inset-bottom))] lg:hidden" />
              {/* NavegacaoCelular ocupa 68 px + a folga de 12 px; este resumo fica acima dos dois. */}
              <aside aria-label="Resumo da venda" className="nao-imprimir fixed inset-x-0 bottom-[calc(5.5rem+env(safe-area-inset-bottom))] z-20 border-t border-borda bg-white/95 px-4 py-2 backdrop-blur lg:hidden">
                <div className="mx-auto flex max-w-xl items-center justify-between gap-3">
                  <div className="min-w-0 text-sm">
                    <p className="text-xs text-suave">{`${quantidadeNoCarrinho} ${quantidadeNoCarrinho === 1 ? "item" : "itens"} · total`}</p>
                    <strong className="numeros text-lg">{brl(subtotal - descontos)}</strong>
                  </div>
                  <Link href="#pagamento-pdv" className={classeBotao("primario", "md")}>Pagamento</Link>
                </div>
              </aside>
            </>
          )}
        </>
      )}
    </MoldeReal>
  );
}
