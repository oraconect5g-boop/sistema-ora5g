-- PAY-015a. Não aplicar ao caixa uma liquidação recebida após o vencimento definitivo.
create or replace function public.caixa_pix_consulta_aplicar(p_pix uuid, p_consulta jsonb)
returns text
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_pix public.caixa_pix;
  v_situacao text := p_consulta ->> 'situacao';
  v_id text := p_consulta ->> 'id_no_provedor';
  v_valor bigint;
  v_aberta boolean;
  v_resultado text;
  v_divergencia text;
begin
  if p_consulta is null or jsonb_typeof(p_consulta) <> 'object' or coalesce(v_situacao, '') not in ('pago', 'estornado', 'nenhum', 'desconhecida')
     or coalesce(p_consulta ->> 'qr_id', '') !~ '^[A-Za-z0-9_-]{1,80}$'
     or (v_situacao in ('pago', 'estornado') and (coalesce(v_id, '') !~ '^[A-Za-z0-9_-]{1,80}$'
                                                 or coalesce(jsonb_typeof(p_consulta -> 'valor_centavos'), '') <> 'number')) then
    raise exception 'Consulta inválida' using errcode = '22023';
  end if;
  if v_situacao in ('pago', 'estornado') then
    begin
      v_valor := (p_consulta ->> 'valor_centavos')::bigint;
    exception when invalid_text_representation or numeric_value_out_of_range then
      raise exception 'Consulta inválida' using errcode = '22023';
    end;
  end if;
  select x.* into v_pix from public.caixa_pix x where x.id = p_pix for update;
  if not found then
    raise exception 'Pix não encontrado' using errcode = 'P0002';
  end if;
  perform set_config('ora.motivo', 'Consulta do Pix pela Asaas (PAY-015a)', true);
  select v.situacao in ('rascunho', 'aguardando_aprovacao') into v_aberta from public.vendas v where v.id = v_pix.venda_id;
  if v_pix.qr_id is distinct from p_consulta ->> 'qr_id' then
    v_resultado := 'qr_desconhecido';
  elsif v_situacao = 'desconhecida' then
    v_resultado := 'situacao_desconhecida';
    v_divergencia := 'a Asaas respondeu uma situação que o sistema não conhece';
  elsif v_situacao = 'pago' then
    if v_valor <> v_pix.valor_centavos then
      v_resultado := 'divergencia';
      v_divergencia := 'o valor pago é outro';
    elsif v_pix.situacao = 'vencido' then
      v_resultado := 'divergencia';
      v_divergencia := 'Pagamento após vencimento do QR. Confira na Asaas antes de cobrar de novo.';
    elsif v_pix.situacao in ('aguardando', 'cancelando') then
      update public.caixa_pix x
      set situacao = 'pago', pago_em = now(), id_no_provedor = v_id, atualizado_em = now()
      where x.id = v_pix.id;
      delete from privado.caixa_pix_imagens i where i.pix_id = v_pix.id;
      if not v_aberta then
        v_divergencia := 'pago depois de a venda ser cancelada: devolva pela Asaas';
      end if;
      v_resultado := 'confirmado';
    elsif v_pix.situacao in ('pago', 'estornado') and v_pix.id_no_provedor = v_id then
      v_resultado := 'ja_registrado';
    else
      v_resultado := 'divergencia';
      v_divergencia := 'pago depois de o QR ser cancelado';
    end if;
  elsif v_situacao = 'estornado' then
    if v_pix.situacao = 'pago' and v_pix.id_no_provedor = v_id then
      update public.caixa_pix x set situacao = 'estornado', estornado_em = now(), atualizado_em = now() where x.id = v_pix.id;
      if exists (select 1 from public.venda_pagamentos p where p.caixa_pix_id = v_pix.id) then
        v_divergencia := 'estornado na Asaas depois da venda concluída: registre o estorno na venda';
      end if;
      v_resultado := 'estorno_registrado';
    elsif v_pix.situacao = 'estornado' then
      v_resultado := 'ja_registrado';
    else
      v_resultado := 'divergencia';
      v_divergencia := 'estorno sem pagamento';
    end if;
  elsif v_pix.situacao = 'cancelando' then
    v_resultado := 'pode_excluir';
  elsif v_pix.situacao = 'aguardando' and v_pix.expira_em < now() - interval '2 minutes' then
    update public.caixa_pix x set situacao = 'vencido', atualizado_em = now() where x.id = v_pix.id;
    delete from privado.caixa_pix_imagens i where i.pix_id = v_pix.id;
    v_resultado := 'vencido';
  else
    v_resultado := 'pendente';
  end if;
  update public.caixa_pix x
  set conferido_em = now(), reservado_ate = null, divergencia = coalesce(v_divergencia, x.divergencia)
  where x.id = v_pix.id;
  return v_resultado;
end;
$$;
