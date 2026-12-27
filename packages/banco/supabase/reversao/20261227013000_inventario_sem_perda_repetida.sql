-- Reverte 20261227013000: tira o gatilho da aprovação e volta o texto vigente de public.inventario_abrir
-- (20261111142726, copiado literalmente). Nenhum dado muda.

drop trigger if exists inventarios_sem_ajuste_repetido on public.inventarios;
drop function if exists privado.inventario_sem_ajuste_repetido();

create or replace function public.inventario_abrir(p_unidade uuid, p_variantes uuid[], p_descricao text, p_chave text)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_unidade public.unidades;
  v_descricao text := regexp_replace(trim(coalesce(p_descricao, '')), '\s+', ' ', 'g');
  v_existente public.inventarios;
  v_id uuid;
  v_numero bigint;
  v_variantes uuid[];
begin
  select * into v_unidade from public.unidades u where u.id = p_unidade;
  if not found or not public.tem_permissao('estoque.conferir', p_unidade) then
    raise exception 'Sem permissão para inventariar esta loja' using errcode = '42501';
  end if;
  if v_unidade.status <> 'ativa' then
    raise exception 'Loja inativa' using errcode = 'OR019';
  end if;
  if length(v_descricao) not between 3 and 120 then
    raise exception 'Descreva o inventário (de 3 a 120 letras), por exemplo "Capas e películas"' using errcode = '22023';
  end if;
  if p_chave is null or length(trim(p_chave)) not between 8 and 80 then
    raise exception 'Chave do formulário obrigatória' using errcode = '22023';
  end if;
  select coalesce(array_agg(distinct x), '{}') into v_variantes from unnest(coalesce(p_variantes, '{}')) x;
  if cardinality(v_variantes) not between 1 and 300 then
    raise exception 'Escolha de 1 a 300 itens para contar' using errcode = '22023';
  end if;
  if exists (select 1 from unnest(v_variantes) x
             where not exists (select 1 from public.variantes v where v.id = x and v.organizacao_id = v_unidade.organizacao_id and v.ativa
                                 and privado.tipo_da_variante(v.id) in ('aparelho', 'chip', 'acessorio'))) then
    raise exception 'Algum item não existe nesta rede, está inativo ou não tem estoque' using errcode = '22023';
  end if;
  perform pg_advisory_xact_lock(privado.trava_da_chave('inventarios', v_unidade.organizacao_id, p_chave));
  select * into v_existente from public.inventarios i where i.organizacao_id = v_unidade.organizacao_id and i.chave = trim(p_chave);
  if found then
    return jsonb_build_object('id', v_existente.id, 'numero', v_existente.numero, 'repetida', true);
  end if;
  perform set_config('ora.motivo', 'Inventário aberto: ' || v_descricao, true);
  insert into public.inventarios (organizacao_id, unidade_id, descricao, chave, criado_por)
  values (v_unidade.organizacao_id, p_unidade, v_descricao, trim(p_chave), (select auth.uid()))
  returning id, numero into v_id, v_numero;
  insert into public.inventario_itens (inventario_id, organizacao_id, variante_id, tipo)
  select v_id, v_unidade.organizacao_id, x, privado.tipo_da_variante(x) from unnest(v_variantes) x;
  return jsonb_build_object('id', v_id, 'numero', v_numero, 'repetida', false);
end;
$$;
