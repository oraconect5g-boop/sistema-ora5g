-- =============================================================================
-- T5e (ORA-ORG-002), correções da revisão de 15/12/2026: abrir o caixa e mudar o vendedor de loja ao mesmo tempo.
--
-- A mudança de loja (public.equipe_mover_vendedor, 20261215140000) recusa com o caixa do vendedor aberto na loja de agora
-- (55000). Ela trava o vínculo do vendedor (for update) e confere os caixas, mas o abrir_caixa não tocava nesse vínculo:
-- com as duas chamadas ao mesmo tempo, as duas gravavam, e o caixa ficava aberto na loja velha de quem já não estava mais
-- nela. Ninguém mais fechava esse caixa: o fechar_caixa só fecha o caixa de quem chama, na loja do turno.
-- Agora o abrir_caixa trava o vínculo de loja de quem abre (o que dá o caixa.abrir nesta loja) em modo compartilhado, antes
-- de gravar. O que chega depois espera o outro terminar:
--   * o caixa grava primeiro: a mudança espera e encontra o caixa aberto (55000), como já fazia em sequência;
--   * a mudança grava primeiro: o caixa espera e, sem o vínculo desta loja aberto, recusa (42501). Sem vínculo de loja, só
--     abre quem tem o papel da rede com caixa.abrir (o dono), como antes. A releitura usa o vínculo travado (fim is null) e
--     não a vigência da sessão: a mudança grava o fim com a hora em que ELA começou, que pode vir depois do começo desta
--     chamada, e pela vigência o vínculo ainda valeria aqui.
-- O resto do abrir_caixa não muda (as mesmas conferências, mensagens e códigos, na mesma ordem), nem a mudança de loja,
-- nem as tabelas e os dados. Reversão: supabase/reversao/<mesmo nome>.sql (o abrir_caixa volta à versão de
-- 20261108233546_vendas_pagamentos_e_caixa).
-- =============================================================================

create or replace function public.abrir_caixa(p_fundo bigint, p_chave text)
returns uuid
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  usuario uuid := (select auth.uid());
  unidade uuid := (select public.unidade_atual());
  organizacao uuid;
  existente public.caixas;
  novo uuid;
begin
  if unidade is null or not (select public.tem_permissao('caixa.abrir', unidade)) then
    raise exception 'Sem permissão para abrir caixa nesta loja' using errcode = '42501';
  end if;
  if p_fundo is null or p_fundo < 0 then
    raise exception 'Fundo de troco inválido' using errcode = '22023';
  end if;
  if p_chave is null or length(trim(p_chave)) = 0 then
    raise exception 'Chave de idempotência obrigatória' using errcode = '22023';
  end if;
  select u.organizacao_id into organizacao from public.unidades u where u.id = unidade;
  -- T5e (ORA-ORG-002): a trava do vínculo de loja de quem abre, a mesma que a mudança de loja pega (for update). Quem chega
  -- depois espera. Mudado de loja enquanto esperava, o vínculo desta loja não está mais aberto: só o papel da rede abre.
  perform 1 from public.vinculos v
  join public.papel_permissoes pp on pp.papel = v.papel and pp.permissao = 'caixa.abrir'
  where v.usuario_id = usuario and v.unidade_id = unidade and v.inicio <= now() and v.fim is null
  for share of v;
  if not found and not exists (
    select 1 from privado.vinculos_vigentes() x
    join public.papel_permissoes pp on pp.papel = x.papel and pp.permissao = 'caixa.abrir'
    where x.escopo = 'organizacao' and x.organizacao_id = organizacao
  ) then
    raise exception 'Sem permissão para abrir caixa nesta loja' using errcode = '42501';
  end if;
  perform pg_advisory_xact_lock(privado.trava_da_chave('caixas', organizacao, p_chave));
  select * into existente from public.caixas c where c.organizacao_id = organizacao and c.chave_abertura = p_chave;
  if found then
    if existente.operador_id <> usuario or existente.unidade_id <> unidade or existente.fundo_centavos <> p_fundo then
      raise exception 'Chave de idempotência já usada em outra operação' using errcode = 'OR004';
    end if;
    return existente.id;
  end if;
  if exists (select 1 from public.caixas c where c.unidade_id = unidade and c.operador_id = usuario and c.situacao = 'aberto') then
    raise exception 'Você já tem um caixa aberto nesta loja' using errcode = '23505';
  end if;
  insert into public.caixas (organizacao_id, unidade_id, operador_id, chave_abertura, fundo_centavos)
  values (organizacao, unidade, usuario, p_chave, p_fundo)
  returning id into novo;
  if p_fundo > 0 then
    insert into public.caixa_movimentos (organizacao_id, caixa_id, tipo, meio, valor_centavos, motivo, usuario_id, chave_idempotencia)
    values (organizacao, novo, 'fundo', 'dinheiro', p_fundo, 'Fundo de troco', usuario, 'caixa:' || novo || ':fundo');
  end if;
  return novo;
end;
$$;

revoke all on function public.abrir_caixa(bigint, text) from public, anon;
grant execute on function public.abrir_caixa(bigint, text) to authenticated;
