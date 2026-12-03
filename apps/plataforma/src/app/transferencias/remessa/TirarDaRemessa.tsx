"use client";

import { Trash2 } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, type MouseEvent } from "react";

import { escreverLinhasDaRemessa, linhasDoFormulario } from "../../../lib/transferencias/regras";

export function TirarDaRemessa({ href, variante, "aria-label": rotulo }: { href: string; variante: string; "aria-label": string }) {
  const router = useRouter();
  const [erro, definirErro] = useState(false);

  function tirar(evento: MouseEvent<HTMLAnchorElement>) {
    if (evento.button !== 0 || evento.metaKey || evento.ctrlKey || evento.shiftKey || evento.altKey) return;
    const formulario = evento.currentTarget.closest("form");
    if (!formulario) return;
    evento.preventDefault();

    const dados = new FormData(formulario);
    const variantes = dados.getAll("variante");
    const fica = (_: FormDataEntryValue, i: number) => variantes[i] !== variante;
    const restantes = variantes.filter(fica);
    const linhas = restantes.length ? linhasDoFormulario(restantes, dados.getAll("quantidade").filter(fica)) : [];
    if (!linhas) {
      definirErro(true);
      return;
    }

    definirErro(false);
    const destino = new URL(href, window.location.href);
    if (linhas.length) destino.searchParams.set("linhas", escreverLinhasDaRemessa(linhas));
    else destino.searchParams.delete("linhas");
    router.push(destino.pathname + destino.search);
  }

  return (
    <span>
      <Link href={href} onClick={tirar} aria-label={rotulo} className="text-perigo">
        <Trash2 aria-hidden className="size-4" />
      </Link>
      {erro && <span role="alert" className="block text-xs text-perigo">Confira as quantidades dos produtos que ficam na remessa.</span>}
    </span>
  );
}
