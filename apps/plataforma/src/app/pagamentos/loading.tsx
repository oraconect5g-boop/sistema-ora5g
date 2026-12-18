import { EsqueletoDeTela } from "../../componentes/EsqueletoDeTela";

// Aparece no instante do toque, enquanto o servidor monta a tela (lote VEL-a). Sem dado algum. T5g: na largura das guias do
// Financeiro (conciliação, recebíveis, financeiras e maquininhas), para o topo não pular ao trocar de guia.
export default function CarregandoPagamentos() {
  return <EsqueletoDeTela rotulo="Carregando os pagamentos" largura="max-w-6xl" />;
}
