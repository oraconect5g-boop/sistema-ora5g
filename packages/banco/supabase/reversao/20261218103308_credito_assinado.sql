create or replace function public.cobranca_registrar(p_origem text,p_parcela uuid,p_resultado text,p_retorno date,p_chave uuid,p_contatos bigint)
returns bigint language plpgsql security definer set search_path='' as $$
declare u uuid:=public.unidade_atual(); eu uuid:=auth.uid(); anterior privado.cobranca_contatos; novo bigint;
begin
 if eu is null or u is null or not coalesce(public.tem_permissao('locacao.gerir',u),false)
 then raise exception 'Sem acesso' using errcode='42501'; end if;
 if p_origem='locacao' then
   perform 1 from public.locacao_parcelas p join public.locacao_contratos c on c.id=p.contrato_id
   where p.id=p_parcela and c.unidade_id=u for update of p;
 else raise exception 'Origem inválida' using errcode='22023'; end if;
 if not found then raise exception 'Parcela não encontrada' using errcode='P0002'; end if;
 select * into anterior from privado.cobranca_contatos where chave=p_chave;
 if found then
  if (anterior.responsavel,anterior.unidade_id,anterior.parcela,anterior.origem,anterior.resultado,anterior.retorno)
    is distinct from (eu,u,p_parcela,p_origem,p_resultado,p_retorno) then raise exception 'Chave divergente' using errcode='23505'; end if;
  return anterior.id;
 end if;
 if not exists(select 1 from privado.cobranca_vencidas v where v.unidade_id=u and v.parcela=p_parcela and v.origem=p_origem)
 or p_contatos is distinct from (select count(*) from privado.cobranca_contatos where unidade_id=u and origem=p_origem and parcela=p_parcela)
 then raise exception 'Atualize a fila' using errcode='55000'; end if;
 if p_retorno is null or p_retorno<privado.locacao_hoje() or p_chave is null
 or p_resultado is null or p_resultado not in ('contato','sem_resposta','promessa','contestacao')
 then raise exception 'Resultado ou retorno inválido' using errcode='22023'; end if;
 insert into privado.cobranca_contatos(unidade_id,origem,parcela,resultado,retorno,responsavel,chave)
 values(u,p_origem,p_parcela,p_resultado,p_retorno,eu,p_chave) returning id into novo;
 return novo;
end;
$$;
create or replace view privado.cobranca_vencidas with (security_invoker=true) as
 select c.unidade_id, 'locacao'::text as origem,p.id as parcela,c.id as contrato,c.numero::text as referencia,
 c.cliente_id,p.numero,p.vencimento,p.valor_centavos as principal,
 privado.locacao_valor_atualizado(p.valor_centavos,c.multa_bp,c.juros_mes_bp,privado.locacao_hoje()-p.vencimento) as atualizado
 from public.locacao_parcelas p join public.locacao_contratos c on c.id=p.contrato_id and c.organizacao_id=p.organizacao_id
 where c.situacao in ('ativo','encerrado') and p.tipo='mensalidade' and p.situacao='aberta' and p.vencimento<privado.locacao_hoje();
revoke all on privado.cobranca_vencidas from public,anon,authenticated;

drop function public.credito_confirmar_quitacao(uuid,uuid,date,text);
drop function public.credito_do_cliente(uuid);
drop function public.credito_cadastrar(uuid,text,date,jsonb);
drop function privado.gerir_credito(uuid);
drop table privado.credito_parcelas;
drop table privado.credito_assinado;
