// Preload exclusivo do processo Next descartável da prova de leitura entre aparelhos.
const originalFetch=globalThis.fetch;
const porta=process.env.ORA_FIXTURE_LEITURA_PORTA;
if(!/^\d{1,5}$/.test(porta??""))throw new Error("Fixture loopback ausente");
const negar=()=>{console.error("FIXTURE-LEITURA: pedido inesperado bloqueado");throw new Error("Fixture: pedido não previsto");};
globalThis.fetch=async(input,init)=>{
  if(input==="data:,")return new Response("");
  const req=new Request(input,init),url=new URL(req.url);
  if(url.origin!=="https://ora-leitura-fixture.invalid"||url.search)return negar();
  if(url.pathname==="/auth/v1/health"&&req.method==="GET")return Response.json({});
  if(!((url.pathname==="/auth/v1/user"&&req.method==="GET")||
    (req.method==="POST"&&["/rest/v1/rpc/molde_da_sessao","/rest/v1/rpc/transferencia_lojas","/rest/v1/rpc/transferencia_leitura"].includes(url.pathname))))return negar();
  return originalFetch(`http://127.0.0.1:${porta}${url.pathname}`,{
    method:req.method,headers:{"authorization":req.headers.get("authorization")??"","content-type":"application/json"},
    ...(req.method==="POST"?{body:await req.arrayBuffer()}:{}),redirect:"error",
  });
};
