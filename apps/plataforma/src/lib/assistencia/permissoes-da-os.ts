/** A gerência da loja atua na assistência atual da OS. Para estornar em outra, precisa também geri-la. */
export async function unidadesParaEstorno(
  pecas: ReadonlyArray<{ unidade_id: string; devolvida_em: string | null }>,
  assistenciaAtual: string | null,
  pela: { tecnico: boolean; gerencia: boolean },
  podeGerir: (unidade: string) => Promise<boolean>,
): Promise<Set<string>> {
  if (!pela.tecnico && !pela.gerencia) return new Set();
  const unidades = new Set(pecas.filter((p) => !p.devolvida_em).map((p) => p.unidade_id));
  const permitidas = new Set<string>();
  if (assistenciaAtual && unidades.delete(assistenciaAtual)) permitidas.add(assistenciaAtual);
  if (pela.gerencia) {
    await Promise.all([...unidades].map(async (unidade) => {
      if (await podeGerir(unidade)) permitidas.add(unidade);
    }));
  }
  return permitidas;
}
