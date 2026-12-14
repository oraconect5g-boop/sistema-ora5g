-- Reversão: remove estados de falha/contingência e funções de FISC-006
alter table public.notas_pedidos drop constraint if exists notas_pedidos_situacao_check;
alter table public.notas_pedidos add constraint notas_pedidos_situacao_check
  check (situacao in ('aguardando_aprovacao', 'correcao_solicitada', 'aprovada', 'emitida', 'cancelada'));
comment on column public.notas_pedidos.situacao is 'Ciclo de vida do pedido de nota: aguardando_aprovacao → aprovada → emitida → cancelada.';

alter table public.notas_pedidos drop column if exists falha_em;
alter table public.notas_pedidos drop column if exists falha_por;
alter table public.notas_pedidos drop column if exists falha_motivo;
alter table public.notas_pedidos drop column if exists contingencia_em;
alter table public.notas_pedidos drop column if exists contingencia_por;
alter table public.notas_pedidos drop column if exists contingencia_motivo;

drop index if exists public.notas_pedidos_falha;
drop index if exists public.notas_pedidos_contingencia;

alter table public.notas_eventos drop constraint if exists notas_eventos_tipo_check;
alter table public.notas_eventos add constraint notas_eventos_tipo_check check (tipo in (
  'pedida', 'aprovada', 'correcao_solicitada', 'corrigida', 'emitida',
  'emitida_sem_aprovacao_previa', 'cancelada', 'cancelada_no_fisco', 'chave_corrigida'
));

drop function if exists public.notas_marcar_falha(uuid, text);
drop function if exists public.notas_marcar_contingencia(uuid, text);
drop function if exists public.notas_reprocessar(uuid, text, text);

delete from public.papel_permissoes where permissao = 'nota.reprocessar';
