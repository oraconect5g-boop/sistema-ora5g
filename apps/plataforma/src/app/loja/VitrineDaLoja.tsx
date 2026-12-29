import { PackageSearch, Store } from "lucide-react";
import Link from "next/link";

import { BotaoDeEnvio } from "../../componentes/BotaoDeEnvio";
import { EstadoVazio } from "../../componentes/ui";
import { iconeDaCategoria } from "../../lib/loja/categorias";
import { paginasDaVitrine, POR_PAGINA_NA_VITRINE, type Vitrine } from "../../lib/loja/vitrine";

// O catálogo da loja (ONLINE-a): a busca, as categorias e a grade dos produtos; ONLINE-f: quantos são, de 60 em 60, e as
// páginas ("Anteriores" e "Próximos"), guardando a busca e a categoria.
// ONLINE-k: o desenho do "Explore o catálogo" da V6. O cartão não anuncia preço nem estoque: diz "Disponível" só quando o
// banco confirma estoque numa loja; o preço e o estoque de cada loja ficam na página do produto.
// ONLINE-001 (vitrine V6): na vitrine principal o título da página é o da V6, em cima; o daqui vira o da seção (h2).
export function VitrineDaLoja({ vitrine, fotos, busca, categoria, nivelDoTitulo = 1 }: { vitrine: Vitrine; fotos: Map<string, string>; busca: string | null; categoria: string | null; nivelDoTitulo?: 1 | 2 }) {
  const Titulo = nivelDoTitulo === 1 ? "h1" : "h2";
  const endereco = (extra: Record<string, string | null>) => {
    const p = new URLSearchParams();
    for (const [k, v] of Object.entries({ busca, categoria, ...extra })) if (v) p.set(k, v);
    const texto = p.toString();
    return texto ? `/loja?${texto}` : "/loja";
  };
  const { total, pagina, paginas } = paginasDaVitrine(vitrine);
  const inicio = (pagina - 1) * POR_PAGINA_NA_VITRINE + 1;
  const contagem = paginas > 1 ? `Mostrando ${inicio}–${inicio + vitrine.produtos.length - 1} de ${total} produtos` : `${total} ${total === 1 ? "produto" : "produtos"}`;
  const daCategoria = vitrine.categorias.find((c) => c.id === categoria)?.nome;
  const titulo = busca ? `Resultados para "${busca}"` : daCategoria ?? "Explore o catálogo.";

  return (
    <section className="ora-cat" id="catalogo" aria-labelledby="catalogo-titulo">
      <div className="ora-cat__hero">
        <p className="ora-label">VITRINE DA ORA</p>
        <Titulo id="catalogo-titulo" className="titulo">{titulo}</Titulo>
        <p className="corpo">Busque pelo nome, filtre por categoria e abra o produto para conferir as fotos, o preço e a disponibilidade em cada loja.</p>
      </div>
      <form action="/loja" className="ora-cat__controles" role="search">
        {categoria && <input type="hidden" name="categoria" value={categoria} />}
        <label>
          Buscar produto
          <input name="busca" type="search" defaultValue={busca ?? ""} maxLength={60} placeholder="Ex.: capa, fone, carregador" />
        </label>
        <BotaoDeEnvio className="botao">Buscar</BotaoDeEnvio>
      </form>

      {vitrine.categorias.length > 0 && (
        <nav aria-label="Categorias" className="ora-cat__categorias">
          {[{ id: null, nome: "Tudo" }, ...vitrine.categorias].map((c) => (
            <Link key={c.id ?? "tudo"} href={endereco({ categoria: c.id })} aria-current={(c.id === null ? !categoria : categoria === c.id) ? "page" : undefined}
              className="ora-cat__categoria">{c.nome}</Link>
          ))}
        </nav>
      )}

      {vitrine.produtos.length === 0 ? (
        busca || categoria
          ? <EstadoVazio titulo="Nada encontrado" icone={PackageSearch}>{busca ? `Nenhum produto com "${busca}". ` : ""}Tente outra busca ou veja tudo.</EstadoVazio>
          : <EstadoVazio titulo="Em breve" icone={Store}>Os produtos da loja online aparecem aqui assim que forem publicados.</EstadoVazio>
      ) : (
        <>
          <div className="ora-cat__meta">
            <p className="numeros">{contagem}</p>
            <Link className="link" href="/loja/carrinho">Abrir carrinho</Link>
          </div>
          <ul aria-label="Produtos" className="ora-cat__grade">
            {vitrine.produtos.map((p) => {
              const foto = p.foto ? fotos.get(p.foto) : undefined;
              const Icone = iconeDaCategoria(p.categoria ?? "");
              return (
                <li key={p.id} className="ora-cat-card">
                  <Link href={`/loja/${p.id}`} className="ora-cat-card__link">
                    <span className={foto ? "ora-cat-card__arte ora-cat-card__arte--foto" : "ora-cat-card__arte"}>
                      {foto
                        // eslint-disable-next-line @next/next/no-img-element -- link temporário do armazenamento, não passa pelo otimizador
                        ? <img src={foto} alt="" loading="lazy" decoding="async" />
                        : <Icone aria-hidden />}
                    </span>
                    <span className="ora-cat-card__body">
                      <span className="ora-cat-card__tag">{[p.marca, p.categoria].filter(Boolean).join(" · ") || "Produto"}</span>
                      <span className="ora-cat-card__nome">{p.nome}</span>
                      {p.disponivel && <span className="ora-cat-card__disponivel">Disponível</span>}
                      <span className="ora-cat-card__acao">Ver detalhes</span>
                    </span>
                  </Link>
                  {p.tipo === "aparelho" && <Link href={`/loja/${p.id}#analise`} className="ora-cat-card__acao block m-3 text-center" aria-label={`Solicitar análise de ${p.nome}`}>Solicitar análise</Link>}
                </li>
              );
            })}
          </ul>
          {paginas > 1 && (
            <nav aria-label="Páginas" className="ora-cat__pager">
              {pagina > 1
                ? <Link href={endereco({ pagina: pagina > 2 ? String(pagina - 1) : null })} rel="prev" className="botao ora-cta--outline">Anteriores</Link>
                : <span />}
              <p className="numeros">{`Página ${pagina} de ${paginas}`}</p>
              {pagina < paginas
                ? <Link href={endereco({ pagina: String(pagina + 1) })} rel="next" className="botao ora-cta--outline">Próximos</Link>
                : <span />}
            </nav>
          )}
        </>
      )}
      <p className="ora-cat__rodape">O preço e o estoque de cada loja aparecem na página do produto.</p>
    </section>
  );
}
