import { PAGINAS_REAIS, type PaginaReal } from "../lib/acesso/menu";
import type { MoldeDaSessao } from "../lib/acesso/molde";
import { ehUuid } from "../lib/acesso/regras";
import { FiltroSegmentado } from "./ui";

// Telas com guias (T5f, pedido do dono de 14/12): telas que viviam soltas no menu viram guias de uma tela só, com um item
// só no menu (menu.ts, guiaDe). Cada guia continua uma tela real, com o próprio endereço, a própria trava e o próprio
// filtro; a guia só some de quem não tem a permissão, e o banco confere de novo em cada leitura. Mesmo desenho das abas da
// Ora Connect (CabecalhoConnect.tsx): o FiltroSegmentado, que quebra linha no celular e aceita uma contagem por guia.

type Permissoes = ReadonlySet<string>;
type Guia = {
  rotulo: string;
  href: string;
  liberada: (p: Permissoes) => boolean;
  /** O que espera a pessoa nesta guia (os mesmos números dos emblemas do menu, que chegam com a sessão). */
  pendentes?: (molde: MoldeDaSessao) => number;
  /** T5g: a tela aceita ?loja=<id da loja>; a guia leva a loja escolhida na tela de onde a pessoa vem. */
  levaLoja?: true;
};

/** A guia de uma página do menu: o endereço e a regra são os dela (menu.ts); só o nome é o curto, da guia. */
const daPagina = (pagina: PaginaReal, rotulo: string): Guia => ({ rotulo, href: PAGINAS_REAIS[pagina].caminho, liberada: PAGINAS_REAIS[pagina].liberada });

export const TELAS_COM_GUIAS = {
  // T5f: o catálogo e o cadastro dos produtos. Os Preços ficam dentro do Cadastro, produto por produto.
  catalogo: {
    rotulo: "Telas do catálogo",
    guias: [
      daPagina("catalogo", "Catálogo e fotos"),
      // A mesma permissão da foto avulsa (catalogo/lote/page.tsx).
      { rotulo: "Fotos em lote", href: "/catalogo/lote", liberada: (p) => p.has("catalogo.fotos") },
      daPagina("produtos", "Cadastro"),
      // Quem envia a planilha (importacao.executar) e quem aprova (importacao.aprovar), como a trava da tela.
      { rotulo: "Importar planilha", href: "/produtos/importar", liberada: (p) => p.has("importacao.executar") || p.has("importacao.aprovar") },
    ],
  },
  // T5h: as aprovações de desconto e a fila de notas; cada guia com o número do que espera nela.
  aprovacoes: {
    rotulo: "Telas das aprovações",
    guias: [
      { ...daPagina("aprovacoes", "Desconto"), pendentes: (m) => m.pendencias.aprovacoes },
      { ...daPagina("notas", "Notas"), pendentes: (m) => m.pendencias.notas },
    ],
  },
  // T5h: a equipe e os acessos, as lojas da rede e a central de integrações (as "centrais" do pedido do dono).
  equipe: {
    rotulo: "Telas da equipe e das lojas",
    guias: [daPagina("equipe", "Equipe e acessos"), daPagina("lojas", "Lojas da rede"), daPagina("integracoes", "Central de integrações")],
  },
  // T5g: o financeiro, na ordem do pedido do dono (14/12). Cada guia guarda o filtro dela (período, mês, dias); só a loja
  // escolhida passa de uma para outra, nas telas que já aceitam a loja no endereço.
  financeiro: {
    rotulo: "Telas do financeiro",
    guias: [
      { ...daPagina("financeiro", "Visão geral"), levaLoja: true },
      { ...daPagina("metas", "Metas e desempenho"), levaLoja: true },
      { ...daPagina("contas_pagar", "Contas a pagar"), levaLoja: true },
      { ...daPagina("resultado", "Resultado do mês"), levaLoja: true },
      { ...daPagina("previsao", "Previsão de caixa"), levaLoja: true },
      { ...daPagina("relatorios", "Relatórios"), levaLoja: true },
      daPagina("conciliacao", "Conciliação"),
      { ...daPagina("recebiveis", "Recebíveis"), levaLoja: true },
      daPagina("financeiras", "Financeiras"),
      daPagina("maquininhas", "Maquininhas"),
      daPagina("operacao", "Saúde da operação"),
    ],
  },
} satisfies Record<string, { rotulo: string; guias: readonly Guia[] }>;
export type TelaComGuias = keyof typeof TELAS_COM_GUIAS;

/** As guias que a pessoa vê nesta tela, na ordem da tela. */
export const guiasVisiveis = (tela: TelaComGuias, permissoes: Permissoes): readonly Guia[] =>
  (TELAS_COM_GUIAS[tela].guias as readonly Guia[]).filter((g) => g.liberada(permissoes));

/**
 * As guias abaixo do título de cada tela do conjunto. Com uma guia só (o vendedor no catálogo), não aparece: a tela fica
 * como era. Fora da impressão, como as abas da Connect. Recebe a sessão inteira (como o CabecalhoConnect): as permissões e
 * as pendências vêm do molde dela, sem outra ida ao banco.
 */
export function Guias({ tela, ativa, sessao, loja = null }: {
  tela: TelaComGuias;
  /** O endereço da guia desta tela (o href dela em TELAS_COM_GUIAS). */
  ativa: string;
  sessao: { molde: MoldeDaSessao };
  /**
   * T5g: a loja escolhida no endereço desta tela. Só o id de uma loja passa adiante (a rede e o padrão de cada tela, não):
   * a tela de destino confere de novo se a pessoa vê essa loja, e o banco também.
   */
  loja?: string | null;
}) {
  const guias = guiasVisiveis(tela, sessao.molde.permissoes);
  if (guias.length < 2) return null;
  const pendentes = (g: Guia) => {
    const n = g.pendentes?.(sessao.molde) ?? 0;
    return n > 0 ? n : undefined;
  };
  const destino = (g: Guia) => (g.levaLoja && ehUuid(loja) ? `${g.href}?${new URLSearchParams({ loja })}` : g.href);
  return (
    <div className="nao-imprimir">
      <FiltroSegmentado
        holofote
        rotulo={TELAS_COM_GUIAS[tela].rotulo}
        opcoes={guias.map((g) => ({ href: destino(g), rotulo: g.rotulo, ativo: g.href === ativa, contagem: pendentes(g) }))}
      />
    </div>
  );
}
