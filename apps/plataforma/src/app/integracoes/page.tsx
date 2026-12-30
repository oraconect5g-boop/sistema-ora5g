import { classeCampo as campo } from "../../componentes/estilo-de-campo";
import { BookOpen, KeyRound, OctagonAlert, PlugZap, ServerCog, ShieldAlert, ShieldCheck } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";

import {
  CONTROLES_FORA_DA_CENTRAL, FORA_DA_CENTRAL, montarCentral, TIPOS_DA_CHAVE_DA_NOGLE, type CartaoDaCentral, type TipoDaChaveDaNogle, type VariavelNoCartao,
} from "@ora5g/dominio/integracoes";

import { Guias } from "../../componentes/Guias";
import { MoldeReal } from "../../componentes/MoldeReal";
import { Aviso, Botao, Cartao, Indicador, ListaDados, Progresso, Selo, TituloPagina } from "../../componentes/ui";
import { permite } from "../../lib/acesso/molde";
import { FalhaDoServico, obterSessao } from "../../lib/acesso/sessao";
import { agora } from "../../lib/formato";
import {
  CENTRAL, ERRO_DA_ASAAS, ERROS_DA_CENTRAL, NOMES_DA_CENTRAL, OK_DA_CENTRAL, SITUACOES, TAMANHO_MAXIMO, erroDoWorker, lerCentral, momento, outrasQueUsam,
  situacaoDaNogle, situacaoDaConfiguracao, ultimaLeituraDaNogle, type SituacaoDaNogle,
} from "../../lib/integracoes/central";
import { chaveDoCatalogo, textoDoParametro, type ValorDeParametro } from "../../lib/parametros";
import { gravarChave, gravarTipoDaNogle } from "./acoes";

export const metadata: Metadata = { title: "Central de integrações" };
export const dynamic = "force-dynamic";


const rotulo = "block text-sm font-medium";

type Sessao = Awaited<ReturnType<typeof obterSessao>>;

/**
 * A Nogle funcionando (15/12/2026): a última leitura do estoque que o servidor gravou, a mesma da /connect/chips, só da rede
 * da loja do turno, que é a da central (a RLS deixa quem é dono de duas redes ler as duas). Qualquer falha volta como erro,
 * "não deu para ler": a central abre do mesmo jeito, porque é nela que se conserta a chave.
 */
async function ultimaLeituraDaRede({ supabase, situacao }: Sessao): Promise<{ data: unknown; error: unknown }> {
  try {
    const loja = await supabase.from("unidades").select("organizacao_id").eq("id", situacao.unidade_id).maybeSingle();
    if (loja.error || !loja.data) return { data: null, error: loja.error ?? "sem loja" };
    return await supabase.from("connect_leituras_nogle").select("lida_em, falhas").eq("organizacao_id", loja.data.organizacao_id)
      .order("lida_em", { ascending: false }).limit(1);
  } catch {
    return { data: null, error: "falha" };
  }
}

/** O nome de quem cuida de cada parte que fica fora da central (as razões vêm de @ora5g/dominio/integracoes). */
const NOMES_FORA_DA_CENTRAL: Readonly<Record<string, string>> = {
  supabase: "Banco (Supabase)", web_push: "Avisos no celular (Web Push)", email: "E-mail (SMTP)", monitoramento: "Monitoramento de erros",
  meta_comercio: "Feed do catálogo da Meta", google_merchant: "Feed do Google Merchant Center",
};

// A central de integrações do Dono (INTEG-CENTRAL, 03/12/2026; ADR-026): um cartão por integração, com a situação
// (aguardando chave, ligada ou com erro), o que falta, a documentação oficial e o campo para colar cada chave. A chave
// colada vai ao cofre do banco (Supabase Vault) pela função do banco e nunca volta: a tela mostra só o final e a data.
// Só o Dono abre; o banco recusa os outros papéis do mesmo jeito.
export default async function CentralDeIntegracoes({ searchParams }: {
  searchParams: Promise<{ ok?: ValorDeParametro; erro?: ValorDeParametro; nome?: ValorDeParametro }>;
}) {
  const parametros = await searchParams;
  const sessao = await obterSessao({ exigirLoja: true });

  if (!permite(sessao, "integracoes.chaves")) {
    // O Dono sem a permissão: o banco desta instalação ainda não tem a central (a migration não foi aplicada).
    const dono = sessao.molde.vinculos.some((v) => v.papel === "dono");
    return (
      <MoldeReal sessao={sessao}>
        <Cartao nivelDoTitulo={1} titulo="Sem permissão" icone={ShieldAlert}>
          <p className="text-sm text-suave">Só o Dono cola e troca as chaves das integrações. O banco também recusa, mesmo que alguém digite o endereço.</p>
          {dono && <p className="mt-2 text-sm text-suave">O banco desta instalação ainda não tem a central de integrações: as chaves continuam no servidor, como antes.</p>}
        </Cartao>
      </MoldeReal>
    );
  }

  const [resposta, leituras] = await Promise.all([sessao.supabase.rpc("integracoes_central"), ultimaLeituraDaRede(sessao)]);
  if (resposta.error) throw new FalhaDoServico("integracoes");
  const { chaves, relato } = lerCentral(resposta.data);
  const cartoes = montarCentral(CENTRAL, chaves, relato);
  const nogle = situacaoDaNogle(ultimaLeituraDaNogle(leituras), agora(), chaves);

  const ok = chaveDoCatalogo(OK_DA_CENTRAL, parametros.ok);
  const erro = chaveDoCatalogo(ERROS_DA_CENTRAL, parametros.erro);
  const nomeDoParametro = textoDoParametro(parametros.nome);
  const emFoco = nomeDoParametro && NOMES_DA_CENTRAL.has(nomeDoParametro) ? nomeDoParametro : null;
  const contar = (situacao: ReturnType<typeof situacaoDaConfiguracao>) => cartoes.filter((c) => situacaoDaConfiguracao(c) === situacao).length;
  const noCofre = chaves.filter((c) => NOMES_DA_CENTRAL.has(c.nome)).length;

  // T5h: a central é uma guia da tela "Equipe e lojas", com a mesma largura da Equipe e das Lojas (trocar de guia não mexe
  // no topo); antes era max-w-5xl.
  return (
    <MoldeReal sessao={sessao}>
      <TituloPagina
        titulo="Central de integrações"
        subtitulo="As chaves de cada integração num lugar só. A chave colada vai direto para o cofre do banco e não volta à tela: daqui em diante, só o final e a data."
      />
      <Guias tela="equipe" ativa="/integracoes" sessao={sessao} />
      {ok && <Aviso tom={ok === "tipo_secundaria" ? "aviso" : "sucesso"} className="mb-4" titulo={emFoco ?? undefined}>{OK_DA_CENTRAL[ok]}</Aviso>}
      {erro && <Aviso tom="perigo" className="mb-4" titulo={emFoco ?? undefined}>{ERROS_DA_CENTRAL[erro]}</Aviso>}
      {relato === null ? (
        <Aviso tom="info" className="mb-4" titulo="O servidor ainda não conferiu as integrações">
          A situação abaixo só comprova o cadastro no cofre. Configurações no servidor ainda não conferidas não são chaves faltantes. Não recadastre uma chave que já forneceu.
        </Aviso>
      ) : (
        <p className="mb-4 text-sm text-suave">{`Última conferência do servidor: ${momento(relato.relatado_em)}.`}</p>
      )}

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Indicador rotulo="Com configuração conferida" valor={`${contar("ligada")} de ${cartoes.length}`} icone={PlugZap} />
        <Indicador rotulo="Aguardando chave" valor={contar("aguardando_chave")} icone={KeyRound} tom={contar("aguardando_chave") ? "atencao" : "neutro"} />
        <Indicador rotulo="Com erro" valor={contar("com_erro")} icone={OctagonAlert} tom={contar("com_erro") ? "ruim" : "neutro"} />
        <Indicador rotulo="Sem conferência" valor={contar("sem_conferencia")} icone={ShieldCheck} detalhe={`${noCofre} registros no cofre`} />
      </div>

      <ul className="mt-4 grid gap-4 lg:grid-cols-2">
        {cartoes.map((cartao) => (
          <li key={cartao.item.id} id={`integracao-${cartao.item.id}`} className="min-w-0 scroll-mt-24">
            <CartaoDaIntegracao cartao={cartao} emFoco={emFoco} nogle={cartao.item.id === "nogle" ? nogle : undefined} />
          </li>
        ))}
        <li id="integracao-nfse-asaas" className="min-w-0 scroll-mt-24">
          <CartaoNfse chave={cartoes.find(c => c.item.id === "pagamento_online")?.variaveis.find(v => v.nome === "ASAAS_API_KEY")} />
        </li>
      </ul>

      <Cartao titulo="O que fica fora da central" subtitulo="Continua no servidor, como antes." icone={ServerCog} className="mt-4">
        <ListaDados itens={[
          ...Object.entries(FORA_DA_CENTRAL).map(([id, razao]) => [NOMES_FORA_DA_CENTRAL[id] ?? id, razao] as const),
          ...Object.entries(CONTROLES_FORA_DA_CENTRAL).map(([id, nomes]) => [
            `Controles da ${CENTRAL.find((i) => i.id === id)?.nome ?? id}`,
            <span key={id}>ligam ou desligam operações, não são chaves: <span className="break-all">{nomes.join(", ")}</span></span>,
          ] as const),
        ]} />
      </Cartao>
    </MoldeReal>
  );
}

// O cartão de NFS-e é informativo: compartilha a única credencial do Asaas e não conta
// como uma integração conferida. Nenhuma forma de gravação de chave aqui.
function CartaoNfse({ chave }: { chave?: VariavelNoCartao }) {
  return <Cartao titulo={<span className="flex flex-wrap items-center gap-2">NFS-e de serviços: Asaas <Selo tom="neutro" ponto>Emissão não habilitada</Selo></span>} icone={PlugZap} className="h-full">
    <p className="text-sm">{chave?.noCofre ? "Chave de API Asaas cadastrada no cofre." : chave?.noServidor ? "Chave de API Asaas identificada no servidor." : "Cadastro da chave de API Asaas ainda não comprovado."} A NFS-e usa essa mesma credencial, não uma chave fiscal adicional.</p>
    <p className="mt-2 text-xs text-suave">A transmissão e o retorno fiscal dependem de adaptador e habilitação do estabelecimento: conta emissora, permissões fiscais, município, serviço e tributação aplicável. Cadastro da chave não prova autorização de emissão.</p>
    <p className="mt-3 text-sm"><Link href="/integracoes#integracao-pagamento_online" className="font-semibold underline">Ver a chave de API Asaas</Link>{" · "}<Link href="/notas" className="font-semibold underline">Abrir fila de notas</Link></p>
    <p className="mt-2 text-sm"><a href="https://docs.asaas.com/docs/notas-fiscais" target="_blank" rel="noopener noreferrer" className="font-semibold underline">Documentação de NFS-e</a></p>
  </Cartao>;
}

function CartaoDaIntegracao({ cartao, emFoco, nogle }: { cartao: CartaoDaCentral; emFoco: string | null; nogle?: SituacaoDaNogle }) {
  const { item, faltando, erro, conferidaEm, aConferir } = cartao;
  const estado = situacaoDaConfiguracao(cartao);
  const semConferencia = estado === "sem_conferencia";
  const selo = semConferencia ? { texto: "Não conferida", tom: "neutro" as const } : SITUACOES[estado];
  const fiscal = item.id === "fiscal";
  const ehAsaas = item.id === "pagamento_online";
  const ehNogle = item.id === "nogle";
  // Asaas (14/12/2026): o ambiente sai da chave e o e-mail dos avisos só aparece enquanto falta ou com o cartão em erro (um
  // e-mail torto, gravado antes ou posto no servidor, precisa de onde ser trocado); gravado e sem erro, fica só a chave de API.
  const escondeEmail = ehAsaas && estado !== "com_erro";
  const variaveis = escondeEmail ? cartao.variaveis.filter((v) => v.nome !== "ASAAS_EMAIL_DOS_AVISOS" || !(v.noCofre || v.noServidor)) : cartao.variaveis;
  const obrigatorias = variaveis.filter((v) => !v.opcional);
  const presentes = obrigatorias.filter((v) => v.noCofre || v.noServidor).length;
  const focoAqui = emFoco !== null && item.variaveis.includes(emFoco);
  // Nogle (15/12/2026): o tipo da chave tem a escolha fechada dele; o formulário de colar fica com as outras variáveis.
  const colaveis = variaveis;
  const naColagem = (nome: string) => colaveis.some((v) => v.nome === nome);
  const focoNaColagem = emFoco !== null && naColagem(emFoco);
  const primeira = focoNaColagem ? emFoco : (faltando.find(naColagem) ?? colaveis[0]?.nome);
  return (
    <Cartao
      titulo={<span className="flex flex-wrap items-center gap-2">{item.nome}<Selo tom={selo.tom} ponto>{(fiscal || ehAsaas || ehNogle) && estado === "ligada" ? "Configuração conferida" : selo.texto}</Selo></span>}
      subtitulo={item.quemFornece ? `Quem fornece: ${item.quemFornece}` : undefined}
      icone={PlugZap}
      className={`h-full ${focoAqui ? "ring-2 ring-acao/40" : ""}`}
    >
      {semConferencia ? <p className="text-sm text-suave">Cadastro e configuração do servidor ainda não conferidos. Isso não prova falta de chave nem conexão com o provedor.</p> : <div className="flex items-center gap-3">
        <Progresso valor={(presentes / Math.max(1, obrigatorias.length)) * 100} rotulo={`Configuração de ${item.nome}`} />
        <span className="numeros shrink-0 text-xs font-semibold text-suave">{`${presentes} de ${obrigatorias.length}`}</span>
      </div>}
      {estado === "aguardando_chave" && (
        <p className="mt-3 text-sm text-aviso">Falta: <span className="break-all font-semibold">{faltando.map((nome) => ehAsaas ? rotuloAsaas(nome) : ehNogle ? rotuloNogle(nome) : nome).join(", ")}</span>.</p>
      )}
      {estado === "com_erro" && <Aviso tom="perigo" className="mt-3">{ehAsaas && erro === "formato" ? ERRO_DA_ASAAS : erroDoWorker(erro)}</Aviso>}
      <p className="mt-2 text-xs text-suave">
        {conferidaEm ? `Conferida pelo servidor em ${momento(conferidaEm)}.` : "Ainda não conferida pelo servidor."}
        {aConferir && conferidaEm && " Há configuração gravada após a conferência; precisa conferir de novo."}
      </p>
      {(ehNogle || ehAsaas) && <p className="text-xs text-suave">Conferência de configuração não é autenticação, confirmação de pagamento ou autorização de operação no provedor.</p>}
      {nogle && (
        <Aviso tom={nogle.tom} titulo={nogle.titulo} className="mt-3">
          {nogle.texto}{" "}
          <Link href="/connect/chips" className="font-semibold underline underline-offset-2">Ver os chips na Nogle</Link>
        </Aviso>
      )}
      <p className="mt-3 text-sm">
        {item.documentacao ? (
          <a href={item.documentacao} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-9 items-center gap-1.5 font-semibold text-acao underline-offset-2 hover:underline">
            <BookOpen aria-hidden className="size-4" /> Documentação oficial
          </a>
        ) : (
          fiscal ? (
            <span className="text-suave">NF-e modelo 55 de mercadorias: Base ERP. Cadastro, URL e ambiente são configuração técnica; o token do Base ERP não é a chave da NFS-e Asaas. A transmissão e o retorno fiscal dependem de adaptador e habilitação do estabelecimento. <Link href="/notas" className="font-semibold underline">Abrir fila de notas</Link></span>
          ) : <span className="text-suave">Documentação oficial ainda não vinculada.</span>
        )}
      </p>

      {ehNogle ? <>
        <ConfigurarTipoDaNogle variavel={variaveis.find((v) => v.nome === "NOGLE_AUTH_KEY_TYPE")} />
        <ConfigurarNogle variaveis={variaveis} emFoco={emFoco} semConferencia={semConferencia} />
      </> : <>
      <ul className="mt-3 divide-y divide-borda/70 rounded-xl border border-borda/70">
        {variaveis.map((v) => <LinhaDaVariavel key={v.nome} variavel={v} outras={outrasQueUsam(v.nome, item.id)} nomeVisivel={ehAsaas ? rotuloAsaas(v.nome) : undefined} semConferencia={semConferencia} />)}
      </ul>
      {ehAsaas ? <ConfigurarAsaas variaveis={variaveis} emFoco={emFoco} /> : (
      <details className="group mt-3 rounded-xl border border-borda/70" open={focoNaColagem}>
        <summary className="flex min-h-11 cursor-pointer list-none items-center gap-2 px-3 text-sm font-semibold text-acao">
          <KeyRound aria-hidden className="size-4" /> Colar ou trocar uma chave
        </summary>
        <form action={gravarChave} className="grid gap-3 px-3 pb-3">
          <input type="hidden" name="integracao" value={item.id} />
          <label className={rotulo}>Variável
            <select name="nome" required defaultValue={primeira} className={campo}>
              {colaveis.map((v) => <option key={v.nome} value={v.nome}>{v.noCofre ? `${v.nome} (trocar)` : v.nome}</option>)}
            </select>
          </label>
          <label className={rotulo}>Chave
            <input
              name="valor" type="password" required maxLength={TAMANHO_MAXIMO} autoComplete="off" autoCapitalize="none" autoCorrect="off"
              spellCheck={false} placeholder="Cole aqui" className={campo}
            />
          </label>
          <p className="text-xs text-suave">Vai direto para o cofre e não volta à tela. Gravar pede a senha digitada nos últimos 30 minutos.</p>
          <Botao type="submit" enquanto="Gravando…"><KeyRound aria-hidden className="size-4" /> Gravar no cofre</Botao>
        </form>
      </details>
      )}
      </>}
    </Cartao>
  );
}

/** O que cada tipo da chave da Nogle quer dizer (os valores e a ordem são os da regra do worker, em @ora5g/dominio/integracoes). */
const NOTAS_DOS_TIPOS_DA_NOGLE = {
  marca: "o da Ora, sem chave secundária",
  franquia: "pede a chave secundária",
  pdv: "pede a chave secundária",
} satisfies Record<TipoDaChaveDaNogle, string>;

// Nogle (15/12/2026): o tipo da chave é uma escolha fechada, com o da Ora (marca) já marcado, no lugar do campo livre (um
// valor fora da lista parou a Ora Connect); o servidor confere de novo antes de gravar. O tipo gravado não volta à tela
// (curto demais para mostrar o final), então a escolha abre sempre em marca.
function ConfigurarTipoDaNogle({ variavel }: { variavel: VariavelNoCartao | undefined }) {
  const temTipo = variavel !== undefined && (variavel.noCofre !== null || variavel.noServidor);
  return (
    <details className="group mt-3 rounded-xl border border-borda/70" open={true}>
      <summary className="flex min-h-11 cursor-pointer list-none items-center gap-2 px-3 text-sm font-semibold text-acao">
        <KeyRound aria-hidden className="size-4" /> {temTipo ? "Trocar o tipo da chave" : "Escolher o tipo da chave"}
      </summary>
      <form action={gravarTipoDaNogle} className="grid gap-3 px-3 pb-3">
        <p className="text-sm text-suave">{temTipo ? "Tipo cadastrado; valor anterior não exibido." : "Tipo ainda não conferido."} A opção marcada é a recomendação da Ora, não a confirmação do valor salvo. Ajustar só o tipo não exige recadastrar a chave.</p>
        <fieldset className="space-y-2">
          <legend className={rotulo}>Tipo da chave</legend>
          {TIPOS_DA_CHAVE_DA_NOGLE.map((tipo) => (
            <label key={tipo} className="flex min-h-11 items-center gap-3 rounded-botao border border-borda px-3 py-2 text-sm has-[:checked]:border-acao has-[:checked]:bg-acao/5">
              <input type="radio" name="valor" value={tipo} defaultChecked={tipo === "marca"} required className="size-4 shrink-0 accent-acao" />
              <span className="min-w-0"><span className="font-semibold">{tipo}</span>{`: ${NOTAS_DOS_TIPOS_DA_NOGLE[tipo]}`}</span>
            </label>
          ))}
        </fieldset>
        <p className="text-xs text-suave">
          Marca usa somente a chave de acesso. Franquia e pdv pedem chave secundária em Configuração avançada. Gravar pede a senha digitada nos últimos 30 minutos.
        </p>
        <Botao type="submit" enquanto="Gravando…"><KeyRound aria-hidden className="size-4" /> Gravar o tipo</Botao>
      </form>
    </details>
  );
}

function rotuloNogle(nome: string) {
  switch (nome) {
    case "NOGLE_API_BASE_URL": return "Endereço técnico da API";
    case "NOGLE_AUTH_KEY_TYPE": return "Tipo da chave";
    case "NOGLE_ACCESS_KEY": return "Chave de acesso";
    case "NOGLE_SECONDARY_KEY": return "Chave secundária (somente franquia/PDV)";
    default: return nome;
  }
}

function ConfigurarNogle({ variaveis, emFoco, semConferencia }: { variaveis: readonly VariavelNoCartao[]; emFoco: string | null; semConferencia: boolean }) {
  const acesso = variaveis.find(v => v.nome === "NOGLE_ACCESS_KEY");
  const endereco = variaveis.find(v => v.nome === "NOGLE_API_BASE_URL");
  const secundaria = variaveis.find(v => v.nome === "NOGLE_SECONDARY_KEY");
  const temAcesso = acesso?.noCofre || acesso?.noServidor;
  const campoNogle = (nome: string, tipo: "password" | "url", titulo: string) => (
    <form action={gravarChave} className="grid gap-2 px-3 pb-3">
      <input type="hidden" name="integracao" value="nogle" />
      <input type="hidden" name="nome" value={nome} />
      <label className={rotulo}>{titulo}
        <input name="valor" type={tipo} required maxLength={TAMANHO_MAXIMO} autoComplete="off" autoCapitalize="none" autoCorrect="off" spellCheck={false} className={campo} />
      </label>
      <p className="text-xs text-suave">Somente para alterar este campo. Não recadastre o que já forneceu. Exige senha recente.</p>
      <Botao type="submit" enquanto="Gravando…">Salvar {titulo.toLowerCase()}</Botao>
    </form>
  );
  return <>
    {acesso && <ul className="mt-3 rounded-xl border border-borda/70"><LinhaDaVariavel variavel={acesso} outras={[]} nomeVisivel="Chave de acesso" semConferencia={semConferencia} /></ul>}
    <details className="mt-3 rounded-xl border border-borda/70" open={emFoco === "NOGLE_ACCESS_KEY"}>
      <summary className="min-h-11 cursor-pointer px-3 py-3 text-sm font-semibold text-acao">{temAcesso ? "Trocar chave de acesso (opcional)" : semConferencia ? "Cadastrar ou trocar chave de acesso, se necessário" : "Cadastrar chave de acesso"}</summary>
      {campoNogle("NOGLE_ACCESS_KEY", "password", "Chave de acesso")}
    </details>
    <details className="mt-3 rounded-xl border border-borda/70" open={emFoco === "NOGLE_API_BASE_URL" || emFoco === "NOGLE_SECONDARY_KEY"}>
      <summary className="min-h-11 cursor-pointer px-3 py-3 text-sm font-semibold text-acao">Configuração avançada</summary>
      <p className="px-3 text-sm text-suave">Endereço técnico, não é chave. A chave secundária só é usada por franquia ou PDV; não preencha para marca.</p>
      {endereco && <ul className="m-3 rounded-xl border border-borda/70"><LinhaDaVariavel variavel={endereco} outras={[]} nomeVisivel={rotuloNogle(endereco.nome)} semConferencia={semConferencia}/></ul>}
      <details open={emFoco === "NOGLE_API_BASE_URL"} className="m-3 rounded-xl border border-borda/70">
        <summary className="min-h-11 cursor-pointer p-3 text-sm font-semibold">Alterar endereço técnico</summary>
        {campoNogle("NOGLE_API_BASE_URL", "url", "Endereço técnico")}
      </details>
      <details open={emFoco === "NOGLE_SECONDARY_KEY"} className="m-3 rounded-xl border border-borda/70">
        <summary className="min-h-11 cursor-pointer p-3 text-sm font-semibold">Somente franquia ou PDV: chave secundária</summary>
        {secundaria && <ul className="m-3 rounded-xl border border-borda/70"><LinhaDaVariavel variavel={secundaria} outras={[]} nomeVisivel={rotuloNogle(secundaria.nome)} semConferencia={semConferencia}/></ul>}
        {campoNogle("NOGLE_SECONDARY_KEY", "password", "Chave secundária")}
      </details>
    </details>
  </>;
}

function rotuloAsaas(nome: string) {
  switch (nome) {
    case "ASAAS_API_KEY": return "Chave de API";
    case "ASAAS_EMAIL_DOS_AVISOS": return "E-mail de avisos";
    default: return nome;
  }
}

function ConfigurarAsaas({ variaveis, emFoco }: { variaveis: readonly VariavelNoCartao[]; emFoco: string | null }) {
  const temChave = variaveis.some((v) => v.nome === "ASAAS_API_KEY" && (v.noCofre || v.noServidor));
  const email = variaveis.find((v) => v.nome === "ASAAS_EMAIL_DOS_AVISOS");
  return (
    <>
      <details className="group mt-3 rounded-xl border border-borda/70" open={emFoco === "ASAAS_API_KEY"}>
        <summary className="flex min-h-11 cursor-pointer list-none items-center gap-2 px-3 text-sm font-semibold text-acao">
          <KeyRound aria-hidden className="size-4" /> {temChave ? "Trocar chave de API do Asaas" : "Cadastrar chave de API do Asaas"}
        </summary>
        <form action={gravarChave} className="grid gap-3 px-3 pb-3">
          <input type="hidden" name="integracao" value="pagamento_online" />
          <input type="hidden" name="nome" value="ASAAS_API_KEY" />
          <label className={rotulo}>Chave de API
            <input name="valor" type="password" required maxLength={TAMANHO_MAXIMO} autoComplete="off"
              autoCapitalize="none" autoCorrect="off" spellCheck={false} placeholder="Cole aqui" className={campo} />
          </label>
          <p className="text-xs text-suave">
            Uma chave só, para todas as funções do Asaas. Se já cadastrou, não é necessário repetir. O ambiente sai da própria chave: a de produção começa com $aact_prod_ e a
            do sandbox com $aact_hmlg_. A chave não volta à tela e a gravação exige senha recente.
          </p>
          <Botao type="submit" enquanto="Gravando…"><KeyRound aria-hidden className="size-4" /> Gravar chave no cofre</Botao>
        </form>
      </details>
      {email && (
        <details className="mt-3 rounded-xl border border-borda/70" open={emFoco === "ASAAS_EMAIL_DOS_AVISOS"}>
          <summary className="min-h-11 cursor-pointer px-3 py-3 text-sm font-semibold text-acao">{email.noCofre || email.noServidor ? "Trocar e-mail de avisos" : "Cadastrar e-mail de avisos"}</summary>
          <form action={gravarChave} className="grid gap-2 px-3 pb-3">
            <input type="hidden" name="integracao" value="pagamento_online" />
            <input type="hidden" name="nome" value="ASAAS_EMAIL_DOS_AVISOS" />
            <label className={rotulo}>E-mail de avisos
              <input name="valor" type="email" required maxLength={TAMANHO_MAXIMO} autoComplete="off"
                autoCapitalize="none" spellCheck={false} className={campo} />
            </label>
            <p className="text-xs text-suave">Contato técnico, não é uma segunda chave. A Asaas exige este e-mail para avisar se a entrega dos avisos de pagamento parar. Gravado, ele sai do cartão; volta só se faltar ou se o servidor apontar erro.</p>
            <Botao type="submit" enquanto="Gravando…">Salvar e-mail de avisos</Botao>
          </form>
        </details>
      )}
    </>
  );
}

function LinhaDaVariavel({ variavel: v, outras, nomeVisivel, semConferencia = false }: {
  variavel: VariavelNoCartao; outras: readonly string[]; nomeVisivel?: string; semConferencia?: boolean;
}) {
  const estado = v.noCofre
    ? <Selo tom={semConferencia ? "neutro" : "sucesso"} ponto>{semConferencia ? "cadastrada no cofre" : "na central"}</Selo>
    : v.noServidor ? <Selo tom="info" ponto>no servidor{semConferencia ? " (última conferência)" : ""}</Selo>
      : v.opcional ? <Selo tom="neutro">opcional</Selo>
        : semConferencia ? <Selo tom="neutro">a conferir no servidor</Selo>
        : <Selo tom="aviso" ponto>falta</Selo>;
  return (
    <li className="px-3 py-2.5">
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
        <code className="min-w-0 break-all text-[13px] font-semibold">{nomeVisivel ?? v.nome}</code>
        {estado}
      </div>
      {v.noCofre && (
        <p className="mt-1 text-xs text-suave">
          {v.noCofre.final && <><span className="numeros" aria-label={`termina em ${v.noCofre.final}`}>{`••••${v.noCofre.final}`}</span>{" · "}</>}
          {`colada em ${momento(v.noCofre.gravada_em)}${v.noCofre.gravada_por ? ` por ${v.noCofre.gravada_por}` : ""}`}
        </p>
      )}
      {outras.length > 0 && <p className="mt-1 text-xs text-suave">Serve também a: {outras.join(", ")}.</p>}
    </li>
  );
}
