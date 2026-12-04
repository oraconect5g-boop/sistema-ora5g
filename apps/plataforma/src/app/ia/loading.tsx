import { EsqueletoDeTela } from "../../componentes/EsqueletoDeTela";

// Aparece no instante do toque, enquanto o servidor monta a tela (lote VEL-a). Sem dado algum.
export default function CarregandoIa() {
  return <EsqueletoDeTela rotulo="Carregando o assistente de IA" largura="max-w-6xl" />;
}
