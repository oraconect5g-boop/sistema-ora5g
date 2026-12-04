// O que a central mostra desta integração no site (lote MKTPL-b; ADR-028): o id, o nome, as variáveis e a documentação
// oficial, e se está ligada pelo leitor que recebe (hoje o process.env; depois da junção, o cofre). A mesma do worker.
import { canalLigado, DESCRICOES, type DescricaoDaIntegracao, type Ler } from "@ora5g/dominio/marketplaces";

export const descricao: DescricaoDaIntegracao = DESCRICOES.mercado_livre;
export const estaLigada = (ler: Ler): boolean => canalLigado("mercado_livre", ler);
export default descricao;
