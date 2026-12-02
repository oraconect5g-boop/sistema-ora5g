import Link from "next/link";
import type { CSSProperties } from "react";

import { ATENDIMENTO, Linhas, Rola } from "./partes";
import { PONTOS_DO_GLOBO_PARADO } from "./regioes";

// As seções da vitrine V6 (pacote Ora-5G-Vitrine-V6-Integracao, fonte 3bb68c0e), com o texto e a ordem da prévia que o
// proprietário testou. O que mudou para o site: os caminhos internos vão para /loja e /entrar; o topo tem a navegação
// "Acesso" (Comprar e Entrar, contrato A01); as fotos dos aparelhos estão em webp; e nada anuncia estoque nem
// disponibilidade (os aparelhos são destaques de vitrine, a compra no boleto depende de análise).

const IPHONE = { src: "/vitrine/aparelhos/iphone-18-pro-max.webp", largura: 1069, altura: 720 };
const POCO = {
  src: "/vitrine/aparelhos/poco-f9-ultra-1600.webp",
  srcSet: "/vitrine/aparelhos/poco-f9-ultra-800.webp 800w, /vitrine/aparelhos/poco-f9-ultra-1600.webp 1600w",
  largura: 1600,
  altura: 813,
};
const TAMANHOS_DO_APARELHO = "(max-width: 760px) calc(100vw - 40px), min(78vw, 880px)";

/** o globo parado (sem WebGL, com movimento reduzido ou antes das texturas), a camada do globo ao vivo e o ponto que voa */
export function CamadasDoGlobo() {
  return (
    <>
      <div className="ora-globo-static" aria-hidden="true">
        <svg viewBox="0 0 768 768" aria-hidden="true" focusable="false" className="ora-globo-pontos">
          {PONTOS_DO_GLOBO_PARADO.map(([cx, cy], i) => (
            <circle key={i} cx={cx} cy={cy} r="3.2" style={{ "--ordem": i } as CSSProperties} />
          ))}
        </svg>
      </div>
      {/* camada fixa do globo: atrás do conteúdo, na frente das palavras gigantes */}
      <canvas className="globo" aria-hidden="true" />
      <span className="ponto-voo" aria-hidden="true" />
    </>
  );
}

/** o topo: produtos à esquerda, a marca no centro, Entrar e Comprar à direita; no celular, Menu abre a tela cheia */
export function NavDaVitrine() {
  return (
    <>
      <header className="nav" data-nav>
        <nav className="nav__grupo nav__grupo--esq" aria-label="Produtos">
          <a className="link" href="#celular">Celular no boleto</a>
          <a className="link" href="#iphone">iPhone no boleto</a>
          <a className="link" href="#ora-connect">Ora Connect</a>
        </nav>
        <a className="nav__marca" href="#topo" aria-label="Ora 5G, voltar ao topo">
          <span className="nav__ponto" aria-hidden="true" />Ora 5G
        </a>
        <div className="nav__dir">
          {/* A01: quem compra vai à loja online; a equipe entra na plataforma, separado */}
          <nav className="nav__acesso" aria-label="Acesso">
            <Link className="link" href="/entrar">Entrar</Link>
            <Link className="botao nav__comprar" href="/loja"><Rola texto="Comprar" /></Link>
          </nav>
          <button className="nav__menu" type="button" aria-expanded="false" aria-controls="menu-vitrine">
            <span className="nav__menu-abrir"><Rola texto="Menu" /></span>
            <span className="nav__menu-fechar"><Rola texto="Fechar" /></span>
          </button>
        </div>
      </header>
      {/* o menu de tela cheia do celular (abre pelo botão Menu) */}
      <div className="menu" id="menu-vitrine" hidden>
        <nav className="menu__links" aria-label="Menu">
          <Link className="menu__link" href="/loja" style={{ "--i": 0 } as CSSProperties}><span>Loja</span></Link>
          <a className="menu__link" href="#celular" style={{ "--i": 1 } as CSSProperties}><span>Celular no boleto</span></a>
          <a className="menu__link" href="#iphone" style={{ "--i": 2 } as CSSProperties}><span>iPhone no boleto</span></a>
          <a className="menu__link" href="#ora-connect" style={{ "--i": 3 } as CSSProperties}><span>Ora Connect</span></a>
        </nav>
        <div className="menu__pe">
          <Link className="link" href="/loja">Loja</Link>
          <Link className="botao" href="/loja"><Rola texto="Ver loja" /></Link>
        </div>
      </div>
    </>
  );
}

export function Hero() {
  return (
    <section className="hero" id="topo" data-secao="hero">
      <p className="palavra hero__palavra" aria-hidden="true" data-palavra>Conecta</p>
      <h1 className="hero__lead"><Linhas linhas={["Seu próximo celular.", "Sua linha com a Ora."]} /></h1>
      <p className="hero__preco"><Linhas linhas={["Celular e iPhone no boleto", "Sujeitos à análise de crédito"]} /></p>
      <div className="hero__acoes">
        <Link className="botao" href="/loja"><Rola texto="Ver loja" /></Link>
        <Link className="botao-seta" href="/loja" aria-label="Abrir loja">
          <svg viewBox="0 0 20 20" aria-hidden="true"><path d="M3 10h13M11 4.5 16.5 10 11 15.5" /></svg>
          <svg viewBox="0 0 20 20" aria-hidden="true"><path d="M3 10h13M11 4.5 16.5 10 11 15.5" /></svg>
        </Link>
      </div>
    </section>
  );
}

/** o globo fica no meio e as frases passam pelos lados */
export function Regioes() {
  return (
    <section className="regioes" id="regioes" data-secao="regioes">
      <div className="regioes__bloco regioes__bloco--a" data-revela>
        <h2 className="titulo"><Linhas linhas={["Traga seu", "número."]} /></h2>
        <p className="corpo">Quer mudar para a Ora Connect sem trocar de número? Converse com a equipe sobre portabilidade.</p>
        <a className="link ora-text-link" href="#ora-connect">Como começar</a>
      </div>
      <div className="regioes__bloco regioes__bloco--b" data-revela>
        <h2 className="titulo"><Linhas linhas={["Uma linha", "nova."]} /></h2>
        <p className="corpo">Quer começar com outro número? Consulte as condições para ativar seu chip Ora Connect.</p>
        <a className="link ora-text-link" href="#ora-connect">Como começar</a>
      </div>
    </section>
  );
}

/** ativação e portabilidade: os dois pedidos vão ao atendimento oficial; o ponto do globo pousa no sinal */
export function OraConnect() {
  return (
    <section className="dominio ora-connect" id="ora-connect" data-secao="dominio">
      <div className="dominio__topo" data-revela>
        <h2 className="titulo"><Linhas linhas={["Escolha como", "se conectar."]} /></h2>
        <p className="corpo">Ora Connect. Traga seu número ou comece com uma linha nova. Consulte disponibilidade para o seu endereço. O globo é ilustrativo e não é um mapa de cobertura.</p>
      </div>
      <div className="busca__campo ora-sinal" data-revela>
        <span className="ora-luz" data-ora-luz aria-hidden="true" />
        <p>Ora Connect</p>
      </div>
      <div className="ora-actions" data-revela>
        <a className="botao ora-cta" href={ATENDIMENTO}><Rola texto="Solicitar portabilidade" /></a>
        <a className="botao ora-cta" href={ATENDIMENTO}><Rola texto="Pedir ativação" /></a>
      </div>
      <p className="corpo ora-note">Os dois botões abrem o atendimento oficial da Supercell. Nenhum serviço é ativado automaticamente pelo site.</p>
    </section>
  );
}

/** os chips da Ora Connect entram com a rolagem, como os aparelhos */
export function Chips() {
  return (
    <section className="ora-chip-showcase" aria-labelledby="ora-chip-titulo">
      <div className="ora-aparelho__stage" data-objeto-cena>
        <p className="ora-aparelho__palavra" aria-hidden="true">Connect</p>
        <div className="ora-aparelho__entrada ora-chips" data-objeto aria-hidden="true">
          <div className="ora-sim ora-sim--back"><span className="ora-sim__metal" /><strong>ora</strong><small>CONNECT</small></div>
          <div className="ora-sim"><span className="ora-sim__metal" /><strong>ora</strong><small>CONNECT</small></div>
          <div className="ora-sim ora-sim--mini"><span className="ora-sim__metal" /><strong>ora</strong></div>
        </div>
      </div>
      <div className="ora-aparelho__info" data-revela>
        <p className="ora-label">ORA CONNECT</p>
        <h2 className="titulo" id="ora-chip-titulo"><Linhas linhas={["Conecte do", "seu jeito."]} /></h2>
        <p className="corpo">Comece com uma linha nova ou traga seu número para a Ora Connect.</p>
        <div className="ora-actions">
          <a className="botao ora-cta" href="#ora-connect"><Rola texto="Ver ativação e portabilidade" /></a>
        </div>
      </div>
    </section>
  );
}

/** o botão que troca a foto pela ilustração 3D: vem escondido e aparece quando o WebGL está pronto (aparelhos-3d.ts) */
function Botao3D() {
  return (
    <button type="button" className="ora-3d-toggle" aria-pressed="false" data-alternar-3d hidden>
      <span className="ora-3d-toggle__ver">Ver ilustração 3D</span>
      <span className="ora-3d-toggle__voltar">Voltar para a foto</span>
    </button>
  );
}

function VerModelos({ href, texto }: { href: string; texto: string }) {
  const classe = "botao ora-cta ora-cta--outline";
  return href.startsWith("#")
    ? <a className={classe} href={href}><Rola texto={texto} /></a>
    : <Link className={classe} href={href}><Rola texto={texto} /></Link>;
}

/**
 * Os dois aparelhos em destaque. Destaque de vitrine, sem estoque nem disponibilidade: a análise do boleto começa pelo
 * atendimento oficial. "Ver modelos" leva à loja (na home) ou ao catálogo real (na loja).
 */
export function Aparelhos({ modelosDoIphone, modelosDeCelular }: { modelosDoIphone: string; modelosDeCelular: string }) {
  return (
    <section id="aparelhos" className="ora-vitrine-aparelhos" aria-label="Aparelhos em destaque">
      <article className="ora-aparelho ora-aparelho--iphone" id="iphone" aria-labelledby="titulo-iphone">
        <div className="ora-aparelho__stage" data-objeto-cena>
          <p className="ora-aparelho__palavra" aria-hidden="true">iPhone</p>
          <div className="ora-aparelho__entrada" data-objeto>
            <figure className="ora-aparelho__arte" data-modelo-3d="iphone">
              {/* eslint-disable-next-line @next/next/no-img-element -- arte fixa da vitrine, já em webp no public/ */}
              <img src={IPHONE.src} width={IPHONE.largura} height={IPHONE.altura} alt="iPhone 18 Pro Max, imagem do fabricante" loading="lazy" decoding="async" />
              <figcaption>Imagem: <a href="https://www.apple.com/br/iphone-18-pro/">Apple</a><Botao3D /></figcaption>
            </figure>
          </div>
        </div>
        <div className="ora-aparelho__info" data-revela>
          <p className="ora-label">iPhone no boleto</p>
          <h2 className="titulo" id="titulo-iphone"><Linhas linhas={["iPhone 18 Pro Max"]} /></h2>
          <p className="corpo">Conheça o modelo em destaque e consulte as condições para iPhone no boleto. Modelo em destaque, sem indicação de estoque. Compra no boleto sujeita à análise.</p>
          <div className="ora-actions">
            <a className="botao ora-cta" href={ATENDIMENTO}><Rola texto="Pedir análise do iPhone no boleto" /></a>
            <VerModelos href={modelosDoIphone} texto="Ver modelos de iPhone no boleto" />
          </div>
        </div>
      </article>
      <article className="ora-aparelho ora-aparelho--celular" id="celular" aria-labelledby="titulo-celular">
        <div className="ora-aparelho__stage" data-objeto-cena>
          <p className="ora-aparelho__palavra" aria-hidden="true">POCO</p>
          <div className="ora-aparelho__entrada" data-objeto>
            <figure className="ora-aparelho__arte" data-modelo-3d="poco">
              {/* eslint-disable-next-line @next/next/no-img-element -- arte fixa da vitrine, já em webp no public/ */}
              <img src={POCO.src} srcSet={POCO.srcSet} sizes={TAMANHOS_DO_APARELHO} width={POCO.largura} height={POCO.altura} alt="POCO F9 Ultra, imagem do fabricante" loading="lazy" decoding="async" />
              <figcaption>Imagem: <a href="https://www.mi.com/br/product/poco-f9-ultra/">Xiaomi</a><Botao3D /></figcaption>
            </figure>
          </div>
        </div>
        <div className="ora-aparelho__info" data-revela>
          <p className="ora-label">Celular no boleto</p>
          <h2 className="titulo" id="titulo-celular"><Linhas linhas={["POCO F9 Ultra"]} /></h2>
          <p className="corpo">Compare modelos no catálogo e veja qual combina com você. Modelo em destaque, sem indicação de estoque. Compra no boleto sujeita à análise.</p>
          <div className="ora-actions">
            <a className="botao ora-cta" href={ATENDIMENTO}><Rola texto="Pedir análise de crédito" /></a>
            <VerModelos href={modelosDeCelular} texto="Ver modelos de celular no boleto" />
          </div>
        </div>
      </article>
    </section>
  );
}

export function Fecho() {
  return (
    <section className="fecho" id="fim" data-secao data-revela>
      <div>
        <p className="fecho__dominio" data-ajusta>Mais perto.</p>
        <p className="corpo">Seu aparelho e sua linha, do jeito que você precisa.</p>
        <div className="ora-actions">
          <Link className="botao" href="/loja"><Rola texto="Ir para a loja" /></Link>
        </div>
      </div>
    </section>
  );
}

/** o rodapé: o acesso da equipe e, só onde a demonstração está no ar (DEMO-a), o link dela */
export function Rodape({ demonstracao }: { demonstracao: boolean }) {
  return (
    <footer className="rodape">
      <div className="rodape__base">
        <p className="rodape__legal">Ora 5G · Globo ilustrativo, com imagens da NASA</p>
        <nav className="rodape__base-links" aria-label="Rodapé">
          <Link className="link" href="/entrar">Acesso da equipe</Link>
          {demonstracao && <Link className="link" href="/demo">Ver demonstração (dados fictícios)</Link>}
          <a className="link" href="#topo">Voltar ao topo</a>
        </nav>
      </div>
      <p className="palavra rodape__palavra" aria-hidden="true" data-palavra>Ora 5G</p>
    </footer>
  );
}

/** a barra de rolagem própria da home (a nativa fica escondida só nela) */
export function Barra() {
  return (
    <div className="barra" aria-hidden="true">
      <span className="barra__polegar" />
    </div>
  );
}

/** o topo da loja: a palavra gigante, o iPhone que entra e o convite ao catálogo */
export function HeroDaLoja() {
  return (
    <section className="ora-store-hero" data-objeto-cena="hero">
      <p className="palavra" aria-hidden="true" data-palavra>Loja</p>
      <div className="ora-store-showcase" data-objeto>
        <figure className="ora-store-device">
          <a className="ora-store-device__link" href="#iphone">
            {/* eslint-disable-next-line @next/next/no-img-element -- arte fixa da vitrine, já em webp no public/ */}
            <img src={IPHONE.src} width={IPHONE.largura} height={IPHONE.altura} alt="" fetchPriority="high" decoding="async" />
            <span>iPhone 18 Pro Max <span aria-hidden="true">↗</span></span>
          </a>
        </figure>
      </div>
      <div className="ora-store-intro" data-revela>
        <p className="ora-label">LOJA ORA 5G</p>
        <h1 className="titulo"><Linhas linhas={["Troque de", "celular."]} /></h1>
        <p className="corpo">Celulares e iPhones no boleto. A disponibilidade varia por unidade.</p>
        <div className="ora-actions">
          <a className="botao" href="#catalogo"><Rola texto="Explorar catálogo" /></a>
        </div>
      </div>
    </section>
  );
}

/** os cards de modelos deslizáveis: os dois destaques e o atalho para o catálogo real */
export function Modelos() {
  return (
    <section className="ora-modelos" data-modelos aria-labelledby="modelos-titulo">
      <div className="ora-modelos__header">
        <div>
          <p className="ora-label">VITRINE NO BOLETO</p>
          <h2 className="titulo" id="modelos-titulo">Escolha o modelo.</h2>
        </div>
        <div className="ora-modelos__nav" data-modelos-nav hidden role="group" aria-label="Percorrer os modelos">
          <button type="button" data-anterior aria-label="Modelo anterior">‹</button>
          <button type="button" data-proxima aria-label="Próximo modelo">›</button>
        </div>
      </div>
      <div className="ora-modelos__trilho" data-modelos-trilho>
        <a className="ora-modelos__card" href="#iphone">
          {/* eslint-disable-next-line @next/next/no-img-element -- arte fixa da vitrine, já em webp no public/ */}
          <img src={IPHONE.src} width={IPHONE.largura} height={IPHONE.altura} alt="" loading="lazy" decoding="async" />
          <span>iPhone no boleto</span><strong>iPhone 18 Pro Max</strong><span>Ver destaque</span>
        </a>
        <a className="ora-modelos__card" href="#celular">
          {/* eslint-disable-next-line @next/next/no-img-element -- arte fixa da vitrine, já em webp no public/ */}
          <img src={POCO.src} srcSet={POCO.srcSet} sizes="(max-width: 760px) 75vw, 530px" width={POCO.largura} height={POCO.altura} alt="" loading="lazy" decoding="async" />
          <span>Celular no boleto</span><strong>POCO F9 Ultra</strong><span>Ver destaque</span>
        </a>
        <a className="ora-modelos__card ora-modelos__outros" href="#catalogo">
          <span aria-hidden="true" className="ora-modelos__marca">ora</span>
          <span>Catálogo da loja</span><strong>Outros produtos</strong><span>Buscar no catálogo</span>
        </a>
      </div>
      <p className="ora-cat__rodape">Destaques de vitrine. Verifique disponibilidade e condições com a loja.</p>
    </section>
  );
}

/** a análise de crédito começa pelo atendimento oficial: a página não coleta CPF nem garante aprovação */
export function Credito() {
  return (
    <section className="ora-vendas ora-credit" id="credito" data-revela>
      <h2 className="titulo"><Linhas linhas={["Vamos analisar", "seu crédito?"]} /></h2>
      <p className="corpo">Inicie pelo atendimento oficial. A equipe indica o canal adequado para os dados da proposta. Esta página não coleta CPF nem garante aprovação.</p>
      <div className="ora-actions">
        <a className="botao" href={ATENDIMENTO}><Rola texto="Pedir análise de crédito" /></a>
      </div>
    </section>
  );
}
