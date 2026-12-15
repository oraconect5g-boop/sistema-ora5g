"use client";

// TEC-link (ORA-ORG-006): termina a entrada pelo link do convite ou da recuperação quando o Supabase manda a sessão no
// fragmento do endereço (o modelo de e-mail padrão). As regras estão em lib/acesso/link-do-email.ts. Enquanto confere,
// mostra que está abrindo o link no lugar da mensagem do link vencido (os filhos); se a sessão não valer, ela volta.
import { useRouter } from "next/navigation";
import { useEffect, useState, useTransition, type ReactNode } from "react";

import { Aviso } from "../../componentes/ui";
import { abrirSessaoDoLink, DESTINO_DO_LINK, tirarSessaoDoEndereco } from "../../lib/acesso/link-do-email";
import { clienteDoNavegador } from "../../lib/supabase/navegador";

export function LinkDoEmail({ supabaseUrl, chavePublica, children }: { supabaseUrl: string; chavePublica: string; children: ReactNode }) {
  const router = useRouter();
  const [abrindo, comecar] = useTransition();
  const [entrou, setEntrou] = useState(false);
  useEffect(() => {
    // Um instante depois da montagem: o efeito do roteador do Next, que roda depois deste, é quem faz o history.replaceState
    // avisar o roteador. Antes dele, o roteador guardaria o endereço antigo, com o token, e poderia escrevê-lo de volta.
    const espera = window.setTimeout(() => {
      const sessao = tirarSessaoDoEndereco(window.location, (semFragmento) => window.history.replaceState(null, "", semFragmento));
      if (!sessao) return;
      comecar(async () => {
        if (!(await abrirSessaoDoLink(sessao, () => clienteDoNavegador(supabaseUrl, chavePublica)))) return;
        setEntrou(true);
        router.replace(DESTINO_DO_LINK);
      });
    }, 0);
    return () => window.clearTimeout(espera);
  }, [router, supabaseUrl, chavePublica]);

  if (!abrindo && !entrou) return children;
  return <div role="status" className="mt-5"><Aviso tom="info">Abrindo o link do e-mail…</Aviso></div>;
}
