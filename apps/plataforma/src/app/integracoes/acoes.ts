"use server";

import { redirect } from "next/navigation";

import { enderecoDaConfirmacao, precisaConfirmar } from "../../lib/acesso/confirmacao";
import { permite } from "../../lib/acesso/molde";
import { obterSessao } from "../../lib/acesso/sessao";
import { ehObjeto } from "../../lib/leitura-do-banco";
import { erroAoGravar, idDaCentral, validarChave } from "../../lib/integracoes/central";

// A central de integrações do Dono (INTEG-CENTRAL; ADR-026). A ação chama UMA função do banco como a pessoa logada (sem
// chave secreta, ADR-002 §2.5): public.integracoes_gravar_chave confere a senha recente (OR033), a permissão (só o Dono),
// o nome e o valor, grava no cofre (Supabase Vault) e a auditoria sem o valor, na mesma transação. O valor vai no corpo do
// formulário (POST) e nunca no endereço; a volta leva só o nome da variável e o código do resultado.
export async function gravarChave(dados: FormData) {
  const integracao = idDaCentral(dados.get("integracao"));
  const ancora = integracao ? `#integracao-${integracao}` : "";
  const colada = validarChave(dados.get("nome"), dados.get("valor"));
  if (!colada.ok) redirect(`/integracoes?erro=${colada.erro}${colada.nome ? `&nome=${colada.nome}` : ""}${ancora}`);
  const sessao = await obterSessao({ exigirLoja: true });
  // Quem não é o Dono nem manda o valor ao banco (que recusaria do mesmo jeito).
  if (!permite(sessao, "integracoes.chaves")) redirect("/integracoes?erro=permissao");
  const { data, error } = await sessao.supabase.rpc("integracoes_gravar_chave", { p_nome: colada.nome, p_valor: colada.valor });
  const ehTipo = colada.nome === "NOGLE_AUTH_KEY_TYPE";
  // Colar uma chave pede a senha digitada há pouco; confirmada, a pessoa volta ao cartão e cola de novo (o valor não fica
  // guardado em lugar nenhum enquanto ela confirma). O tipo da chave da Nogle não se cola: a volta pede para gravar o tipo.
  if (precisaConfirmar(error)) redirect(enderecoDaConfirmacao(`/integracoes?ok=${ehTipo ? "confirmada_tipo" : "confirmada"}&nome=${colada.nome}${ancora}`));
  if (error) redirect(`/integracoes?erro=${erroAoGravar(error)}&nome=${colada.nome}${ancora}`);
  const trocada = ehObjeto(data) && data["trocada"] === true;
  // O e-mail dos avisos da Asaas sai do cartão depois de gravado (14/12/2026): o aviso diz isso, e não "o final e a data".
  // O tipo da chave da Nogle (15/12/2026) é curto demais para mostrar o final: o aviso diz quando a Ora Connect o usa e,
  // com franquia ou pdv, que sem a chave secundária ela para.
  const tipo = colada.valor === "marca" ? "tipo" : "tipo_secundaria";
  const ok = colada.nome === "ASAAS_EMAIL_DOS_AVISOS" ? "email" : ehTipo ? tipo : trocada ? "trocada" : "gravada";
  redirect(`/integracoes?ok=${ok}&nome=${colada.nome}${ancora}`);
}

/** O tipo da Nogle não é uma nova credencial e nunca usa o nome enviado pelo navegador. */
export async function gravarTipoDaNogle(dados: FormData) {
  const tipo = new FormData();
  tipo.set("integracao", "nogle");
  tipo.set("nome", "NOGLE_AUTH_KEY_TYPE");
  tipo.set("valor", dados.get("valor") ?? "");
  return gravarChave(tipo);
}
