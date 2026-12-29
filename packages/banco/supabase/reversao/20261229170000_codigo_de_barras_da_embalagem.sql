-- Reversão de 20261229170000_codigo_de_barras_da_embalagem.sql. Recusa se algum código de embalagem já foi ligado, mesmo que depois desligado:
-- a tabela não apaga linha, e a lista antiga de canais não aceitaria essas.
do $$
begin
  if exists (select 1 from public.variante_codigos_externos c where c.canal = 'embalagem') then
    raise exception 'Há códigos de embalagem gravados: reversão recusada (use correção aditiva)';
  end if;
end $$;

create or replace function public.catalogo_ligar_codigo(p_variante uuid, p_canal text, p_codigo text, p_sku_no_canal text, p_motivo text)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_motivo text := privado.exigir_motivo(p_motivo);
  v_variante public.variantes;
  v_codigo text := btrim(coalesce(p_codigo, ''));
  v_sku text := nullif(regexp_replace(btrim(coalesce(p_sku_no_canal, '')), '\s+', ' ', 'g'), '');
  v_existente public.variante_codigos_externos;
  v_novo uuid;
begin
  select * into v_variante from public.variantes v where v.id = p_variante;
  if not found or not privado.gere_catalogo(v_variante.organizacao_id) then
    raise exception 'Variação não encontrada para você' using errcode = 'P0002';
  end if;
  if p_canal is null or p_canal not in ('rein', 'site', 'mercado_livre', 'shopee', 'tiktok_shop') then
    raise exception 'Canal desconhecido' using errcode = '22023';
  end if;
  if length(v_codigo) not between 1 and 80 or v_codigo ~ '[[:cntrl:][:space:]]' then
    raise exception 'Código do canal inválido: de 1 a 80 letras e números, sem espaço' using errcode = '22023';
  end if;
  if v_sku is not null and (length(v_sku) > 80 or v_sku ~ '[[:cntrl:]]') then
    raise exception 'SKU no canal longo demais (até 80)' using errcode = '22023';
  end if;
  perform pg_advisory_xact_lock(privado.trava_da_chave('variante_codigos', v_variante.organizacao_id, p_canal || ':' || lower(v_codigo)));
  select * into v_existente from public.variante_codigos_externos c
  where c.organizacao_id = v_variante.organizacao_id and c.canal = p_canal and lower(c.codigo) = lower(v_codigo) and c.desligado_em is null;
  if found then
    if v_existente.variante_id = v_variante.id and v_existente.codigo = v_codigo and v_existente.sku_no_canal is not distinct from v_sku then
      return jsonb_build_object('id', v_existente.id, 'repetido', true);
    end if;
    if v_existente.variante_id = v_variante.id then
      raise exception 'Este código já está ligado a esta variação de outro jeito: desligue e ligue de novo' using errcode = '23505';
    end if;
    raise exception 'Este código do canal já está em outra variação' using errcode = '23505';
  end if;
  perform set_config('ora.motivo', v_motivo, true);
  insert into public.variante_codigos_externos (organizacao_id, variante_id, canal, codigo, sku_no_canal, ligado_por)
  values (v_variante.organizacao_id, v_variante.id, p_canal, v_codigo, v_sku, (select auth.uid()))
  returning id into v_novo;
  return jsonb_build_object('id', v_novo, 'repetido', false);
end;
$$;

alter table public.variante_codigos_externos drop constraint variante_codigos_externos_canal_check;
alter table public.variante_codigos_externos add constraint variante_codigos_externos_canal_check
  check (canal in ('rein', 'site', 'mercado_livre', 'shopee', 'tiktok_shop'));
