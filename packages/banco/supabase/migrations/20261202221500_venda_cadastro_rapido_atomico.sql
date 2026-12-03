create function public.venda_cadastrar_cliente(p_venda uuid, p_dados jsonb, p_chave text)
returns uuid
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  usuario uuid := (select auth.uid());
  unidade uuid := (select public.unidade_atual());
  venda public.vendas;
  chave text := 'venda:' || md5(concat_ws(':', p_venda, usuario, btrim(p_chave)));
  cadastro jsonb;
  cliente uuid;
begin
  if coalesce(length(btrim(p_chave)), 0) not between 8 and 80
     or jsonb_typeof(p_dados) is distinct from 'object'
     or (p_dados - 'tipo' - 'nome' - 'telefone' - 'telefone_compartilhado') <> '{}'::jsonb then
    raise exception 'Dados do cadastro rápido inválidos' using errcode = '22023';
  end if;

  select * into venda from public.vendas v where v.id = p_venda for no key update;
  if not found or usuario is null or unidade is null or venda.unidade_id is distinct from unidade
     or not (select public.tem_permissao('cliente.cadastrar', unidade))
     or not (select public.tem_permissao('cliente.buscar', unidade))
     or not ((venda.vendedor_id = usuario and (select public.tem_permissao('venda.registrar', unidade)))
             or (select public.tem_permissao('venda.ver_unidade', unidade))
             or (select public.tem_permissao('venda.ver_todas', unidade))) then
    raise exception 'Venda não encontrada para você' using errcode = 'P0002';
  end if;
  if venda.situacao <> 'concluida' then
    raise exception 'Só se liga cliente a venda concluída' using errcode = '22023';
  end if;

  -- A mesma chave só pode retornar o vínculo original, nunca substituir o cliente atual.
  if venda.cliente_id is not null and not exists (
    select 1 from public.clientes c
    where c.id = venda.cliente_id and c.chave_criacao = chave
  ) then
    raise exception 'A venda já tem cliente' using errcode = '22023';
  end if;

  cadastro := public.cliente_salvar(null, p_dados, null, chave);
  cliente := (cadastro ->> 'id')::uuid;
  if (cadastro ->> 'repetida')::boolean and cliente is distinct from venda.cliente_id then
    raise exception 'O vínculo do cadastro mudou' using errcode = 'OR004';
  end if;
  perform public.venda_vincular_cliente(venda.id, cliente,
    format('Cliente cadastrado no comprovante da venda nº %s (cadastro rápido)', venda.numero));
  return cliente;
end;
$$;

revoke all on function public.venda_cadastrar_cliente(uuid, jsonb, text) from public, anon, authenticated;
grant execute on function public.venda_cadastrar_cliente(uuid, jsonb, text) to authenticated;
