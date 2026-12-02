"use client";

import { useRef, useState } from "react";
import { BotaoDeEnvio } from "../../../componentes/BotaoDeEnvio";
import { conferirCompra, type Resumo } from "./conferir-compra";
import { lerCsv, LIMITES_DA_PLANILHA } from "../../../lib/importacao/csv";
import { registrarEntrada } from "./acoes";
import { consultarCompra } from "./consulta-da-compra";

type Previa = { linhas: Resumo[]; campos: Record<string, string> };

export function PreviaDaCompra({ unidade, loja, chave, fornecedores }: {
  unidade: string; loja: string; chave: string; fornecedores: { id: string; nome: string }[];
}) {
  const [previa, mostrar] = useState<Previa | null>(null);
  const [aviso, avisar] = useState("");
  const [lendo, ocupar] = useState(false);
  const camposDaPrevia = useRef<HTMLFieldSetElement>(null);
  async function conferir() {
    // Sem formulário nesta etapa: antes da hidratação não existe envio nativo nem URL com dados.
    const controles = camposDaPrevia.current?.querySelectorAll<HTMLInputElement | HTMLSelectElement>("input[name], select[name]");
    if (!controles) return;
    const dados = new FormData();
    for (const controle of controles) {
      if (!controle.reportValidity()) return;
      const valor = controle instanceof HTMLInputElement && controle.type === "file" ? controle.files?.[0] : controle.value;
      if (valor !== undefined) dados.set(controle.name, valor);
    }
    ocupar(true);
    avisar("");
    mostrar(null);
    try {
      const arquivo = dados.get("arquivo");
      if (!(arquivo instanceof File) || arquivo.size > LIMITES_DA_PLANILHA.bytes) throw new Error("Escolha um CSV de até 5 MB.");
      const planilha = lerCsv(new Uint8Array(await arquivo.arrayBuffer()));
      const colunas = planilha.cabecalho.map(c => c.trim().toLowerCase());
      if (!["sku", "quantidade"].every(c => colunas.includes(c)) || new Set(colunas).size !== colunas.length) throw new Error("Confira os cabeçalhos SKU e quantidade e as colunas repetidas.");
      if (!planilha.linhas.length || planilha.linhas.length > 200) throw new Error("Escolha um lote com 1 a 200 linhas.");
      const valor = (l: string[], c: string) => l[colunas.indexOf(c)]?.trim() ?? "";
      const skus = [...new Set(planilha.linhas.map(l => valor(l, "sku")).filter(Boolean))];
      const catalogo = await consultarCompra(unidade, skus);
      const campos = { unidade, tipo: "compra", chave, fornecedor: String(dados.get("fornecedor")), documento: String(dados.get("documento")), motivo: String(dados.get("motivo")) };
      const { linhas, itens } = conferirCompra(planilha, catalogo, campos);
      mostrar({ linhas, campos: { ...campos, itens: JSON.stringify(itens) } });
    } catch (e) {
      avisar(e instanceof Error ? e.message : "Não foi possível conferir o arquivo.");
    } finally { ocupar(false); }
  }
  return <details className="mt-4 rounded-xl border border-borda p-3">
    <summary className="min-h-11 cursor-pointer font-semibold">Receber compra por arquivo CSV</summary>
    {previa ? <>
      <p>{loja} · {fornecedores.find(f => f.id === previa.campos.fornecedor)?.nome} · {previa.campos.documento}</p>
      <ol>{previa.linhas.map(l => <li key={l.numero} className="break-words py-1">Linha {l.numero} · {l.sku} · {l.detalhe}</li>)}</ol>
      <button type="button" className="min-h-11 text-acao" onClick={() => mostrar(null)}>Escolher arquivo novamente</button>
      {!previa.linhas.some(l => l.erro) && <form action={registrarEntrada}>
        {Object.entries(previa.campos).map(([n,v]) => <input key={n} type="hidden" name={n} value={v}/>)}
        <BotaoDeEnvio enquanto="Registrando a compra." className="min-h-11 rounded-botao bg-acao px-4 text-white">Confirmar entrada</BotaoDeEnvio>
      </form>}
    </> : <>
      <fieldset ref={camposDaPrevia} disabled={lendo} className="grid gap-3">
        <p>Loja: {loja}. Colunas: SKU, quantidade, custo, IMEI1, IMEI2 e ICCID. Use uma linha por aparelho ou chip.</p>
        <label>Fornecedor <select name="fornecedor" required defaultValue=""><option value="">Escolha</option>{fornecedores.map(f => <option key={f.id} value={f.id}>{f.nome}</option>)}</select></label>
        <label>Documento <input name="documento" maxLength={60}/></label>
        <label>Motivo <input name="motivo" required minLength={3} maxLength={200}/></label>
        <label>Arquivo CSV <input type="file" name="arquivo" required accept=".csv,text/csv" className="min-w-0 max-w-full"/></label>
        <button className="min-h-11 rounded-botao border border-borda" type="button" onClick={conferir}>{lendo ? "Conferindo…" : "Conferir prévia"}</button>
      </fieldset>
      {aviso && <p role="alert">{aviso}</p>}
    </>}
  </details>;
}
