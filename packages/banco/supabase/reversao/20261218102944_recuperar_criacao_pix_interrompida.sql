create or replace function public.caixa_pix_a_criar(p_limite int default 10)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  lote jsonb;
begin
  with escolhidos as (
    select x.id from public.caixa_pix x
    where x.situacao = 'criando' and (x.reservado_ate is null or x.reservado_ate < now()) and x.tentativas < 10
    order by x.criado_em, x.id
    limit least(greatest(coalesce(p_limite, 10), 1), 50)
    for update of x skip locked
  ), reservados as (
    update public.caixa_pix x
    set reservado_ate = now() + interval '1 minute', tentativas = x.tentativas + 1, atualizado_em = now()
    from escolhidos e where x.id = e.id
    returning x.*
  )
  select coalesce(jsonb_agg(jsonb_build_object(
      'id', r.id, 'valor_centavos', r.valor_centavos, 'tentativa', r.tentativas,
      'venda_numero', (select v.numero from public.vendas v where v.id = r.venda_id),
      'validade_segundos', (select extract(epoch from c.caixa_pix_validade)::int from privado.pagamento_pelo_site c where c.provedor = 'asaas'))
      order by r.criado_em, r.id), '[]'::jsonb)
  into lote
  from reservados r;
  return lote;
end;
$$;
