-- =============================================================================
-- T3a (15/12/2026; ORA-INV-001, e o T5d, ORA-INV-007): quanto há livre em cada loja da rede, de várias variações numa
-- ida só. A busca do Vender e a lista do Estoque mostram, ao lado do livre da loja do turno, o livre no resto da rede.
--
-- public.disponibilidade_na_rede_em_lote devolve, de uma vez, o mesmo que public.disponibilidade_na_rede devolveria para
-- cada variação: chama a própria função, sem outra regra (um escritor só; o molde do VEL-b, public.precos_vigentes, ADR-010).
-- Valem as regras dela: as lojas físicas e o depósito ativos da rede de quem tem estoque.consultar; o DEFEITOS (local de
-- exceção), a loja online e a assistência ficam de fora; livre = quantidade − reservado (0 sem saldo). Roda com os direitos
-- de quem chama; até 40 variações por chamada (a tela que tem mais pede em partes). A tela tira a loja do turno da soma.
-- Não grava nada e não muda função nenhuma que já existe.
-- Reversão: supabase/reversao/<mesmo nome>.sql.
-- =============================================================================

create or replace function public.disponibilidade_na_rede_em_lote(p_variantes uuid[])
returns table (variante_id uuid, unidade_id uuid, unidade text, disponivel int)
language plpgsql
stable
security invoker
set search_path = ''
as $$
begin
  if coalesce(cardinality(p_variantes), 0) > 40 then
    raise exception 'Variações demais numa leitura só: no máximo 40' using errcode = '22023';
  end if;
  return query
    select v.id, r.unidade_id, r.unidade, r.disponivel
    from (select distinct x.id from unnest(coalesce(p_variantes, '{}'::uuid[])) as x(id) where x.id is not null) v
    cross join lateral public.disponibilidade_na_rede(v.id) r
    order by v.id, r.unidade, r.unidade_id;
end;
$$;
comment on function public.disponibilidade_na_rede_em_lote(uuid[]) is
  'T3a: o livre (quantidade − reservado) de cada loja física e depósito ativos da rede, de até 40 variações numa ida (public.disponibilidade_na_rede, uma por uma); sem o DEFEITOS.';
revoke all on function public.disponibilidade_na_rede_em_lote(uuid[]) from public, anon;
grant execute on function public.disponibilidade_na_rede_em_lote(uuid[]) to authenticated;
