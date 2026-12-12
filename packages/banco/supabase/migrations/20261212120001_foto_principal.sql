-- =============================================================================
-- CAT-011b (12/12/2026): marcar foto principal explicitamente.
-- A constraint única (fotos_uma_em_uso) já garante uma foto ativa por produto/variante.
-- Aqui adicionamos a coluna foto_principal para a UI admin marcar qual é a principal
-- quando houver histórico (fotos substituídas) ou para exibir no catálogo admin.
-- Também atualiza registrar_foto para marcar a nova foto como principal.
-- Reversão: supabase/reversao/<mesmo nome>.sql
-- =============================================================================

-- 1) Coluna foto_principal
alter table public.fotos_produto
  add column if not exists foto_principal boolean not null default false;

-- 2) Índice: só uma foto principal por produto/variante ativa
create unique index if not exists fotos_uma_principal_em_uso
  on public.fotos_produto (produto_id, coalesce(variante_id, '00000000-0000-0000-0000-000000000000'::uuid))
  where foto_principal and substituida_em is null;

-- 3) Atualizar registrar_foto para marcar a nova foto como principal
create or replace function public.registrar_foto(
  p_produto uuid, p_variante uuid, p_caminho text, p_largura int, p_altura int, p_ilustracao boolean default false
)
returns uuid
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  ator uuid := (select auth.uid());
  produto public.produtos;
  partes text[];
  meta jsonb;
  nova uuid;
begin
  select * into produto from public.produtos p where p.id = p_produto;
  if not found or ator is null or produto.organizacao_id not in (select privado.organizacoes_que_enviam_fotos()) then
    raise exception 'Sem permissão para enviar foto deste produto' using errcode = '42501';
  end if;
  if p_variante is not null and not exists (
       select 1 from public.variantes v where v.id = p_variante and v.produto_id = p_produto) then
    raise exception 'A variante não é deste produto' using errcode = '22023';
  end if;
  partes := string_to_array(coalesce(p_caminho, ''), '/');
  if p_caminho !~ '^[0-9a-f-]{36}/[0-9a-f-]{36}/(produto|[0-9a-f-]{36})/[0-9a-f-]{36}\.(jpg|jpeg|png|webp)$'
     or partes[1] <> produto.organizacao_id::text or partes[2] <> p_produto::text
     or partes[3] <> coalesce(p_variante::text, 'produto') then
    raise exception 'Caminho da foto fora do padrão deste produto' using errcode = '22023';
  end if;
  select o.metadata into meta from storage.objects o where o.bucket_id = 'produtos' and o.name = p_caminho;
  if meta is null then
    raise exception 'O arquivo não chegou ao Storage' using errcode = 'P0002';
  end if;
  if coalesce(p_ilustracao, false) and produto.tipo in ('aparelho', 'acessorio', 'chip') then
    raise exception 'Produto físico precisa de foto real, não de ilustração' using errcode = '22023';
  end if;
  perform set_config('ora.motivo', 'Foto do produto enviada', true);
  -- Marcar fotos anteriores como substituídas e não-principais
  update public.fotos_produto f set substituida_em = now(), foto_principal = false
  where f.produto_id = p_produto and f.variante_id is not distinct from p_variante and f.substituida_em is null;
  insert into public.fotos_produto (organizacao_id, produto_id, variante_id, caminho, largura, altura, bytes, tipo, ilustracao, criado_por, foto_principal)
  values (produto.organizacao_id, p_produto, p_variante, p_caminho, p_largura, p_altura,
          (meta ->> 'size')::int, meta ->> 'mimetype', coalesce(p_ilustracao, false), ator, true)
  returning id into nova;
  return nova;
end;
$$;

-- 4) Função para marcar uma foto específica como principal (UI admin)
create or replace function public.marcar_foto_principal(p_foto uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_ator uuid := (select auth.uid());
  v_row public.fotos_produto;
begin
  select * into v_row from public.fotos_produto where id = p_foto and substituida_em is null;
  if not found then raise exception 'foto não encontrada' using errcode = 'P0002'; end if;
  if v_row.organizacao_id not in (select privado.organizacoes_que_enviam_fotos()) then
    raise exception 'sem permissão' using errcode = '42501';
  end if;
  -- Desmarcar as outras do mesmo produto/variante
  update public.fotos_produto set foto_principal = false
  where produto_id = v_row.produto_id
    and coalesce(variante_id, '00000000-0000-0000-0000-000000000000'::uuid)
        = coalesce(v_row.variante_id, '00000000-0000-0000-0000-000000000000'::uuid)
    and substituida_em is null and id <> p_foto;
  update public.fotos_produto set foto_principal = true where id = p_foto;
end;
$$;
revoke all on function public.marcar_foto_principal(uuid) from public, anon;
grant execute on function public.marcar_foto_principal(uuid) to authenticated;
