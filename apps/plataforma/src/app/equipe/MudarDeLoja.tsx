import { ArrowRightLeft, Users } from "lucide-react";

import { Avatar, Botao, Cartao, EstadoVazio } from "../../componentes/ui";
import { moverVendedor } from "./acoes";

// T5e (ORA-ORG-002): mudar o vendedor de loja de uma vez. O dono vê o botão em cada vínculo de vendedor da equipe; o
// gerente, na lista dos vendedores da loja do turno. O banco confere tudo de novo (equipe_mover_vendedor).

export type LojaDeDestino = { id: string; nome: string };
export type VendedorDaLoja = { vinculo_id: string; usuario_id: string; nome: string; desde: string };

const campo = "mt-1 min-h-11 w-full rounded-botao border border-borda bg-white px-3 text-sm outline-none focus:border-acao focus:ring-2 focus:ring-acao/20";
const dia = (iso: string) => {
  const data = new Date(iso);
  return Number.isNaN(data.getTime()) ? null : new Intl.DateTimeFormat("pt-BR", { timeZone: "America/Sao_Paulo", day: "2-digit", month: "2-digit", year: "numeric" }).format(data);
};

/** O formulário fechado em "Mudar de loja": a loja nova, o motivo e o botão. Sem outra loja física ativa, só o aviso. */
export function MudarDeLoja({ vinculo, destinos }: { vinculo: string; destinos: readonly LojaDeDestino[] }) {
  if (destinos.length === 0) return <p className="mt-1 text-xs text-suave">Não há outra loja para onde mudar.</p>;
  return (
    <details className="mt-1">
      <summary className="cursor-pointer text-xs font-semibold text-acao">Mudar de loja</summary>
      <form action={moverVendedor} className="mt-2 space-y-2">
        <input type="hidden" name="vinculo" value={vinculo} />
        <label className="block text-sm font-medium">Loja nova
          <select name="unidade" required defaultValue="" className={campo}>
            <option value="" disabled>Escolha a loja</option>
            {destinos.map((u) => <option key={u.id} value={u.id}>{u.nome}</option>)}
          </select>
        </label>
        <label className="block text-sm font-medium">Motivo (fica na auditoria)<input name="motivo" required minLength={3} maxLength={200} className={campo} /></label>
        <p className="text-xs text-suave">O vendedor sai da loja de agora e entra na nova na hora. Se o caixa dele estiver aberto, ele fecha o caixa antes.</p>
        <Botao type="submit" tamanho="sm" enquanto="Mudando…"><ArrowRightLeft aria-hidden className="size-4" /> Mudar de loja</Botao>
      </form>
    </details>
  );
}

/** A equipe da loja para o gerente: os vendedores da loja do turno, cada um com "Mudar de loja". */
export function VendedoresDaLoja({ loja, vendedores, destinos }: { loja: string; vendedores: readonly VendedorDaLoja[]; destinos: readonly LojaDeDestino[] }) {
  return (
    <Cartao titulo={`Vendedores da loja (${vendedores.length})`} subtitulo={loja} icone={Users} className="mt-6">
      {vendedores.length === 0 ? (
        <EstadoVazio titulo="Nenhum vendedor nesta loja agora">Quem entra numa loja nova recebe o acesso pelo dono ou pelo administrador.</EstadoVazio>
      ) : (
        <ul className="divide-y divide-borda">
          {vendedores.map((v) => {
            const desde = dia(v.desde);
            return (
              <li key={v.vinculo_id} className="space-y-1 py-3 text-sm">
                <div className="flex items-center gap-2">
                  <Avatar nome={v.nome} tamanho="size-8 text-xs" />
                  <span className="min-w-0 break-words"><strong>{v.nome}</strong>{desde && <span className="block text-xs text-suave">nesta loja desde {desde}</span>}</span>
                </div>
                <MudarDeLoja vinculo={v.vinculo_id} destinos={destinos} />
              </li>
            );
          })}
        </ul>
      )}
    </Cartao>
  );
}
