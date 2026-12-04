import { randomUUID } from "node:crypto";

import type { FINALIDADES_DOS_MODELOS } from "../../lib/atendimento/regras";

// Os tipos do que o banco devolve à caixa de entrada (public.atendimento_caixa e public.atendimento_conversa; lote WHATS-b)
// e o formulário de um modelo, usado na caixa (começar a conversa) e na conversa (modelo fora da janela).

const campo = "mt-1 min-h-11 w-full rounded-botao border border-borda bg-white px-3 text-sm outline-none focus:border-acao focus:ring-2 focus:ring-acao/20";

export type ConversaDaCaixa = {
  id: string; numero: number; nome: string; telefone: string | null; cliente_id: string | null; atendente: string | null; atendente_id: string | null;
  minha: boolean; loja: string | null; situacao: "aberta" | "encerrada"; modo: string; pede_humano: boolean; aguardando_desde: string | null;
  atrasada: boolean; janela_aberta: boolean; origem: string; ultima_mensagem_em: string; encerrada_em: string | null;
  ultima: { direcao: string; tipo: string; texto: string | null; situacao: string } | null; etiquetas: { nome: string; cor: string }[];
};
export type ModeloDaCaixa = { id: string; nome: string; finalidade: keyof typeof FINALIDADES_DOS_MODELOS; corpo: string | null; parametros: string[] };
export type ClienteDaCaixa = { id: string; numero: number; nome: string; telefone: string | null; ativo: boolean; servico: boolean; pos_venda: boolean };
export type Caixa = {
  gerencia: boolean; rede: boolean; ligado: boolean; sla_minutos: number; cliente: ClienteDaCaixa | null; modelos: ModeloDaCaixa[];
  contagens: { minhas: number; sem_dono: number; loja: number; sem_loja: number; atrasadas: number; pedem_humano: number };
  conversas: ConversaDaCaixa[];
};

/**
 * O modelo que o cliente autorizou (o banco confere de novo, OR072): o pós-venda pede o consentimento do pós-venda; o aviso
 * do pedido, o dos avisos do pedido e da nota. A tela não oferece o que o banco vai recusar.
 */
export const consentiu = (cliente: { servico: boolean; pos_venda: boolean }, modelo: Pick<ModeloDaCaixa, "finalidade">) =>
  modelo.finalidade === "pos_venda" ? cliente.pos_venda : cliente.servico;

/** O formulário de um modelo: um campo por variável do corpo, na ordem. */
export function CamposDoModelo({ modelo }: { modelo: ModeloDaCaixa }) {
  return (
    <>
      <input type="hidden" name="modelo" value={modelo.id} />
      <input type="hidden" name="quantos" value={modelo.parametros.length} />
      <input type="hidden" name="chave" value={`form:${randomUUID()}`} />
      {modelo.corpo && <p className="whitespace-pre-line rounded-lg bg-fundo p-2 text-xs text-suave">{modelo.corpo}</p>}
      {modelo.parametros.map((p, i) => (
        <label key={p} className="block text-sm font-medium">Campo {"{{"}{p}{"}}"}
          <input name={`campo_${i}`} required maxLength={200} className={campo} />
        </label>
      ))}
    </>
  );
}

