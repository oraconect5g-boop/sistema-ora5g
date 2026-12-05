-- Consultas de leitura feitas no Supabase ora5g-dev em 05/12/2026 (nenhuma grava). Os resultados resumidos estão em banco-resultados-05dez.md.
-- 1) linhas, última data e linhas dos últimos 7 dias de cada tabela de public e privado
with t as (select n.nspname s, c.relname r,
  (select a.attname from pg_attribute a join pg_type ty on ty.oid=a.atttypid where a.attrelid=c.oid and a.attnum>0 and not a.attisdropped and ty.typname in ('timestamptz','timestamp') order by (a.attname in ('criado_em','created_at','registrado_em','em')) desc, a.attnum limit 1) col
 from pg_class c join pg_namespace n on n.oid=c.relnamespace where c.relkind in ('r','p') and n.nspname in ('public','privado'))
select s, r, col,
 (xpath('/row/c/text()', query_to_xml(format('select count(*) c from %I.%I',s,r),false,true,'')))[1]::text::bigint linhas,
 case when col is null then null else (xpath('/row/m/text()', query_to_xml(format('select max(%I)::date m from %I.%I',col,s,r),false,true,'')))[1]::text end ultima
from t order by s, r;
-- 2) filas por situação: connect_operacoes, connect_consultas, vendas, caixas, transferencias, estornos_externos, notas_pedidos,
--    aprovacoes_desconto, estoque_reservas, convites, ordens_servico, inventarios, contas_a_receber (group by situacao),
--    privado.rotinas_execucoes dos últimos 7 dias e cron.job
-- 3) tempo e chamadas por função (o arquivo chamadas-por-funcao.txt)
with s as (select (regexp_match(query,'"public"\."([a-z0-9_]+)"\('))[1] f, calls, total_exec_time t, max_exec_time x from extensions.pg_stat_statements where query like 'WITH pgrst_source%')
select f, sum(calls), round((sum(t)/sum(calls))::numeric), round(max(x)::numeric) from s where f is not null group by f;
-- 4) logs das últimas 24 h (query_logs): respostas >= 400 por caminho em edge_logs; erros e "timeout" em postgres_logs; contagem por serviço e status
