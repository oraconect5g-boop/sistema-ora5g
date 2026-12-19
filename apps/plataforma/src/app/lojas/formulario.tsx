import { classeCampo as campo } from "../../componentes/estilo-de-campo";
// Estilos e o campo do motivo dos formulários de /lojas (L2; separados no lote ORG-009).
export { campo };
export const rotulo = "block text-sm font-medium";

export function Motivo({ exemplo }: { exemplo: string }) {
  return (
    <label className={rotulo}>Motivo (fica na auditoria)
      <input name="motivo" required minLength={3} maxLength={200} placeholder={exemplo} className={campo} />
    </label>
  );
}
