-- Reverte 20261227012000: volta encerrar_vinculo e equipe_mover_vendedor de 20261222164500 e abrir_caixa de
-- 20261226122000 (textos copiados literalmente). Nenhum dado muda.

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
  if (v.papel = 'vendedor' or privado.papel_de_direcao(v.papel)) and not (select privado.dono_da_organizacao(v.organizacao_id)) then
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
  -- Confira o vínculo de Dono na organização de origem, inclusive quando a pessoa acumula papéis.
  if not (select privado.dono_da_organizacao(v_velho.organizacao_id)) then
    raise exception 'Apenas o Dono desta organização aloca o vendedor' using errcode = '42501';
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
  fundo_fixo bigint;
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
  select u.organizacao_id, case when u.tipo = 'loja_fisica' and o.fundo_troco_obrigatorio then u.fundo_troco_centavos end
  into organizacao, fundo_fixo
  from public.unidades u join public.organizacoes o on o.id = u.organizacao_id where u.id = unidade;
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
  if fundo_fixo is not null and p_fundo <> fundo_fixo then
    raise exception 'Esta loja exige o fundo de troco de R$ %,%', fundo_fixo / 100, lpad((fundo_fixo % 100)::text, 2, '0') using errcode = '22023';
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
