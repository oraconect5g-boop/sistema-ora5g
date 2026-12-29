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
--   * J03 (27/12): public.inventario_contar e public.inventario_decidir (texto vigente de 20261114145334 mais só isto) pegam
--     a mesma trava da loja (contar antes de ler o saldo; decidir antes dos movimentos), na ordem inventário → loja →
--     itens/saldo, e gravam clock_timestamp() de depois da trava (contado_em no item e na trilha; decidido_em). A contagem
--     assim marca inventario_itens.contado_sob_trava; a antiga (hora do começo da transação, sem ordem confiável) fica
--     falsa e, havendo outro inventário aprovado da mesma loja e item (qualquer hora), recusa e pede recontagem.
-- Reversão: supabase/reversao/<mesmo nome>.sql tira o gatilho, volta o texto vigente do inventario_abrir, do
-- inventario_contar e do inventario_decidir e tira a coluna contado_sob_trava.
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
         -- J03 (27/12): sob a trava, as duas horas são de depois dela (>=: o empate também recusa). A contagem antiga (sem
         -- trava, hora do começo da transação) não tem ordem confiável, nem com a abertura (a aprovação antiga pode ter
         -- começado antes dela e confirmado depois da contagem): com outro aprovado da loja e item, recusa e pede recontagem.
         and (o.decidido_em >= x.contado_em or not x.contado_sob_trava)) then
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

-- J03 (27/12): a contagem feita sob a trava da loja (a hora dela é a de depois da trava). As antigas ficam falsas.
alter table public.inventario_itens add column contado_sob_trava boolean not null default false;

create or replace function public.inventario_contar(p_inventario uuid, p_variante uuid, p_quantidade int, p_identificadores text[])
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_inv public.inventarios;
  v_item public.inventario_itens;
  v_ids text[];
  v_sistema uuid[];
  v_saldo int;
  v_achados uuid[];
  v_desconhecidos text[];
  v_fora text[];
  v_outra text[];
  v_agora timestamptz;
begin
  select * into v_inv from public.inventarios i where i.id = p_inventario for update;
  if not found or not public.tem_permissao('estoque.conferir', v_inv.unidade_id) then
    raise exception 'Inventário não encontrado para você' using errcode = 'P0002';
  end if;
  if v_inv.situacao <> 'em_contagem' then
    raise exception 'Este inventário não está mais em contagem' using errcode = '22023';
  end if;
  -- J03 (27/12): a trava da loja (a mesma da aprovação) antes de ler o saldo, na ordem inventário → loja → item/saldo; a
  -- hora da contagem é a de depois da trava, a mesma no item e na trilha.
  perform pg_advisory_xact_lock(privado.trava_da_chave('inventarios_da_loja', v_inv.organizacao_id, v_inv.unidade_id::text));
  v_agora := clock_timestamp();
  select * into v_item from public.inventario_itens x where x.inventario_id = v_inv.id and x.variante_id = p_variante for update;
  if not found then
    raise exception 'Este item não faz parte do inventário' using errcode = '22023';
  end if;
  if v_item.tipo = 'acessorio' then
    if p_quantidade is null or p_quantidade not between 0 and 100000 then
      raise exception 'Informe a quantidade contada (0 a 100.000)' using errcode = '22023';
    end if;
    select coalesce(s.quantidade, 0) into v_saldo from public.estoque_saldos s where s.unidade_id = v_inv.unidade_id and s.variante_id = p_variante;
    v_saldo := coalesce(v_saldo, 0);
    update public.inventario_itens x set sistema_quantidade = v_saldo, contado_quantidade = p_quantidade,
      contado_por = (select auth.uid()), contado_em = v_agora, contado_sob_trava = true
    where x.inventario_id = v_inv.id and x.variante_id = p_variante;
    insert into public.inventario_contagens (inventario_id, organizacao_id, unidade_id, variante_id, contado_por,
      sistema_quantidade, contado_quantidade, contado_em)
    values (v_inv.id, v_inv.organizacao_id, v_inv.unidade_id, p_variante, (select auth.uid()), v_saldo, p_quantidade, v_agora);
    return jsonb_build_object('sistema', v_saldo, 'contado', p_quantidade);
  end if;

  v_ids := coalesce(array(select distinct regexp_replace(x, '[^0-9]', '', 'g') from unnest(coalesce(p_identificadores, '{}')) x
                          where regexp_replace(x, '[^0-9]', '', 'g') <> ''), '{}');
  if cardinality(v_ids) > 2000 then
    raise exception 'Até 2.000 IMEI/ICCID por item' using errcode = '22023';
  end if;
  select coalesce(array_agg(i.id order by i.id), '{}') into v_sistema from public.itens_serializados i
  where i.unidade_id = v_inv.unidade_id and i.variante_id = p_variante and i.em_estoque;
  -- Cada código lido vira o item cadastrado na rede; o IMEI e o IMEI2 do mesmo aparelho dão o mesmo item.
  with lidos as (
    select l.codigo, c.item_serializado_id as item
    from unnest(v_ids) as l (codigo)
    left join privado.identificadores_itens c on c.organizacao_id = v_inv.organizacao_id and c.identificador = l.codigo
  )
  select
    coalesce(array_agg(distinct l.item) filter (where l.item = any (v_sistema)), '{}'),
    coalesce(array_agg(l.codigo order by l.codigo) filter (where l.item is null), '{}'),
    coalesce(array_agg(l.codigo order by l.codigo) filter (
      where l.item is not null and not (l.item = any (v_sistema)) and not (i.em_estoque and i.unidade_id = v_inv.unidade_id)), '{}'),
    coalesce(array_agg(l.codigo order by l.codigo) filter (
      where l.item is not null and not (l.item = any (v_sistema)) and i.em_estoque and i.unidade_id = v_inv.unidade_id), '{}')
  into v_achados, v_desconhecidos, v_fora, v_outra
  from lidos l
  left join public.itens_serializados i on i.id = l.item;

  update public.inventario_itens x set sistema_itens = v_sistema, sistema_quantidade = cardinality(v_sistema),
    contados = v_ids, contado_quantidade = cardinality(v_achados), contado_por = (select auth.uid()), contado_em = v_agora,
    contado_sob_trava = true
  where x.inventario_id = v_inv.id and x.variante_id = p_variante;
  insert into public.inventario_contagens (inventario_id, organizacao_id, unidade_id, variante_id, contado_por,
    sistema_quantidade, contado_quantidade, lidos, desconhecidos, fora_da_loja, outra_variacao, contado_em)
  values (v_inv.id, v_inv.organizacao_id, v_inv.unidade_id, p_variante, (select auth.uid()),
    cardinality(v_sistema), cardinality(v_achados), v_ids, v_desconhecidos, v_fora, v_outra, v_agora);
  return jsonb_build_object('sistema', cardinality(v_sistema), 'contado', cardinality(v_achados), 'lidos', cardinality(v_ids),
    'desconhecidos', to_jsonb(v_desconhecidos), 'fora_da_loja', to_jsonb(v_fora), 'outra_variacao', to_jsonb(v_outra));
end;
$$;

create or replace function public.inventario_decidir(p_inventario uuid, p_aprovar boolean, p_motivo text)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_motivo text := privado.exigir_motivo(p_motivo);
  v_inv public.inventarios;
  v_item public.inventario_itens;
  v_delta int;
  v_falta uuid[];
  v_id uuid;
  v_serial public.itens_serializados;
  v_baixados uuid[];
  v_nao uuid[];
  v_fora text[];
  v_rotulo text;
  v_total_ajustes int := 0;
  v_agora timestamptz;
begin
  select * into v_inv from public.inventarios i where i.id = p_inventario for update;
  if not found or not public.tem_permissao('estoque.ajustar', v_inv.unidade_id) then
    raise exception 'Inventário não encontrado para você' using errcode = 'P0002';
  end if;
  if v_inv.situacao in ('aprovado', 'recusado') then
    return jsonb_build_object('repetida', true, 'situacao', v_inv.situacao);
  end if;
  if v_inv.situacao <> 'enviado' then
    raise exception 'Só se decide inventário enviado' using errcode = '22023';
  end if;
  if (select auth.uid()) in (v_inv.criado_por, v_inv.enviado_por)
     or exists (select 1 from public.inventario_contagens c where c.inventario_id = v_inv.id and c.contado_por = (select auth.uid()))
     or exists (select 1 from public.inventario_itens x where x.inventario_id = v_inv.id and x.contado_por = (select auth.uid())) then
    raise exception 'Quem abriu, contou ou enviou o inventário não decide: outra pessoa decide' using errcode = 'OR025';
  end if;
  -- J03 (27/12): a trava da loja antes dos movimentos (ordem inventário → loja → itens/saldo, a mesma da contagem); a hora
  -- da decisão é a de depois da trava, não a do começo da transação.
  perform pg_advisory_xact_lock(privado.trava_da_chave('inventarios_da_loja', v_inv.organizacao_id, v_inv.unidade_id::text));
  v_agora := clock_timestamp();
  v_rotulo := format('Inventário nº %s: %s', v_inv.numero, v_motivo);
  perform set_config('ora.motivo', v_rotulo, true);
  if not coalesce(p_aprovar, false) then
    update public.inventarios i set situacao = 'recusado', decidido_por = (select auth.uid()), decidido_em = v_agora, motivo_decisao = v_motivo
    where i.id = v_inv.id;
    return jsonb_build_object('repetida', false, 'situacao', 'recusado', 'ajustes', 0);
  end if;

  for v_item in select * from public.inventario_itens x where x.inventario_id = v_inv.id order by x.variante_id for update loop
    if v_item.tipo = 'acessorio' then
      v_delta := v_item.contado_quantidade - v_item.sistema_quantidade;
      if v_delta <> 0 then
        begin
          perform privado.lancar_movimento(v_inv.unidade_id, v_item.variante_id, v_delta, case when v_delta > 0 then 'ajuste' else 'perda' end,
            null, v_rotulo, 'inventario', v_inv.id::text, format('inventario:%s:%s', v_inv.id, v_item.variante_id), (select auth.uid()));
        exception when check_violation then
          raise exception 'O estoque deste item mudou desde a contagem e não comporta o ajuste: conte de novo' using errcode = 'OR001';
        end;
        v_total_ajustes := v_total_ajustes + 1;
      end if;
      update public.inventario_itens x set ajuste_quantidade = v_delta where x.inventario_id = v_inv.id and x.variante_id = v_item.variante_id;
    else
      -- Não encontrados: estavam no sistema na hora da contagem e nenhum IMEI/ICCID deles foi lido.
      select coalesce(array_agg(i.id), '{}') into v_falta from public.itens_serializados i
      where i.id = any (coalesce(v_item.sistema_itens, '{}'))
        and not (coalesce(i.imei, '') = any (coalesce(v_item.contados, '{}')) or coalesce(i.imei2, '') = any (coalesce(v_item.contados, '{}'))
                 or coalesce(i.iccid, '') = any (coalesce(v_item.contados, '{}')));
      v_baixados := '{}';
      v_nao := '{}';
      foreach v_id in array v_falta loop
        select * into v_serial from public.itens_serializados i where i.id = v_id for update;
        if v_serial.em_estoque and v_serial.unidade_id = v_inv.unidade_id and v_serial.situacao = 'disponivel' then
          perform privado.lancar_movimento(v_inv.unidade_id, v_item.variante_id, -1, 'perda', v_id, v_rotulo, 'inventario', v_inv.id::text,
            format('inventario:%s:%s', v_inv.id, v_id), (select auth.uid()));
          v_baixados := v_baixados || v_id;
        else
          -- Vendido, reservado ou transferido depois da contagem: fica como está.
          v_nao := v_nao || v_id;
        end if;
      end loop;
      -- Lidos na contagem que não estavam nesta loja no sistema: só apontados.
      select coalesce(array_agg(c), '{}') into v_fora from unnest(coalesce(v_item.contados, '{}')) c
      where not exists (select 1 from public.itens_serializados i
                        where i.id = any (coalesce(v_item.sistema_itens, '{}')) and c in (coalesce(i.imei, ''), coalesce(i.imei2, ''), coalesce(i.iccid, '')));
      update public.inventario_itens x set ajuste_quantidade = -cardinality(v_baixados), itens_baixados = v_baixados, nao_baixados = v_nao,
        encontrados_fora = v_fora
      where x.inventario_id = v_inv.id and x.variante_id = v_item.variante_id;
      v_total_ajustes := v_total_ajustes + cardinality(v_baixados);
    end if;
  end loop;
  update public.inventarios i set situacao = 'aprovado', decidido_por = (select auth.uid()), decidido_em = v_agora, motivo_decisao = v_motivo
  where i.id = v_inv.id;
  return jsonb_build_object('repetida', false, 'situacao', 'aprovado', 'ajustes', v_total_ajustes);
end;
$$;
