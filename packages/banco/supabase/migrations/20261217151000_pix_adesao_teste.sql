-- Adesão de teste somente com sandbox ligado e solicitação da gerência na loja.
create table privado.pix_adesoes_teste(
 id uuid primary key default gen_random_uuid(), contrato uuid not null, carteira text not null check(carteira in ('credito','locacao')),
 unidade uuid not null, cliente uuid not null, solicitado_por uuid not null references public.perfis_usuario(id),
 asaas text not null check(asaas ~ '^cus_[A-Za-z0-9_-]{1,76}$'),
 solicitado_em timestamptz not null default now(), iniciado_em timestamptz, resposta text, codigo text,
 unique(carteira,contrato)
);
create index pix_adesoes_autor on privado.pix_adesoes_teste(solicitado_por);
alter table privado.pix_adesoes_teste enable row level security;
revoke all on privado.pix_adesoes_teste from public,anon,authenticated;
comment on table privado.pix_adesoes_teste is 'Pedidos manuais do sandbox Asaas. A gerência só consulta a loja do turno.';

create function public.pix_adesao_teste(p_carteira text,p_contrato uuid,p_unidade uuid,p_asaas text default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare cl uuid; pedido privado.pix_adesoes_teste; dia date:=privado.locacao_hoje();
begin
 if not privado.gerir_credito(p_unidade) then raise exception 'Sem acesso' using errcode='42501'; end if;
 if not exists(select 1 from privado.pagamento_pelo_site where provedor='asaas' and ligado and ambiente='sandbox')
 then return null; end if;
 select * into pedido from privado.pix_adesoes_teste where unidade=p_unidade and contrato=p_contrato and carteira=p_carteira;
 if found then
   return jsonb_build_object('estado',case
     when pedido.iniciado_em is null and pedido.solicitado_em<now()-interval '2 minutes' then 'expirado'
     when pedido.iniciado_em<now()-interval '5 minutes' then 'conferir'
     else coalesce(pedido.resposta,'aguardando') end,
     'codigo',case when pedido.iniciado_em>now()-interval '5 minutes' and pedido.resposta='CREATED'
       and not exists(select 1 from privado.pix_carteira_tentativas t join privado.pix_carteira_conferencias c on c.tentativa=t.id
         where t.contrato=p_contrato and t.carteira=p_carteira) then pedido.codigo end);
 end if;
 if p_carteira='credito' then
   select cliente_id into cl from privado.credito_assinado where id=p_contrato and unidade_id=p_unidade
     and (select min(vencimento) from privado.credito_parcelas where contrato_id=p_contrato and quitada_em is null)=dia;
 elsif p_carteira='locacao' then
   select cliente_id into cl from public.locacao_contratos where id=p_contrato and unidade_id=p_unidade and situacao='ativo'
     and (select min(vencimento) from public.locacao_parcelas where contrato_id=p_contrato and tipo='mensalidade' and situacao='aberta')=dia;
 end if;
 if cl is null or not exists(select 1 from public.clientes where id=cl and situacao='ativo' and documento_resumo is not null)
   or exists(select 1 from privado.pix_carteira_tentativas where contrato=p_contrato and carteira=p_carteira) then return null; end if;
 if p_asaas is null then return jsonb_build_object('estado','disponivel'); end if;
 insert into privado.pix_adesoes_teste(contrato,carteira,unidade,cliente,solicitado_por,asaas)
   values(p_contrato,p_carteira,p_unidade,cl,auth.uid(),p_asaas) on conflict do nothing;
 return jsonb_build_object('estado','aguardando');
end;
$$;

create function public.pix_teste_proximo() returns jsonb language plpgsql security definer set search_path='' as $$
declare p privado.pix_adesoes_teste; lista jsonb;
begin
 if not exists(select 1 from privado.pagamento_pelo_site where provedor='asaas' and ligado and ambiente='sandbox')
 then return null; end if;
 update privado.pix_adesoes_teste set codigo=null where codigo is not null and iniciado_em<=now()-interval '5 minutes';
 select * into p from privado.pix_adesoes_teste where iniciado_em is null and solicitado_em>now()-interval '2 minutes'
 order by solicitado_em limit 1 for update skip locked;
 if not found then return null; end if;
 update privado.pix_adesoes_teste set iniciado_em=now() where id=p.id;
 if p.carteira='credito' then
   select jsonb_agg(jsonb_build_object('id',id,'numero',numero,'centavos',principal,'vencimento',vencimento,
     'tipo','credito','situacao',case when quitada_em is null then 'aberta' else 'paga' end) order by numero)
     into lista from privado.credito_parcelas where contrato_id=p.contrato;
 else
   select jsonb_agg(jsonb_build_object('id',id,'numero',numero,'centavos',valor_centavos,'vencimento',vencimento,
     'tipo',tipo,'situacao',situacao) order by numero) into lista from public.locacao_parcelas
     where contrato_id=p.contrato and tipo='mensalidade';
 end if;
 return jsonb_build_object('pedido',p.id,'contratoId',p.contrato,'unidade',p.unidade,'clienteLocal',p.cliente,
    'carteira',p.carteira,'cliente',p.asaas,'hoje',privado.locacao_hoje(),'parcelas',lista);
end;
$$;
create function public.pix_teste_resultado(p_id uuid,p_estado text,p_codigo text) returns boolean
language plpgsql security definer set search_path='' as $$
begin
 if p_estado is null or p_estado not in ('CREATED','ACTIVE','REFUSED','CANCELLED','EXPIRED','conferir','invalido','recusado','indisponivel')
   or (p_codigo is not null and (p_estado<>'CREATED' or p_codigo not like '000201%' or length(p_codigo)>4096))
 then return false; end if;
 update privado.pix_adesoes_teste set resposta=p_estado,codigo=p_codigo where id=p_id and iniciado_em is not null and resposta is null;
 return found;
end;
$$;
revoke all on function public.pix_adesao_teste(text,uuid,uuid,text),public.pix_teste_proximo(),public.pix_teste_resultado(uuid,text,text)
 from public,anon,authenticated;
grant execute on function public.pix_adesao_teste(text,uuid,uuid,text) to authenticated;
grant execute on function public.pix_teste_proximo(),public.pix_teste_resultado(uuid,text,text) to service_role;
