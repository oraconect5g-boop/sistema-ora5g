-- Restaura abrir_caixa de 20261218102951 (fundo só na Santa Cândida, pelo UUID) e tira as colunas. Caixas e movimentos ficam.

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
  if unidade = 'f0a93b43-b594-4879-b552-0079b91d7929' and p_fundo <> 10000 then
    raise exception 'Santa Cândida exige fundo de R$ 100,00' using errcode = '22023';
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

alter table public.unidades drop column if exists fundo_troco_centavos;
alter table public.organizacoes drop column if exists fundo_troco_obrigatorio;
