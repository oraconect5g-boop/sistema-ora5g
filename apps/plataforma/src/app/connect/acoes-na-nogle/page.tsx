import { classeCampo as campo } from "../../../componentes/estilo-de-campo";
import { randomUUID } from "node:crypto";

import { Building2, ListChecks, Package, Smartphone, UserRound } from "lucide-react";
import type { Metadata } from "next";
import type { ReactNode } from "react";

import { MoldeReal } from "../../../componentes/MoldeReal";
import { Aviso, Botao, Cartao, Selo } from "../../../componentes/ui";
import { permite } from "../../../lib/acesso/molde";
import { FalhaDoServico, obterSessao } from "../../../lib/acesso/sessao";
import {
  descricaoDaAcao, ehErroDaAcao, ERROS_DA_ACAO, MOTIVOS_BLOQUEIO, NOMES_DAS_ACOES, resultadoDaAcao, SITUACOES_DA_ACAO, type AcaoDaTela,
} from "../../../lib/connect/acoes-na-nogle";
import { CAMPOS_DAS_ACOES } from "../../../lib/connect/cadastro-da-nogle";
import { lerReferenciasDaNogle } from "../../../lib/connect/referencias";
import { lerEscopoConnect } from "../../../lib/connect/escopo";
import { lerEmPaginas } from "../../../lib/leitura-completa";
import { brl } from "../../../lib/formato";
import { textoDoParametro, type ValorDeParametro } from "../../../lib/parametros";
import { cancelarAcao, pedirAcao } from "./acoes";
import { BuscaNoCadastroDaNogle } from "../BuscaNoCadastroDaNogle";
import { CabecalhoConnect, LARGURA_DA_CONNECT } from "../CabecalhoConnect";

export const metadata: Metadata = { title: "Ações na Nogle" };
export const dynamic = "force-dynamic";


const rotulo = "text-sm font-medium";
const quando = (iso: string) =>
  new Intl.DateTimeFormat("pt-BR", { timeZone: "America/Sao_Paulo", dateStyle: "short", timeStyle: "short" }).format(new Date(iso)).replace(",", " às");

type Parametros = { acao?: ValorDeParametro; erro?: ValorDeParametro; ok?: ValorDeParametro; numero?: ValorDeParametro };

// As funções da Nogle que mudam algo (lote CONNECT-j; a D-061 do proprietário, 25/11: "Sim, todas para dono e gerentes"). Cada
// formulário grava um pedido no banco (connect_pedir_acao, que confere quem pode e o que cada ação pede); o worker do servidor
// envia cada um UMA vez e grava o que a Nogle respondeu. O sensível (o CPF, o endereço, a senha do usuário do PDV) fica só até o
// envio. Nada aqui fala com a Nogle direto.
export default async function AcoesNaNogle({ searchParams }: { searchParams: Promise<Parametros> }) {
  const parametros = await searchParams;
  const sessao = await obterSessao({ exigirLoja: true });
  if (!permite(sessao, "connect.gerir")) {
    return <MoldeReal sessao={sessao} largura={LARGURA_DA_CONNECT}><CabecalhoConnect sessao={sessao} aba="atendimento" /><Aviso tom="aviso" className="mt-4">As ações na Nogle são do dono e dos gerentes.</Aviso></MoldeReal>;
  }
  const { supabase } = sessao;
  const escopo = await lerEscopoConnect(sessao);
  if (!escopo) throw new FalhaDoServico("connect_referencias");
  const [acoesLidas, referencias, pdvsLidos, lojasLidas] = await Promise.all([
    supabase.from("connect_acoes").select("id, numero, tipo, alvo, parametros, motivo, situacao, mensagem, resultado, pedida_em, concluida_em")
      .eq("organizacao_id", escopo.organizacao).order("pedida_em", { ascending: false }).order("id").limit(30),
    // AUD-f: os planos e as cidades por rede e tipo e inteiros, sem uma lista esconder a outra.
    lerReferenciasDaNogle(supabase, escopo.organizacao, ["plano", "cidade"]),
    lerEmPaginas((de,ate)=>supabase.from("connect_pdvs").select("organizacao_id, pdv_id, nome, unidade_id, ativo").eq("organizacao_id", escopo.organizacao).eq("ativo", true).order("nome").order("pdv_id").range(de,ate),5_000),
    lerEmPaginas((de,ate)=>supabase.from("unidades").select("id, nome, organizacao_id").eq("organizacao_id", escopo.organizacao).order("id").range(de,ate),5_000),
  ]);
  if (acoesLidas.error) throw new FalhaDoServico("connect_acoes");
  if (!referencias) throw new FalhaDoServico("connect_referencias");
  if (!pdvsLidos.ok || pdvsLidos.mais || pdvsLidos.linhas.some(p=>p.organizacao_id!==escopo.organizacao || !p.ativo) || new Set(pdvsLidos.linhas.map(p=>p.pdv_id)).size!==pdvsLidos.linhas.length) throw new FalhaDoServico("connect_pdvs");
  if (!lojasLidas.ok || lojasLidas.mais || lojasLidas.linhas.some(l=>l.organizacao_id!==escopo.organizacao) || new Set(lojasLidas.linhas.map(l=>l.id)).size!==lojasLidas.linhas.length) throw new FalhaDoServico("unidades");
  const acoes = acoesLidas.data as unknown as AcaoDaTela[];
  const planos = referencias.plano;
  const cidades = referencias.cidade;
  const pdvs = pdvsLidos.linhas;
  const nomeDaLoja = (id: string | null) => (id ? lojasLidas.linhas.find((l) => l.id === id)?.nome : undefined);
  const erro = textoDoParametro(parametros.erro);
  const ok = textoDoParametro(parametros.ok);
  const numero = textoDoParametro(parametros.numero);

  // Cada ação é um formulário com a chave do clique, o tipo e o motivo; os campos de cada uma vêm em `filhos`.
  const formulario = (tipo: keyof typeof NOMES_DAS_ACOES, filhos: ReactNode, botao = "Pedir", variante: "primario" | "perigo" = "primario") => (
    <details id={tipo === "portabilidade_reenviar_sms" ? "reenviar-sms" : undefined}
      open={tipo === "portabilidade_reenviar_sms" && textoDoParametro(parametros.acao) === "sms"}
      className="rounded-botao border border-borda p-3">
      <summary className="cursor-pointer text-sm font-semibold">{NOMES_DAS_ACOES[tipo]}</summary>
      <form action={pedirAcao} className="mt-3 grid gap-3 sm:grid-cols-2">
        <input type="hidden" name="chave" value={randomUUID()} />
        <input type="hidden" name="tipo" value={tipo} />
        <input type="hidden" name="unidade_do_turno" value={escopo.unidade} />
        {filhos}
        <label className={`${rotulo} sm:col-span-2`}>Motivo (fica na auditoria)
          <input name="motivo" required minLength={3} maxLength={300} autoComplete="off" className={campo} />
        </label>
        <div className="sm:col-span-2"><Botao type="submit" variante={variante}>{botao}</Botao></div>
      </form>
    </details>
  );
  const linha = <label className={rotulo}>Linha com DDD<input name="linha" inputMode="numeric" required autoComplete="off" className={campo} /></label>;
  const seletorDePlano = (comSoChip = false) => (
    <label className={rotulo}>Plano (lista da Nogle)
      <select name="plano" required defaultValue="" className={campo}>
        <option value="" disabled>Escolha</option>
        {comSoChip && <option value="88888">Só o chip, sem plano</option>}
        {planos.map((p) => <option key={p.codigo} value={p.codigo}>{`${p.nome}${p.valor_centavos ? ` · ${brl(p.valor_centavos)}` : ""}`}</option>)}
      </select>
    </label>
  );
  const seletorDePdv = (
    <label className={rotulo}>PDV da Nogle
      <select name="pdv" required defaultValue="" className={campo}>
        <option value="" disabled>Escolha</option>
        {pdvs.map((p) => <option key={p.pdv_id} value={p.pdv_id}>{`${nomeDaLoja(p.unidade_id) ?? p.nome} (PDV ${p.pdv_id})`}</option>)}
      </select>
    </label>
  );
  // AUD-f: o documento primeiro, com a busca do cadastro na Nogle: preenche o que veio (a atualização e a compra de chip) ou
  // avisa se o cadastro já existe (o cadastro novo). O que a pessoa digitou não é trocado.
  const camposDoCliente = (comNascimentoObrigatorio: boolean, busca: "preencher" | "avisar") => (
    <>
      <label className={rotulo}>CPF ou CNPJ<input name="documento" required inputMode="numeric" autoComplete="off" className={campo} /></label>
      <span className="hidden sm:block" />
      <BuscaNoCadastroDaNogle campos={CAMPOS_DAS_ACOES} modo={busca} />
      <label className={rotulo}>Nome completo<input name="nome" required maxLength={120} autoComplete="off" className={campo} /></label>
      <label className={rotulo}>{`Nascimento${comNascimentoObrigatorio ? " (pessoa física)" : " (opcional)"}`}<input name="data_nascimento" type="date" className={campo} /></label>
      <label className={rotulo}>Celular com DDD (opcional)<input name="telefone" inputMode="numeric" autoComplete="off" className={campo} /></label>
      <label className={rotulo}>E-mail (opcional)<input name="email" type="email" autoComplete="off" className={campo} /></label>
      <label className={rotulo}>CEP<input name="cep" required inputMode="numeric" autoComplete="off" className={campo} /></label>
      <label className={rotulo}>Rua<input name="rua" required maxLength={80} autoComplete="off" className={campo} /></label>
      <label className={rotulo}>Número<input name="numero" required maxLength={10} autoComplete="off" className={campo} /></label>
      <label className={rotulo}>Complemento (opcional)<input name="complemento" maxLength={60} autoComplete="off" className={campo} /></label>
      <label className={rotulo}>Bairro<input name="bairro" required maxLength={40} autoComplete="off" className={campo} /></label>
      <label className={rotulo}>Cidade (lista da Nogle)
        <select name="id_cidade" required defaultValue="" className={campo}>
          <option value="" disabled>Escolha</option>
          {cidades.map((c) => <option key={c.codigo} value={c.codigo}>{`${c.nome} (${c.uf ?? ""})`}</option>)}
        </select>
      </label>
    </>
  );

  return (
    <MoldeReal sessao={sessao} largura={LARGURA_DA_CONNECT}>
      <CabecalhoConnect sessao={sessao} aba="atendimento" titulo="Ações na Nogle" subtitulo="O que muda algo na Nogle: o pedido fica na fila do servidor, e aqui aparece o que a Nogle respondeu" />
      {ok === "pedido" && <Aviso tom="sucesso" className="mt-4">{`Pedido ${numero && /^\d+$/.test(numero) ? `nº ${numero} ` : ""}registrado na fila do servidor.`}</Aviso>}
      {ok === "cancelada" && <Aviso tom="sucesso" className="mt-4">Pedido cancelado: fica na auditoria.</Aviso>}
      {erro && <Aviso tom="perigo" className="mt-4">{ehErroDaAcao(erro) ? ERROS_DA_ACAO[erro] : ERROS_DA_ACAO.falha}</Aviso>}
      <Aviso tom="aviso" className="mt-4">
        Estas ações mudam algo de verdade na Nogle (a linha do cliente, a carteira da Ora, os PDVs). O pedido sem resposta clara fica como
        resultado desconhecido e não é reenviado: confira no painel da Nogle antes de pedir de novo.
      </Aviso>

      <Cartao className="mt-4" titulo="Linha do cliente" icone={Smartphone}>
        <div className="space-y-2">
          {formulario("linha_bloquear", <>{linha}
            <label className={rotulo}>Motivo do bloqueio
              <select name="motivo_bloqueio" required defaultValue="" className={campo}>
                <option value="" disabled>Escolha</option>
                {MOTIVOS_BLOQUEIO.map((m) => <option key={m} value={m}>{m}</option>)}
              </select>
            </label></>, "Bloquear a linha", "perigo")}
          {formulario("linha_desbloquear", linha, "Desbloquear a linha")}
          {formulario("recarga_automatica_bloquear", linha, "Bloquear a recarga automática")}
          {formulario("recarga_automatica_desbloquear", linha, "Desbloquear a recarga automática")}
          {formulario("linha_apelido", <>{linha}<label className={rotulo}>Apelido<input name="apelido_da_linha" required maxLength={60} autoComplete="off" className={campo} /></label></>)}
          {formulario("recarga_programar", <>{linha}{seletorDePlano()}
            <label className={rotulo}>Quantas recargas (vazio: sem fim)<input name="quantidade" type="number" min={1} max={60} inputMode="numeric" className={campo} /></label></>,
          "Programar pela carteira da Ora")}
          {formulario("portabilidade_reenviar_sms", <>{linha}
            <label className={rotulo}>Linha doadora (a da outra operadora)<input name="linha_doadora" inputMode="numeric" required autoComplete="off" className={campo} /></label></>,
          "Reenviar o SMS")}
        </div>
      </Cartao>

      <Cartao className="mt-4" titulo="Cliente na Nogle" icone={UserRound} subtitulo="O cadastro do cliente na Nogle (o do sistema não muda)">
        <div className="space-y-2">
          {formulario("cliente_cadastrar", camposDoCliente(true, "avisar"), "Cadastrar na Nogle")}
          {formulario("cliente_atualizar", camposDoCliente(false, "preencher"), "Atualizar na Nogle")}
        </div>
      </Cartao>

      <Cartao className="mt-4" titulo="Compra de chip com entrega" icone={Package} subtitulo="A Nogle envia o chip pelo correio ao endereço do cliente">
        {formulario("compra_chip", <>
          {seletorDePlano(true)}
          <label className={rotulo}>Quantos chips (até 15)<input name="quantidade" type="number" min={1} max={15} defaultValue={1} inputMode="numeric" className={campo} /></label>
          <label className={rotulo}>Pagamento
            <select name="metodo" required defaultValue="LINK" className={campo}>
              <option value="LINK">LINK: o cliente paga pelo link (a Nogle manda por SMS)</option>
              <option value="SALDO">SALDO: a carteira da Ora paga</option>
            </select>
          </label>
          <span className="hidden sm:block" />
          {camposDoCliente(false, "preencher")}
        </>, "Pedir a compra")}
      </Cartao>

      <Cartao className="mt-4" titulo="PDVs da Nogle" icone={Building2} subtitulo="O gerente mexe só no PDV ligado à loja dele; o dono, em todos">
        <div className="space-y-2">
          {formulario("pdv_cadastrar", <>
            <label className={rotulo}>Nome do PDV<input name="pdv_nome" required maxLength={250} autoComplete="off" className={campo} /></label>
            <label className={rotulo}>UF<input name="pdv_uf" required maxLength={2} defaultValue="PR" autoComplete="off" className={campo} /></label>
            <label className={rotulo}>Cidade<input name="pdv_cidade" required maxLength={80} autoComplete="off" className={campo} /></label>
            <label className={rotulo}>Celular de contato (opcional)<input name="contato_celular" inputMode="numeric" autoComplete="off" className={campo} /></label>
            <label className={rotulo}>E-mail de contato (opcional)<input name="contato_email" type="email" autoComplete="off" className={campo} /></label>
            <label className={rotulo}>Usuário do PDV: nome (opcional)<input name="usuario_nome" maxLength={120} autoComplete="off" className={campo} /></label>
            <label className={rotulo}>Usuário do PDV: e-mail<input name="usuario_email" type="email" autoComplete="off" className={campo} /></label>
            <label className={rotulo}>Usuário do PDV: senha (8 a 64)<input name="usuario_senha" type="password" minLength={8} maxLength={64} autoComplete="new-password" className={campo} /></label>
          </>, "Criar o PDV")}
          {formulario("pdv_atualizar", <>{seletorDePdv}
            <label className={rotulo}>Novo nome (opcional)<input name="pdv_nome" maxLength={250} autoComplete="off" className={campo} /></label>
            <label className={rotulo}>Celular de contato (opcional)<input name="contato_celular" inputMode="numeric" autoComplete="off" className={campo} /></label>
            <label className={rotulo}>E-mail de contato (opcional)<input name="contato_email" type="email" autoComplete="off" className={campo} /></label></>,
          "Atualizar o PDV")}
          {formulario("pdv_usuario", <>{seletorDePdv}
            <label className={rotulo}>Nome<input name="usuario_nome" required maxLength={120} autoComplete="off" className={campo} /></label>
            <label className={rotulo}>E-mail<input name="usuario_email" type="email" required autoComplete="off" className={campo} /></label>
            <label className={rotulo}>Senha (8 a 64)<input name="usuario_senha" type="password" required minLength={8} maxLength={64} autoComplete="new-password" className={campo} /></label></>,
          "Criar o usuário")}
          {formulario("pdv_inativar", <>{seletorDePdv}
            <label className={`${rotulo} flex items-center gap-2 sm:col-span-2`}>
              <input name="confirmo" type="checkbox" value="sim" required className="size-5" />
              Confirmo: o PDV e todos os usuários dele ficam inativos na Nogle.
            </label></>, "Inativar o PDV", "perigo")}
        </div>
      </Cartao>

      <Cartao className="mt-4" titulo="Pedidos" icone={ListChecks} subtitulo="Os 30 mais recentes que você pode ver, com o que a Nogle respondeu">
        {acoes.length === 0 ? (
          <p className="text-sm text-suave">Nenhum pedido ainda.</p>
        ) : (
          <ul className="divide-y divide-borda text-sm" aria-label="Pedidos na Nogle">
            {acoes.map((a) => {
              const s = SITUACOES_DA_ACAO[a.situacao] ?? { rotulo: a.situacao, tom: "neutro" as const };
              return (
                <li key={a.id} className="py-3">
                  <p className="flex flex-wrap items-center gap-2">
                    <span className="font-semibold">{`Nº ${a.numero}`}</span>
                    <Selo tom={s.tom}>{s.rotulo}</Selo>
                    <span>{descricaoDaAcao(a)}</span>
                  </p>
                  <p className="mt-1 text-xs text-suave">{`Pedido ${quando(a.pedida_em)} · ${a.motivo}`}</p>
                  {a.mensagem && <p className="mt-1 text-xs">{a.mensagem}</p>}
                  {resultadoDaAcao(a).map((l, i) => <p key={i} className="numeros mt-1 text-xs break-all">{l}</p>)}
                  {a.situacao === "registrada" && (
                    <form action={cancelarAcao} className="mt-2 flex flex-wrap items-end gap-2">
                      <input type="hidden" name="acao" value={a.id} />
                      <label className="text-xs font-medium">Motivo do cancelamento
                        <input name="motivo" required minLength={3} maxLength={300} autoComplete="off" className={campo} />
                      </label>
                      <Botao type="submit" tamanho="sm" variante="perigo">Cancelar o pedido</Botao>
                    </form>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </Cartao>
    </MoldeReal>
  );
}
