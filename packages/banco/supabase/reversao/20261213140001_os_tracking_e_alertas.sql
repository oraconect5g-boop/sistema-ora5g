-- Reversão: remove estados e funções de ORA-OS-002
alter table public.ordens_servico drop constraint if exists ordens_servico_situacao_check;
alter table public.ordens_servico add constraint ordens_servico_situacao_check
  check (situacao in ('aberta', 'devolvida', 'cancelada'));
comment on column public.ordens_servico.situacao is 'Ciclo de vida da OS: aberta → devolvida/cancelada.';

alter table public.os_eventos drop constraint if exists os_eventos_tipo_check;
alter table public.os_eventos add constraint os_eventos_tipo_check check (tipo in (
  'aberta', 'enviada_ao_tecnico', 'recebida_pelo_tecnico', 'devolvida_pelo_tecnico',
  'recebida_na_loja', 'devolvida_ao_cliente', 'cancelada'
));

drop function if exists privado.os_alertas_prazo();
select cron.unschedule(ora5g-os-alertas-prazo);

delete from public.papel_permissoes where permissao = 'os.ver';
