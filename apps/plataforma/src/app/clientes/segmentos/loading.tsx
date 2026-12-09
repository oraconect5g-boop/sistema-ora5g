import { EsqueletoDeTela } from "../../../componentes/EsqueletoDeTela";

// A tela abre larga (a tabela tem 8 colunas): o esqueleto tem a mesma largura, para a tela não pular quando chega.
export default function CarregandoSegmentos() {
  return <EsqueletoDeTela rotulo="Carregando os segmentos" largura="max-w-5xl" />;
}
