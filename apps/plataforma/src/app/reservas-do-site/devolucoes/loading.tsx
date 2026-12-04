import { EsqueletoDeTela } from "../../../componentes/EsqueletoDeTela";

// Aparece no instante do toque, enquanto o servidor monta a fila (ORA-ONLINE-005). Sem dado algum.
export default function CarregandoDevolucoesDoSite() {
  return <EsqueletoDeTela rotulo="Carregando as devoluções do site" />;
}
