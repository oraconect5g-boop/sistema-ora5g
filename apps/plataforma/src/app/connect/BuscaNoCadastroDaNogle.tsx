"use client";

import { Search } from "lucide-react";
import { useEffect, useRef, useState, type ComponentProps } from "react";

import { Aviso, Botao, type VarianteBotao } from "../../componentes/ui";
import { criarBuscaDoCadastro, type AvisoDaBusca, type BuscaDoCadastro, type ModoDaBusca } from "../../lib/connect/busca-do-cadastro";
import type { CamposDoFormulario } from "../../lib/connect/cadastro-da-nogle";
import { descartarCadastroDaNogle, lerCadastroDaNogle, pedirCadastroDaNogle } from "./acoes";

// AUD-f (auditoria de e7f55b2), item 1: o botão "Buscar o cadastro na Nogle" de um formulário (a ativação, a atualização do
// cadastro e a compra de chip com entrega) ou "Ver se já tem cadastro na Nogle" (o cadastro novo). Fica dentro do formulário e
// acha os campos pelo nome (os campos continuam do formulário: editáveis, sem estado aqui). O andamento (o número de cada
// busca, o descarte, o tempo) está em criarBuscaDoCadastro; aqui, só a ligação com a tela. O botão é type="button": o Enter e
// o toque nele nunca enviam o formulário.
// T3d (ORA-CONNECT-007, 15/12): a ativação usa o botão azul "Buscar pelo CPF" ao lado do documento (variante, tamanho, rótulo e
// a classe do bloco: com "contents", o botão e o aviso entram na grade de quem usa; o aviso ocupa a linha inteira). Nas outras
// telas (a atualização do cadastro, o cadastro novo e a compra de chip), o botão de antes. aoPreencher avisa quem usa do valor
// posto ou tirado de um campo (a ativação confere o CEP que veio do cadastro); o valor posto pelo código não dispara "input".

const esperar = (ms: number) => new Promise<void>((pronto) => { setTimeout(pronto, ms); });

export function BuscaNoCadastroDaNogle({ campos, modo, campoDoDocumento = "documento", variante = "secundario", tamanho = "sm", rotulo, classe = "space-y-2 sm:col-span-2", aoPreencher }: {
  campos: CamposDoFormulario;
  modo: ModoDaBusca;
  campoDoDocumento?: string;
  variante?: VarianteBotao;
  tamanho?: ComponentProps<typeof Botao>["tamanho"];
  rotulo?: string;
  classe?: string;
  aoPreencher?: (nome: string, valor: string) => void;
}) {
  const raiz = useRef<HTMLDivElement>(null);
  const busca = useRef<BuscaDoCadastro | null>(null);
  const mexidos = useRef(new Set<string>());
  const [ocupada, setOcupada] = useState(false);
  const [aviso, setAviso] = useState<AvisoDaBusca | null>(null);
  // O aviso mais recente de quem usa, sem recriar a busca a cada desenho da tela.
  const avisarQuemUsa = useRef(aoPreencher);
  useEffect(() => { avisarQuemUsa.current = aoPreencher; }, [aoPreencher]);

  useEffect(() => {
    const formulario = raiz.current?.closest("form");
    if (!formulario) return;
    const campo = (nome: string) => {
      const e = formulario.elements.namedItem(nome);
      return e instanceof HTMLInputElement || e instanceof HTMLTextAreaElement ? e : null;
    };
    const atual = criarBuscaDoCadastro(modo, campos, {
      pedir: pedirCadastroDaNogle, ler: lerCadastroDaNogle, descartar: descartarCadastroDaNogle, esperar, novaChave: () => crypto.randomUUID(),
      campoNaTela: (nome) => {
        const e = campo(nome);
        return e ? { valor: e.value, maximo: e.maxLength, mexido: mexidos.current.has(nome) } : null;
      },
      preencher: (nome, valor) => {
        const e = campo(nome);
        if (!e) return;
        e.value = valor;
        avisarQuemUsa.current?.(nome, valor);
      },
      mostrar: setAviso,
      ocupada: setOcupada,
    });
    busca.current = atual;
    // O que a pessoa digita não é trocado pela resposta; o documento que muda descarta a busca de outro documento.
    const nomes = new Set(Object.values(campos));
    const aoMexer = (evento: Event) => {
      const alvo = evento.target;
      if (!(alvo instanceof HTMLInputElement || alvo instanceof HTMLTextAreaElement)) return;
      if (alvo.name === campoDoDocumento) atual.mudouODocumento(alvo.value);
      else if (nomes.has(alvo.name)) mexidos.current.add(alvo.name);
    };
    formulario.addEventListener("input", aoMexer);
    return () => {
      formulario.removeEventListener("input", aoMexer);
      atual.sair();
    };
  }, [campos, modo, campoDoDocumento]);

  const buscar = () => {
    const formulario = raiz.current?.closest("form");
    const documento = formulario?.elements.namedItem(campoDoDocumento);
    // O motor apaga o que a busca anterior (de outro documento) preencheu ainda antes de pedir, com as edições de até agora; só
    // depois a lista do que a pessoa mexeu recomeça (para a busca nova não trocar o que ela digitar enquanto espera).
    const andamento = busca.current?.buscar(documento instanceof HTMLInputElement ? documento.value : "");
    mexidos.current = new Set();
    void andamento;
  };

  return (
    <div ref={raiz} className={classe}>
      <Botao variante={variante} tamanho={tamanho} onClick={buscar} disabled={ocupada}>
        <Search aria-hidden className="size-4" /> {ocupada ? "Buscando na Nogle…" : rotulo ?? (modo === "avisar" ? "Ver se já tem cadastro na Nogle" : "Buscar o cadastro na Nogle")}
      </Botao>
      <div aria-live="polite" className="col-span-full">
        {aviso && <Aviso tom={aviso.tom}>{aviso.linhas.map((l) => <span key={l} className="block">{l}</span>)}</Aviso>}
      </div>
    </div>
  );
}
