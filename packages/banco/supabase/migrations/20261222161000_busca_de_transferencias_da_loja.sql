-- Busca da loja do turno. O serial identifica um item já vinculado à transferência e nunca retorna na resposta.
create function public.transferencias_buscar(p_termo text)
returns table(numero bigint, remessa bigint, produto text, situacao text)
language sql stable security definer set search_path = '' as $$
  with parametros as (
    select btrim(p_termo) as busca, public.unidade_atual() as unidade
  )
  select t.numero::bigint, r.numero::bigint, v.nome, t.situacao::text
  from parametros a
  join public.transferencias t on a.unidade in (t.origem_id,t.destino_id)
  join public.variantes v on v.id=t.variante_id
  join public.produtos p on p.id=v.produto_id
  left join public.transferencia_remessas r on r.id=t.remessa_id
  where public.tem_permissao('estoque.consultar',a.unidade)
    and (length(a.busca) between 2 and 60 or (a.busca ~ '^[0-9]$' and a.busca in (t.numero::text,r.numero::text)))
    and (strpos(lower(p.nome), lower(a.busca))>0 or strpos(lower(v.nome), lower(a.busca))>0
      or lower(v.sku)=lower(a.busca) or v.codigo_barras=a.busca or t.numero::text=a.busca or r.numero::text=a.busca
      or (a.busca ~ '^([0-9]{15}|[0-9]{19,20})$' and exists (
        select 1 from public.transferencia_itens ti join public.itens_serializados s on s.id=ti.item_serializado_id
        where ti.transferencia_id=t.id and a.busca in (s.imei,s.imei2,s.iccid))))
  order by t.numero desc limit 31;
$$;
revoke all on function public.transferencias_buscar(text) from public,anon,authenticated;
grant execute on function public.transferencias_buscar(text) to authenticated;
