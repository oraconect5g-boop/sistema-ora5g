import type { ReactNode } from "react";
import { obterSessao } from "../../lib/acesso/sessao";
export default async function LayoutLocacoes({children}:{children:ReactNode}){
  await obterSessao({exigirLoja:true});return children;
}
