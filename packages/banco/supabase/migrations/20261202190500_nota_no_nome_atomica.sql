alter table public.notas_pedidos add column complemento_atomico boolean not null default false;
comment on column public.notas_pedidos.complemento_atomico is
  'Pedido criado pelo complemento fiscal B2, com aprovação e registro de emissão reservados ao Dono.';

create function privado.nota_b2_exigir_dono()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if old.complemento_atomico
     and not privado.dono_da_organizacao(new.organizacao_id) then
    raise exception 'Só o Dono aprova ou registra a emissão de nota com complemento fiscal B2' using errcode = '42501';
  end if;
  return new;
end;
$$;

revoke all on function privado.nota_b2_exigir_dono() from public, anon, authenticated;
create trigger nota_b2_exigir_dono before update of situacao on public.notas_pedidos
for each row when (new.situacao is distinct from old.situacao and new.situacao in ('aprovada', 'emitida'))
execute function privado.nota_b2_exigir_dono();

-- NFE55-b2: completa o destinatário e cria o pedido na mesma transação.
create function public.nota_no_nome_completar(p_venda uuid, p_cliente_esperado uuid, p_dados jsonb, p_chave text)
returns uuid
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  usuario uuid := (select auth.uid());
  venda public.vendas;
  cliente public.clientes;
  existente public.notas_pedidos;
  pedido uuid;
  marcado boolean;
begin
  if coalesce(length(btrim(p_chave)), 0) not between 8 and 120
     or jsonb_typeof(p_dados) is distinct from 'object'
     or p_dados = '{}'::jsonb or (p_dados - 'documento' - 'endereco') <> '{}'::jsonb
     or (p_dados ? 'documento' and (jsonb_typeof(p_dados -> 'documento') <> 'string'
         or nullif(btrim(p_dados ->> 'documento'), '') is null))
     or (p_dados ? 'endereco' and (jsonb_typeof(p_dados -> 'endereco') <> 'object'
         or p_dados -> 'endereco' = '{}'::jsonb)) then
    raise exception 'Dados do complemento fiscal inválidos' using errcode = '22023';
  end if;

  -- Mesma ordem de travas de notas_solicitar: venda, chave da nota, cliente.
  select * into venda from public.vendas v where v.id = p_venda for share;
  if not found or usuario is null or venda.unidade_id is distinct from (select public.unidade_atual())
     or not (select public.tem_permissao('nota.solicitar', venda.unidade_id))
     or not (select public.tem_permissao('cliente.cadastrar', venda.unidade_id))
     or not (venda.vendedor_id = usuario or (select public.tem_permissao('nota.aprovar', venda.unidade_id))) then
    raise exception 'Venda não encontrada' using errcode = 'P0002';
  end if;
  if venda.situacao <> 'concluida' or venda.cliente_id is null
     or venda.cliente_id is distinct from p_cliente_esperado then
    raise exception 'Confira o cliente da venda concluída' using errcode = '22023';
  end if;

  perform pg_advisory_xact_lock(privado.trava_da_chave('notas', venda.organizacao_id, p_chave));
  select * into existente from public.notas_pedidos p
  where p.organizacao_id = venda.organizacao_id and p.chave = p_chave;
  if found then
    if existente.venda_id <> venda.id or existente.solicitado_por <> usuario
       or existente.cliente_id is distinct from venda.cliente_id or not existente.complemento_atomico then
      raise exception 'Chave de idempotência já usada em outra operação' using errcode = 'OR004';
    end if;
    return existente.id;
  end if;

  select * into cliente from public.clientes c
  where c.id = venda.cliente_id and c.organizacao_id = venda.organizacao_id and c.situacao = 'ativo'
  for no key update;
  if not found then
    raise exception 'Cliente não encontrado' using errcode = 'P0002';
  end if;
  if exists (select 1 from public.notas_pedidos p
             where p.venda_id = venda.id and p.tipo = 'venda' and p.situacao <> 'cancelada') then
    raise exception 'Esta venda já tem pedido de nota em aberto ou nota emitida' using errcode = 'OR014';
  end if;

  perform public.cliente_salvar(cliente.id,
    p_dados || jsonb_build_object('finalidades', cliente.finalidades || array['nota_fiscal']),
    format('Dados para a nota fiscal da venda nº %s, pedidos no comprovante', venda.numero), null);
  pedido := public.notas_solicitar(venda.id, jsonb_build_object('cliente', cliente.id), p_chave);
  -- A classificação fica no pedido, mesmo se o destinatário for corrigido depois.
  update public.notas_pedidos p set complemento_atomico = true
  where p.id = pedido and exists (
    select 1 from privado.notas_destinatarios d where d.pedido_id = p.id and d.cliente_id = venda.cliente_id
  )
  returning p.complemento_atomico into marcado;
  if marcado is distinct from true then
    raise exception 'Não foi possível marcar o pedido fiscal B2' using errcode = 'P0001';
  end if;
  return pedido;
end;
$$;

revoke all on function public.nota_no_nome_completar(uuid, uuid, jsonb, text) from public, anon, authenticated;
grant execute on function public.nota_no_nome_completar(uuid, uuid, jsonb, text) to authenticated;
