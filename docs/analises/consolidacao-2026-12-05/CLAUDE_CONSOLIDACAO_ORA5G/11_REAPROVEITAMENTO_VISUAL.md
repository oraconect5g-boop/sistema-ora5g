# 11 — Reaproveitamento visual (sem redesign)

- **SHA:** `56a17da` · **Ambiente:** código da main e builds em `~/homologacao/versoes` · **Data:** 05/12/2026
- **Fontes:** `git log` da main (site, loja, vitrine), `apps/plataforma/src/componentes/`, `git grep` das classes locais, o ZIP "Vitrine V6 Integração", a branch local `v6-fotos-fe2c719`, `package.json` (three 0.186.1, lenis 1.3.26, lucide-react 1.73.0).

## 1. Versões do frontend

| Versão | Onde | Situação |
|---|---|---|
| Esqueleto e `/saude` | `4873657` 06/11 | base de tudo |
| Visual com gráficos e visão por perfil (ORA-008) | `d878e06` 07/11 | evoluiu para o layout interno atual (AppShell, BarraSuperior, NavegacaoCelular, Trilho) |
| Demonstração `/demo` (19 páginas, `_paineis`) | 07–25/11 | desligada desde 18/11 (D-051, `ORA_DEMO_DESLIGADA`); **continua no build** |
| Loja online: vitrine 60 em 60 (ONLINE-f), cara de loja (ONLINE-g), vitrine rápida (ONLINE-i) | 24/11 | absorvida pela V6 |
| Telas do Connect no formato da demonstração (CONNECT-m/n/o) | 25/11 | no ar |
| **V6** com fotos iPhone/POCO e globo com textura | `fe2c719` 02/12 (branch local) | **retirada** por direito de uso |
| **V6 no ar**: ilustração 3D própria, globo sem textura, foco do menu corrigido | `6650bb3`, `8d95c24`, #141 `8aec4d7` 03/12 | no ar |
| Loja inteira com a cara da V6 (ONLINE-k) | `e405247` 03/12 | no ar |
| PR #140 (home e loja à V6, outro caminho) | rascunho | **substituído** pelo #141 |

## 2. O que existe e deve ser preservado

| Grupo | Componentes (em `src/componentes/`) | Observação |
|---|---|---|
| Base de interface | `ui.tsx`: Cartao, Selo, Botao, BotaoLink, classeBotao, Aviso, TituloPagina, SeloVariacao, Indicador, Progresso, Tabela, Celula, EstadoVazio, Avatar, Etapas, ListaDados, FiltroSegmentado, FormBusca | é a biblioteca compartilhada: usada em 139 telas (`<Botao`) |
| Navegação | AppShell, BarraSuperior, NavegacaoCelular, LinkNavegacao, MenuSuspenso, Trilho, SinoDePendencias, Marca | layout interno único |
| Formulário e ação | BotaoDeEnvio, BotaoConfirmar, Dialogo, FormularioDeArquivo, LerCodigo (leitor/câmera), QrCode | LerCodigo serve PDV, remessa e entrada |
| Dados e painéis | graficos.tsx, DicasGrafico, escala.ts, paineis-de-vendas, paineis-de-metas, paineis-do-connect | cálculos vêm do banco |
| Exportação | ExportarCsv, ExportarPlanilha, BaixarPlanilha, BotaoImprimir | — |
| Rede e PWA | AvisoDeRede, RegistrarServiceWorker, AtualizarEnquantoEspera, EsqueletoDeTela | faixa "Sem internet" |
| Vitrine V6 | `vitrine/` (21 arquivos): Movimento, secoes, partes, regioes, vitrine.css e `movimento/` (three.js: aparelhos-3d, globo, cena-do-globo; rolagem com lenis: rolagem, revelar, voo, coreografia, objeto-na-rolagem, toque, arrasto, nav, barra, layout, modelos-carrossel) | é o único uso de three.js e de efeitos de rolagem |
| Checkout | loja (carrinho por loja, nome + WhatsApp, reserva, pedido), Pix Asaas/PicPay desligados | ONLINE-k |

## 3. Duplicações e inconsistências (medidas)

| Achado | Medida | Proposta (sem redesign) |
|---|---|---|
| Classe de campo de formulário repetida | `const campo = …` em **94 arquivos** | um componente `Campo`/`classeCampo` em `ui.tsx`; trocar por arquivo quando a tela for tocada |
| Botão cru | `<button` em 27 arquivos de `app/` | usar `Botao`; manter `<button>` só onde o formulário exige |
| Imagem crua | `<img ` em 10 arquivos | aceitável para QR em base64; os outros podem ir para `next/image` |
| Painéis da demonstração × reais | `app/demo/_paineis/*` × `componentes/paineis-*` | retirar `/demo` do build de homologação (decisão; já desligada) |
| Assistente de ativação do Connect | nasceu "no formato da demonstração" | manter; aplicar `057c8d5` |
| V6 × loja antiga | a loja foi refeita com a cara da V6 | nada a recuperar da loja antiga |

## 4. Biblioteca compartilhada proposta

Não há biblioteca nova a criar: `componentes/ui.tsx` já é o ponto central. A consolidação só **amplia** o que existe, sem mudar a arquitetura:

1. `Campo` (input/select/textarea com rótulo, ajuda e erro) — substitui as 94 cópias.
2. `GrupoDeBotoes` e `BarraDeAcoes` fixa para celular (o PDV e o caixa já repetem o padrão).
3. `Painel` com título, período e exportar (junta o padrão de `graficos.tsx` + `ExportarCsv`).
4. Os componentes da vitrine ficam isolados em `componentes/vitrine/` (three.js e rolagem só carregam no site).

## 5. Recuperável e bloqueado

- **Recuperável sem trabalho:** tudo o que está na main.
- **Recuperável só com licença:** as fotos de aparelhos e as texturas do globo da V6 (`v6-fotos-fe2c719`).
- **Não reaproveitar:** PR #140; as páginas `/demo`.
