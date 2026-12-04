import { EsqueletoDeTela } from "../../componentes/EsqueletoDeTela";

// Aparece no instante do toque, enquanto o servidor monta a tela (lote VEL-a). Sem dado algum.
export default function CarregandoIntegracoes() {
  return <EsqueletoDeTela rotulo="Carregando a central de integrações" largura="max-w-5xl" />;
}
