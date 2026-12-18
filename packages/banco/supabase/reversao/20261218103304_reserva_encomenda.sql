create or replace function public.whatsapp_worker_saidas(p_phone_number_id text, p_limite int)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_organizacao uuid := (select n.organizacao_id from privado.whatsapp_numeros n where n.phone_number_id = p_phone_number_id);
  v_mensagem privado.whatsapp_mensagens;
  v_conversa privado.whatsapp_conversas;
  v_contato privado.whatsapp_contatos;
  v_modelo privado.whatsapp_modelos;
  v_motivo text;
  v_lote jsonb := '[]'::jsonb;
begin
  if v_organizacao is null then
    return v_lote;
  end if;
  update privado.whatsapp_mensagens m set situacao = 'desconhecida', enviando_desde = null, atualizado_em = now(),
    erro = 'O envio não terminou: conferir com a Meta antes de mandar de novo'
  where m.organizacao_id = v_organizacao and m.situacao = 'enviando' and m.enviando_desde < now() - interval '5 minutes';
  for v_mensagem in
    select * from privado.whatsapp_mensagens m where m.organizacao_id = v_organizacao and m.situacao = 'na_fila'
    order by m.id limit least(greatest(coalesce(p_limite, 10), 1), 50)
    for update skip locked
  loop
    select * into v_conversa from privado.whatsapp_conversas c where c.id = v_mensagem.conversa_id;
    select * into v_contato from privado.whatsapp_contatos k where k.id = v_conversa.contato_id;
    v_motivo := null;
    if v_mensagem.tipo = 'texto' then
      if v_conversa.ultima_entrada_em is null or v_conversa.ultima_entrada_em <= now() - interval '24 hours' then
        v_motivo := 'A janela de 24 horas fechou antes do envio: nada foi enviado; use um modelo';
      end if;
    else
      select * into v_modelo from privado.whatsapp_modelos mo where mo.id = v_mensagem.modelo_id;
      if v_modelo.categoria is distinct from 'UTILITY' or v_modelo.situacao_na_meta is distinct from 'APPROVED' or v_modelo.finalidade is null then
        v_motivo := 'O modelo deixou de servir (aprovação ou finalidade): nada foi enviado';
      elsif v_contato.cliente_id is null or not privado.cliente_pode_contatar(v_contato.cliente_id, 'whatsapp',
              case v_modelo.finalidade when 'pos_venda' then 'pos_venda' else 'servico' end) then
        v_motivo := 'Sem o consentimento do cliente na hora do envio: nada foi enviado';
      end if;
    end if;
    if v_motivo is not null then
      update privado.whatsapp_mensagens m set situacao = 'falhou', erro = v_motivo, atualizado_em = now() where m.id = v_mensagem.id;
      continue;
    end if;
    update privado.whatsapp_mensagens m set situacao = 'enviando', enviando_desde = now(), tentativas = m.tentativas + 1, atualizado_em = now()
    where m.id = v_mensagem.id;
    v_lote := v_lote || jsonb_build_array(jsonb_build_object(
      'id', v_mensagem.id, 'wa_id', v_contato.wa_id, 'usuario', v_contato.usuario_whatsapp, 'tipo', v_mensagem.tipo,
      'texto', case when v_mensagem.tipo = 'texto' then v_mensagem.texto end,
      'modelo', case when v_mensagem.tipo = 'modelo' then jsonb_build_object('nome', v_modelo.nome, 'idioma', v_modelo.idioma,
                  'formato', v_modelo.formato, 'parametros', to_jsonb(v_modelo.parametros)) end,
      'valores', v_mensagem.parametros));
  end loop;
  return v_lote;
end;
$$;
drop function public.encomendas_da_loja(integer);
create function public.encomendas_da_loja(p_pagina integer default 0)
returns table(id uuid,cliente_id uuid,cliente text,sku text,produto text,criada_em timestamptz,disponivel boolean)
language sql stable security definer set search_path='' as $$
 select e.id,e.cliente_id,c.nome,v.sku,v.nome,e.criada_em,
   (c.situacao='ativo' and c.telefone_mascara is not null and v.ativa and p.ativo and coalesce(s.quantidade>s.reservado,false)) as livre
 from privado.encomendas e join public.clientes c on c.id=e.cliente_id
 join public.variantes v on v.id=e.variante_id join public.produtos p on p.id=v.produto_id
 left join public.estoque_saldos s on s.unidade_id=e.unidade_id and s.variante_id=e.variante_id
 where e.unidade_id=(select public.unidade_atual()) and e.encerrada_em is null
 and public.tem_permissao('cliente.buscar',e.unidade_id) and public.tem_permissao('crm.atender',e.unidade_id)
 and (e.responsavel=(select auth.uid()) or public.tem_permissao('crm.gerir',e.unidade_id))
 and p_pagina between 0 and 10000
 order by livre desc,e.criada_em,e.id limit 31 offset (greatest(0,least(p_pagina,10000))*30);
$$;
revoke all on function public.encomendas_da_loja(integer) from public,anon;
grant execute on function public.encomendas_da_loja(integer) to authenticated;
drop trigger encomenda_liberar on privado.encomendas;
drop function privado.encomenda_liberar();
drop function public.encomenda_reservar(uuid);
drop index privado.encomendas_por_produto;
alter table privado.encomendas drop column reserva_id;
