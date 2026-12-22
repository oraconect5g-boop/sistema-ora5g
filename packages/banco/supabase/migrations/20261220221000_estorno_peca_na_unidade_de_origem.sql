-- ORA-OS-006. Estorno sob a trava da OS e da peça.
create or replace function public.os_devolver_peca(p_peca uuid, p_motivo text)
returns boolean
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_unidade uuid := (select public.unidade_atual());
  peca public.os_pecas;
  os public.ordens_servico;
  v_tecnico boolean;
  v_gere boolean;
  v_motivo text;
  v_nome text;
  v_movimento bigint;
begin
  select * into peca from public.os_pecas x where x.id = p_peca;
  select * into os from public.ordens_servico o where o.id = peca.os_id for update;
  v_tecnico := coalesce(os.tecnico_responsavel_id = (select auth.uid()) and os.assistencia_id = v_unidade and (select public.tem_permissao('os.orcar', v_unidade)), false);
  v_gere := coalesce(os.id is not null and os.unidade_id = v_unidade and (select public.tem_permissao('os.gerir', v_unidade)), false);
  if not (v_tecnico or v_gere) then
    if coalesce(os.id is not null and os.unidade_id = v_unidade and (select public.tem_permissao('os.abrir', v_unidade)), false) then
      raise exception 'A peça é devolvida pelo técnico (ou pela gerência da loja, em nome dele)' using errcode = '42501';
    end if;
    raise exception 'Peça não encontrada' using errcode = 'P0002';
  end if;
  select * into peca from public.os_pecas x where x.id = p_peca for update;
  -- A gerência da loja representa a assistência atual. Peça de outra remessa
  -- só pode voltar à unidade de origem por quem também tem mandato sobre ela.
  if peca.unidade_id is distinct from os.assistencia_id
     and not (v_gere and coalesce(public.tem_permissao('os.gerir', peca.unidade_id), false)) then
    raise exception 'A devolução exige autorização na unidade que forneceu a peça' using errcode = '42501';
  end if;
  if peca.devolvida_em is not null then
    return false;
  end if;
  if os.situacao <> 'aberta' then
    raise exception 'A ordem de serviço já foi encerrada: a peça volta pelo inventário' using errcode = '22023';
  end if;
  v_motivo := privado.exigir_motivo(p_motivo);
  select v.nome into v_nome from public.variantes v where v.id = peca.variante_id;
  perform set_config('ora.motivo', v_motivo, true);
  v_movimento := privado.lancar_movimento(peca.unidade_id, peca.variante_id, peca.quantidade, 'consumo_os_estorno', null,
    v_motivo, 'os', os.id::text, 'os_peca_estorno:' || peca.id, (select auth.uid()));
  update public.os_pecas x set devolvida_em = now(), devolvida_por = (select auth.uid()), motivo_devolucao = v_motivo,
    estorno_movimento_id = v_movimento
  where x.id = peca.id;
  perform privado.os_evento(os, 'peca_devolvida', null, null, left(peca.quantidade || ' × ' || v_nome || ': ' || v_motivo, 300), not v_tecnico, v_unidade);
  return true;
end;
$$;
