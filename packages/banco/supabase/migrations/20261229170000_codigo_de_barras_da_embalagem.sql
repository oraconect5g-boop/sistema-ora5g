-- =============================================================================
-- Código de barras da embalagem ligado a um produto (ORA-POS-016, ORA-CAT-009)
--
-- Em 29/12/2026 a câmera leu as embalagens da loja certo, mas nenhum dos códigos estava no catálogo: a planilha da
-- Rein trouxe código de barras em poucos itens. Aqui o canal 'embalagem' entra na lista fechada de
-- variante_codigos_externos: quem gere o catálogo liga o código lido a uma variação, uma vez, e a busca do PDV, do
-- estoque e do catálogo já o acha (ela procura nessa tabela desde o CAT-009).
-- Uma variação pode ter vários códigos: um SKU de capinha ou de película reúne embalagens de fornecedores diferentes.
-- Não muda permissão, venda, preço nem estoque. Nenhum código é gravado por esta migration.
-- Reversão: supabase/reversao/<mesmo nome>.sql.
-- =============================================================================

alter table public.variante_codigos_externos drop constraint variante_codigos_externos_canal_check;
alter table public.variante_codigos_externos add constraint variante_codigos_externos_canal_check
  check (canal in ('rein', 'site', 'mercado_livre', 'shopee', 'tiktok_shop', 'embalagem'));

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
  if p_canal is null or p_canal not in ('rein', 'site', 'mercado_livre', 'shopee', 'tiktok_shop', 'embalagem') then
    raise exception 'Canal desconhecido' using errcode = '22023';
  end if;
  if length(v_codigo) not between 1 and 80 or v_codigo ~ '[[:cntrl:][:space:]]' then
    raise exception 'Código do canal inválido: de 1 a 80 letras e números, sem espaço' using errcode = '22023';
  end if;
  if p_canal = 'embalagem' then
    if v_codigo !~ '^[0-9]{8,14}$' then
      raise exception 'Código de barras inválido: de 8 a 14 dígitos' using errcode = '22023';
    end if;
    -- O código de barras principal continua em variantes.codigo_barras: os dois lugares não apontam para variações diferentes.
    if exists (select 1 from public.variantes v where v.organizacao_id = v_variante.organizacao_id
                 and v.codigo_barras = v_codigo and v.id <> v_variante.id) then
      raise exception 'Este código de barras já está em outra variação' using errcode = '23505';
    end if;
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
