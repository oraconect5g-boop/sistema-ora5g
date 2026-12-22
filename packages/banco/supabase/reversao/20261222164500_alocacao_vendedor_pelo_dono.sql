-- Restaura as funções e permissões anteriores. Preserva convites, vínculos e auditoria.
create or replace function public.convidar_pessoa(
  p_organizacao uuid, p_nome text, p_email text, p_papel text, p_unidades uuid[], p_motivo text
)
returns uuid
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  ator uuid := (select auth.uid());
  motivo text;
  endereco text := lower(trim(coalesce(p_email, '')));
  lojas uuid[] := coalesce((select array_agg(distinct x) from unnest(coalesce(p_unidades, '{}')) as x where x is not null), '{}');
  escopo text;
  pessoa uuid;
  novo uuid;
begin
  perform privado.exigir_autenticacao_recente(); -- ORG-006b: senha (ou código) digitada há pouco (ADR-002 §2.6)
  if ator is null or not (select privado.gere_organizacao(p_organizacao)) then
    raise exception 'Sem permissão para gerir a equipe desta organização' using errcode = '42501';
  end if;
  motivo := privado.exigir_motivo(p_motivo);
  if p_nome is null or length(trim(p_nome)) not between 2 and 120 then
    raise exception 'Informe o nome da pessoa' using errcode = '22023';
  end if;
  if endereco !~ '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$' then
    raise exception 'E-mail inválido' using errcode = '22023';
  end if;
  select pa.escopo_padrao into escopo from public.papeis pa where pa.codigo = p_papel and pa.ativo;
  if escopo is null then
    raise exception 'Papel inexistente ou inativo' using errcode = '22023';
  end if;
  if privado.papel_de_direcao(p_papel) and not (select privado.dono_da_organizacao(p_organizacao)) then
    raise exception 'Só o dono convida para o papel %', p_papel using errcode = '42501';
  end if;
  if escopo = 'organizacao' and cardinality(lojas) > 0 then
    raise exception 'Este papel vale para a organização inteira, sem loja' using errcode = '22023';
  end if;
  if escopo = 'unidade' and (cardinality(lojas) = 0 or exists (
       select 1 from unnest(lojas) as x (id)
       where not exists (select 1 from public.unidades u where u.id = x.id and u.organizacao_id = p_organizacao and u.status = 'ativa'))) then
    raise exception 'Escolha ao menos uma loja ativa desta organização' using errcode = '22023';
  end if;
  if p_papel = 'tecnico' and exists (
       select 1 from unnest(lojas) as x (id) join public.unidades u on u.id = x.id where u.tipo <> 'assistencia') then
    raise exception 'Técnico só em unidade de assistência' using errcode = '22023';
  end if;
  if exists (select 1 from public.perfis_usuario p where p.id = ator and p.email = endereco)
     or exists (select 1 from auth.users a where a.id = ator and lower(a.email) = endereco) then
    raise exception 'Ninguém altera o próprio acesso' using errcode = '42501';
  end if;
  select p.id into pessoa from public.perfis_usuario p where p.email = endereco;
  if pessoa is not null and exists (
       select 1 from public.vinculos v where v.usuario_id = pessoa and v.organizacao_id = p_organizacao and v.fim is null) then
    raise exception 'Esta pessoa já está na equipe: dê mais um vínculo a ela' using errcode = 'OR006';
  end if;
  perform set_config('ora.motivo', motivo, true);
  begin
    insert into public.convites (organizacao_id, nome, email, papel, unidades, motivo, criado_por)
    values (p_organizacao, trim(p_nome), endereco, p_papel, lojas, motivo, ator)
    returning id into novo;
  exception when unique_violation then
    raise exception 'Já existe um convite em aberto para este e-mail' using errcode = '23505';
  end;
  return novo;
end;
$$;

create or replace function public.vincular_pessoa(p_usuario uuid, p_organizacao uuid, p_papel text, p_unidade uuid, p_motivo text)
returns uuid
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  ator uuid := (select auth.uid());
  motivo text;
  escopo text;
  existente uuid;
  novo uuid;
begin
  perform privado.exigir_autenticacao_recente(); -- ORG-006b: senha (ou código) digitada há pouco (ADR-002 §2.6)
  if ator is null or not (select privado.gere_organizacao(p_organizacao)) then
    raise exception 'Sem permissão para gerir a equipe desta organização' using errcode = '42501';
  end if;
  motivo := privado.exigir_motivo(p_motivo);
  if p_usuario = ator then
    raise exception 'Ninguém altera o próprio acesso' using errcode = '42501';
  end if;
  select pa.escopo_padrao into escopo from public.papeis pa where pa.codigo = p_papel and pa.ativo;
  if escopo is null then
    raise exception 'Papel inexistente ou inativo' using errcode = '22023';
  end if;
  if privado.papel_de_direcao(p_papel) and not (select privado.dono_da_organizacao(p_organizacao)) then
    raise exception 'Só o dono concede o papel %', p_papel using errcode = '42501';
  end if;
  if escopo = 'organizacao' and p_unidade is not null then
    raise exception 'Este papel vale para a organização inteira, sem loja' using errcode = '22023';
  end if;
  if escopo = 'unidade' and not exists (
       select 1 from public.unidades u where u.id = p_unidade and u.organizacao_id = p_organizacao and u.status = 'ativa') then
    raise exception 'Escolha uma loja ativa desta organização' using errcode = '22023';
  end if;
  if not exists (select 1 from public.vinculos v where v.usuario_id = p_usuario and v.organizacao_id = p_organizacao) then
    raise exception 'Pessoa não encontrada nesta equipe: convide antes' using errcode = 'P0002';
  end if;
  if not exists (select 1 from public.perfis_usuario p where p.id = p_usuario and p.status = 'ativo') then
    raise exception 'Pessoa bloqueada: desbloqueie antes' using errcode = '22023';
  end if;
  select v.id into existente from public.vinculos v
  where v.usuario_id = p_usuario and v.organizacao_id = p_organizacao and v.papel = p_papel
    and v.unidade_id is not distinct from p_unidade and v.fim is null;
  if found then
    return existente;
  end if;
  begin
    insert into public.vinculos (usuario_id, organizacao_id, papel, escopo, unidade_id, criado_por, motivo)
    values (p_usuario, p_organizacao, p_papel, escopo, p_unidade, ator, motivo)
    returning id into novo;
  exception when unique_violation then
    select v.id into novo from public.vinculos v
    where v.usuario_id = p_usuario and v.organizacao_id = p_organizacao and v.papel = p_papel
      and v.unidade_id is not distinct from p_unidade and v.fim is null;
  end;
  return novo;
end;
$$;

create or replace function public.encerrar_vinculo(p_vinculo uuid, p_motivo text)
returns boolean
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  ator uuid := (select auth.uid());
  motivo text;
  v public.vinculos;
begin
  perform privado.exigir_autenticacao_recente(); -- ORG-006b: senha (ou código) digitada há pouco (ADR-002 §2.6)
  select * into v from public.vinculos x where x.id = p_vinculo for update;
  if not found or ator is null or not (select privado.gere_organizacao(v.organizacao_id)) then
    raise exception 'Vínculo não encontrado' using errcode = 'P0002';
  end if;
  motivo := privado.exigir_motivo(p_motivo);
  if v.usuario_id = ator then
    raise exception 'Ninguém altera o próprio acesso' using errcode = '42501';
  end if;
  if privado.papel_de_direcao(v.papel) and not (select privado.dono_da_organizacao(v.organizacao_id)) then
    raise exception 'Só o dono retira o papel %', v.papel using errcode = '42501';
  end if;
  if v.fim is not null and v.fim <= now() then
    return false;
  end if;
  -- Último dono ativo (REV-028, #29): trava por organização e conferência depois da espera.
  if v.papel = 'dono' then
    perform pg_advisory_xact_lock(privado.trava_da_chave('equipe_donos', v.organizacao_id, 'donos'));
  end if;
  if v.papel = 'dono' and not exists (
       select 1 from public.vinculos o join public.perfis_usuario p on p.id = o.usuario_id and p.status = 'ativo'
       where o.organizacao_id = v.organizacao_id and o.papel = 'dono' and o.id <> v.id
         and o.inicio <= now() and (o.fim is null or o.fim > now())) then
    raise exception 'A organização precisa continuar com pelo menos um dono' using errcode = '23514';
  end if;
  perform set_config('ora.motivo', motivo, true);
  update public.vinculos set fim = now() where id = v.id;
  return true;
end;
$$;

create or replace function public.repetir_convite(p_convite uuid)
returns boolean
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  c public.convites;
begin
  perform privado.exigir_autenticacao_recente(); -- ORG-006b: senha (ou código) digitada há pouco (ADR-002 §2.6)
  select * into c from public.convites x where x.id = p_convite for update;
  if not found or not (select privado.gere_organizacao(c.organizacao_id)) then
    raise exception 'Convite não encontrado' using errcode = 'P0002';
  end if;
  if c.situacao <> 'erro' then
    return false;
  end if;
  perform set_config('ora.motivo', 'Convite enviado de novo depois de erro', true);
  update public.convites set situacao = 'pendente', erro = null, atualizado_em = now() where id = c.id;
  return true;
end;
$$;

create or replace function public.cancelar_convite(p_convite uuid, p_motivo text)
returns boolean
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  c public.convites;
  motivo text;
begin
  perform privado.exigir_autenticacao_recente(); -- ORG-006b: senha (ou código) digitada há pouco (ADR-002 §2.6)
  select * into c from public.convites x where x.id = p_convite for update;
  if not found or not (select privado.gere_organizacao(c.organizacao_id)) then
    raise exception 'Convite não encontrado' using errcode = 'P0002';
  end if;
  motivo := privado.exigir_motivo(p_motivo);
  if privado.papel_de_direcao(c.papel) and not (select privado.dono_da_organizacao(c.organizacao_id)) then
    raise exception 'Só o dono cancela convite de %', c.papel using errcode = '42501';
  end if;
  if c.situacao not in ('pendente', 'erro') then
    return false;
  end if;
  perform set_config('ora.motivo', motivo, true);
  update public.convites set situacao = 'cancelado', atualizado_em = now() where id = c.id;
  return true;
end;
$$;

create or replace function privado.pessoa_gere_equipe(p_usuario uuid, p_organizacao uuid, p_papel text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
      select 1 from public.perfis_usuario p
      join public.vinculos v on v.usuario_id = p.id
      join public.papel_permissoes pp on pp.papel = v.papel and pp.permissao = 'usuarios.gerir'
      where p.id = p_usuario and p.status = 'ativo' and v.organizacao_id = p_organizacao and v.escopo = 'organizacao'
        and v.inicio <= now() and (v.fim is null or v.fim > now()))
    and (not privado.papel_de_direcao(p_papel) or exists (
      select 1 from public.vinculos d
      where d.usuario_id = p_usuario and d.organizacao_id = p_organizacao and d.papel = 'dono'
        and d.inicio <= now() and (d.fim is null or d.fim > now())));
$$;

create or replace function public.equipe_vendedores_da_loja(p_unidade uuid)
returns table (vinculo_id uuid, usuario_id uuid, nome text, desde timestamptz)
language sql
stable
security definer
set search_path = ''
as $$
  select v.id, v.usuario_id, p.nome, v.inicio
  from public.vinculos v
  join public.perfis_usuario p on p.id = v.usuario_id and p.status = 'ativo'
  where (select public.tem_permissao('equipe.mover_vendedor', p_unidade))
    and v.unidade_id = p_unidade and v.papel = 'vendedor' and v.escopo = 'unidade'
    and v.inicio <= now() and v.fim is null
    and v.usuario_id <> (select auth.uid())
  order by p.nome, v.id;
$$;

create or replace function public.equipe_mover_vendedor(p_vinculo uuid, p_unidade_destino uuid, p_motivo text)
returns uuid
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_ator uuid := (select auth.uid());
  v_velho public.vinculos;
  v_destino public.unidades;
  v_origem text;
  v_motivo text;
  v_novo uuid;
begin
  perform privado.exigir_autenticacao_recente(); -- a senha (ou o código) digitada há pouco, como as outras ações da equipe
  if v_ator is null or not (select public.tem_permissao('equipe.mover_vendedor')) then
    raise exception 'Sem permissão para mudar vendedor de loja' using errcode = '42501';
  end if;
  -- A trava no vínculo de agora: duas mudanças (ou um encerramento) ao mesmo tempo esperam uma pela outra.
  select * into v_velho from public.vinculos x where x.id = p_vinculo for update;
  if not found or v_velho.fim is not null or v_velho.inicio > now() then
    raise exception 'Vínculo não encontrado ou já encerrado' using errcode = 'P0002';
  end if;
  if v_velho.papel <> 'vendedor' or v_velho.escopo <> 'unidade' then
    raise exception 'Só o vínculo de vendedor muda de loja por aqui' using errcode = '22023';
  end if;
  if v_velho.usuario_id = v_ator then
    raise exception 'Ninguém altera o próprio acesso' using errcode = '42501';
  end if;
  -- O gerente só muda o vendedor da loja do turno; o dono, o de qualquer loja da rede.
  if not (select public.tem_permissao('equipe.mover_vendedor', v_velho.unidade_id)) then
    raise exception 'Você só muda de loja o vendedor da loja do turno' using errcode = '42501';
  end if;
  v_motivo := privado.exigir_motivo(p_motivo);
  select * into v_destino from public.unidades u where u.id = p_unidade_destino;
  if not found or v_destino.organizacao_id <> v_velho.organizacao_id or v_destino.status <> 'ativa' or v_destino.tipo <> 'loja_fisica' then
    raise exception 'Escolha outra loja física ativa desta rede' using errcode = '22023';
  end if;
  if v_destino.id = v_velho.unidade_id or exists (
       select 1 from public.vinculos o
       where o.usuario_id = v_velho.usuario_id and o.unidade_id = v_destino.id and o.papel = 'vendedor' and o.fim is null) then
    raise exception 'O vendedor já está nessa loja' using errcode = '23505';
  end if;
  if not exists (select 1 from public.perfis_usuario p where p.id = v_velho.usuario_id and p.status = 'ativo') then
    raise exception 'Pessoa bloqueada: desbloqueie antes' using errcode = '22023';
  end if;
  if exists (select 1 from public.caixas c
             where c.unidade_id = v_velho.unidade_id and c.operador_id = v_velho.usuario_id and c.situacao = 'aberto') then
    raise exception 'O caixa do vendedor está aberto na loja de agora: ele fecha o caixa antes de mudar de loja' using errcode = '55000';
  end if;
  select u.nome into v_origem from public.unidades u where u.id = v_velho.unidade_id;
  v_motivo := format('Mudança de loja, de %s para %s: %s', v_origem, v_destino.nome, v_motivo);
  perform set_config('ora.motivo', v_motivo, true);
  update public.vinculos set fim = now() where id = v_velho.id;
  insert into public.vinculos (usuario_id, organizacao_id, papel, escopo, unidade_id, criado_por, motivo)
  values (v_velho.usuario_id, v_velho.organizacao_id, 'vendedor', 'unidade', v_destino.id, v_ator, v_motivo)
  returning id into v_novo;
  return v_novo;
end;
$$;

do $$
begin
  perform set_config('ora.motivo','Reverter a separação das permissões de consulta e alocação',true);
  delete from public.papel_permissoes where permissao='equipe.ver_vendedores';
  delete from public.permissoes where codigo='equipe.ver_vendedores';
  insert into public.papel_permissoes(papel,permissao) values ('gerente','equipe.mover_vendedor') on conflict do nothing;
  update public.permissoes set descricao='Mudar um vendedor de loja (o gerente, só os vendedores da loja do turno)' where codigo='equipe.mover_vendedor';
end;
$$;

comment on function public.equipe_vendedores_da_loja(uuid) is
  'T5e (ORA-ORG-002): os vendedores ativos com vínculo aberto na loja (vínculo, id e nome; sem e-mail nem último acesso), para quem muda vendedor de loja nela (equipe.mover_vendedor: o gerente na loja do turno, o dono em qualquer loja da rede). Quem chama não entra.';

comment on function public.equipe_mover_vendedor(uuid, uuid, text) is
  'T5e (ORA-ORG-002): muda o vendedor de loja de uma vez (encerra o vínculo de agora e abre o da loja escolhida, na mesma transação, com o motivo na auditoria). Dono e gerente (equipe.mover_vendedor; o gerente, só o vendedor da loja do turno), com a senha digitada há pouco; destino: outra loja física ativa da rede; recusa com o caixa do vendedor aberto na loja de agora.';
