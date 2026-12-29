-- Preserva histórico, inclusive ligações desligadas.
do $$ begin
  if exists(select 1 from public.variante_codigos_externos where canal='embalagem') then
    raise exception 'Há códigos de embalagem gravados: reversão recusada (use correção aditiva)' using errcode='55000';
  end if;
end $$;
create or replace function privado.importacao_comparar(
  p_organizacao uuid, p_dados jsonb,
  out o_variante uuid, out o_acao text, out o_erros text[], out o_diferencas jsonb, out o_base jsonb
)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_sku text := coalesce(p_dados ->> 'sku', '');
  v_nome text := p_dados ->> 'nome';
  v_tipo text := p_dados ->> 'tipo';
  v_codigo text := p_dados ->> 'codigo_barras';
  v_cor text := p_dados ->> 'cor';
  v_capacidade text := p_dados ->> 'capacidade';
  v_preco bigint := (p_dados ->> 'preco')::bigint;
  v_custo bigint := (p_dados ->> 'custo')::bigint;
  v_variante public.variantes;
  v_categoria public.categorias;
  v_marca uuid;
  v_produto uuid;
  v_tipo_atual text;
  v_conflito text;
  v_preco_atual public.precos;
  v_custo_atual public.custos;
begin
  o_erros := '{}';
  o_diferencas := '{}'::jsonb;
  if v_sku ~ '^[A-Za-z0-9][A-Za-z0-9._/-]{0,59}$' then
    select * into v_variante from public.variantes v where v.organizacao_id = p_organizacao and lower(v.sku) = lower(v_sku);
  end if;

  if v_variante.id is null then
    o_acao := 'criar';
    if v_codigo is not null then
      select v.sku into v_conflito from public.variantes v where v.organizacao_id = p_organizacao and v.codigo_barras = v_codigo;
      if v_conflito is not null then
        o_erros := o_erros || format('Código de barras já está no SKU %s', v_conflito);
      end if;
    end if;
    select * into v_categoria from public.categorias c
    where c.organizacao_id = p_organizacao and lower(c.nome) = lower(p_dados ->> 'categoria');
    if p_dados ->> 'marca' is not null then
      select m.id into v_marca from public.marcas m where m.organizacao_id = p_organizacao and lower(m.nome) = lower(p_dados ->> 'marca');
    end if;
    -- O modelo é o ativo mais antigo com este nome e tipo; o id desempata. A aplicação procura igual.
    select p.id into v_produto from public.produtos p
    where p.organizacao_id = p_organizacao and lower(p.nome) = lower(p_dados ->> 'produto') and p.tipo = v_tipo and p.ativo
    order by p.criado_em, p.id limit 1;
    if v_produto is null and v_categoria.id is not null and not v_categoria.ativa then
      o_erros := o_erros || format('A categoria %s está inativa: reative no cadastro antes de importar', v_categoria.nome);
    end if;
    o_base := jsonb_build_object('categoria_id', v_categoria.id, 'marca_id', v_marca, 'produto_id', v_produto);
    return;
  end if;

  o_variante := v_variante.id;
  select p.tipo into v_tipo_atual from public.produtos p where p.id = v_variante.produto_id;
  if v_tipo is not null and v_tipo_atual <> v_tipo then
    o_erros := o_erros || format('O SKU já existe como %s: o tipo não muda pela importação', v_tipo_atual);
  end if;
  if v_codigo is not null then
    select v.sku into v_conflito from public.variantes v
    where v.organizacao_id = p_organizacao and v.codigo_barras = v_codigo and v.id <> v_variante.id;
    if v_conflito is not null then
      o_erros := o_erros || format('Código de barras já está no SKU %s', v_conflito);
    end if;
  end if;
  o_base := jsonb_build_object('nome', v_variante.nome);
  if v_nome is not null and v_variante.nome <> v_nome then
    o_diferencas := o_diferencas || jsonb_build_object('nome', jsonb_build_array(v_variante.nome, v_nome));
  end if;
  if v_cor is not null then
    o_base := o_base || jsonb_build_object('cor', v_variante.cor);
    if v_variante.cor is distinct from v_cor then
      o_diferencas := o_diferencas || jsonb_build_object('cor', jsonb_build_array(v_variante.cor, v_cor));
    end if;
  end if;
  if v_capacidade is not null then
    o_base := o_base || jsonb_build_object('capacidade', v_variante.capacidade);
    if v_variante.capacidade is distinct from v_capacidade then
      o_diferencas := o_diferencas || jsonb_build_object('capacidade', jsonb_build_array(v_variante.capacidade, v_capacidade));
    end if;
  end if;
  if v_codigo is not null then
    o_base := o_base || jsonb_build_object('codigo_barras', v_variante.codigo_barras);
    if v_variante.codigo_barras is distinct from v_codigo then
      o_diferencas := o_diferencas || jsonb_build_object('codigo_barras', jsonb_build_array(v_variante.codigo_barras, v_codigo));
    end if;
  end if;
  if v_preco is not null then
    v_preco_atual := privado.preco_geral_aberto(v_variante.id);
    o_base := o_base || jsonb_build_object('preco', v_preco_atual.valor_centavos, 'preco_id', v_preco_atual.id);
    if v_preco_atual.valor_centavos is distinct from v_preco then
      o_diferencas := o_diferencas || jsonb_build_object('preco', jsonb_build_array(v_preco_atual.valor_centavos, v_preco));
    end if;
  end if;
  if v_custo is not null then
    v_custo_atual := privado.custo_vigente(v_variante.id);
    o_base := o_base || jsonb_build_object('custo', v_custo_atual.valor_centavos, 'custo_id', v_custo_atual.id);
    if v_custo_atual.valor_centavos is distinct from v_custo then
      o_diferencas := o_diferencas || jsonb_build_object('custo', jsonb_build_array(v_custo_atual.valor_centavos, v_custo));
    end if;
  end if;
  o_acao := case when o_diferencas = '{}'::jsonb then 'sem_mudanca' else 'atualizar' end;
end;
$$;

create or replace function public.catalogo_desligar_codigo(p_vinculo uuid, p_motivo text)
returns boolean
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_vinculo public.variante_codigos_externos;
  v_motivo text;
begin
  select * into v_vinculo from public.variante_codigos_externos c where c.id = p_vinculo for update;
  if not found or not privado.gere_catalogo(v_vinculo.organizacao_id) then
    raise exception 'Código não encontrado para você' using errcode = 'P0002';
  end if;
  if v_vinculo.desligado_em is not null then
    return false;
  end if;
  v_motivo := privado.exigir_motivo(p_motivo);
  perform set_config('ora.motivo', v_motivo, true);
  update public.variante_codigos_externos c set desligado_em = now(), desligado_por = (select auth.uid()), motivo_desligamento = v_motivo
  where c.id = v_vinculo.id;
  return true;
end;
$$;

drop function public.catalogo_ligar_embalagem(uuid,text,uuid,boolean);
drop trigger variante_codigo_embalagem_sem_conflito on public.variante_codigos_externos;
drop trigger variante_codigo_principal_sem_conflito on public.variantes;
drop function privado.proteger_codigo_da_embalagem();
alter table public.variante_codigos_externos drop constraint embalagem_codigo_estrito;
alter table public.variante_codigos_externos drop constraint variante_codigos_externos_canal_check;
alter table public.variante_codigos_externos add constraint variante_codigos_externos_canal_check
  check(canal in ('rein','site','mercado_livre','shopee','tiktok_shop'));
