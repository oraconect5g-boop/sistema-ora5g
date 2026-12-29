-- J11: lista de contratos da loja do turno, com a mesma decisão humana da ficha.
-- A RPC antiga permanece intacta. Nenhum motivo/identificador de cliente/IMEI novo,
-- nenhum efeito comercial. Cursor textual protege bigint dos números JSON de JavaScript.
create function public.locacao_contratos_pagina(p_situacao text default null,p_credito text default null,
 p_antes_numero text default null,p_limite int default 50)
returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare u uuid:=(select public.unidade_atual()); org uuid; autoridade boolean; antes bigint; hoje date:=privado.locacao_hoje(); resposta jsonb;
begin
 select x.organizacao_id into org from public.unidades x where x.id=u and x.status='ativa';
 if (select auth.uid()) is null or org is null or not (coalesce(public.tem_permissao('locacao.vender',u),false)
 or coalesce(public.tem_permissao('locacao.gerir',u),false)) then raise exception 'Sem permissão para ver as locações desta loja' using errcode='42501'; end if;
 if (p_situacao is not null and p_situacao not in ('proposta','ativo','encerrado','cancelado'))
 or (p_credito is not null and p_credito not in ('aguardando','aprovada','reprovada','desatualizada','historico_sem_decisao'))
 or p_limite is null or p_limite not between 1 and 100 then raise exception 'Filtro de locação inválido' using errcode='22023'; end if;
 if p_antes_numero is not null then
  if p_antes_numero !~ '^[1-9][0-9]{0,18}$' then raise exception 'Cursor de locação inválido' using errcode='22023';end if;
  if p_antes_numero::numeric>9223372036854775807 then raise exception 'Cursor de locação inválido' using errcode='22023';end if;
  antes:=p_antes_numero::bigint;
 end if;
 -- Uma única consulta à autoridade real (não por linha). A ação de decidir continua revalidando tudo.
 autoridade:=privado.locacao_credito_autoridade(org,u) is not null;
 with estados as (
  select c.id,c.numero,c.situacao,c.cliente_id,c.variante_id,c.valor_mensal_centavos,
   -- Mesma ordem de estados que privado.locacao_credito_estado_de. Decisão histórica não é criada.
   case when d.contrato_id is null and c.situacao='proposta' then 'aguardando'
    when d.contrato_id is null then 'historico_sem_decisao'
    when d.condicoes is distinct from privado.locacao_credito_condicoes(c) then 'desatualizada' else d.decisao end credito
  from public.locacao_contratos c left join privado.locacao_credito_decisoes d
   on d.contrato_id=c.id
  where c.unidade_id=u and c.organizacao_id=org and (p_situacao is null or c.situacao=p_situacao)
 ), candidatos as materialized (
  select e.* from estados e where (p_credito is null or e.credito=p_credito) and (antes is null or e.numero<antes)
  order by e.numero desc limit p_limite+1
 ), pagina as materialized (
  select * from candidatos order by numero desc limit p_limite
 ), parcelas as (
  select p.contrato_id,min(p.vencimento) filter(where p.vencimento>=hoje) proximo_vencimento,
   count(*) filter(where p.vencimento<hoje)::int parcelas_em_atraso,
   coalesce(sum(p.valor_centavos) filter(where p.vencimento<hoje),0)::bigint em_atraso_centavos
  from public.locacao_parcelas p join pagina pg on pg.id=p.contrato_id
  where p.organizacao_id=org and p.situacao='aberta' group by p.contrato_id
 ), registros as (
  select pg.*,cl.nome cliente_nome,va.nome variante_nome,p.proximo_vencimento,
    coalesce(p.parcelas_em_atraso,0) parcelas_em_atraso,coalesce(p.em_atraso_centavos,0) em_atraso_centavos
  from pagina pg join public.clientes cl on cl.id=pg.cliente_id and cl.organizacao_id=org
  join public.variantes va on va.id=pg.variante_id and va.organizacao_id=org
  left join parcelas p on p.contrato_id=pg.id
 )
 select jsonb_build_object('autoridade',autoridade,'linhas',coalesce(jsonb_agg(jsonb_build_object(
  'id',r.id,'numero',r.numero::text,'situacao',r.situacao,'cliente_nome',r.cliente_nome,'variante_nome',r.variante_nome,
  'valor_mensal_centavos',r.valor_mensal_centavos,'proximo_vencimento',r.proximo_vencimento,
  'parcelas_em_atraso',r.parcelas_em_atraso,'em_atraso_centavos',r.em_atraso_centavos,
  'credito',r.credito,'pode_decidir',autoridade and r.situacao='proposta' and r.credito='aguardando'
 ) order by r.numero desc),'[]'::jsonb),
 'proximo',case when (select count(*) from candidatos)>p_limite then min(r.numero)::text else null end)
 into resposta from registros r;
 return resposta;
end; $$;
revoke all on function public.locacao_contratos_pagina(text,text,text,int) from public,anon,authenticated;
grant execute on function public.locacao_contratos_pagina(text,text,text,int) to authenticated;
