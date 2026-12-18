-- =============================================================================
-- T5e (ORA-ORG-002; prompt 5(e) do plano de 14/12/2026, com as decisões do proprietário de 15/12): só o dono ou o
-- gerente muda a loja de um vendedor.
--
-- Antes, mudar o vendedor de loja eram duas ações soltas em Equipe e acessos, só do dono e do administrador
-- (usuarios.gerir): encerrar o vínculo da loja velha e dar a loja nova. No meio, o vendedor ficava sem loja ou com as duas.
-- Agora:
--   * a permissão equipe.mover_vendedor, do dono e do gerente. O administrador continua com as ferramentas de hoje
--     (encerrar e dar mais uma loja), sem esta;
--   * public.equipe_mover_vendedor(p_vinculo, p_unidade_destino, p_motivo): a troca de vez, numa transação só: encerra o
--     vínculo de vendedor da loja de agora e abre o da loja escolhida, com quem fez e o motivo (o gatilho vinculos_auditar
--     grava as duas mudanças na auditoria, com o motivo e as duas lojas). Pede a senha digitada há pouco (OR033), como as
--     outras ações da equipe, e o motivo. O gerente muda só o vendedor da loja do turno (a permissão de loja vale só nela);
--     o dono, o de qualquer loja da rede. O destino é outra loja física ativa da mesma rede. Com o caixa do vendedor aberto
--     na loja de agora, recusa: ele fecha o caixa antes;
--   * public.equipe_vendedores_da_loja(p_unidade): os vendedores ativos com vínculo aberto na loja (o vínculo, o id e o
--     nome; sem e-mail nem último acesso), para quem tem a permissão nela. É a lista da tela do gerente, que não lê os
--     vínculos dos outros (a vinculos_ler é de quem gere a equipe) e continua sem ler.
-- Não mudam: encerrar_vinculo, vincular_pessoa e selecionar_unidade (o vendedor de várias lojas continua escolhendo a loja
-- do turno, DEC-U34), as tabelas e as regras de leitura. As vendas já feitas continuam da loja onde foram feitas.
-- Erros: OR033 confirmar a senha; 42501 sem permissão (também o vendedor de outra loja e o próprio acesso); P0002 vínculo
-- não encontrado ou já encerrado; 22023 dado que não serve (vínculo que não é de vendedor, destino que não é loja física
-- ativa da rede, pessoa bloqueada, motivo); 23505 o vendedor já está na loja escolhida; 55000 o caixa dele está aberto.
-- Reversão: supabase/reversao/<mesmo nome>.sql (os vínculos já mudados de loja ficam como estão).
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. A permissão: o dono e o gerente
-- -----------------------------------------------------------------------------
do $$
begin
  perform set_config('ora.motivo', 'Mudar a loja do vendedor: o dono e o gerente (T5e, ORA-ORG-002, 15/12/2026)', true);
  insert into public.permissoes (codigo, descricao, modulo) values
    ('equipe.mover_vendedor', 'Mudar um vendedor de loja (o gerente, só os vendedores da loja do turno)', 'acesso');
  insert into public.papel_permissoes (papel, permissao) values
    ('dono', 'equipe.mover_vendedor'), ('gerente', 'equipe.mover_vendedor');
end;
$$;

-- -----------------------------------------------------------------------------
-- 2. Os vendedores da loja (a lista da tela do gerente)
-- -----------------------------------------------------------------------------
-- A mesma regra de tem_permissao: o papel de loja só vale na loja do turno; o da rede, em todas as lojas dela. Quem chama
-- não entra na lista (ninguém altera o próprio acesso), nem a pessoa bloqueada.
create function public.equipe_vendedores_da_loja(p_unidade uuid)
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

comment on function public.equipe_vendedores_da_loja(uuid) is
  'T5e (ORA-ORG-002): os vendedores ativos com vínculo aberto na loja (vínculo, id e nome; sem e-mail nem último acesso), para quem muda vendedor de loja nela (equipe.mover_vendedor: o gerente na loja do turno, o dono em qualquer loja da rede). Quem chama não entra.';

-- -----------------------------------------------------------------------------
-- 3. Mudar o vendedor de loja, de uma vez
-- -----------------------------------------------------------------------------
create function public.equipe_mover_vendedor(p_vinculo uuid, p_unidade_destino uuid, p_motivo text)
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

comment on function public.equipe_mover_vendedor(uuid, uuid, text) is
  'T5e (ORA-ORG-002): muda o vendedor de loja de uma vez (encerra o vínculo de agora e abre o da loja escolhida, na mesma transação, com o motivo na auditoria). Dono e gerente (equipe.mover_vendedor; o gerente, só o vendedor da loja do turno), com a senha digitada há pouco; destino: outra loja física ativa da rede; recusa com o caixa do vendedor aberto na loja de agora.';

revoke all on function public.equipe_vendedores_da_loja(uuid), public.equipe_mover_vendedor(uuid, uuid, text) from public, anon;
grant execute on function public.equipe_vendedores_da_loja(uuid), public.equipe_mover_vendedor(uuid, uuid, text) to authenticated;
