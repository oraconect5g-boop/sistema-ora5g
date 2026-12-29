// Pré-carga EXCLUSIVA do processo Next descartável da prova browser. Nenhum fetch acessa rede.
const uuid = n => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const org = uuid(1), lojaA = uuid(11), lojaB = uuid(12);
const loja = (id, nome, preco, disponivel) => ({
  id, nome, cidade: "Cidade fictícia", endereco: null, preco_centavos: preco,
  disponibilidade: disponivel ? "disponivel" : "sem_estoque", elegivel_feed: disponivel,
});
const produto = (n, nome, tipo, marca, preco) => ({
  id: uuid(n), nome, tipo, marca, categoria: tipo === "aparelho" ? "Celulares" : "Acessórios",
  modelo: null, descricao: null, fotos: [],
  variantes: [
    { id: uuid(n*10+1), nome: "Versão A", cor: "Azul", capacidade: "128 GB", plano_locacao_ativo: tipo==="aparelho",
      lojas: [loja(lojaA,"Loja fictícia A",preco,tipo!=="aparelho"),loja(lojaB,"Loja fictícia B",preco+10000,true)] },
    { id: uuid(n*10+2), nome: "Versão B", cor: "Preto", capacidade: "256 GB", plano_locacao_ativo: false,
      lojas: [loja(lojaA,"Loja fictícia A",preco+20000,true),loja(lojaB,"Loja fictícia B",preco+30000,false)] },
  ],
});
const produtos = [
  produto(101,"iPhone fictício","aparelho","Apple",149900),
  produto(102,"Galaxy fictício","aparelho","Samsung",99900),
  produto(103,"Capa fictícia","acessorio",null,7900),
];
const vitrine = { categorias: [], produtos: produtos.map(p => ({
  id:p.id, nome:p.nome, tipo:p.tipo, marca:p.marca, categoria:p.categoria,
  preco_a_partir_centavos:p.variantes[0].lojas[0].preco_centavos, disponivel:true, foto:null,
}))};
const negar = () => {
  console.error("FIXTURE-LOCACAO: leitura não prevista bloqueada");
  throw new Error("Fixture isolada: requisição não prevista");
};
globalThis.fetch = async (input, init) => {
  // A instrumentação do Next testa o despachante com data:, que não vai à rede.
  if (input === "data:,") return new Response("");
  const req = new Request(input,init);
  const u = new URL(req.url);
  if (u.origin !== "https://ora-fixture.invalid" || u.search) return negar();
  // Somente a saúde simulada do aquecimento inicial, sem conectar a Auth real.
  if (u.pathname === "/auth/v1/health" && req.method === "GET") return Response.json({});
  if (req.method !== "POST") return negar();
  if (!["/rest/v1/rpc/loja_produto","/rest/v1/rpc/loja_vitrine"].includes(u.pathname)) return negar();
  const args = await req.json();
  if (args?.p_organizacao !== org) return negar();
  const dado = u.pathname.endsWith("/loja_produto") ? produtos.find(p=>p.id===args.p_produto)??null : vitrine;
  return Response.json(dado);
};
