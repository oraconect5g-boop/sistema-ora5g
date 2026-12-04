// O que a central mostra desta integração (lote MKTPL-b): o id, o nome, as variáveis e a documentação oficial, e se está
// ligada pelo leitor que a integração recebe (hoje o process.env; depois da junção, o cofre da central). A fonte é uma
// só (@ora5g/dominio/marketplaces), a mesma do site; o registro central fica com a junção.
import { canalLigado, DESCRICOES, type DescricaoDaIntegracao, type Ler } from "@ora5g/dominio/marketplaces";

export const descricao: DescricaoDaIntegracao = DESCRICOES.mercado_livre;
export const estaLigada = (ler: Ler): boolean => canalLigado("mercado_livre", ler);
export default descricao;
