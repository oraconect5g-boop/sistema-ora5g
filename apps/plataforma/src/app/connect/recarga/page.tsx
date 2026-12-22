import { randomUUID } from "node:crypto";

import { RefreshCw } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";

import { MoldeReal } from "../../../componentes/MoldeReal";
import { Aviso, Botao, Cartao } from "../../../componentes/ui";
import { obterSessao } from "../../../lib/acesso/sessao";
import { conferirPrecoDoPlano } from "../../../lib/connect/preco-da-ora";
import { brl } from "../../../lib/formato";
import { ERROS_DO_CONNECT } from "../../../lib/connect/regras";
import { chaveDoCatalogo, textoDoParametro, type ValorDeParametro } from "../../../lib/parametros";
import { registrarOperacao } from "../acoes";
import { CabecalhoConnect, LARGURA_DA_CONNECT, permissoesDaConnect } from "../CabecalhoConnect";
import { campo, PagamentoANogle, PlanosEmCartoes, rotulo } from "../campos";
import { lerFormulario } from "../formularios";

export const metadata: Metadata = { title: "Recarga · Ora Connect" };
export const dynamic = "force-dynamic";

const modalidades = {
  mensal: { nome: "Mensal recorrente", condicao: "Conferir o preço mensal contratado, o primeiro vencimento, a conta recebedora e a autorização do cliente para cobranças mensais." },
  anual_avista: { nome: "Anual à vista", condicao: "Conferir o preço anual integral contratado e a vigência para pagamento único. Esta modalidade encerra ao fim do prazo e não inclui renovação automática." },
  anual_renovavel: { nome: "Anual com renovação", condicao: "Conferir o preço anual contratado, a data da renovação, a conta recebedora e a autorização expressa do cliente para um novo débito anual." },
} as const;

// Lote CONNECT-m (25/11/2026): a aba "Recarga" da demonstração, com o formulário real: a linha, o plano em cartões (a lista
// oficial da Nogle, com o valor de face) e o pagamento à Nogle. As recargas programadas e a recarga automática ficam em
// Bloqueio e atendimento (as ações do dono e dos gerentes, D-061).
export default async function Recarga({ searchParams }: { searchParams: Promise<{ erro?: ValorDeParametro; planoConsulta?: ValorDeParametro; modalidade?: ValorDeParametro }> }) {
  const consulta = await searchParams;
  const erro = chaveDoCatalogo(ERROS_DO_CONNECT, consulta.erro);
  const sessao = await obterSessao({ exigirLoja: true });
  const { opera, gere } = permissoesDaConnect(sessao);
  if (!opera) {
    return <MoldeReal sessao={sessao} largura={LARGURA_DA_CONNECT}><CabecalhoConnect sessao={sessao} aba="recarga" /><Aviso tom="aviso" className="mt-4">Seu papel não faz recargas nesta loja.</Aviso></MoldeReal>;
  }
  const f = await lerFormulario(sessao, "recarga");
  const planos = f.lista("plano");
  const modo = chaveDoCatalogo(modalidades, consulta.modalidade);
  const codigo = textoDoParametro(consulta.planoConsulta);
  const tentou = consulta.modalidade !== undefined || consulta.planoConsulta !== undefined;
  const codigoValido = codigo && planos.some(p => p.codigo === codigo);
  const cotacao = modo && codigoValido
    ? await conferirPrecoDoPlano(sessao.supabase, sessao.situacao.unidade_id as string, codigo)
    : null;
  return (
    <MoldeReal sessao={sessao} largura={LARGURA_DA_CONNECT}>
      <CabecalhoConnect sessao={sessao} aba="recarga" />
      {erro && <Aviso tom="perigo" className="mt-4">{ERROS_DO_CONNECT[erro]}</Aviso>}
      <Cartao className="mt-4" titulo="Recarga do plano" subtitulo="Renova o plano de uma linha da Ora Connect" icone={RefreshCw}>
        {!f.liberada ? (
          <Aviso tom="aviso">A recarga ainda não foi liberada nesta rede (aba Integração Nogle).</Aviso>
        ) : planos.length === 0 ? (
          <Aviso tom="aviso">Os planos da Nogle ainda não foram carregados pelo servidor.</Aviso>
        ) : (
          <form action={registrarOperacao} className="grid gap-4">
            <input type="hidden" name="tipo" value="recarga" /><input type="hidden" name="chave" value={randomUUID()} />
            <label className={`${rotulo} max-w-sm`}>Número da linha (com DDD)<input name="linha" required inputMode="tel" autoComplete="off" placeholder="(41) 99999-9999" className={campo} /></label>
            <PlanosEmCartoes planos={planos} />
            <PagamentoANogle pagos={f.pagosLivres} />
            <div><Botao type="submit" enquanto="Registrando…">Solicitar recarga</Botao></div>
          </form>
        )}
        {gere && (
          <p className="mt-4 text-xs text-suave">As recargas programadas e a recarga automática de uma linha ficam em <Link href="/connect/acoes-na-nogle" className="font-semibold text-acao underline">Bloqueio e atendimento</Link>.</p>
        )}
      </Cartao>
      <Cartao className="mt-4" titulo="Conferir a modalidade do plano">
        <form method="get" action="/connect/recarga#conferencia-plano" id="conferencia-plano" className="grid gap-3">
          <label className={rotulo}>Plano da operadora
            <select name="planoConsulta" className={campo} defaultValue={codigoValido ? codigo : ""} required>
              <option value="">Selecione o plano</option>
              {planos.map(p => <option key={p.codigo} value={p.codigo}>{p.nome}</option>)}
            </select>
          </label>
          <label className={rotulo}>Forma de contratação
            <select name="modalidade" className={campo} defaultValue={modo ?? ""} required>
              <option value="">Selecione a modalidade</option>
              {Object.entries(modalidades).map(([valor, item]) => <option key={valor} value={valor}>{item.nome}</option>)}
            </select>
          </label>
          <div><Botao type="submit" variante="secundario" disabled={planos.length === 0}>Conferir plano</Botao></div>
        </form>
        {tentou && (!modo || !codigoValido || cotacao?.estado === "sem_plano") &&
          <Aviso tom="aviso">Selecione uma modalidade e um plano vigente desta loja.</Aviso>}
        {cotacao?.estado === "indisponivel" && <Aviso tom="aviso">Consulta indisponível. Confira a conexão antes de consultar novamente.</Aviso>}
        {modo && (cotacao?.estado === "cotado" || cotacao?.estado === "sem_preco") && <div className="mt-3 space-y-1 text-sm" aria-live="polite">
          <p><strong>{cotacao.nome} · {modalidades[modo].nome}</strong></p>
          <p>{cotacao.estado === "cotado" ? "Recarga avulsa no balcão desta loja: " + brl(cotacao.preco) : "O serviço está sem preço de balcão vigente nesta loja."}</p>
          <p>{modalidades[modo].condicao}</p>
          <p>O cadastro atual informa o preço avulso. A contratação dessa modalidade aguarda condições comerciais cadastradas para a loja.</p>
        </div>}
      </Cartao>
    </MoldeReal>
  );
}
