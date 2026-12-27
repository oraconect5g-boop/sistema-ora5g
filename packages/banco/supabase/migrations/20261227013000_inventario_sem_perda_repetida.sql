-- =============================================================================
-- Achado 2 da auditoria Codex de c6393a16 (27/12): dois inventários da mesma loja e item, contados antes da primeira
-- aprovação, lançavam duas perdas pela mesma falta (saldo 10, físico 9: cada aprovação aplicava 9 - 10, e o saldo ia a 8).
--   * public.inventario_abrir: um inventário aberto (em contagem ou enviado) por loja e item. A trava da loja
--     (privado.trava_da_chave('inventarios_da_loja', rede, loja)) vem antes da conferência; outro aberto com algum dos
--     itens recusa (55000). O texto é o vigente (20261111142726) mais só esse trecho.
--   * gatilho inventarios_sem_ajuste_repetido (antes da troca para 'aprovado'): pega a mesma trava e recusa (OR001, "conte
--     de novo") a aprovação de um item de quantidade contado ANTES de outro inventário aprovado da mesma loja e item. Cobre
--     os pares abertos antes desta versão; a recusa do inventário continua livre. Aparelho e chip (por IMEI/ICCID) já
--     baixam cada unidade uma vez só e não entram.
-- Reversão: supabase/reversao/<mesmo nome>.sql tira o gatilho e volta o texto vigente do inventario_abrir.
-- =============================================================================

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
  -- 27/12 (achado 2): um inventário aberto por loja e item. A trava da loja (a mesma da aprovação) e a conferência depois.
  perform pg_advisory_xact_lock(privado.trava_da_chave('inventarios_da_loja', v_unidade.organizacao_id, p_unidade::text));
  if exists (select 1 from public.inventarios i join public.inventario_itens x on x.inventario_id = i.id
             where i.unidade_id = p_unidade and i.situacao in ('em_contagem', 'enviado') and x.variante_id = any (v_variantes)) then
    raise exception 'Já há um inventário aberto nesta loja com algum destes itens: termine ou cancele aquele antes' using errcode = '55000';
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

create or replace function privado.inventario_sem_ajuste_repetido()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform pg_advisory_xact_lock(privado.trava_da_chave('inventarios_da_loja', new.organizacao_id, new.unidade_id::text));
  if exists (
       select 1 from public.inventario_itens x
       join public.inventario_itens y on y.variante_id = x.variante_id and y.inventario_id <> x.inventario_id
       join public.inventarios o on o.id = y.inventario_id
       where x.inventario_id = new.id and x.tipo = 'acessorio' and x.contado_quantidade is not null
         and o.unidade_id = new.unidade_id and o.situacao = 'aprovado' and y.contado_quantidade is not null
         and o.decidido_em > x.contado_em) then
    raise exception 'Outro inventário desta loja já ajustou algum destes itens depois da contagem: recuse este e conte de novo' using errcode = 'OR001';
  end if;
  return new;
end;
$$;
revoke all on function privado.inventario_sem_ajuste_repetido() from public, anon, authenticated;

create trigger inventarios_sem_ajuste_repetido
  before update of situacao on public.inventarios
  for each row when (new.situacao = 'aprovado' and old.situacao is distinct from 'aprovado')
  execute function privado.inventario_sem_ajuste_repetido();
