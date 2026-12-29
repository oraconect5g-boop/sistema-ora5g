import type { ReactNode } from "react";
import { obterSessao } from "../../lib/acesso/sessao";
export default async function LayoutMdm({children}:{children:ReactNode}){
  await obterSessao({exigirLoja:true});return children;
}
