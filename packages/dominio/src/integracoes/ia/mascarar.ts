// O que nunca vai à IA nem fica guardado (ORA-AI-006; ADR-031): CPF, CNPJ, telefone, e-mail, CEP, endereço e números
// longos (IMEI, cartão, chip). O telefone vem antes do CEP (senão 99999-8888 vira [cep]8). A mesma regra, na mesma
// ordem, está no banco (privado.ia_mascarar, migration 20261204074350): o banco mascara o texto do cliente antes de
// guardar e de mandar; o worker mascara a resposta da IA; o teste de ponta a ponta do worker confere que as duas dão o
// mesmo resultado.

const REGRAS: readonly (readonly [RegExp, string])[] = [
  [/[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}/g, "[e-mail]"],
  [/\d{2}\.\d{3}\.\d{3}\/\d{4}-\d{2}/g, "[cnpj]"],
  [/\d{3}\.\d{3}\.\d{3}-\d{2}/g, "[cpf]"],
  [/\d{11,}/g, "[número]"],
  [/(\+?55[ .-]?)?(\(?\d{2}\)?[ .-]?)?9?\d{4}[ .-]?\d{4}/g, "[telefone]"],
  [/\d{5}-\d{3}/g, "[cep]"],
  [/(rua|avenida|av\.|travessa|alameda|rodovia|estrada|praça|praca|largo)\s+[^,;\n0-9]{2,60},?\s*(n[º°o.]?\s*)?\d{1,5}/gi, "[endereço]"],
];

/** O texto com os dados pessoais trocados pelo tipo entre colchetes ([cpf], [telefone], ...). */
export function mascarar(texto: string): string {
  return REGRAS.reduce((t, [regra, troca]) => t.replace(regra, troca), texto);
}

/** O texto tem algo que a máscara trocaria? */
export const temDadoPessoal = (texto: string) => mascarar(texto) !== texto;

/** Mascara toda string de um valor JSON (a resposta da IA), sem mexer nas chaves nem nos números. */
export function mascararJson<T>(valor: T): T {
  if (typeof valor === "string") return mascarar(valor) as T;
  if (Array.isArray(valor)) return valor.map((v) => mascararJson(v)) as T;
  if (valor !== null && typeof valor === "object") {
    return Object.fromEntries(Object.entries(valor).map(([k, v]) => [k, mascararJson(v)])) as T;
  }
  return valor;
}
