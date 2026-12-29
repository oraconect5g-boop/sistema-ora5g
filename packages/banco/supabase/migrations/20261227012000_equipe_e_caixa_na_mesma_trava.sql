-- =============================================================================
-- J01/J08 / achado 3 da auditoria Codex de c6393a16 (27/12): encerrar o último vínculo de quem tem caixa aberto deixava o
-- caixa sem ninguém que o fechasse (o fechamento exige acesso à loja e só acha o caixa do próprio operador). A mudança de
-- loja já recusava (55000), mas sem trava comum com a abertura do caixa.
--   * public.encerrar_vinculo, public.equipe_mover_vendedor e public.abrir_caixa pegam a MESMA trava
--     privado.trava_da_chave('equipe_caixa', rede, pessoa), depois de conferir quem age e antes das travas de linha;
--     depois dela, o vínculo e a alçada são lidos de novo, com a vigência pelo relógio de agora (clock_timestamp);
--   * encerrar_vinculo recusa (55000) o vínculo que é o último a deixar a pessoa abrir caixa numa loja onde o caixa dela
--     está aberto. Outro papel vigente que cubra a loja libera; outro escopo não é bloqueado; o bloqueio de emergência
--     da pessoa (alterar_situacao_pessoa) não muda; nenhum caixa é fechado à força.
-- Os textos são os vigentes (20261222164500 e 20261226122000) mais só esses trechos.
-- Reversão: supabase/reversao/<mesmo nome>.sql volta os três textos vigentes.
-- =============================================================================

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
  select * into v from public.vinculos x where x.id = p_vinculo;
  if not found or ator is null or not (select privado.gere_organizacao(v.organizacao_id)) then
    raise exception 'Vínculo não encontrado' using errcode = 'P0002';
  end if;
  -- 27/12 (J01/J08): a trava da pessoa na rede, a mesma de abrir_caixa e equipe_mover_vendedor, antes da trava da linha;
  -- depois dela, o vínculo e a alçada de quem encerra são lidos de novo.
  perform pg_advisory_xact_lock(privado.trava_da_chave('equipe_caixa', v.organizacao_id, v.usuario_id::text));
  select * into v from public.vinculos x where x.id = p_vinculo for update;
  if not found or not (select privado.gere_organizacao(v.organizacao_id)) then
    raise exception 'Vínculo não encontrado' using errcode = 'P0002';
  end if;
  motivo := privado.exigir_motivo(p_motivo);
  if v.usuario_id = ator then
    raise exception 'Ninguém altera o próprio acesso' using errcode = '42501';
  end if;
  if (v.papel = 'vendedor' or privado.papel_de_direcao(v.papel)) and not (select privado.dono_da_organizacao(v.organizacao_id)) then
    raise exception 'Só o dono retira o papel %', v.papel using errcode = '42501';
  end if;
  if v.fim is not null and v.fim <= clock_timestamp() then
    return false;
  end if;
  -- 27/12 (J01/J08): o último vínculo que deixa a pessoa abrir caixa numa loja onde o caixa dela está aberto não se
  -- encerra por aqui (ela fecha o caixa antes, ou a gerência usa o bloqueio de emergência da pessoa). Outro papel vigente
  -- que cubra a mesma loja mantém o encerramento livre.
  if exists (
       select 1 from public.caixas c
       join public.papel_permissoes pp on pp.papel = v.papel and pp.permissao = 'caixa.abrir'
       where v.inicio <= clock_timestamp()
         and c.operador_id = v.usuario_id and c.organizacao_id = v.organizacao_id and c.situacao = 'aberto'
         and (v.escopo = 'organizacao' or c.unidade_id = v.unidade_id)
         and not exists (
           select 1 from public.vinculos o
           join public.papeis pa on pa.codigo = o.papel and pa.ativo
           join public.papel_permissoes op on op.papel = o.papel and op.permissao = 'caixa.abrir'
           where o.usuario_id = v.usuario_id and o.organizacao_id = v.organizacao_id and o.id <> v.id
             and o.inicio <= clock_timestamp() and (o.fim is null or o.fim > clock_timestamp())
             and (o.escopo = 'organizacao' or o.unidade_id = c.unidade_id))) then
    raise exception 'O caixa desta pessoa está aberto e este é o vínculo que a deixa fechá-lo: ela fecha o caixa antes' using errcode = '55000';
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
  select * into v_velho from public.vinculos x where x.id = p_vinculo;
  if not found then
    raise exception 'Vínculo não encontrado ou já encerrado' using errcode = 'P0002';
  end if;
  -- 27/12 (J01/J08): a trava da pessoa na rede (a mesma de abrir_caixa e encerrar_vinculo) antes da trava da linha.
  perform pg_advisory_xact_lock(privado.trava_da_chave('equipe_caixa', v_velho.organizacao_id, v_velho.usuario_id::text));
  select * into v_velho from public.vinculos x where x.id = p_vinculo for update;
  if not found or v_velho.fim is not null or v_velho.inicio > clock_timestamp() then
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
  -- 27/12 (J01/J08): a trava da pessoa na rede (a mesma de encerrar_vinculo e equipe_mover_vendedor); depois dela, o
  -- vínculo que deixa abrir caixa é lido de novo com o relógio de agora (clock_timestamp), não o do começo da transação.
  perform pg_advisory_xact_lock(privado.trava_da_chave('equipe_caixa', organizacao, usuario::text));
  perform 1 from public.vinculos v
  join public.papeis pa on pa.codigo = v.papel and pa.ativo
  join public.papel_permissoes pp on pp.papel = v.papel and pp.permissao = 'caixa.abrir'
  where v.usuario_id = usuario and v.unidade_id = unidade and v.inicio <= clock_timestamp() and (v.fim is null or v.fim > clock_timestamp())
  for share of v;
  if not found and not exists (
    select 1 from public.vinculos x
    join public.papeis pa on pa.codigo = x.papel and pa.ativo
    join public.papel_permissoes pp on pp.papel = x.papel and pp.permissao = 'caixa.abrir'
    where x.usuario_id = usuario and x.escopo = 'organizacao' and x.organizacao_id = organizacao
      and x.inicio <= clock_timestamp() and (x.fim is null or x.fim > clock_timestamp())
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
