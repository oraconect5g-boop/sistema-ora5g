import { BookOpen, KeyRound, OctagonAlert, PlugZap, ServerCog, ShieldAlert, ShieldCheck } from "lucide-react";
import type { Metadata } from "next";

import { CONTROLES_FORA_DA_CENTRAL, FORA_DA_CENTRAL, montarCentral, type CartaoDaCentral, type VariavelNoCartao } from "@ora5g/dominio/integracoes";

import { MoldeReal } from "../../componentes/MoldeReal";
import { Aviso, Botao, Cartao, Indicador, ListaDados, Progresso, Selo, TituloPagina } from "../../componentes/ui";
import { permite } from "../../lib/acesso/molde";
import { FalhaDoServico, obterSessao } from "../../lib/acesso/sessao";
import {
  CENTRAL, ERROS_DA_CENTRAL, NOMES_DA_CENTRAL, OK_DA_CENTRAL, SITUACOES, TAMANHO_MAXIMO, erroDoWorker, lerCentral, momento, outrasQueUsam,
} from "../../lib/integracoes/central";
import { chaveDoCatalogo, textoDoParametro, type ValorDeParametro } from "../../lib/parametros";
import { gravarChave } from "./acoes";

export const metadata: Metadata = { title: "Central de integrações" };
export const dynamic = "force-dynamic";

const campo = "mt-1 min-h-11 w-full rounded-botao border border-borda bg-white px-3 text-sm outline-none focus:border-acao focus:ring-2 focus:ring-acao/20";
const rotulo = "block text-sm font-medium";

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
      <MoldeReal sessao={sessao} largura="max-w-5xl">
        <Cartao nivelDoTitulo={1} titulo="Sem permissão" icone={ShieldAlert}>
          <p className="text-sm text-suave">Só o Dono cola e troca as chaves das integrações. O banco também recusa, mesmo que alguém digite o endereço.</p>
          {dono && <p className="mt-2 text-sm text-suave">O banco desta instalação ainda não tem a central de integrações: as chaves continuam no servidor, como antes.</p>}
        </Cartao>
      </MoldeReal>
    );
  }

  const resposta = await sessao.supabase.rpc("integracoes_central");
  if (resposta.error) throw new FalhaDoServico("integracoes");
  const { chaves, relato } = lerCentral(resposta.data);
  const cartoes = montarCentral(CENTRAL, chaves, relato);

  const ok = chaveDoCatalogo(OK_DA_CENTRAL, parametros.ok);
  const erro = chaveDoCatalogo(ERROS_DA_CENTRAL, parametros.erro);
  const nomeDoParametro = textoDoParametro(parametros.nome);
  const emFoco = nomeDoParametro && NOMES_DA_CENTRAL.has(nomeDoParametro) ? nomeDoParametro : null;
  const contar = (situacao: CartaoDaCentral["situacao"]) => cartoes.filter((c) => c.situacao === situacao).length;
  const noCofre = chaves.filter((c) => NOMES_DA_CENTRAL.has(c.nome)).length;

  return (
    <MoldeReal sessao={sessao} largura="max-w-5xl">
      <TituloPagina
        titulo="Central de integrações"
        subtitulo="As chaves de cada integração num lugar só. A chave colada vai direto para o cofre do banco e não volta à tela: daqui em diante, só o final e a data."
      />
      {ok && <Aviso tom="sucesso" className="mb-4" titulo={emFoco ?? undefined}>{OK_DA_CENTRAL[ok]}</Aviso>}
      {erro && <Aviso tom="perigo" className="mb-4" titulo={emFoco ?? undefined}>{ERROS_DA_CENTRAL[erro]}</Aviso>}
      {relato === null ? (
        <Aviso tom="info" className="mb-4" titulo="O servidor ainda não conferiu as integrações">
          A situação abaixo conta só as chaves coladas aqui. As que já estão no servidor (como as da Nogle) aparecem depois da
          primeira conferência do servidor, que não chama nenhum provedor.
        </Aviso>
      ) : (
        <p className="mb-4 text-sm text-suave">{`Última conferência do servidor: ${momento(relato.relatado_em)}.`}</p>
      )}

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Indicador rotulo="Ligadas" valor={`${contar("ligada")} de ${cartoes.length}`} icone={PlugZap} />
        <Indicador rotulo="Aguardando chave" valor={contar("aguardando_chave")} icone={KeyRound} tom={contar("aguardando_chave") ? "atencao" : "neutro"} />
        <Indicador rotulo="Com erro" valor={contar("com_erro")} icone={OctagonAlert} tom={contar("com_erro") ? "ruim" : "neutro"} />
        <Indicador rotulo="Chaves no cofre" valor={noCofre} icone={ShieldCheck} detalhe="só o final aparece" />
      </div>

      <ul className="mt-4 grid gap-4 lg:grid-cols-2">
        {cartoes.map((cartao) => (
          <li key={cartao.item.id} id={`integracao-${cartao.item.id}`} className="min-w-0 scroll-mt-24">
            <CartaoDaIntegracao cartao={cartao} emFoco={emFoco} />
          </li>
        ))}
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

function CartaoDaIntegracao({ cartao, emFoco }: { cartao: CartaoDaCentral; emFoco: string | null }) {
  const { item, situacao, faltando, variaveis, erro, conferidaEm, aConferir } = cartao;
  const selo = SITUACOES[situacao];
  const obrigatorias = variaveis.filter((v) => !v.opcional);
  const presentes = obrigatorias.filter((v) => v.noCofre || v.noServidor).length;
  const ehAsaas = item.id === "pagamento_online";
  const focoAqui = emFoco !== null && item.variaveis.includes(emFoco);
  const primeira = focoAqui ? emFoco : (faltando[0] ?? item.variaveis[0]);
  return (
    <Cartao
      titulo={<span className="flex flex-wrap items-center gap-2">{item.nome}<Selo tom={selo.tom} ponto>{selo.texto}</Selo></span>}
      subtitulo={item.quemFornece ? `Quem fornece: ${item.quemFornece}` : undefined}
      icone={PlugZap}
      className={`h-full ${focoAqui ? "ring-2 ring-acao/40" : ""}`}
    >
      <div className="flex items-center gap-3">
        <Progresso valor={(presentes / Math.max(1, obrigatorias.length)) * 100} rotulo={`Configuração de ${item.nome}`} />
        <span className="numeros shrink-0 text-xs font-semibold text-suave">{`${presentes} de ${obrigatorias.length}`}</span>
      </div>
      {situacao === "aguardando_chave" && (
        <p className="mt-3 text-sm text-aviso">Falta: <span className="break-all font-semibold">{faltando.map((nome) => ehAsaas ? rotuloAsaas(nome) : nome).join(", ")}</span>.</p>
      )}
      {situacao === "com_erro" && <Aviso tom="perigo" className="mt-3">{erroDoWorker(erro)}</Aviso>}
      <p className="mt-2 text-xs text-suave">
        {conferidaEm ? `Conferida pelo servidor em ${momento(conferidaEm)}.` : "Ainda não conferida pelo servidor."}
        {aConferir && conferidaEm && " Há chave colada depois: a próxima conferência diz se ela liga."}
      </p>
      <p className="mt-3 text-sm">
        {item.documentacao ? (
          <a href={item.documentacao} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-9 items-center gap-1.5 font-semibold text-acao underline-offset-2 hover:underline">
            <BookOpen aria-hidden className="size-4" /> Documentação oficial
          </a>
        ) : (
          <span className="text-suave">Documentação oficial: a definir (o provedor ainda não foi escolhido).</span>
        )}
      </p>

      <ul className="mt-3 divide-y divide-borda/70 rounded-xl border border-borda/70">
        {variaveis.map((v) => <LinhaDaVariavel key={v.nome} variavel={v} outras={outrasQueUsam(v.nome, item.id)} nomeVisivel={ehAsaas ? rotuloAsaas(v.nome) : undefined} />)}
      </ul>

      {ehAsaas ? <ConfigurarAsaas variaveis={variaveis} emFoco={emFoco} /> : (
      <details className="group mt-3 rounded-xl border border-borda/70" open={focoAqui}>
        <summary className="flex min-h-11 cursor-pointer list-none items-center gap-2 px-3 text-sm font-semibold text-acao">
          <KeyRound aria-hidden className="size-4" /> Colar ou trocar uma chave
        </summary>
        <form action={gravarChave} className="grid gap-3 px-3 pb-3">
          <input type="hidden" name="integracao" value={item.id} />
          <label className={rotulo}>Variável
            <select name="nome" required defaultValue={primeira} className={campo}>
              {variaveis.map((v) => <option key={v.nome} value={v.nome}>{v.noCofre ? `${v.nome} (trocar)` : v.nome}</option>)}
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
    </Cartao>
  );
}

function rotuloAsaas(nome: string) {
  switch (nome) {
    case "ASAAS_API_KEY": return "Chave de API";
    case "ASAAS_AMBIENTE": return "Ambiente";
    case "ASAAS_EMAIL_DOS_AVISOS": return "E-mail de avisos";
    default: return nome;
  }
}

function ConfigurarAsaas({ variaveis, emFoco }: { variaveis: readonly VariavelNoCartao[]; emFoco: string | null }) {
  const temChave = variaveis.some((v) => v.nome === "ASAAS_API_KEY" && (v.noCofre || v.noServidor));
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
            Cadastre uma única chave para as funções do Asaas neste ambiente. Sandbox e produção usam chaves diferentes.
            A chave não volta à tela e a gravação exige senha recente.
          </p>
          <Botao type="submit" enquanto="Gravando…"><KeyRound aria-hidden className="size-4" /> Gravar chave no cofre</Botao>
        </form>
      </details>
      <details className="mt-3 rounded-xl border border-borda/70" open={emFoco === "ASAAS_AMBIENTE" || emFoco === "ASAAS_EMAIL_DOS_AVISOS"}>
        <summary className="min-h-11 cursor-pointer px-3 py-3 text-sm font-semibold text-acao">Ambiente e e-mail de avisos</summary>
        <div className="grid gap-4 px-3 pb-3">
          <p className="text-xs text-suave">Essas são configurações separadas, não outras chaves. Alterar uma não substitui as demais.</p>
          <form action={gravarChave} className="grid gap-2">
            <input type="hidden" name="integracao" value="pagamento_online" />
            <input type="hidden" name="nome" value="ASAAS_AMBIENTE" />
            <label className={rotulo}>Ambiente
              <select name="valor" required defaultValue="" className={campo}>
                <option value="" disabled>Escolha apenas se for alterar</option>
                <option value="sandbox">Sandbox (testes)</option>
                <option value="producao">Produção (operações reais)</option>
              </select>
            </label>
            <Botao type="submit" enquanto="Gravando…">Salvar ambiente</Botao>
          </form>
          <form action={gravarChave} className="grid gap-2">
            <input type="hidden" name="integracao" value="pagamento_online" />
            <input type="hidden" name="nome" value="ASAAS_EMAIL_DOS_AVISOS" />
            <label className={rotulo}>E-mail de avisos
              <input name="valor" type="email" required maxLength={TAMANHO_MAXIMO} autoComplete="off"
                autoCapitalize="none" spellCheck={false} className={campo} />
            </label>
            <Botao type="submit" enquanto="Gravando…">Salvar e-mail de avisos</Botao>
          </form>
        </div>
      </details>
    </>
  );
}

function LinhaDaVariavel({ variavel: v, outras, nomeVisivel }: {
  variavel: VariavelNoCartao; outras: readonly string[]; nomeVisivel?: string;
}) {
  const estado = v.noCofre
    ? <Selo tom="sucesso" ponto>na central</Selo>
    : v.noServidor ? <Selo tom="info" ponto>no servidor</Selo>
      : v.opcional ? <Selo tom="neutro">opcional</Selo>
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
