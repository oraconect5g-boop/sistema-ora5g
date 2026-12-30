import { BotaoConfirmar } from "../../componentes/BotaoConfirmar";
import { Aviso, Cartao } from "../../componentes/ui";
import type { EntradaOperacional as Entrada } from "../../lib/equipe/entrada";
import { registrarEntradaOperacional } from "./acoes";

export function EntradaOperacional({ unidade, entrada, recusada }: { unidade: string; entrada: Entrada | null; recusada: boolean }) {
  return <Cartao titulo="Entrada operacional" subtitulo="Registro voluntário nesta sessão, separado do login. Não é ponto eletrônico, escala ou cálculo de jornada.">
    {recusada && <Aviso tom="aviso">Não foi possível registrar a entrada. Confira a loja do turno e tente novamente só se ainda não constar a entrada.</Aviso>}
    {entrada?.estado === "registrada" ? <p>Entrada registrada em {new Intl.DateTimeFormat("pt-BR", { timeZone: "America/Sao_Paulo", dateStyle: "short", timeStyle: "medium" }).format(new Date(entrada.registrada_em))}.</p>
    : entrada?.estado === "outra_loja" ? <p>Esta sessão já tem uma entrada registrada em outra loja; ela não será alterada.</p>
    : entrada?.estado === "sem_entrada" ? <form action={registrarEntradaOperacional}><input name="unidade_esperada" type="hidden" value={unidade} /><BotaoConfirmar tamanho="md" enquanto="Registrando…">Registrar minha entrada</BotaoConfirmar></form>
    : <Aviso tom="aviso">Não foi possível conferir a entrada operacional. Nenhum novo registro será solicitado até a leitura funcionar.</Aviso>}
  </Cartao>;
}
