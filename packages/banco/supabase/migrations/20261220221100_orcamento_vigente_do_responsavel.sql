-- ORA-OS-003/004. O novo responsável precisa saber se pode trabalhar,
-- sem receber o número, autor, valor ou diagnóstico de um orçamento alheio.
alter table public.ordens_servico add column orcamento_do_responsavel boolean not null default false;

-- Todas as operações de orçamento e custódia atualizam a OS sob a mesma trava.
-- Usar apenas o último número evita reativar aprovações mais antigas do mesmo técnico.
create function privado.os_atualizar_escopo_orcamento() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  new.orcamento_do_responsavel := coalesce((
    select coalesce(x.tecnico_responsavel_id, case when not x.em_nome_do_tecnico then x.registrado_por end)
      = new.tecnico_responsavel_id
    from public.os_orcamentos x where x.os_id = new.id order by x.numero desc limit 1
  ), false);
  return new;
end;
$$;
revoke all on function privado.os_atualizar_escopo_orcamento() from public, anon, authenticated;

create trigger os_atualizar_escopo_orcamento before update of tecnico_responsavel_id, servico, orcamento_do_responsavel
  on public.ordens_servico for each row execute function privado.os_atualizar_escopo_orcamento();

-- Só as OS cujo último orçamento ainda corresponde ao responsável precisam de backfill.
-- A proposta e a resposta originais permanecem no histórico.
with vigentes as (
  select distinct on (x.os_id) x.os_id,
    coalesce(x.tecnico_responsavel_id, case when not x.em_nome_do_tecnico then x.registrado_por end) as responsavel
  from public.os_orcamentos x order by x.os_id, x.numero desc
)
update public.ordens_servico o set orcamento_do_responsavel = true
from vigentes v where o.id = v.os_id and v.responsavel = o.tecnico_responsavel_id;

create or replace function public.os_concluir_servico(p_os uuid, p_observacao text)
returns boolean
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_unidade uuid := (select public.unidade_atual());
  os public.ordens_servico;
  v_tecnico boolean;
  v_gere boolean;
  v_obs text := nullif(regexp_replace(trim(coalesce(p_observacao, '')), '\s+', ' ', 'g'), '');
begin
  select * into os from public.ordens_servico o where o.id = p_os for update;
  v_tecnico := coalesce(os.tecnico_responsavel_id = (select auth.uid()) and os.assistencia_id = v_unidade and (select public.tem_permissao('os.orcar', v_unidade)), false);
  v_gere := coalesce(os.id is not null and os.unidade_id = v_unidade and (select public.tem_permissao('os.gerir', v_unidade)), false);
  if not (v_tecnico or v_gere) then
    if coalesce(os.id is not null and os.unidade_id = v_unidade and (select public.tem_permissao('os.abrir', v_unidade)), false) then
      raise exception 'Concluir o conserto é do técnico (ou da gerência da loja, em nome dele)' using errcode = '42501';
    end if;
    raise exception 'Ordem de serviço não encontrada' using errcode = 'P0002';
  end if;
  if v_obs is not null and length(v_obs) not between 2 and 300 then
    raise exception 'Observação: de 2 a 300 letras' using errcode = '22023';
  end if;
  if os.situacao = 'aberta' and os.servico = 'concluido' then
    return false;
  end if;
  if os.situacao <> 'aberta' then
    raise exception 'A ordem de serviço já foi encerrada' using errcode = '22023';
  end if;
  if os.servico <> 'aprovado' then
    raise exception 'O conserto só é feito depois da aprovação do cliente registrada' using errcode = '22023';
  end if;
  if not os.orcamento_do_responsavel then
    raise exception 'O orçamento vigente é de outro responsável: registre uma nova proposta e a aprovação do cliente' using errcode = '22023';
  end if;
  if os.local <> 'com_tecnico' then
    raise exception 'O conserto é concluído com o aparelho com o técnico' using errcode = '22023';
  end if;
  if not v_tecnico and v_obs is null then
    raise exception 'Em nome do técnico, diga como ele confirmou o conserto (mensagem, ligação)' using errcode = '22023';
  end if;
  perform set_config('ora.motivo', coalesce(v_obs, 'Conserto concluído'), true);
  update public.ordens_servico o set servico = 'concluido', atualizada_em = now() where o.id = os.id;
  perform privado.os_evento(os, 'servico_concluido', null, null, v_obs, not v_tecnico, v_unidade);
  return true;
end;
$$;

create or replace function public.os_usar_peca(p_os uuid, p_variante uuid, p_quantidade int, p_observacao text, p_chave text)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_unidade uuid := (select public.unidade_atual());
  os public.ordens_servico;
  v_tecnico boolean;
  v_gere boolean;
  v_obs text := nullif(regexp_replace(trim(coalesce(p_observacao, '')), '\s+', ' ', 'g'), '');
  existente public.os_pecas;
  v_tipo text;
  v_nome text;
  v_movimento bigint;
  v_id uuid;
begin
  select * into os from public.ordens_servico o where o.id = p_os for update;
  v_tecnico := coalesce(os.tecnico_responsavel_id = (select auth.uid()) and os.assistencia_id = v_unidade and (select public.tem_permissao('os.orcar', v_unidade)), false);
  v_gere := coalesce(os.id is not null and os.unidade_id = v_unidade and (select public.tem_permissao('os.gerir', v_unidade)), false);
  if not (v_tecnico or v_gere) then
    if coalesce(os.id is not null and os.unidade_id = v_unidade and (select public.tem_permissao('os.abrir', v_unidade)), false) then
      raise exception 'A peça é registrada pelo técnico (ou pela gerência da loja, em nome dele)' using errcode = '42501';
    end if;
    raise exception 'Ordem de serviço não encontrada' using errcode = 'P0002';
  end if;
  if p_chave is null or length(trim(p_chave)) not between 8 and 80 then
    raise exception 'Chave de idempotência obrigatória' using errcode = '22023';
  end if;
  select * into existente from public.os_pecas x where x.organizacao_id = os.organizacao_id and x.chave = p_chave;
  if found then
    if existente.os_id <> os.id or existente.variante_id is distinct from p_variante or existente.quantidade is distinct from p_quantidade then
      raise exception 'Chave de idempotência já usada em outra operação' using errcode = 'OR004';
    end if;
    return jsonb_build_object('id', existente.id, 'repetida', true);
  end if;
  if v_obs is not null and length(v_obs) not between 2 and 300 then
    raise exception 'Observação: de 2 a 300 letras' using errcode = '22023';
  end if;
  if os.situacao <> 'aberta' then
    raise exception 'A ordem de serviço já foi encerrada' using errcode = '22023';
  end if;
  if os.servico not in ('aprovado', 'concluido') then
    raise exception 'A peça é usada depois da aprovação do cliente registrada' using errcode = '22023';
  end if;
  if not os.orcamento_do_responsavel then
    raise exception 'O orçamento vigente é de outro responsável: registre uma nova proposta e a aprovação do cliente' using errcode = '22023';
  end if;
  if os.local <> 'com_tecnico' then
    raise exception 'A peça é registrada com o aparelho com o técnico' using errcode = '22023';
  end if;
  if p_quantidade is null or p_quantidade not between 1 and 20 then
    raise exception 'Quantidade da peça: de 1 a 20' using errcode = '22023';
  end if;
  select p.tipo, v.nome into v_tipo, v_nome
  from public.variantes v join public.produtos p on p.id = v.produto_id
  where v.id = p_variante and v.organizacao_id = os.organizacao_id;
  if v_tipo is null then
    raise exception 'Peça não encontrada no catálogo' using errcode = 'P0002';
  end if;
  if v_tipo <> 'acessorio' then
    raise exception 'Só peça controlada por quantidade sai pela OS (aparelho e chip saem pelo IMEI/ICCID)' using errcode = '22023';
  end if;
  if not v_tecnico and v_obs is null then
    raise exception 'Em nome do técnico, diga como ele passou a peça usada (mensagem, ligação)' using errcode = '22023';
  end if;
  perform set_config('ora.motivo', coalesce(v_obs, 'Peça usada na OS nº ' || os.numero), true);
  begin
    v_movimento := privado.lancar_movimento(os.assistencia_id, p_variante, -p_quantidade, 'consumo_os', null,
      'OS nº ' || os.numero, 'os', os.id::text, 'os_peca:' || p_chave, (select auth.uid()));
  exception when check_violation then
    raise exception 'Sem saldo desta peça no estoque da assistência' using errcode = 'OR001';
  end;
  insert into public.os_pecas (organizacao_id, os_id, unidade_id, variante_id, quantidade, movimento_id, em_nome_do_tecnico, observacao, chave, registrado_por)
  values (os.organizacao_id, os.id, os.assistencia_id, p_variante, p_quantidade, v_movimento, not v_tecnico, v_obs, p_chave, (select auth.uid()))
  returning id into v_id;
  perform privado.os_evento(os, 'peca_usada', null, null,
    left(p_quantidade || ' × ' || v_nome || coalesce(': ' || v_obs, ''), 300), not v_tecnico, v_unidade);
  return jsonb_build_object('id', v_id, 'repetida', false);
end;
$$;
